# JellyGame-OpenGL-Server- 서버 개발 가이드

> 2026년 12월 24일 이후 방 진행, 추첨과 네 모드의 구현 기준은 [웹 기준 멀티플레이 확정 사양](웹_기준_멀티플레이_확정_사양.md)을 따른다. [S22 검증 기록](웹_기준_멀티플레이_S22_검증.md)에 적용한 변경과 남은 연동 범위를 정리했다. 서버 `7408119`용 [통합 패치](JellyGameServer_df08f80_웹_규칙_통합.patch)는 별도로 적용한다.

> 서버 `7408119`의 6~10단계 작업은 [앱·웹 WASM 호스트 연동과 자동 선정 가이드](JellyGameServer_AppHost_구현_가이드.md)를 먼저 참고하세요. 아래는 `9d95dee` 당시의 확장 설계입니다. 여러 방·네 모드·입장 오류·앱 내장 서버는 이후 구현됐습니다. 새 가이드에서 중앙 서버의 판정자 선정과 시험 순서를 확인할 수 있습니다.

2026-12-23 · 호스트 확장판 · WASM 9-7 · `iiewfwte/JellyGame-OpenGL-Server-` `9d95dee` · 웹 `4b6711d` · 코어 및 IPC v1 · 맵 `stage9`

**첫 변경은 `ServerRoom`에서 경기 실행과 메시지 중계를 분리하는 작업입니다.** `server-1` 한 방과 클래식으로 시작합니다. 서버 담당자는 2~4절에서 기존 7개 시험을 유지하며 실행 방식을 분리하고, 웹 담당자는 같은 시점에 전달본의 모의 중계와 화면을 연결합니다. 동봉한 WASM에는 입력 만료, 개별 퇴장과 상태·이벤트 분리 읽기가 포함되어 있습니다.

첫 공동 목표는 5절의 웹 WASM 호스트로 두 명이 경기와 재경기를 마치는 것입니다. 같은 중계 경로로 앱 호스트를 연결한 뒤 6절의 전용 자식과 7절의 LAN 직접 연결을 추가합니다. 기존 `MatchRunner`는 회귀 비교용으로 보존합니다. 10절에서 제출 순서와 인수 조건을 확인하세요.

**서버 개발에는 `JellyGame-OpenGL-Server-` 저장소 하나만 필요합니다.** 빌드와 실행에는 이 저장소의 CMake 대상과 콘텐츠를 사용합니다. 실제 웹 화면을 연결할 때 웹 담당자가 `JellyPang/JellyGameWeb-main/`을 사용합니다. 아래 경로는 별도 표시가 없으면 **서버 저장소 루트 기준**입니다.

## 1. 방마다 판정자 한 명 지정

### 세 가지 판정 방식과 웹 전용 방 정책

이 표와 아래 필드는 **구현할 공통 규격**입니다. 현재 C++ 서버 `9d95dee`는 `MatchRunner`로 직접 판정하며, 통합 웹 `4b6711d`는 기존 JS 방장과 릴레이를 사용합니다. 설정만 바꿔 전환할 수 있는 상태는 아닙니다.

| 서버의 배정 | `hostKind`와 `hostId` | 판정 자원 | 게스트의 연결 |
| --- | --- | --- | --- |
| `AppHost` | `app`, 명단에 있는 앱 ID | 지정 앱의 `HostSession` 하나 | 웹은 Relay, 앱은 Relay 또는 LAN Direct |
| `WebWasmHost` | `web_wasm`, 명단에 있는 웹 ID | 해당 브라우저의 판정 워커 하나 | 웹 전원 Relay, 호스트 본인 입력은 워커에 직접 제출 |
| `DedicatedHost` | `dedicated`, 명단 밖의 `server` | `JellyGameHeadless --live` 자식 하나 | 웹 전원 Relay |

**앱이 있는 방에서는 자격 있는 앱 한 대를 지정합니다.** 참가 앱 중 자격을 갖춘 기기가 없으면 시작을 보류합니다. 웹 전용 정책은 명단 전원이 웹일 때만 적용합니다. 한 경기에서 `MatchRunner`와 위 판정 방식을 동시에 실행하지 않습니다.

| 서버 설정 `webOnlyHostPolicy` | 시작 전 선택과 실패 처리 |
| --- | --- |
| `dedicated` | 웹 후보를 찾지 않고 전용 호스트를 배정합니다. 자식 준비에 실패하면 시작을 보류합니다. |
| `browser_preferred` | 적합한 웹 후보를 우선합니다. 후보 소진 시 예산과 운영 정책이 허용하고 IPC 연동이 준비된 경우에만 전용 호스트를 시도합니다. |
| `browser_only` | 웹 호스트만 허용합니다. 후보가 없으면 대기 사유를 표시합니다. 서버 직접 판정과 자식 실행은 모두 금지합니다. |

호스트 준비에 실패하면 기존 권한·경로·준비 상태를 해제하고 새 경기 ID와 세대로만 재배정합니다. 경기 도중 호스트가 사라지면 해당 판을 `match_aborted`로 중단하고 결과를 등록하지 않습니다. 정책을 변경하거나 되돌려도 다음 배정부터 적용합니다. 브라우저 판정은 친선방부터 시험합니다. 공정성이 필요한 웹 경기는 전용 호스트로 분리하고 운영 정책이 이를 금지하면 시작을 보류합니다.

```text
웹 WASM     게스트 ↔ JellyGameServer ↔ 지정 웹의 Worker ↔ WASM GameCore
앱 참여     게스트 ↔ JellyGameServer ↔ 지정 앱의 HostSession ↔ GameCore
전용 자식   게스트 ↔ JellyGameServer ↔ IPC ↔ JellyGameHeadless ↔ GameCore
```

웹 호스트의 로컬 입력은 자기 워커로 바로 보냅니다. 웹소켓을 통한 중계 게스트만 서버가 입력을 전달합니다. 직접 연결은 앱끼리만 허용하며 경로 변경 시에도 판정자는 유지합니다.

### 두 담당자가 같은 예제로 확인하는 방법

각 전달 ZIP을 풀면 `wasm-host-lab/`에 모의 중계 `Relay.cjs`, 참가자 `Client.mjs`, 판정 워커 `HostWorker.mjs`, 9단계 WASM과 콘텐츠 35개, `reports/`가 있습니다. 이 폴더에서 Node.js와 Firefox로 실행합니다. 압축 시험에는 `deflate`를 지원하는 `CompressionStream`과 `DecompressionStream`이 필요합니다. Node.js 18.19.1과 Firefox 162.0에서 확인했습니다. `ws` 8.x가 없으면 이 폴더에서 `npm install --no-save --no-package-lock ws@8`로 준비합니다. 필요하면 `FIREFOX` 환경 변수에 실행 파일 경로를 지정합니다.

```sh
node Relay.cjs 2
node Relay.cjs 4
node Relay.cjs 4 controls
node Relay.cjs 4 gap
node Relay.cjs 4 legacy
node Relay.cjs 4 corrupt
node Relay.cjs 4 plain
node Relay.cjs 4 long
node WorldCompressionTest.mjs
node WorldDeltaTest.mjs --long
```

변경분과 압축 형식은 동봉한 `wasm-host-lab/README.md`의 9-6절과 9-7절에 있습니다.

`4 corrupt`는 p2가 손상된 압축 본문을 받고 전체 상태를 한 번 요청해 복구하는지 확인합니다. `4 plain`은 한 명이 압축을 지원하지 않아 `compressed=0`이고 변경분은 유지됩니다. `WorldCompressionTest.mjs`는 zlib 호환성, 크기 제한, 잘못된 헤더와 본문을 검사합니다. `reports/s22-compression.json`은 S22 한 대의 4인 150초 모의 중계 기록입니다.

`4 gap`은 p2에게 가는 변경분 하나를 생략합니다. `requests=1`과 다음 전체 상태의 `recoveryTick`을 확인합니다. `4 legacy`는 한 브라우저가 지원을 선언하지 않아 `deltas=0`이 되어야 합니다. `4 long`은 150초 동안 7,500틱과 상태 3,001개를 검사합니다. `WorldDeltaTest.mjs --long`은 동일 입력으로 생성한 각 상태를 기존 전체 JSON과 대조합니다. 결과는 `reports/delta-long.json`과 `reports/result-4-long.json`에 있습니다.

`4 controls`는 30틱부터 p3의 입력 중계를 끊고 80틱부터 p4의 퇴장을 두 번 알립니다. p3의 마지막 입력 순번이 보존되고 이동이 멈추는지, p4가 명단과 순위에서 빠지고 남은 세 명의 결과가 일치하는지 확인합니다. `reports/result-4-controls.json`에 예시가 있습니다.

Firefox 한 인스턴스의 독립된 iframe을 사용하는 3초 클래식 시험입니다. 기본 2인·4인 경기에서 `workers=1`, `states=61`, `tick=150`, `allReportsMatch=true`를 확인합니다. 이 예제는 첫 접속자를 지정하고 투표·후보 선별·정밀 시계 보정·대형 메시지 분할을 생략합니다. 실제 C++ 서버와의 접속, WebGL 및 실기기 장시간 검증은 별도 인수 항목입니다.

### 현재 구현과 이번 작업의 경계

| 항목 | `9d95dee`에 있는 구현 | 이번에 추가할 동작 |
| --- | --- | --- |
| `hosts/server/ServerMain.cpp` | 기본 포트 5000, `server-1` 한 방, `classic` 한 모드 | 웹 전용 정책과 예산 제한 설정, 이후 네 모드와 여러 방 |
| `src/RoomServer.cpp` | HTTP·WebSocket, 연결 ID와 플레이어 ID 관리, 방 목록. POST도 첫 방을 반환 | 앱·웹 구분과 자격 저장, 명시적 입장 오류, 실제 방 생성·정리 |
| `src/RoomRules.cpp` | 2~4명, 준비·투표·로딩·카운트다운·종료·재경기 | 현재 단계 규칙을 유지하고 선택된 호스트의 준비·실패를 연결 |
| `src/ServerRoom.cpp` | `PrepareMatch`에서 항상 `MatchRunner` 생성. `hostId="server"`와 `Relay` 버전 1 고정 | 경기별 실행 방식 선택, 호스트별 입출력·정리, 게스트별 경로 |
| `src/MatchSimulation.cpp`, `src/MatchRunner.cpp` | 프로세스 내부에서 `GameCore` 실행. 네 모드 지원 | 기존 직접 판정 경로를 비교 시험용으로 보존. 분산 방식과 동시 실행 금지 |
| `hosts/headless/` | `--replay`와 `--live`, IPC 입출력, 판정 및 종료 코드 구현 | 부모인 `JellyGameServer`에서 자식 프로세스를 관리하는 코드 작성 |
| `src/OnlineMatch.cpp`, `src/ConnectionRouter.cpp` | 앱 호스트·게스트, 직접 연결·중계 전환, 상태 분할·조립 | 서버가 앱이 기대하는 배정·경로 메시지를 제공하고 권한 검사 |

`JellyGameServer`는 계속 실행되는 방 서버이고, `JellyGameHeadless`는 `dedicated`로 배정한 웹 경기 한 판을 담당하고 끝나는 실행 파일입니다. 두 파일은 이미 별도 CMake 대상입니다. 기존 서버 3단계가 통과한 범위는 서버 내부 판정입니다. 아래 3~9절은 **새로 연동하고 시험할 작업**입니다. 제안한 클래스명과 신규 필드는 팀이 조정할 수 있습니다.

## 2. 작업 전 기준 빌드와 시험

### 2.1 저장소와 데이터 준비

Windows x64, Visual Studio 2022 데스크톱 C++, CMake 3.21 이상, vcpkg, Python 3를 준비합니다. 새로 받는 경우에만 아래 명령을 실행합니다. 기존 복제본에서는 브랜치와 현재 커밋을 확인하고 작업 중인 변경을 보존합니다.

```powershell
git clone https://github.com/iiewfwte/JellyGame-OpenGL-Server-.git
Set-Location .\JellyGame-OpenGL-Server-
git status -sb
git rev-parse --short HEAD
```

이 저장소의 `README.md`에 있는 원본 앱 복제 예시는 건너뜁니다. 이전 통합 계획의 웹 전용 방 배정 규칙은 이 가이드 1절을 따릅니다. `VCPKG_ROOT`는 설치한 vcpkg 루트로 설정합니다. 0단계에서 검증한 vcpkg 커밋은 `28e5bf83bbb7b48c379731f2d5b379b11f87dcc4`입니다. Jolt 5.7.0은 `android/stage7/Build.ps1`의 URL과 해시로 준비합니다. 아래 명령은 누락된 의존성만 내려받습니다.

```powershell
$ErrorActionPreference = 'Stop'
if (-not $env:VCPKG_ROOT) { throw 'VCPKG_ROOT를 지정하세요.' }
$package = Join-Path $PWD 'build/stage6-20261203/release-package'
$deps = Join-Path $PWD 'build/stage7'
New-Item -ItemType Directory -Force -Path $package, $deps | Out-Null
$content = Join-Path $package 'content'
if (-not (Test-Path "$content/play.json")) {
    tar.exe -xf .\Simulation.zip -C $package content/
    if ($LASTEXITCODE) { throw 'Simulation.zip 압축 해제 실패' }
}
$files = @(Get-Content -Encoding UTF8 .\tests\fixtures\core\content-manifest.txt)
if ($files.Count -ne 35) { throw '콘텐츠 목록 버전을 확인하세요.' }
foreach ($file in $files) {
    if (-not (Test-Path -LiteralPath (Join-Path $content $file) -PathType Leaf)) { throw $file }
}
if (-not (Test-Path "$deps/JoltPhysics-5.7.0/Build/CMakeLists.txt")) {
    $archive = Join-Path $deps 'jolt-v5.7.0.zip'
    Invoke-WebRequest -Uri 'https://codeload.github.com/jrouwe/JoltPhysics/zip/refs/tags/v5.7.0' -OutFile $archive
    $expected = 'E98F1C5B3E7227A96E7AEF9C7FFC25FB35BB1CFE16C69207442BD4C1A447D924'
    if ((Get-FileHash $archive -Algorithm SHA256).Hash -ne $expected) { throw 'Jolt 해시 불일치' }
    Expand-Archive -LiteralPath $archive -DestinationPath $deps -Force
}
```

`--content` 및 `--live`에는 `play.json`이 바로 아래에 있는 폴더를 지정합니다. 저장소 루트의 `content/`는 추출한 실행 데이터와 다릅니다. 앱 실행에는 전체 데이터를 사용합니다. 전용 호스트 배포용으로 줄일 때는 `play.json`과 `data/*.jgm` 34개를 원래 상대 경로로 둡니다. 파일명의 `#`와 대소문자도 유지합니다.

### 2.2 두 실행 파일과 접속 시험 빌드

아래 블록은 이어서 같은 PowerShell에서 실행합니다. 기준 시험은 앱 코드를 사용하는 `RoomServerTest`를 포함하므로 클라이언트 빌드를 켭니다. IXWebSocket 13.0.0 등은 최초 구성 시 내려받습니다.

```powershell
$build = 'build/vs2022-x64-jolt'
cmake --preset vs2022-x64 -B $build `
    -DJELLYGAME_USE_JOLT=ON -DJELLYGAME_BUILD_SERVER=ON -DJELLYGAME_BUILD_CLIENT=ON `
    -DBUILD_TESTING=ON -DJELLYGAME_REQUIRE_REPLAY=ON -DUSE_TLS=OFF `
    "-DSTAGE7_DEPENDENCIES=$deps" "-DJELLYGAME_STAGE9_CONTENT=$content"
if ($LASTEXITCODE) { throw 'CMake 구성 실패' }
cmake --build $build --config Release --parallel
if ($LASTEXITCODE) { throw '빌드 실패' }
$cases = '^(RoomRules|MatchRunner|RoomServer|ConnectionRouter|HeadlessReplay|HeadlessProcess|HeadlessIpc)$'
ctest --test-dir $build -C Release -N -R $cases
ctest --test-dir $build -C Release -R $cases --output-on-failure
if ($LASTEXITCODE) { throw '기준 시험 실패' }
```

목록에 **7개**가 모두 있는지 확인합니다. `HeadlessProcess`와 `HeadlessIpc`가 빠지면 Python 탐색을, `RoomServer`가 빠지면 클라이언트·서버 옵션, 콘텐츠와 `USE_TLS`를 확인합니다. 위 설정은 로컬 시험용입니다. 서버만 빌드할 때는 별도 빌드 폴더에서 `JELLYGAME_BUILD_CLIENT=OFF`로 구성하고 `--target JellyGameServer JellyGameHeadless`를 지정합니다.

### 2.3 수정 전 동작을 기록

```powershell
$headless = "$build/hosts/headless/Release/JellyGameHeadless.exe"
$server = "$build/hosts/server/Release/JellyGameServer.exe"
& $headless --replay $content .\tests\fixtures\core\headless-replay.json
if ($LASTEXITCODE) { throw '재생 실패' }
& $server --host 127.0.0.1 --port 5000 --content $content --match-seconds 10
```

다른 터미널에서 `Invoke-RestMethod http://127.0.0.1:5000/api/modes`와 `Invoke-RestMethod http://127.0.0.1:5000/api/rooms`를 확인합니다. 기존 5000 포트가 사용 중이면 서버와 클라이언트 주소를 함께 변경합니다. `--match-seconds`는 시험용입니다.

- 재생의 마지막 줄은 `match_result`, 틱 50, `timeout`, `winnerId="p1"`입니다. 1초 제한을 둔 정상 결과입니다.
- 현재 서버에는 `classic`과 `server-1`이 보입니다. 같은 저장소에서 빌드한 앱 두 개로 `ONLINE → 127.0.0.1:5000 → ROOMS → JOIN → READY`, 클래식 투표, 결과, 재경기를 확인합니다. 현재 방식에서는 자식 프로세스가 생기지 않습니다.
- `127.0.0.1`은 같은 PC 시험용입니다. LAN 시험에는 서버의 LAN 주소로 수신 설정과 접속 주소를 맞춥니다. 서버는 웹 파일을 제공하지 않으므로 브라우저에서 서버 루트가 404여도 API와 소켓을 별도로 확인합니다.

## 3. 첫 변경 — 경기 실행 방식 분리

여기서부터는 구현 제안입니다. 먼저 `tests/RoomServerTest.cpp`의 두 참가자 완주·재경기 시험을 그대로 통과시키며 구조를 바꿉니다. 이 단계에서 방 수와 모드를 동시에 늘리지 않습니다.

| 변경할 위치 | 서버 담당자의 작업 |
| --- | --- |
| `src/ServerRoom.h`의 `Match` | `runner` 한 개에 고정된 구조를 바꿉니다. 경기 ID·세대·모드·고정 명단·선택한 방식·지정 호스트 ID와 소켓·게스트별 경로·종료 처리 상태를 보관합니다. |
| `src/ServerRoom.cpp`의 `PrepareMatch` | `MakeConfig`에서 만든 설정과 명단을 한 번 고정합니다. 판정 방식을 결정하고 해당 실행 객체만 만듭니다. 배정 실패 시 `rules.CancelMatch`로 복귀합니다. |
| `ReceiveForMatch` | 현재 소켓의 방·참가자·경기·세대·경로와 메시지 종류를 확인한 뒤 입력·준비·앱 및 웹 호스트 출력을 분기합니다. |
| `Apply`의 `MatchScheduled`, `PlayerLeft`, `MatchCancelled` | 기존 `runner->Start`, `RemovePlayer` 고정 호출을 방식별 처리로 교체합니다. 시작은 한 번만 예약하고 종료 시점부터 새 입력을 막습니다. |
| `Update`, `BroadcastWorld`, `ReleaseMatch` | 로딩·출력·실패를 방 스레드에서 소비합니다. 수신자별 경로를 적용하고 결과 확인 후 자원을 회수합니다. 이전 세대의 늦은 콜백은 폐기합니다. |
| `src/ServerTarget.cmake`, `CMakeLists.txt` | 새 부모 프로세스 관리 코드와 중계 코드를 `JellyGameServerCore`에 추가합니다. 시험 대상을 CTest에 등록합니다. 서버만 빌드·배포해도 필요한 자식 실행 파일이 포함되는지 확인합니다. |

`Match`가 `AppHost`, `WebWasmHost`, `DedicatedHost` 중 하나만 소유하게 합니다. 앱과 웹은 연결 ID, 권한, 입력·상태 전달 및 결과 처리 코드를 공유합니다. 웹에는 직접 연결이나 자식 관리가 없습니다. 전용 호스트만 `Start`·`Submit`·`Poll`에 대응하는 부모 IPC를 가집니다. 시험용 내부 판정에서는 기존 `MatchRunner` 호출을 유지합니다. `RemovePlayer`는 경로별 지원 여부를 확인합니다.

- `RoomServer::State::Run`의 방 처리 스레드만 방 상태를 변경합니다. 자식 파이프 읽기, 프로세스 대기, 스레드 합류를 이 스레드나 공유 잠금 안에서 수행하지 않습니다. 작업 스레드는 식별자가 붙은 결과를 큐에 넣고 `callbacks.wake`로 깨웁니다.
- `ServerRoom::Update`의 기존 `if (!match || !match->runner)`는 중계 전용 방의 틱 감시까지 건너뜁니다. 경기 존재 여부를 먼저 검사하고 `runner->Poll()`만 내부 판정 분기로 옮깁니다. `Apply(MatchScheduled)`의 무조건적인 `runner->Start` 호출도 함께 분리해야 합니다.
- `RoomRules::ReviewLoading`은 `serverLoaded`와 모든 참가자의 `loaded`를 기다립니다. 전용 자식의 `host_ready` 또는 지정 앱·웹의 검증된 `world_ready`를 `ServerLoaded`에 연결합니다. 명단에 포함된 앱·웹 호스트 본인의 `PlayerLoaded`도 별도로 처리합니다.
- 기존 비교 시험에서만 내부 판정을 명시적으로 선택합니다. 실서비스에서는 실행 실패 시 원래 경기 세대에서 다른 판정자를 자동 실행하지 않습니다.

**완료 기준**　기존 두 앱 재경기 시험 통과, 경기당 실행 객체 한 개, 중복 준비·시작 이벤트에도 시작 한 번, 취소와 서버 종료가 겹쳐도 회수 한 번. 기존 비교 시험과 새 분산 방식의 결과는 구분해 보고합니다.

## 4. 입장과 판정자 선정

### 4.1 입장 시점에 보관할 값

`RoomServer::State::Join`은 현재 `hostProtocol`과 `mapVersion`을 검사합니다. 웹의 기존 요청처럼 필수 키가 빠지면 `at()` 예외가 기록되고 클라이언트는 명시적인 거절을 받지 못할 수 있습니다. 필수 필드와 타입을 먼저 검사해 `error.code`를 보내고 거절합니다. 기존 `unsupported_client`, `invalid_nickname`, `room_not_found`, `room_full`, `match_in_progress`를 활용합니다.

- 연결에서 승인한 `playerId`와 방 소속을 서버가 관리합니다. `Client` 또는 방의 참가자 정보에 클라이언트 종류, 프로토콜, 맵 버전, `canHost` 선언과 서버가 확인한 호스트 자격을 보관합니다. 재입장·연결 종료 시 폐기합니다.
- 현재 앱은 `clientType="game"`, `hostProtocol=1`, `mapVersion="stage9"`, `canHost=true`를 전송합니다. 통합 웹은 버전 정보와 `canHost=false`를 추가해야 합니다. 채팅 전용 연결은 플레이어 명단에서 제외합니다.
- `platform`은 `web`, `windows`, `android` 중 하나로 구분할 것을 제안합니다. 동일한 웹 접속이라도 WASM 호스트 가능 여부를 별도로 저장합니다. 후보가 되더라도 실제 배정까지 판정을 허용하지 않습니다. 정체가 확인되지 않은 접속을 웹 전용 명단에 포함하지 않습니다.

아래 두 줄은 각각 기존 앱과 확장 규격의 웹 게스트 요청입니다. 시험 서버에서 기존 앱은 사전 확인한 빌드로 구분합니다. 새 웹의 호스트 후보 요청은 5절에 있습니다.

```jsonl
{"type":"join","room":"server-1","nickname":"Blue","clientType":"game","hostProtocol":1,"mapVersion":"stage9","canHost":true}
{"type":"join","room":"server-1","nickname":"Red","clientType":"game","platform":"web","hostProtocol":1,"mapVersion":"stage9","canHost":false,"canHostWasm":false}
```

현재 서버에서 사용하는 최상위 메시지 형태를 유지합니다. `welcome.playerId`를 기준으로 내 캐릭터를 찾습니다. `ping.clientTimeMs`를 `pong`에 그대로 돌려주고 `serverTimeMs`를 포함합니다. 기본 입장 대기와 무응답 제한은 각각 5초와 10초입니다.

```jsonl
{"type":"welcome","room":"server-1","playerId":"p1","phase":"waiting","readyPlayerIds":[],"requiredReady":2,"playerCount":2,"serverTimeMs":1000}
{"type":"ready_vote","ready":true}
{"type":"vote_mode","modeId":"classic"}
```

첫 줄은 서버 응답 예시입니다. 나머지는 대기실과 투표 단계에서 각각 보내는 요청입니다. `ready_update.readyPlayerIds`, `vote_update.votes`, `phase_update.selectedModeId`를 UI에 전달합니다. 현재 방 규칙은 준비 과반수 충족 후 5초, 투표 10초 또는 전원 투표 후 1.5초, 전원 로딩 완료 후 카운트다운 3.4초, 결과 표시 5초입니다. 별도 룰렛 연출을 추가한다면 웹과 시간표를 합의하고 서버의 모드 추첨은 한 번만 실행합니다.

### 4.2 명단을 고정할 때 판정자 결정

1. `RoomRules::PrepareMatch`가 모드·시드·명단·세대를 결정하고 `MatchPrepared`를 내보냅니다. `ServerRoom::PrepareMatch`에서 같은 명단과 접속 정보를 대조합니다.
2. 앱이 있으면 자격 있는 앱을 선택합니다. 자격이 없으면 대기 사유를 보내고 준비를 초기화합니다. 웹 후보로 대체하지 않습니다. 웹만 있는 경우에는 이 경기의 `webOnlyHostPolicy`를 고정합니다. 정책은 서버 구성으로 읽고 브라우저가 제출한 값은 사용하지 않습니다.
3. 웹 후보는 활성 탭, 지원 ABI와 콘텐츠 버전, 로딩 및 고정 틱 시험, 연결 안정성과 업로드 여유를 확인해 선정합니다. 첫 입장자나 기존 JS 방장에게 자동으로 맡기지 않습니다. 후보 정보가 부족하면 미지원으로 처리하고 운영 정책에 따라 대기 또는 전용 호스트로 결정합니다.
4. 경기 제어와 데이터에 `matchId`와 `hostGeneration`을 붙입니다. 서버는 소켓의 방 정보까지 대조합니다. `matchId`는 `config.matchId`, `rulesVersion`은 `mode + "-1"`과 일치해야 합니다. `routeVersion`은 게스트별로 별도 관리합니다. 카운터는 웹에서도 정확한 0~9,007,199,254,740,991 범위 정수를 사용합니다.
5. 웹 호스트를 아직 배정하지 않았고 자격을 갖춘 후보도 없으면 1절 정책에 따라 바로 전용 호스트를 선택하거나 시작을 보류합니다. `browser_only`에서는 자식과 내부 판정으로 넘어가는 분기를 모두 차단합니다.

**배정 통지 이후의 준비 실패**　`9d95dee`에서 `RoomRules::CancelMatch`는 `MatchCancelled`를 발행한 다음 `ReturnToWaiting`에서 명단의 준비·로딩·투표와 현재 경기 정보를 지웁니다. 취소 후 같은 `Match`에 다른 호스트를 넣을 수 없습니다.

- 첫 구현은 45초 로딩 기한 내에 실패를 알리고 `match_aborted` → `waiting` 순으로 복귀합니다. 다음 준비·투표가 끝나면 `RoomRules::PrepareMatch`가 새 ID와 세대를 발급합니다. 실패한 후보의 자격은 다시 확인하기 전까지 해제합니다. 게스트 로딩 실패와 호스트 실패는 별도로 기록합니다.
- 투표를 유지한 자동 재시도를 추가하려면 `RoomRules`에 시작 전 전용 전이를 구현합니다. 기존 권한과 자원을 회수하고 명단·모드·시드는 유지하되 새 ID와 세대로 모든 경로와 준비를 다시 확인합니다. 최초 로딩 기한, 시도 횟수와 자식 수를 제한합니다. `match_start` 통지 뒤에는 이 전이를 금지합니다.

## 5. 웹 WASM 호스트부터 연결하고 앱 호스트로 확장

### 5.1 서버가 웹 호스트를 다루는 순서

1. `PrepareMatch`가 `web_wasm`을 선택한 시점에 `runner`와 자식 핸들이 모두 비어 있는지 검사합니다. 기존 `serverId` 상수 대신 배정된 참가자 ID와 소켓을 저장합니다. `host_endpoint`, `direct_ready`, IPC `host_ready`는 이 경로에서 기다리지 않습니다.
2. `host_assigned`를 전원에게 보내고 게스트마다 `Relay` 경로를 양쪽에 알립니다. 명단과 준비 상태는 서버가 관리합니다. 워커 로드 실패를 `world_failed`로 수신하면 시작 전 실패로 처리합니다.
3. 모든 경로와 준비를 확인한 후 `MatchScheduled`에서 동일한 미래의 `startAtMs`를 보냅니다. `runner->Start` 호출은 내부 비교 경로에만 남깁니다. `ReceiveForMatch`에서 `runner`가 없어도 배정된 웹과 중계 게스트의 메시지를 처리하도록 변경합니다.
4. `Update`에서 활성 호스트 소켓과 마지막으로 완성된 전체 상태의 틱 진행을 감시합니다. `ping`만 있고 틱이 멈춘 경우도 감지합니다. `app_background`, 연결 종료, 워커 오류 또는 정지 시 `match_aborted`로 취소하고 해당 경기의 기존 권한을 철회합니다. 종료 통지가 중복돼도 한 번만 회수합니다.

### 웹 두 명의 공통 송수신 예시

이 예시는 서버와 웹 참가자 모두 변경분과 압축 버전 1을 지원하는 경우입니다. 압축을 지원하지 않으면 `worldCompressionVersion`을 빼고, 변경분을 지원하지 않으면 두 필드를 모두 뺍니다. 서버가 방 전체에 확정한 값만 적용합니다.

아래 순서는 확장안의 `/ws/jelly` 최상위 JSON 예시입니다. 첫 줄은 p1 후보의 입장, 둘째 줄은 서버가 전원에게 보낸 배정, 셋째 줄은 p2와 p1 양쪽에 보낸 경로 확정입니다. 다음은 각자 보낸 준비 응답의 예, 서버의 시작 승인, p2의 입력, 서버가 p1에게 중계한 입력입니다. 실제로는 `welcome.playerId`를 받은 다음 준비·투표를 거치며 각 메시지를 해당 단계에만 보냅니다.

```jsonl
{"type":"join","room":"server-1","nickname":"Blue","clientType":"game","platform":"web","hostProtocol":1,"mapVersion":"stage9","canHost":false,"canHostWasm":true,"wasmApiVersion":1,"worldDeltaVersion":1,"worldCompressionVersion":1}
{"type":"host_assigned","room":"server-1","roomId":"server-1","matchId":"server-1-17","hostGeneration":17,"hostKind":"web_wasm","hostId":"p1","worldDeltaVersion":1,"worldCompressionVersion":1,"players":[{"id":"p1","name":"Blue"},{"id":"p2","name":"Red"}],"config":{"version":1,"type":"match_config","matchId":"server-1-17","mapVersion":"stage9","rulesVersion":"classic-1","mode":"classic","seed":47,"targetType":0,"targetLevel":4,"limitSeconds":150,"fixedSeconds":0.019999992102384567}}
{"type":"route_commit","matchId":"server-1-17","hostGeneration":17,"playerId":"p2","route":"Relay","routeVersion":1}
{"type":"world_ready","matchId":"server-1-17","hostGeneration":17,"mapVersion":"stage9","rulesVersion":"classic-1","assetsReady":true,"routesReady":true}
{"type":"match_start","version":1,"matchId":"server-1-17","hostGeneration":17,"serverTimeMs":10000,"startAtMs":13400}
{"version":1,"type":"player_input","matchId":"server-1-17","hostGeneration":17,"routeVersion":1,"sequence":1,"moveX":1,"moveY":0,"jumpPressed":true,"jumpId":1}
{"version":1,"type":"player_input","matchId":"server-1-17","hostGeneration":17,"routeVersion":1,"senderId":"p2","sequence":1,"moveX":1,"moveY":0,"jumpPressed":true,"jumpId":1}
```

- `canHost`는 앱 호스트 자격 선언입니다. 웹은 항상 `false`입니다. 웹이 워커 실행 후보일 때만 `canHostWasm=true`와 지원하는 `wasmApiVersion`을 보냅니다. 미지원 웹은 `canHostWasm=false`로 게스트로 참여할 수 있습니다. 같은 ABI v1에도 기능 차이가 있습니다. 동봉한 9-5 워커는 `core.supportsHostControls`와 `core.supportsSplitRead`가 모두 참일 때 실행합니다. 이 검사는 웹에서 수행하며 입장 메시지의 필드와 버전은 유지합니다. 서버는 플랫폼·빌드·맵·규칙과 자격을 확인합니다. 과거 앱의 플랫폼 필드 누락은 확인된 앱 빌드의 호환 경로에서만 처리합니다.
- p2는 자기 경로 하나, p1은 모든 게스트의 경로와 WASM 월드 초기화를 확인합니다. p1 자신에 대한 `route_commit`은 없습니다. 호스트의 `world_ready`도 참가자 한 명의 준비로 셉니다. `host_ready`는 전용 자식 IPC에만 사용합니다.
- p1은 자기 입력을 워커에 한 번만 넣습니다. p2의 `senderId`는 서버가 소켓 소유자로 결정합니다. p1은 상태·이벤트 공통 본문에 `hostGeneration`을 붙여 한 번만 올립니다. 서버가 수신자별 `routeVersion`을 붙여 게스트에게만 보냅니다. p1 화면은 워커 출력을 사용합니다.
- 마지막 `world_snapshot.result`와 별도로 지정 호스트가 최상위 `match_result`를 제출합니다. 서버는 현재 권한, 명단·세대·틱·순위를 확인해 경기당 한 번 확정하고 호스트 포함 전원에게 공지합니다. 판정자가 아닌 연결에서 보낸 결과는 거절합니다.

### 5.2 앱이 참여한 경우

첫 혼합 시험은 웹 p1이 먼저 접속하고 앱 p2가 나중에 들어오는 순서로 합니다. `src/OnlineMatch.cpp`는 `hostId == localId`이면 `HostSession`을, 다른 참가자는 `GuestSession`을 시작합니다. 앱이 호스트일 때는 `hostId`가 실제 참가자 명단에 있어야 합니다. `hostKind`만 보내면 앱이 배정을 읽지 못합니다.

1. `host_assigned`를 전원에게 전송합니다. 앱 호스트 방에서 `MatchRunner`와 `JellyGameHeadless`를 모두 생성하지 않습니다. 앱이 자신의 입력을 로컬 세션에 적용하므로 서버는 호스트 자신을 위한 게스트 경로를 만들지 않습니다.
2. 지정 앱의 `host_endpoint`를 받습니다. `available=false`여도 중계는 가능합니다. **게스트 p1의 같은 `route_commit`을 p1과 호스트 p2 양쪽에 보냅니다.** 호스트는 게스트별 경로를 모두 확인한 뒤 `world_ready`를 보냅니다. 게스트에게만 전송하면 로딩이 멈춥니다.
3. 각 참가자의 `world_ready`와 실제 경로를 검사합니다. 지정 앱의 준비 확인으로 판정자 준비 조건도 충족시킵니다. 앱 경로에서는 자식의 `host_ready`를 기다리지 않습니다.
4. 서버가 전원에게 같은 `match_start`를 발행합니다. 지정 앱의 월드 출력만 중계합니다. 앱 호스트가 보내는 최상위 `match_result`는 서버 연결을 통해 한 번 확정하고 직접 연결 참가자에게도 공지합니다.

다음 예시의 첫 줄은 전원, 두 번째 줄은 p1과 p2 양쪽, 마지막 줄은 p1의 입력을 서버에서 p2로 중계할 때 보냅니다. 마지막 줄은 준비와 경기 시작이 끝난 뒤의 예시입니다.

```jsonl
{"type":"host_assigned","room":"server-1","roomId":"server-1","matchId":"server-1-2","hostGeneration":2,"hostId":"p2","hostKind":"app","players":[{"id":"p1","name":"Web"},{"id":"p2","name":"Android"}],"config":{"version":1,"type":"match_config","matchId":"server-1-2","mapVersion":"stage9","rulesVersion":"classic-1","mode":"classic","seed":47,"targetType":0,"targetLevel":4,"limitSeconds":150,"fixedSeconds":0.019999992102384567}}
{"type":"route_commit","matchId":"server-1-2","hostGeneration":2,"playerId":"p1","route":"Relay","routeVersion":1}
{"type":"player_input","version":1,"matchId":"server-1-2","hostGeneration":2,"routeVersion":1,"senderId":"p1","sequence":1,"moveX":0,"moveY":-1,"jumpPressed":false,"jumpId":0}
```

### 5.3 메시지별 허용 주체와 검증

| 메시지 | 수용 조건과 서버 처리 |
| --- | --- |
| `player_input` | 현재 경기의 중계 게스트가 시작 시각 이후에 보낸 입력만 전달합니다. 연결 소유자의 실제 ID를 사용합니다. 앱·웹 호스트에게는 해당 게스트의 `routeVersion`도 전달합니다. |
| `world_snapshot`, `snapshot_chunk`, `game_event` | 앱·웹 호스트라면 지정된 소켓에서만, 전용 호스트라면 그 자식의 stdout에서만 받습니다. 클라이언트가 주장하는 발신자 ID로 권한을 부여하지 않습니다. |
| `match_result` | 지정 앱·웹의 방 소켓 또는 현재 자식의 출력에서만 받습니다. `world_snapshot.result`와 별도 처리합니다. `routeVersion`을 필수로 두지 않습니다. |
| `world_delta` | 서버와 모든 참가자가 `worldDeltaVersion: 1`을 지원하고 `host_assigned`로 확정한 `web_wasm` 방에서만 허용합니다. 지정 호스트와 세대를 검증하고 `baseTick`이 직전 전송 틱과 같을 때만 경로 버전을 붙여 전달합니다. 불일치 시 전체 상태를 요청합니다. |
| `world_compressed` | `web_wasm`에서 변경분과 압축 버전 1을 모두 확정한 경우만 허용합니다. 지정 호스트의 외부 JSON을 검사해 게스트별 경로를 붙여 중계합니다. 내부 데이터는 명령으로 처리하지 않습니다. |
| `snapshot_request` | 변경분 사용 중에는 이전 전체 상태만 재전송하면 기준 틱이 맞지 않습니다. 지정 웹 호스트에게 다음 상태를 전체로 보내도록 요청합니다. 다른 방식은 경기 중 지정 앱·웹에 요청하거나 최신 완전한 상태를 전달합니다. 종료 직후에는 캐시한 결과를 재전송합니다. 자식 IPC로 그대로 보내면 알 수 없는 제어 명령이 됩니다. |
| `route_request`, `route_query` | 해당 게스트 또는 그 게스트의 호스트가 요청할 수 있습니다. 같은 경기·세대와 대상 `playerId`를 대조합니다. 질의에는 현재 경로를 다시 보냅니다. |
| `app_background`, 연결 종료 | 지정 앱·웹이 이탈하면 경기 무효 처리합니다. 같은 연결의 후속 종료 통지가 와도 취소와 회수를 반복하지 않습니다. |

입력 주기는 약 20ms입니다. `sequence`는 플레이어별 1부터 증가하고 이동축은 각각 −1~1입니다. `jumpId`는 0에서 시작해 새 점프를 누를 때만 올립니다. `jumpPressed=true`이면 양수여야 합니다. 기존 `JellyCore::ReadInput`과 코어의 중복 검사를 활용합니다. 오래 밀린 이동을 한꺼번에 재생하지 않습니다. 기존 네이티브 판정은 300ms 동안 새 입력이 없으면 이동을 멈춥니다. 9-4부터 웹 호스트의 `createHost()`는 수락한 입력만 300ms 만료 시각을 갱신합니다. 서버에서도 대기 시간이 300ms 이상인 입력은 폐기합니다. 정상 시험에서는 상태의 `lastSequence`와 `lastJumpId`로 반영 여부를 확인합니다.

**9-7 선택 압축**　`join`에서 `worldDeltaVersion`과 `worldCompressionVersion`을 별도로 수집합니다. 서버와 모든 참가자가 둘 다 1을 지원할 때만 `host_assigned`에 두 필드를 함께 넣습니다. 압축 미지원 시 변경분만 유지할 수 있습니다. 변경분 미지원 시 두 필드 모두 생략합니다.

- `WorldCompression.mjs`의 `validCompressedHeader`를 참고합니다. 외부 버전 1, 경기·세대, 증가하는 양수 틱, 원문 길이 `rawBytes` 1,024–65,408바이트, 원문보다 작은 수신 본문, 비어 있지 않은 Base64 문자열 `data`를 확인합니다. 송신자가 붙인 `routeVersion`은 거절합니다.
- `stateType=world_delta`는 같은 50틱 구간의 직전 상태 틱인 `baseTick`을 검사합니다. `world_snapshot`은 50의 배수 틱으로 제한하고 `baseTick`을 허용하지 않습니다. 첫 상태, 재요청 응답, 최종 상태와 `match_result`는 비압축입니다. 변경분의 기준 틱이 어긋나거나 게스트가 복원에 실패하면 요청을 합쳐 지정 호스트에게 보냅니다.
- 서버에서 zlib 복원 없이 중계합니다. 게스트별 외부 `routeVersion` 추가 후 메시지 한도를 다시 검사합니다. 수신한 실제 바이트와 호스트가 선언한 `rawBytes`를 분리해 기록합니다. 압축 중지 시 다음 배정에서 `worldCompressionVersion`을 생략합니다.

### 5.4 중계 출력과 큰 상태

- 웹 워커의 출력도 앱의 `OnlineMatch::Broadcast`와 같은 형태로 보냅니다. 앱은 중계 대상이 있으면 `routeVersion`이 없는 공통 본문을 서버에 한 번 보냅니다. 서버가 각 `Relay` 게스트의 현재 버전을 붙여 전달합니다. 호스트 자신과 `Direct` 대상에는 같은 상태를 다시 보내지 않습니다.
- 전용 호스트의 완전한 메시지는 `StageFive::PackState`를 사용합니다. 현재 `ServerRoom::BroadcastWorld`의 전역 버전 1을 게스트별 버전으로 교체합니다. 전송 대기 중 경로·세대가 바뀌면 해당 수신자에게 이전 묶음을 보내지 않습니다.
- 웹소켓은 한 메시지 65,536바이트입니다. `PackState`는 128바이트를 비워 두고 큰 상태를 UTF-8 문자 경계에서 최대 28,000바이트씩, 최대 96개로 나눕니다. `snapshot_chunk`에는 `matchId`, `hostGeneration`, `tick`, 0부터 세는 `index`, `count`, 문자열 `data`가 있습니다. 최종 수신자에게 `routeVersion`을 붙입니다.
- 앱·웹이 이미 분할한 상태는 같은 호스트·경기·세대·틱의 조각을 모아 `SnapshotAssembler`로 확인한 뒤 수신자별로 다시 포장하는 방식이 단순합니다. 조각 자체를 다시 분할하지 않습니다. 미완성 묶음과 이전 경로의 조각을 폐기합니다. 최종 직렬화 크기도 확인합니다.
- `ClientConnection::Send`에서 일반 상태만 최신 상태로 대체할 수 있게 합니다. 분할 상태는 한 묶음으로 취급합니다. 이벤트·결과·마지막 상태를 일반 상태처럼 버리지 않습니다. 전송 큐 초과로 연결이 끊기면 퇴장 절차를 거칩니다.

**완료 기준**　웹 전용 `browser_only` 방에서 두 명 중 지정 웹 한 명만 워커를 실행합니다. 혼합 방에서는 웹이 먼저 입장해도 지정 앱만 판정합니다. 웹 입력이 해당 사용자에게 반영되고 양쪽의 마지막 틱과 순위가 같습니다. 다른 게스트가 보낸 상태·결과와 이전 경기 메시지는 무시됩니다.

## 6. 전용 호스트를 선택한 웹 경기 — 자식 프로세스와 IPC 연결

### 6.1 부모 프로세스 구현

`hosts/headless/HeadlessMain.cpp`, `LiveMatch.cpp`, `ControlPipe.cpp`는 자식 쪽 구현입니다. 부모 쪽 예시는 `tests/HeadlessProcessTest.py`, `tests/HeadlessIpcTest.py`에서 읽습니다. 새 C++ 부모 객체가 한 경기의 자식 핸들·표준 입출력·오류 출력·작업 스레드·종료 상태를 소유하게 합니다.

- 실행 파일 경로와 콘텐츠 폴더는 서버 설정에서 읽고 시작 시 확인합니다. 실행 인자는 `--live`와 콘텐츠 폴더 두 개입니다. 운영체제의 프로세스 API로 표준 스트림을 연결합니다. Windows는 `CreateProcessW`와 상속 범위를 제한한 파이프, Linux는 `posix_spawn`과 파이프를 사용할 수 있습니다. 부모와 자식이 쓰지 않는 핸들은 닫습니다.
- `stdin`은 명령 전송, `stdout`은 응답 프레임, `stderr`는 로그입니다. stdout과 stderr를 동시에 계속 읽습니다. 명령 쓰기는 한 곳에서 직렬화하고, 조각난 읽기·쓰기와 한 번에 여러 프레임을 읽는 경우를 처리합니다.
- 프레임은 **4바이트 부호 없는 빅엔디언 본문 길이 + UTF-8 JSON 본문**입니다. 본문 길이에 헤더는 포함되지 않습니다. 부모 → 자식은 1~65,536바이트, 자식 → 부모는 1~1,048,576바이트입니다. 길이를 확인한 다음 정확히 그 바이트 수만큼 읽습니다. JSONL 예제의 개행은 IPC에 쓰지 않습니다.
- `ControlPipe`는 출력 정체와 종료 시 쓰기에 2초 제한을 둡니다. 부모는 대기실·네트워크 송신이 막혀도 자식의 출력을 비울 수 있어야 합니다. `--replay`는 파일 재생용으로 표준 출력에 줄 단위 JSON을 씁니다.

### 6.2 한 경기의 순서

| 순서 | 보내는 쪽 → 받는 쪽 | 서버 처리 |
| --- | --- | --- |
| 1 | 서버 → 자식 `match_init` | 전용 경로 확정 후 자식 한 개 실행. 설정과 `participants` 전달. 자식은 실행 후 30초 안에 초기화를 기다림 |
| 2 | 자식 → 서버 `host_ready` | 경기·세대·버전을 확인하고 `ServerLoaded` 반영. 중복 응답은 한 번만 처리. `host_failed` 또는 조기 종료 시 취소 |
| 3 | 서버 → 각 웹 `host_assigned`, `route_commit` | `players`에 실제 사용자만 넣고 본인의 `Relay` 경로를 개별 통지 |
| 4 | 각 웹 → 서버 `world_ready` | 해당 연결의 맵·규칙 버전, `assetsReady=true`, `routesReady=true`, 실제 경로 확정을 확인한 뒤 `PlayerLoaded` 처리. `world_failed`는 취소 |
| 5 | 서버 → 자식과 웹 `match_start` | `MatchScheduled`에서 동일한 시작 시각을 한 번만 통지. 클라이언트에 먼저 시작시키지 않음 |
| 6 | 웹 → 서버 → 자식 `player_input` | 소켓 소유자와 경로 확인 후 `senderId`를 서버가 부여. IPC 입력에서 `routeVersion` 제거 |
| 7 | 자식 → 서버 → 웹 | `world_snapshot`, `game_event`를 수신자별로 전달. `match_result`는 8절의 종료 검증 후 확정 |

**두 개의 로딩 제한을 함께 적용합니다.** 방은 `loading` 진입 후 45초를 기다리지만 자식은 `host_ready`를 보낸 뒤 30초 안에 `match_start`를 받아야 합니다. 시작 승인 마감은 방 마감과 자식 마감 중 빠른 쪽보다 여유 있게 잡습니다. 예를 들어 `host_ready` 수신 후 28초까지 준비가 끝나지 않으면 취소합니다. 28초는 권장 시험값입니다. 3.4초 카운트다운을 기다렸다가 시작 명령을 보내면 늦습니다. 전원 준비 즉시 미래의 `startAtMs`를 보냅니다. 시간 제한은 서버의 단조 시계로 추적하고 통지에는 같은 기준의 `serverTimeMs`와 `startAtMs`를 사용합니다.

### 6.3 같은 경기의 예시 메시지

아래는 웹 두 명의 1초 시험 경기입니다. 실제 설정에서는 `MakeConfig`와 `play.json`의 `fixedSeconds`를 사용합니다. 예시 ID·시각·제한 시간을 운영값으로 고정하지 않습니다.

**서버 → 자식, 초기화**

```json
{"type":"match_init","version":1,"matchId":"dedicated-1","hostGeneration":4,"config":{"version":1,"type":"match_config","matchId":"dedicated-1","mapVersion":"stage9","rulesVersion":"classic-1","mode":"classic","seed":47,"targetType":0,"targetLevel":4,"limitSeconds":1,"fixedSeconds":0.019999992102384567},"participants":[{"id":"p1","name":"Blue"},{"id":"p2","name":"Red"}]}
```

**서버 → 웹 p1, 자식 준비 확인 후**　`hostId="server"`는 현재 서버와 일치시킵니다. `hostKind="dedicated"`는 웹 가이드와 맞추기 위한 확장 제안입니다. p2에는 같은 배정과 p2의 경로를 보냅니다.

```jsonl
{"type":"host_assigned","room":"server-1","roomId":"server-1","matchId":"dedicated-1","hostGeneration":4,"hostId":"server","hostKind":"dedicated","players":[{"id":"p1","name":"Blue"},{"id":"p2","name":"Red"}],"config":{"version":1,"type":"match_config","matchId":"dedicated-1","mapVersion":"stage9","rulesVersion":"classic-1","mode":"classic","seed":47,"targetType":0,"targetLevel":4,"limitSeconds":1,"fixedSeconds":0.019999992102384567}}
{"type":"route_commit","matchId":"dedicated-1","hostGeneration":4,"playerId":"p1","route":"Relay","routeVersion":1}
```

**순서대로 웹의 준비 응답, 서버의 시작 승인, 웹 입력, 서버가 변환한 자식용 입력**　준비 응답은 부모가 처리합니다. 같은 시작 승인을 자식에는 IPC 프레임으로, 웹에는 텍스트 메시지로 보냅니다.

```jsonl
{"type":"world_ready","matchId":"dedicated-1","hostGeneration":4,"mapVersion":"stage9","rulesVersion":"classic-1","assetsReady":true,"routesReady":true}
{"type":"match_start","version":1,"matchId":"dedicated-1","hostGeneration":4,"serverTimeMs":5000,"startAtMs":5250}
{"type":"player_input","version":1,"matchId":"dedicated-1","hostGeneration":4,"routeVersion":1,"sequence":1,"moveX":1,"moveY":0,"jumpPressed":true,"jumpId":1}
{"type":"player_input","version":1,"matchId":"dedicated-1","hostGeneration":4,"senderId":"p1","sequence":1,"moveX":1,"moveY":0,"jumpPressed":true,"jumpId":1}
```

**완료 기준**　웹 두 명으로 한 판과 재경기를 수행합니다. 매 경기 자식 PID가 하나이고 이전 PID가 회수됩니다. 양쪽의 마지막 틱과 순위가 자식 결과와 같습니다. 시험 중 자식을 종료하면 해당 경기만 무효 처리되고 웹이 JS 판정을 시작하지 않습니다.

## 7. 앱끼리 LAN 직접 연결과 중계 전환

전원 중계 시험이 통과한 뒤 추가합니다. 웹은 이 절의 직접 연결 대상에서 제외합니다. 서버는 방·경기·세대·게스트 ID별로 경로, 버전, 접속 양측의 준비 여부, 참가권 만료 시각을 보관합니다.

1. 지정 앱이 보내는 `host_endpoint.available`과 `address`를 확인합니다. 주소가 없거나 같은 LAN에서 연결할 수 없는 참가자는 `Relay`로 확정합니다.
2. 같은 LAN의 앱 게스트마다 수명이 짧은 일회용 참가권을 발급합니다. 호스트에 `direct_ticket`, 게스트에 `direct_offer`를 보냅니다. 두 메시지에 같은 `matchId`, `hostGeneration`, `playerId`, `ticket`, `serverTimeMs`, `expiresAtMs`를 넣고 게스트 메시지에는 `address`도 넣습니다.
3. 앱끼리 `/jelly-direct`에서 `direct_hello`와 `direct_ack`를 교환합니다. 서버는 양쪽 소켓에서 같은 게스트에 대한 `direct_ready`를 받은 뒤에만 양쪽에 `route_commit`을 보냅니다. 확정 전 버전은 0, 첫 확정은 양수입니다.
4. `route_request`가 오면 원인과 버전을 확인하고 해당 게스트만 `Relay`로 전환합니다. 양쪽 요청이 겹쳐도 한 번만 버전을 올립니다. 이미 중계가 확정됐으면 현재 확정값을 다시 보냅니다. 뒤늦게 도착한 직접 연결 성공은 무시합니다.
5. 경기 ID·세대·입력 순번·점프 번호는 유지합니다. 중계로 전환한 게스트에게 최신 전체 상태를 보내고 입력을 재개합니다. `route_query`에는 현재 확정값으로 응답합니다. 직접 연결 실패만으로 경기나 호스트를 교체하지 않습니다.

예를 들어 p1이 게스트 앱이고 기존 직접 경로가 버전 1이라면 다음과 같이 전환합니다. 요청은 앱 → 서버, 확정은 서버 → 호스트와 p1입니다.

```jsonl
{"type":"route_request","matchId":"server-1-3","hostGeneration":3,"playerId":"p1","routeVersion":1,"route":"Relay","reason":"disconnected"}
{"type":"route_commit","matchId":"server-1-3","hostGeneration":3,"playerId":"p1","routeVersion":2,"route":"Relay"}
```

현재 앱의 `ConnectionRouter::TimedOut`은 미확정 4초, 직접 경로 3초를 기준으로 판단합니다. `OnlineMatch`는 배정 후 60초간 시작 승인이 없으면 실패하고 경기 중 12초간 전체 상태가 없으면 `guest_timeout`을 보냅니다. 시간 제한 시험은 이 값들과 서버 소켓의 무응답 제한을 함께 기록합니다.

## 8. 결과·퇴장·장애·재경기

### 8.1 결과를 한 번만 확정하기

`ServerRoom::Update`는 현재 내부 실행기의 결과를 곧바로 브로드캐스트합니다. 새 경로에서는 결과를 먼저 검증한 다음 확정·공지·방 단계 변경을 처리합니다.

- **전용 호스트**　같은 자식에서 나온 최상위 `match_result` 한 건, 정상적인 출력 종료와 프로세스 종료 코드 0을 모두 확인합니다. 먼저 stdin을 닫아 정상 종료를 유도하지 않습니다. 마지막 상태의 `result`와 최종 틱·승자·점수·순위가 다르면 확정을 보류하고 원인을 기록합니다.
- **앱 호스트**　현재 지정한 앱의 서버 연결에서만 결과를 받습니다. `ReadResult`와 명단·세대·순위·승자·마지막 관측 틱을 확인합니다. 전원이 직접 연결이면 서버가 최종 상태를 받지 못할 수 있습니다. 이 경우에도 서버 소켓으로 온 결과를 처리합니다. 앱 판정의 신뢰 범위와 점수 저장 정책은 배포 전에 합의합니다.
- **웹 WASM 호스트**　배정된 소켓에서만 최종 결과를 받습니다. 마지막 전체 상태의 결과와 대조하고 같은 경기·세대에 한 번만 등록합니다. 확정한 결과는 호스트 본인에게도 돌려보냅니다. 클라이언트가 계산한 점수를 공식 순위·보상에 사용하는 정책은 별도로 결정합니다.
- **공통**　`(roomId, matchId, hostGeneration)`별 확정 기록을 한 번만 만듭니다. 동일한 재전송에는 기존 결과를 사용하고 다른 결과는 덮어쓰지 않습니다. 저장소 재시작이나 방 ID 재사용을 허용할 때는 과거 경기 키와 충돌하지 않도록 ID 발급 방식을 정합니다. 영구 저장이 필요하면 같은 키에 중복 방지 제약을 둡니다.
- `match_result`는 모든 참가자에게 공지하고 `rules.FinishMatch`로 `ended → waiting`을 진행합니다. `waiting`에 종료한 경기 ID와 세대를 넣으려면 `RoomRules::ReturnToWaiting`이 `match`를 비우기 전에 식별자를 보관해야 합니다. `ReleaseMatch`가 실행돼도 직전 결과 조회는 가능해야 합니다. 앱이 대기 전환을 먼저 받으면 최대 3초 동안 1초 간격으로 `snapshot_request`를 보냅니다. 이 기간과 전송 지연을 감안해 결과를 보관합니다.

### 8.2 중단 처리표

| 상황 | 기대 동작 |
| --- | --- |
| 로딩·카운트다운 중 퇴장, 준비 실패, 시간 초과 | 명단이 바뀐 경기를 취소합니다. `match_aborted`를 먼저 보내고 `waiting`으로 복귀합니다. |
| 앱 호스트가 백그라운드로 이동하거나 연결 종료 | 해당 경기만 취소하고 결과를 등록하지 않습니다. 다음 경기 전까지 다른 앱을 호스트로 승계하지 않습니다. |
| 앱 판정 중 일반 게스트 퇴장 | 호스트에게 `player_left.playerId`를 보내고 경로·참가권을 제거합니다. 남은 인원의 종료 여부는 해당 모드 판정에 따릅니다. |
| 웹 WASM 호스트가 탭을 숨기거나 종료, 워커 정지 | 틱 진행과 연결 상태를 확인해 경기 취소. JS 승계 및 같은 경기의 전용 호스트 전환 금지 |
| 웹 WASM 경기에서 게스트 퇴장 | 호스트에게 `player_left`와 `playerId`·`matchId`·`hostGeneration`을 보냅니다. 남은 명단과 결과를 대조하고 생존 모드처럼 같은 틱에 끝날 수 있는 결과를 처리합니다. 호스트 본인 이탈은 경기 취소입니다. |
| 전용 자식 경기 중 참가자 퇴장 | **IPC v1은 `player_left`를 지원하지 않습니다.** 첫 구현은 고정 명단이 깨지면 경기 취소를 권장합니다. 계속 진행해야 한다면 코어 담당자와 명령·버전·재생 시험을 먼저 추가합니다. |
| 자식 비정상 종료, 출력 정체, 프레임 오류, 무응답 | 입력 수락을 중단하고 해당 방만 취소합니다. 정상 중단 요청 후 제한 시간 내 회수되지 않으면 해당 자식만 종료·회수합니다. 다른 방의 방 스레드나 소켓을 기다리게 하지 않습니다. |
| 서버 종료·재경기 | 중단·신규 배정을 직렬화합니다. 파이프·스레드·핸들·참가권·입력·보간용 조각을 정리합니다. 재경기는 같은 방 소켓에서 새 ID와 세대로 시작합니다. |

현재 `RoomRules::Leave`는 경기 중 사람이 남아 있으면 경기를 유지합니다. 앱·웹 호스트 이탈과 전용 경기 취소 정책을 `ServerRoom::Leave` 및 `Apply(PlayerLeft)`에서 명시적으로 처리하고 이미 취소된 세대에 다시 취소 이벤트를 발행하지 않습니다. `playing`에는 자체 마감이 없으므로 호스트 응답 정지 감시와 회수 기한을 설정하고 정상적인 송신 간격과 분리해 측정합니다.

자식에는 `version`, `matchId`, `hostGeneration`을 넣어 `match_abort`를 보냅니다. 정상 중단은 `host_stopped`와 종료 코드 7입니다. 클라이언트에 보내는 메시지는 `match_aborted`입니다.

| 자식 종료 코드 | 의미와 첫 확인 항목 |
| --- | --- |
| 0 | 정상 종료. 결과 한 건과 대조 |
| 2, 3 | 실행 인자 또는 요청 오류. 길이 헤더·UTF-8·타입·명단·명령 순서 확인 |
| 4, 5 | 맵 또는 버전 오류. 콘텐츠 35개·맵·규칙·고정 시간 확인 |
| 6, 7 | 파이프 단절 또는 명시적 중단. 부모의 스트림 수명과 취소 기록 확인 |
| 8, 9 | 시간 초과 또는 실행 오류. 초기화·시작 승인·출력 소비·자식 로그 확인 |

`host_failed`가 오기 전에 프로세스가 종료될 수도 있습니다. 정리 경로를 하나로 모으고, 늦게 도착한 EOF나 종료 통지가 재경기에 영향을 주지 않게 합니다.

## 9. 네 모드, 다중 방과 배포 준비

### 9.1 모드·방 확장

1. `hosts/server/ServerMain.cpp`의 모드 목록을 `classic`, `eat_battle`, `survival`, `color_paint`로 확장합니다. `GET /api/modes`와 실제 투표 가능 목록을 같은 설정에서 만듭니다. `MakeConfig`의 기본 제한 시간은 순서대로 150·150·240·90초입니다. 모드별 판정은 기존 공통 코어에 맡깁니다.
2. `RoomServer::State` 생성자의 단일 방 초기화를 공통 생성 함수로 분리합니다. 생성자에서 첫 방으로 이동하던 콘텐츠·콜백·옵션을 이후 방에도 전달할 수 있도록 소유자를 정합니다. `POST /api/rooms`에서 `roomList.at(0)` 반환을 실제 생성으로 교체합니다. 앱의 빈 객체와 웹의 선택적 `roomId` 요청을 모두 시험합니다.
3. `Answer`는 접속 스레드에서 실행됩니다. 생성 요청을 방 처리 큐에 넣고, 방 스레드에서 ID·중복·수용량 검사와 객체 생성을 마친 후 응답하도록 합니다. 공유 잠금을 잡고 응답을 기다리지 않습니다. `GET`은 `{"rooms":[...]}`, `POST`는 `{"room":{...}}` 외부 구조를 유지합니다. 목록에 `id`, `label`, `phase`, `gamePlayers`, `joinable`을 포함합니다.
4. 방 이동·퇴장·빈 방 정리 시 `Client.room` 참조를 먼저 해제하고 작업 스레드의 늦은 통지까지 정리합니다. C++ 객체 수명과 결과 조회 캐시 수명을 분리합니다. 한 방의 맵 로딩, 느린 수신자, 자식 회수가 다른 방의 시작·상태 전송을 지연시키지 않는지 시험합니다.
5. 부하 시험에서 동시 방 수, 모드, 호스트 종류, 참가자 수를 기록합니다. 서버 본체와 자식의 CPU·메모리, 상태 간격의 중앙값과 상위 99백분위수, 전송량, 큐 깊이·폐기량, 회수 시간, 종료 뒤 남은 자식 수를 비교합니다. 기존 `MatchRunnerTest`의 8개 동시 실행은 내부 판정 시험입니다. 실제 운영 수용량은 여러 방에서 입력과 통신이 있는 경기로 측정합니다.

### 9.2 웹·앱 담당자와 맞출 내용

| 담당자 | 전달할 내용과 함께 확인할 동작 |
| --- | --- |
| 서버 | 시험 주소·포트, 허용 버전, 방 종류 구분, 입장 실패 코드, 실제 배정·경로·결과 예시와 서버 로그를 제공합니다. |
| 웹 | `JellyPang/JellyGameWeb-main/public/mp/jelly-mp-bridge.js`에서 C++ 시험 접속을 분기합니다. `relay_welcome`·`relay.payload`·`target="host"` 대신 이 가이드의 최상위 `type`을 처리합니다. C++ 방의 `startFresh`·`takeOver`·로컬 판정·위치 및 점수 보고를 중지합니다. |
| 앱 | `OnlineGame.cpp`, `OnlineMatch.cpp`, `ConnectionRouter.cpp`와 송수신 기록을 대조합니다. Windows와 Android가 호스트·게스트를 교대로 맡아 재경기와 배경 전환을 시험합니다. |
| 코어 | 9-4에서 `JellyExpireMovement`와 `JellyRemovePlayer`를 ABI v1에 추가했습니다. 9-5 워커는 `createHost()`에서 이벤트를 약 50Hz로 읽고 전체 상태를 약 20Hz로 읽습니다. 서버는 상태가 없는 틱의 이벤트도 순서대로 중계합니다. 9-6은 전송 주기를 유지하고 합의된 방에 `world_delta`를 추가합니다. 9-7은 그 위에 `world_compressed`를 선택적으로 적용합니다. 전용 자식 IPC v1의 개별 퇴장은 지원 범위 밖입니다. |

- 웹 개발 환경에서는 `vite.config.ts`가 읽는 `VITE_SERVER_URL`을 C++ 시험 서버 주소로 설정하고 Vite를 재시작합니다. `/api`와 `/ws`를 프록시하고 `/ws/jelly`로 접속합니다. 앱·웹의 방 제어는 동일한 서버 한 곳으로 보냅니다. 기존 JellyPang과 새 서버가 모두 기본 5000 포트를 사용하므로 동시에 실행할 때 포트를 구분합니다.
- 현재 C++ 서버에는 `/api/time`과 `/api/status`가 없습니다. 웹과 협의해 시간은 `ping/pong`으로 맞추거나 `/api/time`에 `serverTimeMs`를 제공합니다. `normalizeServerList`가 C++ 응답의 최상위 `phase`를 읽도록 확인합니다. 기존 웹의 `change_room`을 사용하려면 서버에 방 이동을 구현하거나 퇴장 후 재접속으로 통일합니다.
- 배포 시 웹의 정적 파일 제공 위치와 `/api`·`/ws/jelly`의 전달 대상을 정합니다. 브라우저에서 읽는 공개 폴더 밖에 서버 실행 파일·전용 호스트·판정용 콘텐츠를 둡니다. 웹 HTTPS/WSS와 앱의 실제 지원 접속 방식을 배포 환경에서 별도로 시험합니다.
- 서버 저장소와 원본 앱 저장소의 커밋은 서로 다릅니다. 서버 저장소의 `OnlineGame.cpp`는 결과 화면에서 새 배정을 받을 수 있습니다. 원본 앱에 필요한 차이만 반영합니다. 이 가이드에서는 전용 호스트 경기가 웹 전용이므로 앱이 명단 밖의 서버를 호스트로 받아들이도록 변경하는 일은 혼합 경기의 선행 조건이 아닙니다.

## 10. 작업을 나눠 제출하는 순서와 인수 기준

| 순서 | 제출 단위 | 통과 기준 |
| --- | --- | --- |
| 1 | 실행 분리와 공통 중계 | 기존 기준 시험 통과. 웹·앱 판정 시 `MatchRunner` 0개, 게스트마다 양쪽 경로 확정 |
| 2 | 입장 자격과 정책 | 후보 없음·준비 실패·예산 소진·버전 불일치·웹 선입장 혼합을 검사. 9-4 제어 함수가 없는 구버전 후보는 제외 |
| 3 | 웹 WASM 호스트 | 실제 서버와 웹 2인·4인 클래식. 한 워커, 자식 0개, 같은 연결로 재경기. 숨김·정지·이탈을 시험 |
| 4 | 앱 호스트 | Windows 또는 Android와 웹. 전원 중계로 완주. 웹 판정 워커와 서버 자식 0개 |
| 5 | 전용 호스트 IPC | 웹 두 명, 한 자식, 마지막 상태와 결과 일치, 정상 종료 코드 0. 재경기에 새 PID, 종료 뒤 잔류 없음 |
| 6 | 앱 간 LAN 직접 연결 | 7절의 연결 성공·실패와 중계 복귀를 확인하고 경기와 입력 순번을 유지 |
| 7 | 네 모드·다중 방 | 웹 WASM, 앱, 전용 자식을 각각 별도 방에 배정. 한 방의 판정자를 중단해도 나머지는 정상 완주 |
| 8 | 운영 시험 | 네트워크·프로세스 장애, 입력·상태 지연, 비용과 장시간 부하 측정 후 정책별 운영 범위 확정 |

### 운영 전 공통 인수 항목

- [ ] 웹 2인·4인에서 판정 워커가 방 전체에 하나만 생성되고 게스트의 워커 수는 0입니다. 워커가 출력한 틱·입력 반영 번호·점수와 각 화면의 최종 순위를 비교합니다.
- [ ] 호스트 후보가 없을 때 `browser_only`에서 서버 판정 0개를 확인합니다. `browser_preferred`에서는 허용 조건을 갖춘 때만 새 세대에 자식 한 개를 실행합니다. 다른 방과 진행 중인 경기에는 영향이 없습니다.
- [ ] 웹이 먼저 접속한 뒤 자격 있는 앱이 참가하면 `app`만 배정합니다. `dedicated` 방에서는 자식 1개, 웹 워커 0개입니다. 재경기 때 이전 워커·자식·타이머·수신 콜백이 남지 않습니다.
- [ ] 로딩 실패, 탭 숨김, 화면 잠금, 워커 정지, 게스트 이탈, 가짜 결과, 지연된 이전 세대 출력을 시험합니다. 진행 중 호스트를 잃으면 해당 경기만 취소하고 순위와 보상을 등록하지 않습니다.
- [ ] 같은 모드·인원·플레이 시간에 서버 CPU 시간, 메모리, 중계 송수신 바이트, 브라우저 업로드, 상태 간격 상위 99백분위수, 발열·완주율을 비교합니다. 9-7 Firefox 모의 중계의 상태·이벤트 업로드는 3초 기준 2명 약 0.66 Mbps, 4명 약 0.67 Mbps였습니다. 압축만 끈 4명은 약 1.38 Mbps였습니다. 운영비 절감률과 호스트 선정 임계값은 실제 환경에서 결정합니다.

**자동 시험을 추가할 위치**

- `tests/RoomRulesTest.cpp`에서 자격 없음, 중복 준비, 로딩 기한, 취소 후 재시작을 검사합니다. 네트워크 없이 시각을 이동하는 기존 구조를 유지합니다.
- `tests/RoomServerTest.cpp`의 `TwoApps`, `NextMatchFromResults`, `Refusals`, `Interruptions`를 회귀 기준으로 유지합니다. 기존 시험의 `Raw` 참가자와 필수 필드가 생략된 `world_ready` 예시도 새 규격에 맞춥니다. 필드 누락 요청의 거절 시험을 추가합니다.
- 실제 `JellyGameServer`가 웹 호스트에 중계하는 시험과 `JellyGameHeadless`를 실행하는 시험을 별도로 등록합니다. `tests/HeadlessWebRoomTest.cjs`와 `tests/OnlineGameTest.cpp`는 모의 서버가 처리하는 절차를 보여 줍니다. 새 시험에서는 실제 방 서버와 접속해 자식 생성 수, 앱 권한, 결과 횟수, 종료 후 자원 회수를 관찰합니다.
- 인수 기록에 서버·코어·앱·웹 커밋, OS와 기기, 모드, 방 ID, 경기 ID·세대, 호스트 종류·자식 PID 또는 앱·웹 호스트 ID, 경로 버전, 마지막 틱·점수·순위, 중단 사유·종료 코드를 남깁니다. 참가권 원문은 로그에 기록하지 않습니다.

### 문제를 좁히는 첫 확인 지점

| 증상 | 먼저 볼 지점 |
| --- | --- |
| 웹에서 연결은 되지만 환영 응답이 없음 | `join`에 `hostProtocol`, `mapVersion`이 있는지, 웹이 최상위 `welcome`을 처리하는지 확인 |
| 혼합 경기 로딩이 끝나지 않음 | 게스트마다 호스트도 `route_commit`을 받았는지, 지정 앱의 `ServerLoaded`와 `PlayerLoaded`를 모두 처리했는지 확인 |
| 웹 호스트의 로딩이 끝나지 않음 | 워커 콘텐츠 35개와 URL의 `#` 인코딩, 게스트별 `route_commit` 양쪽 전달, 호스트 한 명의 `world_ready`가 두 준비 조건을 모두 충족하는지 확인 |
| 웹 전용 자식이 30초 전후 종료 | `host_ready` 이후 `match_start`가 도착한 시각과 프레임 헤더 확인 |
| 입력을 보냈는데 캐릭터가 멈춤 | 연결 ID로 만든 `senderId`, 게스트별 `routeVersion`, 마지막 전체 상태, `lastSequence`와 `lastJumpId` 확인 |
| 종료 직후 순위 누락·중복 | 최상위 결과, 자식 종료 코드, `ReleaseMatch` 시점, 이전 세대 결과 캐시와 중복 방지 키 확인 |

## 11. 전달 ZIP과 검증 범위

저장소에서 직접 빌드할 수 있으면 ZIP은 선택 사항입니다. `JellyGameServer-Host-Kit-9d95dee.zip`은 이 가이드, 8단계 전용 호스트와 9단계 WASM 모의 중계 예제를 담고 있습니다. `9d95dee`는 가이드의 서버 기준 커밋입니다. 이 ZIP에는 새 방 서버나 분산 연동 구현이 들어 있지 않습니다.

| ZIP 항목 | 용도 |
| --- | --- |
| `README.md` | 이 가이드 |
| `wasm-host-lab/` | `README.md`의 공통 규격과 비용 측정 방법, 웹 호스트 모의 시험, 런타임과 예제 보고서 |
| `windows-x64/JellyGameHeadless.exe`, `linux-x86_64/JellyGameHeadless` | 기존 8단계 호스트의 단독 재생·IPC 비교 |
| `content-manifest.txt`, `content/`, `licenses/` | 판정용 콘텐츠 35개와 사용 라이브러리 고지 |
| `examples/core.schema.json`, `examples/headless-ipc.schema.json` | 코어·IPC 본문의 스키마. 방·경로 제어는 4~7절 참고 |
| `examples/headless-replay.json`, `examples/*.jsonl` | 재생 입력과 정상·중단·버전 거절 사례. IPC 전송 시 길이 헤더 추가 |
| `examples/HeadlessProcessTest.py`, `examples/HeadlessIpcTest.py`, `examples/HeadlessWebRoomTest.cjs` | CLI·파이프 시험 및 모의 웹 방 예제 |
| `SHA256SUMS` | 압축 내부 파일별 SHA-256 |

ZIP과 `.zip.sha256`은 같은 폴더에 둡니다. Linux에서는 `sha256sum -c JellyGameServer-Host-Kit-9d95dee.zip.sha256`을 실행합니다. PowerShell에서는 `(Get-FileHash .\JellyGameServer-Host-Kit-9d95dee.zip -Algorithm SHA256).Hash`와 외부 체크섬 파일의 첫 값을 비교합니다. 압축을 푼 뒤 아래 명령은 **압축 해제 폴더**에서 실행합니다.

```powershell
python -B .\examples\HeadlessProcessTest.py .\windows-x64\JellyGameHeadless.exe .\content .\examples
python -B .\examples\HeadlessIpcTest.py .\windows-x64\JellyGameHeadless.exe .\content .\examples
```

```sh
sha256sum -c SHA256SUMS
./linux-x86_64/JellyGameHeadless --replay ./content ./examples/headless-replay.json
python3 -B examples/HeadlessProcessTest.py ./linux-x86_64/JellyGameHeadless ./content ./examples
python3 -B examples/HeadlessIpcTest.py ./linux-x86_64/JellyGameHeadless ./content ./examples
```

**가이드 작성 시 확인한 범위**　`9d95dee`의 Linux 임시 빌드에서 2절의 7개 시험이 통과했습니다. 서버 저장소 `Simulation.zip`의 판정용 파일 35개가 기존 8단계 전달본과 바이트 단위로 일치했습니다. 현재 방 서버의 내부 판정 시험과 전용 호스트 단독 시험은 각각 수행했습니다. 새 분산 방식의 실제 연결, Windows 재빌드, S22·브라우저 혼합 경기와 배포 환경 부하 시험은 10절의 구현 후 검증 대상입니다.
