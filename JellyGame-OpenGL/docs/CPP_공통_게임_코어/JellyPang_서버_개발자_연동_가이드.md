# JellyPang 서버 개발자 연동 가이드

2026년 12월 23일 개정 · JellyPang `fe4f89b` · JellyGame-OpenGL `3f70c63` · 전용 호스트 IPC v1

**첫 작업은 C++ 앱이 방 목록을 조회하고 입장할 수 있도록 서버 응답을 맞추는 것입니다. 3.1절부터 시작하세요.** 서버 작업은 기존 JellyPang 저장소에서 진행합니다. 이 ZIP에 실행 파일, 콘텐츠 35개와 C# 예제가 들어 있으므로 서버 담당자가 JellyGame-OpenGL을 복제하거나 C++ 코어를 빌드할 필요가 없습니다.

현재 JellyPang은 방과 연결을 관리하고 메시지를 중계합니다. 웹 방장의 `JellyHostEngine`이 준비·투표와 경기 판정을 맡습니다. 아래에서 설명하는 C++ 경기 관리 서비스와 웹 메시지 분기는 **새로 구현할 작업**입니다. 기존 웹은 유지하고 C++ 경기는 별도 시험 환경에서 먼저 연결합니다.

| 진행 순서 | 읽을 곳 | 완료 기준 |
| --- | --- | --- |
| 1. 앱 입장 호환 | 3.1절 | 기존 앱이 방을 조회하고 10초 이상 대기한 뒤 나갔다가 다시 입장합니다. |
| 2. 준비·투표 | 3.2절 | 두 참가자의 준비 명단과 선택 모드가 일치하고 서버가 경기 준비를 한 번만 시작합니다. |
| 3. 웹 전용 경기 | 1·2절, 3.3절, 4·5절 | 웹 두 명이 클래식 한 판을 마치고 같은 연결로 재경기합니다. |
| 4. 혼합 방과 장애 복구 | 6·7절 | 앱 호스트와 웹 게스트가 함께 진행하고 한 방의 장애가 다른 방에 영향을 주지 않습니다. |

1절의 실행 시험은 서버 수정 전에도 가능합니다. Linux에서 전용 호스트와 시험용 부모 프로세스를 연결했고, JellyPang의 임시 복사본으로 입장 호환을 확인했습니다. 실제 웹 화면과 Windows·Android 기기를 연결한 전체 경기는 7.2절의 검증 대상입니다.

## 1. 압축을 풀고 첫 경기 실행하기

`JellyPang-Server-Kit-v1.zip`과 같은 이름 뒤에 `.sha256`을 붙인 파일을 한 폴더에 둡니다. 새 폴더로 풀어 기존 콘텐츠가 섞이지 않게 합니다. 아래 명령은 처음에만 ZIP이 있는 위치에서 시작합니다. 이후 모든 명령의 기준은 압축을 푼 폴더입니다.

C# 예제는 JellyPang과 같은 `net7.0` 콘솔 프로젝트입니다. .NET 7 SDK와 런타임이 필요하며 별도 NuGet 패키지는 없습니다. Linux 시험에는 SDK 7.0.410을 사용했습니다. 실행 파일 단독 재생에는 .NET이 필요 없습니다.

### Linux x86_64

`unzip`과 `sha256sum`을 사용합니다. 서버 계정에 실행 파일의 실행 권한과 `content/`의 읽기 권한을 줍니다.

```bash
set -euo pipefail
sha256sum -c JellyPang-Server-Kit-v1.zip.sha256
unzip -q JellyPang-Server-Kit-v1.zip -d JellyPang-Server-Kit-v1
cd JellyPang-Server-Kit-v1
sha256sum --check --quiet SHA256SUMS
chmod +x linux-x86_64/JellyGameHeadless
./linux-x86_64/JellyGameHeadless --replay content examples/headless-replay.json | tail -n 1
dotnet run --project examples/IpcSmoke/IpcSmoke.csproj -c Release -- .
```

### Windows x64 · PowerShell

```powershell
$ErrorActionPreference = 'Stop'
$zip = 'JellyPang-Server-Kit-v1.zip'
$expected = ((Get-Content "$zip.sha256" -Raw) -split '\s+')[0]
if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $expected) { throw 'ZIP SHA256' }
Expand-Archive -LiteralPath $zip -DestinationPath .\JellyPang-Server-Kit-v1
Set-Location .\JellyPang-Server-Kit-v1
Get-Content .\SHA256SUMS | ForEach-Object {
    $sha, $path = $_ -split '  ', 2
    if ((Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash -ne $sha) { throw $path }
}
.\windows-x64\JellyGameHeadless.exe --replay content examples/headless-replay.json | Select-Object -Last 1
if ($LASTEXITCODE -ne 0) { throw 'replay' }
dotnet run --project .\examples\IpcSmoke\IpcSmoke.csproj -c Release -- .
if ($LASTEXITCODE -ne 0) { throw 'IpcSmoke' }
```

### 무엇이 나오면 성공인가

파일 재생의 마지막 줄에서 `type=match_result`, `tick=50`, `reason=timeout`, `winnerId=p1`을 확인합니다. 두 참가자가 0점이고 순위는 p1, p2 순입니다. **1초 제한을 둔 시험 경기**라서 여기서 `timeout`은 정상 종료입니다.

C# 예제는 실제 호스트를 세 번 띄웁니다. 표준 출력에서 아래 세 줄과 예제 자체의 종료 코드 0을 확인합니다.

```text
PASS live match_result exit=0
PASS abort host_stopped exit=7
PASS rejected host_failed exit=5
```

마지막 두 줄의 7과 5는 의도한 자식 프로세스 종료 코드입니다. 표준 오류의 `Server aborted match`와 `Unsupported map or rules version`도 이 시험에서 예상됩니다. 예제의 15초 제한, 틱 50, 우승자 p1은 시험 전용 조건입니다. 이를 실제 경기의 제한 시간이나 판정으로 사용하면 안 됩니다.

## 2. 전달 파일과 배치

| ZIP 안의 경로 | 용도 | 서버에 배치할 때 |
| --- | --- | --- |
| `README.md` | 이 문서 | 인수인계와 버전 확인 |
| `linux-x86_64/JellyGameHeadless`, `windows-x64/JellyGameHeadless.exe` | 그래픽 없이 C++ 코어를 실행하는 프로그램 | 서버 OS에 맞는 한 개 |
| `content/play.json`, `content/data/*.jgm` | 공통 맵과 충돌 형상 34개 | **35개 전부**를 같은 상대 경로로 복사 |
| `content-manifest.txt`, `SHA256SUMS` | 콘텐츠 상대 경로와 압축 내부 파일별 SHA-256 | 배포 전 압축을 푼 원본에서 검사 |
| `licenses/*.txt` | Jolt, GLM, nlohmann-json, Recast Navigation 고지 | 실행 파일과 함께 보관 |
| `examples/IpcSmoke/Program.cs`, `IpcSmoke.csproj` | C# 부모 프로세스와 프레임 읽기·쓰기 예제 | 개발·자동 시험용 |
| `examples/headless-ipc.schema.json`, `examples/core.schema.json` | JSON Schema 2020-12 메시지 검증 | 상대 참조가 있으므로 같은 폴더에 보관 |
| `examples/headless-replay.json`, `examples/replay-output.jsonl` | 2명, 1초 파일 재생 입력과 출력 | 맵과 실행 환경부터 확인 |
| `examples/protocol.json` | 1인 코어 재생, 유효·무효 입력과 기대값 | `--replay`에서만 파일 단위로 사용 |
| `examples/live-*.jsonl`, `abort-*.jsonl`, `rejected-*.jsonl` | 실시간 정상·중단·버전 거절의 입력과 출력 | 각 줄이 길이 헤더를 뺀 JSON 한 건 |
| `examples/HeadlessProcessTest.py`, `HeadlessIpcTest.py`, `HeadlessWebRoomTest.cjs` | 자식 프로세스·IPC·두 방 모의 시험 | 7절에서 실행 |

**콘텐츠 주의 사항**　기존 8단계 실행 파일과 9단계에서 생성기 전용 메시를 보완한 콘텐츠를 묶었습니다. 구버전의 34개 파일만 배치하면 맵 초기화에 성공해도 특정 젤리 생성 시 형상이 누락될 수 있습니다. `host_ready`만으로 배포 검사를 끝내지 마세요. 파일 이름에 있는 `#`와 대소문자를 그대로 유지합니다.

실행 파일과 콘텐츠는 JellyPang이 실행되는 컴퓨터에서 `wwwroot` 등 공개 폴더 밖에 둡니다. 웹 서버의 작업 디렉터리가 바뀌어도 같은 파일을 찾도록 설정에서 경로를 읽고 시작 시 절대 경로로 변환합니다. 경로는 서버 관리자가 지정합니다. 클라이언트가 보낸 문자열을 실행 경로나 인자로 사용하지 않습니다.

아래는 `appsettings.json`에 추가할 **설정 예시**입니다. 키 이름은 제안이며 현재 JellyPang에서 자동으로 읽지 않습니다. `Program.cs`에서 `Headless` 섹션을 서비스에 연결하고 `IHostEnvironment.ContentRootPath`를 기준으로 두 경로를 해석합니다. Windows에서는 `ExecutablePath`를 `host/windows-x64/JellyGameHeadless.exe`로 바꿉니다.

```json
{
  "Headless": {
    "ExecutablePath": "host/linux-x86_64/JellyGameHeadless",
    "ContentDirectory": "host/content"
  }
}
```

서버를 시작할 때 두 경로가 존재하는지 먼저 검사합니다. Linux에서 실행이 실패하면 `ldd linux-x86_64/JellyGameHeadless`로 `libstdc++`, `libgcc_s`, `libm`, `libc`가 확인되는지 봅니다. 실행 시험 환경은 Ubuntu 24.04 x86_64입니다.

## 3. JellyPang에서 구현하는 순서

C# 파일은 `JellyPang/WebsocketServer/WebsocketServer/`, 웹 파일은 `JellyPang/JellyGameWeb-main/` 기준입니다. `Program.cs`에서 `/ws/jelly`와 `/ws/relay`가 같은 `RelayWebSocketHandler`를 사용합니다. 주소만 보고 두 방식의 연결을 구분할 수 없습니다.

| 구분 | 현재 웹 방 | 새 C++ 경기 방 |
| --- | --- | --- |
| 방·접속자·채팅 | `RelayServerService` | 같은 서비스의 연결·방 정보를 사용 |
| 준비·투표·룰렛 | 브라우저 `JellyHostEngine` | 서버의 경기 관리 서비스가 한 번만 진행 |
| 경기 판정 | 브라우저 방장 | 웹 전용이면 `JellyGameHeadless` 한 개, 앱이 있으면 서버가 지정한 Windows 또는 Android 앱 한 대 |
| 방장 이탈 | `host_changed`와 JS `takeOver` | 방장 변경만으로 경기 판정자를 교체하지 않음. 실제 판정자를 잃으면 v1에서는 그 경기만 중단 |
| 게임 메시지 | `relay.payload` | `/ws/jelly`에서 최상위 `type`으로 송수신 |

**첫 시험은 같은 저장소의 별도 테스트 서버 주소에서 진행하는 것을 권장합니다.** 현재 앱은 `GET /api/rooms`에서 `joinable`만 보고 방을 고르며 `POST /api/rooms`에 빈 객체를 보냅니다. 한 목록에 두 종류의 방이 섞이면 앱이 구분할 수 없습니다. 시험 서버의 게임 방을 C++ 방식으로 한정하면 앱의 서버 주소만 바꿔 재현할 수 있습니다. 기존 웹 서버는 원래 설정으로 계속 운영합니다.

이후 한 서버에 두 종류를 함께 둘 경우 생성 시 방의 방식을 고정하고, 목록·생성 응답에 방식 식별자를 추가한 뒤 웹과 앱이 호환되는 방만 표시하게 합니다. 서버는 입장·재입장·방 이동마다 호환성을 확인합니다. 호환되지 않는 연결이 기존 방의 방식을 바꾸지 못하게 합니다.

**방장과 경기 판정자를 따로 관리합니다.** `RelayRoomState.HostId`는 입장 순으로 선출·승계되는 방장입니다. `target="host"`는 그 사람의 소켓을 가리킵니다. C++ 방은 별도 경기 상태에 판정 방식과 지정 앱의 ID 또는 전용 프로세스 참조를 보관합니다. 방장이 바뀌어도 같은 경기의 판정 권한은 자동으로 넘기지 않습니다.

```text
웹 전용   브라우저 ↔ /ws/jelly ↔ JellyPang ↔ 로컬 표준 입출력 ↔ JellyGameHeadless
혼합 방   웹 게스트 ↔ /ws/jelly ↔ JellyPang ↔ /ws/jelly ↔ 지정 앱 호스트
앱 간     앱 게스트 ↔ 직접 연결 또는 JellyPang 중계 ↔ 같은 앱 호스트
```

전용 호스트는 경기마다 로컬 자식 프로세스 한 개로 실행합니다. DLL 로드나 전용 TCP 포트가 필요 없습니다. 웹 싱글플레이용 WASM은 서버 배포 대상에서 제외합니다.

### 3.1 첫 작업 — 방 목록과 입장 호환

| 파일 | 작업 |
| --- | --- |
| `Program.cs` | C++ 시험 구성에서 `GET /api/modes`를 제공합니다. `GET/POST /api/rooms`, `/ws/jelly`, `ping/pong`을 유지합니다. |
| `Models/RelayModels.cs` | `RelayClientEnvelope`에서 `hostProtocol`, `mapVersion`, `canHost`를 읽습니다. `bool?`을 써서 `canHost=false`와 누락을 구분합니다. |
| `Handlers/RelayWebSocketHandler.cs` | `ProcessMessageAsync`의 `join`에서 지원 정보와 요청 방을 전달합니다. 방 입장이 승인된 뒤에만 해당 연결의 프로토콜을 확정합니다. |
| `Services/RelayServerService.cs` | `HandleJoinAsync`와 `HandleChangeRoomAsync`의 응답 경로를 모두 확인합니다. 기존 웹은 `relay_welcome`을 유지합니다. C++ 방은 현재 연결 ID를 `playerId`로 사용해 `welcome`을 한 번 보냅니다. 거절 시 현재 앱이 읽는 `error`를 최상위로 보냅니다. |

`GET /api/modes`의 최소 응답은 HTTP 200과 다음 JSON입니다.

```json
{"modes":[{"id":"classic"},{"id":"eat_battle"},{"id":"survival"},{"id":"color_paint"}]}
```

아래 각 줄은 별도 WebSocket 메시지입니다. 첫 줄은 현재 앱의 요청, 둘째 줄은 서버가 보내야 할 대기실 응답 예시입니다. `playerId`는 서버에서 정한 해당 연결의 실제 ID로 채웁니다.

```jsonl
{"type":"join","room":"server-1","nickname":"Blue","clientType":"game","hostProtocol":1,"mapVersion":"stage9","canHost":true}
{"type":"welcome","room":"server-1","playerId":"p1","phase":"waiting","serverTimeMs":1760000000000}
```

새 웹은 같은 `join`에 `canHost=false`를 명시하는 방안을 제안합니다. 기존 웹은 지원 필드가 없습니다. `canHost` 값은 기능 선언입니다. 서버가 지원 버전과 앱 자격을 별도로 확인하고 경기마다 판정자를 지정합니다. 채팅 연결은 게임 명단에서 제외합니다.

**완료 기준**　앱에서 목록 조회 → 방 선택 → `waiting` 표시 → 10초 이상 유지 → 나가기 → 재입장이 됩니다. `ping.clientTimeMs`가 `pong.clientTimeMs`로 돌아오는지 확인합니다. 기존 웹의 입장·방장 선출도 다시 확인합니다.

`GET /api/rooms`는 `rooms[].id`와 `joinable`을, `POST /api/rooms`는 `room.id`를 유지합니다. `RelayServerMessage`의 기존 `clientId`만으로는 앱이 ID를 설정하지 못합니다. C++ 방 전용 응답 DTO에 `playerId`와 `phase`를 담고 최상위로 보냅니다. `relay.payload` 안에 감싸면 앱이 인식하지 못합니다.

#### 입장 시험 기록

Linux에서 `fe4f89b`의 임시 복사본을 .NET 7 Release로 빌드해 JellyGame-OpenGL의 `src/OnlineGame.cpp`와 `src/RoomTransport.cpp`를 사용한 시험 프로그램을 연결했습니다.

| 서버 응답 | 관측 결과 |
| --- | --- |
| 기존 `fe4f89b` | `/api/modes`가 404를 반환해 `ROOM REQUEST FAILED` 발생 |
| 모드 목록만 제공 | `/ws/jelly`에 접속한 뒤 약 6초 후 `JOIN TIMEOUT` 발생 |
| 모드 목록과 최상위 `welcome.playerId`, `room`, `phase`를 함께 제공 | `server-1 / waiting`에 진입하고 12초간 대기실 유지 후 퇴장·목록 재조회·재입장 성공 |

별도 Node 연결로 기존 웹 형식은 `relay_welcome`, 제안한 웹 형식은 `welcome`을 받는 것도 확인했습니다. 임시 복사본에는 모드 목록과 입장 응답 분기만 추가했습니다. 같은 C++ 시험 프로그램에서 퇴장 후 다시 입장해 3초 동안 대기실이 유지됐습니다. 방 분리, 브라우저 화면, S22와 Windows 실기기, 경기 진행은 추가 검증 대상입니다.

### 3.2 준비·투표와 판정자 배정

새로 추가할 두 서비스의 이름은 `JellyMatchService`와 `HeadlessHostService`를 제안합니다. `Program.cs`에 등록하고 방마다 하나의 경기 상태를 공유합니다. `RelayServerService`는 연결·방 소속을 관리하고 입장, 이동, 퇴장과 연결 종료를 경기 서비스에 알립니다.

| 구현할 위치 | 담당할 동작 |
| --- | --- |
| `Handlers/RelayWebSocketHandler.cs`의 `ProcessMessageAsync` | 승인한 방과 연결 종류를 먼저 확인합니다. C++ 경기 메시지는 `HandleRawEchoAsync`에 도달하기 전에 경기 서비스로 보냅니다. 기존 웹의 에코·중계와 채팅·`ping`은 유지합니다. |
| `Services/RelayServerService.cs` | `HandleRelayAsync`, `HandleRoomMetaAsync`, 일반 에코를 통해 C++ 경기 제어·점수·방 잠금을 바꿀 수 없게 분리합니다. `LeaveRoomLocked`와 `RemoveConnectionAsync`에서 이전 방의 세대와 연결 ID를 확인하고 정리합니다. |
| `Services/JellyMatchService.cs` 신규 | 방별 준비 집합, 투표, 단계 시각, 명단, 설정, `matchId`, `hostGeneration`, 판정자와 경로를 관리합니다. 참가 자격 확인, 시작 승인, 결과 중복 방지와 재경기를 처리합니다. |
| `Services/HeadlessHostService.cs` 신규 | 웹 전용 경기의 자식 프로세스와 취소 토큰, 세 스트림의 작업을 소유합니다. `Program.cs`에서 2절의 설정과 연결하고 종료 시 모두 회수합니다. |

**단계 전환**　현재 웹의 `public/mp/jelly-host-engine.js`와 같은 준비·투표 흐름을 유지할 경우 다음 순서를 사용합니다. 아래 시간은 웹의 기존 설정입니다. 전용 호스트 IPC의 대기 제한은 4절을 따릅니다.

1. **대기실**　게임 참가자가 2명 이상일 때 `ready_vote.ready`를 반영하고 `ready_update.readyPlayerIds`를 전송합니다. 과반수가 동의하면 5초 뒤 투표를 시작하고 인원이나 동의가 부족해지면 예약을 취소합니다.
2. **투표**　`phase_update`의 `phase`를 `voting`으로 보내고 10초 동안 `vote_mode.modeId`를 받습니다. 연결별 마지막 표를 집계해 `vote_update`를 보냅니다. 전원 투표 시 남은 시간을 최대 1.5초로 줄입니다.
3. **룰렛**　유효한 표마다 추첨권 하나를 부여합니다. 표가 없으면 지원 모드마다 한 장씩 넣습니다. 선택한 `selectedModeId`를 전파하고 4.5초 연출이 끝나면 명단과 설정을 고정합니다. 새 경기 ID와 세대를 발급하고 준비 중임을 먼저 기록해 중복 실행을 막습니다.
4. **배정**　웹만 있으면 4절의 전용 호스트를 실행합니다. 앱이 있으면 6절에 따라 자격이 있는 앱 한 대를 고릅니다. 적합한 앱이 없거나 전용 호스트가 준비되지 않으면 사유를 알리고 시작을 보류합니다.
5. **시작**　모든 참가자의 `world_ready`와 판정자 준비를 확인한 뒤 `match_start`로 같은 시작 시각을 알립니다. 기존 3.4초 카운트다운을 사용할 경우 이 시점부터 계산합니다. 대기실 과반수 동의와 실제 월드 준비는 별개입니다.
6. **종료**　5·6절에 따라 판정자의 결과를 한 번만 등록합니다. 기존 웹의 `state`, `jelly_eat`, `survival_fall`, `survival_eat_jelly`, `cleared`는 C++ 방의 판정에 반영하지 않습니다. 중단·재경기 시 이전 작업과 대기 메시지를 정리합니다.

**완료 기준**　두 클라이언트가 같은 준비 명단·투표 결과·선택 모드를 봅니다. C++ 방식의 웹 전용 방에서 룰렛이 끝나면 자식이 한 번만 생성됩니다. 앱 호스트 경기에는 자식을 생성하지 않습니다.

### 3.3 프로세스 관리와 잠금

- 방별로 준비 상태와 작업 요청을 한 번만 등록합니다. `RelayServerService`의 `_lock`을 잡은 동안에는 현재 연결·방과 필요한 정보만 확인하거나 변경합니다. 잠금을 풀고 프로세스 시작, 파이프 입출력, 웹소켓 전송, 저장소 접근을 수행합니다. 완료 시 같은 방·경기·세대와 현재 소유자인지 다시 확인합니다.
- 방별로 표준 입력에 쓰는 작업을 하나만 둡니다. 여러 접속자가 동시에 입력해도 헤더와 본문 사이에 다른 프레임이 끼지 않도록 순서를 보장합니다. 표준 출력과 표준 오류는 시작 직후부터 각각 별도 작업으로 읽습니다.
- 느린 브라우저 하나 때문에 자식의 출력을 읽는 작업이 멈추지 않도록 연결별 송신 대기열의 크기를 제한합니다. 오래된 일반 상태는 최신 전체 상태로 교체할 수 있습니다. 조각 묶음은 한 틱 단위로 처리하고 시작 승인·이벤트·종료 메시지는 별도로 순서를 보장합니다.
- 예제의 `RunCaseAsync`는 세 가지 고정 입력을 순차 실행합니다. 서비스에서는 `WriteFrameAsync`와 `ReadFrameAsync`를 참고하고, 시험 파일을 읽는 부분을 실제 방·접속자 입력으로 교체합니다. 표준 오류도 상한을 둔 로그로 계속 내보냅니다.

## 4. 웹 전용 경기 한 판 연결하기

**첫 통합 시험은 브라우저 두 개로 클래식 한 판을 진행합니다.** 1절의 `IpcSmoke`로 C#과 자식 프로세스 간 통신을 먼저 확인합니다. 웹소켓 메시지는 서버가 연결과 경기 상태를 검증한 뒤 IPC에 맞게 변환합니다. 웹 클라이언트는 실행 파일을 호출하지 않습니다.

### 4.1 전송 형식

| 구간 | 데이터 형식 | 수신 방법 |
| --- | --- | --- |
| 브라우저·앱 ↔ JellyPang | `/ws/jelly`의 UTF-8 JSON 텍스트 | 한 메시지 65,536바이트 이내. `EndOfMessage`까지 모읍니다. |
| JellyPang → `--live` 표준 입력 | 4바이트 길이 + UTF-8 JSON 본문 1~65,536바이트 | C# `StandardInput.BaseStream`에 씁니다. |
| `--live` 표준 출력 → JellyPang | 4바이트 길이 + UTF-8 JSON 본문 1~1,048,576바이트 | C# `StandardOutput.BaseStream`에서 읽습니다. |
| `--replay` 표준 출력, `*.jsonl` 예제 | 한 줄에 JSON 한 건 | 기록 확인용입니다. 길이 헤더가 없습니다. |
| 표준 오류 | 진단과 실행 통계 텍스트 | 별도 작업에서 계속 읽습니다. |

`ProcessStartInfo`에 `UseShellExecute=false`와 세 스트림 리디렉션을 지정합니다. `ArgumentList`에 `--live`와 `content` 폴더의 절대 경로를 각각 넣습니다. `content/play.json`까지 붙이면 경로가 틀립니다.

**길이는 본문의 UTF-8 바이트 수**입니다. 헤더 길이는 제외합니다. 부호 없는 32비트 정수를 빅 엔디언으로 기록합니다. 예를 들어 `{}`의 프레임은 16진수 `00 00 00 02 7B 7D`입니다. 이 예는 길이 계산만 보여 주며 경기 메시지로는 유효하지 않습니다. BOM이나 개행을 덧붙이지 않습니다. 한글이 들어간 JSON의 `string.Length`를 사용하면 길이가 달라질 수 있습니다.

헤더 4바이트와 검증한 길이만큼의 본문을 각각 끝까지 읽습니다. 한 번의 읽기에 여러 프레임 또는 일부만 도착할 수 있습니다. 헤더나 본문 중간의 EOF는 오류입니다. `--live`에 JSONL 파일을 그대로 연결하거나 `ReadLineAsync`로 표준 출력을 기다리면 통신할 수 없습니다.

### 4.2 명단과 설정 만들기

다음은 `examples/live-input.jsonl`의 첫 메시지입니다. 전송할 때는 실제 방에서 확정한 값으로 바꿉니다.

```json
{
  "version": 1,
  "type": "match_init",
  "matchId": "dedicated-1",
  "hostGeneration": 4,
  "config": {
    "version": 1,
    "type": "match_config",
    "matchId": "dedicated-1",
    "mapVersion": "stage9",
    "rulesVersion": "classic-1",
    "mode": "classic",
    "seed": 47,
    "targetType": 0,
    "targetLevel": 4,
    "limitSeconds": 1,
    "fixedSeconds": 0.019999992102384567
  },
  "participants": [{"id":"p1","name":"Blue"},{"id":"p2","name":"Red"}]
}
```

| 서버가 결정하는 값 | 코어에 전달할 값 |
| --- | --- |
| 방 ID, 경기 ID, 세대 | 방 ID는 서버가 관리합니다. 경기마다 새 `matchId` 문자열을 발급하고 방의 `hostGeneration`을 양수로 증가시킵니다. `config.matchId`는 바깥 값과 같아야 합니다. |
| 현재 경기 명단 | `participants`는 연결 ID와 닉네임을 `id`, `name`으로 옮긴 배열입니다. 고유한 ID가 최소 두 개 있어야 합니다. 전용 프로세스는 명단에 포함하지 않습니다. |
| 룰렛에서 선택한 `selectedModeId` | `mode`는 `classic`, `eat_battle`, `survival`, `color_paint` 중 하나입니다. `rulesVersion`은 해당 값에 `-1`을 붙입니다. |
| 방 목표 | 서버가 결정한 `targetColor`를 Red, Green, Blue, Cyan, Magenta, Yellow 순으로 `targetType` 0~5에 대응시킵니다. `targetScaleLevel`을 `targetLevel`로 전달합니다. 코어 범위는 1~5이며 현재 웹의 목표 추첨은 4 또는 5입니다. |
| 시드와 맵 | 경기별 `seed`는 `uint` 범위입니다. `mapVersion`은 `stage9`, `fixedSeconds`는 위 값 그대로 `double`로 유지합니다. 현재 코어는 맵과의 차이가 `1e-8`을 초과하면 초기화를 거부합니다. |
| 경기 제한 시간 | `jelly-host-engine.js`에서 사용하던 밀리초 값을 1,000으로 나눠 `limitSeconds`에 넣습니다. 클래식·잡아먹기 150초, 서바이벌 240초, 색채우기 90초입니다. |

IPC 메시지마다 `version=1`, `type`, `matchId`, `hostGeneration`이 있습니다. `tick`, `sequence`, `jumpId`, 세대와 경로 버전 등의 카운터는 정수로 처리하며 상한은 9,007,199,254,740,991입니다. JSON 스키마 검사 외에 명단 중복, 경기 ID 일치, 시작 시각과 순번을 따로 검사합니다.

### 4.3 실제 송수신 순서

| 순서 | 송신 방향 | 메시지와 완료 조건 |
| --- | --- | --- |
| 1 | 서버 → 자식 | 실행 후 30초 안에 `match_init`을 씁니다. |
| 2 | 자식 → 서버 | `host_ready`를 기다립니다. 같은 초기화를 재전송하면 준비 응답이 반복될 수 있습니다. 명단과 설정이 다른 초기화로 덮어쓰지 않습니다. `host_failed` 또는 응답 없는 종료는 5절에 따라 처리합니다. |
| 3 | 서버 ↔ 웹 | 아래 제안대로 `host_assigned`와 수신자별 `route_commit`을 보냅니다. 각 연결의 `world_ready`에서 맵·규칙 버전 및 `assetsReady=true`, `routesReady=true`를 확인합니다. 중복 응답은 한 명으로 셉니다. 이 메시지는 자식에게 전달하지 않습니다. |
| 4 | 서버 → 자식과 웹 | `host_ready` 후 30초 안에 `match_start`를 자식에게 보냅니다. 웹에도 같은 `startAtMs`를 보냅니다. 한 명이라도 `world_failed`를 보내거나 기한을 넘기면 준비를 취소합니다. |
| 5 | 웹 → 서버 → 자식 | 시작 시각부터 입력을 중계합니다. C# 시험은 조기 입력을 피하기 위해 첫 `world_snapshot`의 틱 0을 확인하고 전송합니다. |
| 6 | 자식 → 서버 → 웹 | `world_snapshot`과 `game_event`를 명단의 참가자들에게 보냅니다. 한 웹 연결에서 받은 입력이 같은 방의 양쪽 화면에 나타나야 합니다. |
| 7 | 자식 → 서버 | 마지막 상태와 최상위 `match_result`를 읽고 EOF와 프로세스 종료를 확인합니다. 5절의 조건에 맞으면 저장하고 참가자에게 알립니다. |

#### 웹소켓 예시 — 웹 담당자와 합의할 형식

전용 호스트를 `hostKind="dedicated"`로 표시하는 방안을 제안합니다. 아래 첫 두 줄은 서버가 p1에게 보내는 배정과 경로 확정이고, 셋째 줄은 p1이 서버로 보내는 준비 응답입니다. p2에도 같은 배정과 p2의 경로를 보냅니다. 한 줄씩 독립된 WebSocket 텍스트 메시지로 전송합니다.

```jsonl
{"type":"host_assigned","roomId":"server-1","matchId":"dedicated-1","hostGeneration":4,"hostKind":"dedicated","players":[{"id":"p1","name":"Blue"},{"id":"p2","name":"Red"}],"config":{"version":1,"type":"match_config","matchId":"dedicated-1","mapVersion":"stage9","rulesVersion":"classic-1","mode":"classic","seed":47,"targetType":0,"targetLevel":4,"limitSeconds":1,"fixedSeconds":0.019999992102384567}}
{"type":"route_commit","matchId":"dedicated-1","hostGeneration":4,"playerId":"p1","route":"Relay","routeVersion":1}
{"type":"world_ready","matchId":"dedicated-1","hostGeneration":4,"mapVersion":"stage9","rulesVersion":"classic-1","assetsReady":true,"routesReady":true}
```

웹은 `match_start`의 예약 시각부터 아래 형식으로 입력을 보냅니다. 서버는 경로 버전을 확인하고 연결의 ID로 `senderId`를 채웁니다. 전용 호스트에는 `routeVersion`을 제외한 IPC 입력을 씁니다. `world_snapshot`과 `game_event`에는 중계할 때 수신자별 경로 버전을 붙입니다.

```json
{"version":1,"type":"player_input","matchId":"dedicated-1","hostGeneration":4,"routeVersion":1,"sequence":1,"moveX":1,"moveY":0,"jumpPressed":true,"jumpId":1}
```

#### 전용 호스트 IPC 예시 — 시작 승인과 참가자 두 명의 입력

**시작 시각 예시**　아래 첫 줄의 5,000과 5,250은 시험용으로 250ms 차이를 둔 값입니다. 실제 서버는 같은 시계로 정한 시작 시각과 각 전송 직전에 읽은 현재 시각을 밀리초 정수로 보냅니다. 호스트는 수신 시점의 단조 시계에 `max(0, startAtMs - serverTimeMs)`를 더합니다. 예약은 최대 60초 앞까지입니다. IPC에서 시각 둘 다 생략하면 즉시 시작하고, 하나만 생략하면 오류입니다. 첫 승인 이후 중복 승인은 예약을 바꾸지 않습니다.

```jsonl
{"version":1,"hostGeneration":4,"matchId":"dedicated-1","type":"match_start","serverTimeMs":5000,"startAtMs":5250}
{"version":1,"type":"player_input","matchId":"dedicated-1","senderId":"p1","sequence":1,"moveX":1,"moveY":0,"jumpPressed":true,"jumpId":1,"hostGeneration":4}
{"version":1,"type":"player_input","matchId":"dedicated-1","senderId":"p2","sequence":1,"moveX":0,"moveY":-1,"jumpPressed":false,"jumpId":0,"hostGeneration":4}
```

**입력 처리**　서버가 현재 연결의 ID로 `senderId`를 덮어씁니다. 방, 세대, 명단, 현재 경로를 검사하고 IPC 필드만 구성합니다. `sequence`는 참가자마다 1부터 증가합니다. `moveX`와 `moveY`는 각각 −1~1입니다. 최초 점프 전에는 `jumpId=0`이고 누른 순간에만 번호를 올리고 `jumpPressed=true`를 보냅니다. 같은 번호의 점프는 한 번만 소비됩니다.

시작 전에 수신 완료된 입력, 명단에 없는 ID, 중복·역순 입력은 무시됩니다. 호스트의 입력 대기 한도는 256건입니다. 호스트가 완성된 입력을 읽은 뒤 300ms가 지나면 이동이 풀립니다. 웹은 이동 중에 약 20ms 간격으로 전송하고 포커스를 잃으면 축을 0으로 보냅니다. `players[].lastSequence`와 `lastJumpId`를 확인하면 누가 보낸 입력이 어디까지 반영됐는지 알 수 있습니다.

### 4.4 상태를 웹에 전달하기

- 물리는 약 50Hz입니다. 실시간 전체 상태는 틱 0, 이후 50ms 전송 시한에 도달한 첫 물리 틱, 마지막 틱에 나옵니다. `--replay`의 매 틱 출력과 전송 빈도가 다릅니다. 틱이 1씩 증가한다고 가정하지 마세요.
- `world_snapshot`의 `players`, `jellies`, `bodies`, `rotors`, `hidden`, `pudding`과 모드별 추가 필드를 보존합니다. 웹에서는 `welcome.playerId`로 카메라 대상을 찾고, 새 전체 상태에서 빠진 개체를 지웁니다.
- `game_event`는 경기·세대·`eventId`별로 한 번만 적용합니다. `playerId`는 이벤트 대상이며 공유 월드 이벤트에서는 빈 문자열일 수 있습니다.
- IPC 출력의 상한이 WebSocket보다 큽니다. 6.2절의 조각 형식을 웹과 합의하고 최종 직렬화한 크기를 검사합니다. 상태가 크면 한 번의 `SendAsync`로 그대로 전달할 수 있다는 가정을 피합니다.

## 5. 종료와 장애 처리

### 정상 종료

전용 호스트에서는 **현재 방·경기·세대의 최상위 `match_result` 한 건과 종료 코드 0**을 모두 확인해야 합니다. 표준 입력을 먼저 닫으면 파이프 단절로 끝날 수 있습니다. 표준 출력을 EOF까지 읽으면서 표준 오류도 계속 소비한 뒤 프로세스를 회수합니다. 최종 스냅샷에 포함된 `result`는 표시용입니다. 두 결과의 틱·점수·순위가 다르면 저장을 보류하고 기록을 남깁니다.

```json
{
  "version": 1, "type": "match_result", "matchId": "dedicated-1", "hostGeneration": 4,
  "reason": "timeout", "tick": 50, "winnerId": "p1",
  "standings": [{"playerId":"p1","rank":1,"score":0},{"playerId":"p2","rank":2,"score":0}]
}
```

`(roomId, matchId, hostGeneration)`을 결과 저장의 고유 키로 쓰는 것을 권장합니다. 재시도해도 점수가 두 번 반영되지 않게 합니다. 전원 탈락처럼 `winnerId`가 생략되는 경우가 있으므로 1위의 ID를 강제로 채우지 않습니다. 저장된 결과와 최종 상태를 짧게 보관해 늦은 요청에도 같은 결과를 돌려줍니다.

### 중단과 재시작

```jsonl
{"version":1,"hostGeneration":4,"matchId":"dedicated-1","type":"match_abort"}
{"version":1,"hostGeneration":4,"matchId":"dedicated-1","type":"host_stopped","reason":"aborted","tick":0}
```

첫 줄은 서버의 중단 요청이고 둘째 줄은 시작 전 중단에 대한 호스트 응답입니다. 진행 중이면 완료한 틱이 돌아옵니다. 중단을 결정하면 새 입력·결과 등록을 막고 응답과 종료를 제한 시간 동안 기다립니다. 응답이 없으면 해당 자식만 종료하고 회수합니다. 방에 `match_aborted`를 알리고 대기실로 복귀시킵니다. 재경기는 새 ID, 새 세대, 새 프로세스로 시작합니다.

**퇴장 정책 합의가 필요합니다.** 현재 전용 호스트 IPC v1에는 개별 참가자를 제거하는 `player_left` 명령이 없습니다. 이를 자식에게 쓰면 알 수 없는 제어 메시지가 됩니다. 초기 통합에서는 경기 무효화가 필요한 퇴장에 `match_abort`를 쓰도록 권장합니다. 남은 인원으로 계속 진행하려면 코어 담당자와 별도 규격을 정합니다.

| 자식 종료 코드 | 관측되는 상황 | 서버에서 확인할 것 |
| ---: | --- | --- |
| 0 | 경기 정상 종료 | 최상위 결과 한 건과 현재 세대를 확인합니다. |
| 2 | 실행 인자 오류 | `--live` 뒤에 콘텐츠 폴더 하나가 들어갔는지 봅니다. |
| 3 | `invalid_request`, 잘못된 프레임·명단·설정·제어 | 길이 헤더, UTF-8, 두 경기 ID, 명단, 예약 시각 쌍을 확인합니다. |
| 4 | `map_error` | 콘텐츠 35개의 해시, 권한, `fixedSeconds`를 검사합니다. |
| 5 | `version_mismatch` | 프로토콜, `stage9`, 모드별 `rulesVersion`을 확인합니다. |
| 6 | 파이프 단절, 출력 대기 4MiB 초과 | 입력 스트림 조기 종료, 느린 웹 송신 때문에 멈춘 출력 읽기를 점검합니다. |
| 7 | 서버가 중단 요청 | `host_stopped`와 틱을 기록하고 정상 결과 등록을 생략합니다. |
| 8 | 초기화·승인 각각 30초 초과 또는 출력 정체·마지막 출력 대기 2초 초과 | 준비가 끝나지 않은 연결과 파이프를 확인합니다. |
| 9 | 기타 실행 오류 | 표준 오류와 실행 환경을 코어 담당자에게 전달합니다. |

초기화 식별자가 유효하면 준비 실패 시 `host_failed.reason`과 `exitCode`를 받을 수 있습니다. 손상된 헤더나 식별자, 강제 종료에서는 응답이 없을 수 있습니다. EOF나 프로세스 종료도 반드시 감시합니다. 정상 조건을 충족하지 못한 경우 해당 방만 중단합니다.

## 6. 앱이 참가한 방과 웹 중계

이 절의 앱 메시지는 현재 C++ 클라이언트가 기대하는 형식입니다. 기존 웹의 방장 승계와 별개로, 웹이 먼저 입장해도 검증된 앱 한 대에만 경기 판정 권한을 부여합니다. 첫 시험 범위는 같은 LAN입니다. 서버에 앱 호스트 지원을 추가할 때는 먼저 전원을 `Relay`로 연결해 입장부터 결과까지 검증한 뒤 앱끼리의 직접 연결을 추가하는 순서를 권장합니다.

### 6.1 배정부터 시작까지

1. 앱은 아래 `join`을 전송합니다. `clientType="game"`에는 웹과 앱이 모두 들어올 수 있습니다. 서버는 3.1절에 따라 지원 정보를 읽고 앱 빌드의 호스트 자격을 확인합니다. 웹은 항상 게스트로 취급합니다.
2. `welcome.playerId`를 발급합니다. 앱은 2초마다 `ping.clientTimeMs`를 보냅니다. 기존 `SendPongAsync`에서 `pong.clientTimeMs`를 그대로 돌려주고 현재 `serverTimeMs`도 포함합니다. 앱은 최근 요청과 맞는 응답을 사용하고 6초 동안 응답을 못 받으면 방을 닫습니다.
3. 앱이 있는 방에서는 방장의 입장 순서와 무관하게 서버가 자격 있는 앱 한 대를 고릅니다. 모든 참가자에게 아래 형태의 `host_assigned`를 보냅니다. `roomId`는 `join.room`과 같고, `players`에는 `hostId`와 수신자의 ID가 모두 있어야 합니다. 전용 호스트 IPC의 명단 필드 이름은 `participants`입니다.

```json
{"type":"join","room":"room-a","nickname":"Blue","clientType":"game","hostProtocol":1,"canHost":true,"mapVersion":"stage9"}
```

```json
{
  "type":"host_assigned", "roomId":"room-a", "matchId":"a-12",
  "hostId":"h", "hostGeneration":12,
  "players":[{"id":"h","name":"Blue"},{"id":"g","name":"Red"},{"id":"w","name":"Web"}],
  "config":{
    "version":1, "type":"match_config", "matchId":"a-12", "mapVersion":"stage9",
    "rulesVersion":"classic-1", "mode":"classic", "seed":47, "targetType":0,
    "targetLevel":4, "limitSeconds":150, "fixedSeconds":0.019999992102384567
  }
}
```

이후 경기 제어에는 `matchId`와 `hostGeneration`을 붙입니다. `routeVersion`은 참가자 한 명의 경로 변경을 구분합니다. 처음 확정할 때 양수로 발급하고 확정 전 요청은 0을 사용합니다.

| 순서 | 서버가 할 일 |
| --- | --- |
| 1. 호스트 주소 | 지정 호스트의 `host_endpoint.available`과 성공 시 `address`를 확인합니다. 주소는 `IPv4:포트`입니다. 직접 연결이 불가능하면 게스트별로 `Relay`를 확정합니다. 웹은 항상 `Relay`입니다. |
| 2. 직접 연결 제안 | 방·경기·세대·참가자에 묶인 일회용 참가권을 만들어 호스트에 `direct_ticket`을 먼저, 앱 게스트에 `direct_offer`를 보냅니다. 양쪽에 `playerId`, `ticket`, `serverTimeMs`, `expiresAtMs`를 넣고 제안에만 `address`를 추가합니다. 참가권을 로그에 남기지 않습니다. |
| 3. 경로 확정 | 앱끼리 `ws://주소/jelly-direct`에서 `direct_hello`와 `direct_ack`를 주고받습니다. 서버가 호스트와 해당 게스트의 `direct_ready.playerId`를 모두 받으면 두 연결에 `route_commit`을 보냅니다. `playerId`, `route`, `routeVersion`을 포함합니다. 경로 문자열은 `Direct` 또는 `Relay`입니다. |
| 4. 준비 확인 | 각 `world_ready`에서 `mapVersion`, `rulesVersion`, `assetsReady`, `routesReady`를 확인합니다. `world_failed`가 오면 취소합니다. 앱은 배정 후 60초 동안 시작 승인이 없으면 실패 처리합니다. |
| 5. 시작 승인 | 모두 준비되면 `match_start`에 `serverTimeMs`와 `startAtMs`를 함께 넣습니다. 앱은 왕복 시간의 절반을 반영합니다. 같은 경기에서 별도의 전용 프로세스를 띄우지 않습니다. |

```jsonl
{"type":"route_commit","matchId":"a-12","hostGeneration":12,"playerId":"w","route":"Relay","routeVersion":1}
{"type":"world_ready","matchId":"a-12","hostGeneration":12,"mapVersion":"stage9","rulesVersion":"classic-1","assetsReady":true,"routesReady":true}
{"type":"match_start","matchId":"a-12","hostGeneration":12,"serverTimeMs":10000,"startAtMs":13400}
```

### 6.2 입력 중계와 큰 상태

- 게스트의 `player_input`은 해당 연결이 현재 `Relay`로 확정된 경우에만 서버에서 중계합니다. 경기·세대·경로 버전을 검사하고 `senderId`를 발신 연결의 ID로 지정합니다.
- 지정 호스트는 직접 연결 대상에게 상태와 이벤트를 보냅니다. 중계 대상이 있으면 `world_snapshot`, `snapshot_chunk` 또는 `game_event`의 공통 본문을 서버에 한 번 보냅니다. 공통 본문에는 `routeVersion`이 없습니다. 서버는 **현재 호스트 연결**에서 받은 메시지만 수락하고 중계 대상별 `routeVersion`을 붙입니다. 대기 중 경로가 바뀌면 이전 메시지를 버립니다.
- 전용 호스트의 큰 상태를 웹으로 보낼 때도 앱의 `PackState`와 같은 조각 형식을 쓰는 방안을 권장합니다. `hostGeneration`과 `routeVersion`을 뺀 코어 JSON을 UTF-8 문자 경계에서 최대 28,000바이트씩 나눕니다. 각 조각은 `type="snapshot_chunk"`, `matchId`, `hostGeneration`, `tick`, 0부터 시작하는 `index`, 전체 `count`(최대 96), JSON 문자열 `data`와 수신자별 `routeVersion`을 담습니다.
- 앱은 경로 버전 추가를 위해 128바이트를 남깁니다. C# 직렬화 과정에서 따옴표와 한글의 이스케이프 때문에 메시지가 커질 수 있습니다. 최종 UTF-8 크기가 65,536바이트를 넘으면 조각 크기를 줄이고 `count`를 다시 산출합니다.
- 수신자는 같은 경기·세대·경로 버전·틱의 `data`를 `index` 순으로 합친 후 JSON을 한 번 파싱합니다. 내부의 `type`, `matchId`와 `tick`을 다시 검사합니다. 완성되지 않은 상태의 일부만 화면에 적용하지 않습니다.

### 6.3 경로 장애와 종료

- `route_request`의 `playerId`, 현재 `routeVersion`, `route="Relay"`와 `reason`을 확인합니다. 양쪽이 동시에 요청해도 해당 게스트의 버전만 한 번 올립니다. 늦은 직접 연결 성공보다 중계 요청을 우선합니다. `route_query`에는 현재 확정값을 다시 보내고 `snapshot_request`는 호스트에 전달합니다. 게스트는 12초간 완전한 상태를 받지 못하면 `guest_timeout`을 보내고 퇴장합니다.
- 일반 게스트가 나가면 `player_left.playerId`를 호스트에게 알려 해당 캐릭터를 정리합니다. 호스트의 `app_background`, 소켓 종료 시에는 `match_aborted`로 방 전체에 알리고 결과 저장 없이 끝냅니다. 경기 중 호스트 이전은 지원 범위에서 제외합니다. 권한 회수에는 `host_revoked`, 경로 자격 거절에는 `route_denied`를 사용합니다.
- 앱 경기의 `match_result`는 현재 호스트의 서버 연결에서만 접수합니다. 검증·저장 후 직접 연결 참가자를 포함한 전원에게 `/ws/jelly`로 보냅니다. 여기에는 전용 프로세스의 종료 코드 검사가 없습니다.
- 대기실로 돌아가는 `phase_update`에 종료한 `matchId`와 `hostGeneration`을 넣습니다. 결과보다 먼저 도착하면 앱 게스트가 최대 3초 동안 1초 간격으로 `snapshot_request`를 보냅니다. 호스트가 이미 나가도 서버가 보관한 최종 전체 상태나 검증된 결과를 재전송합니다.

### 6.4 웹 담당자와 맞출 동작

JellyPang에 포함된 `JellyGameWeb-main/`을 기준으로 합니다. 웹 담당자는 서버 구현 중에도 재생 기록으로 표시를 확인할 수 있습니다.

| 위치 | C++ 방에서 확인할 동작 |
| --- | --- |
| `public/mp/jelly-mp-bridge.js` | `canHost=false`로 입장하고 최상위 `welcome`, 준비·투표·시작 응답을 처리합니다. `welcome` 처리 직후 호출되는 `sendCurrentStateNow`부터 위치·점수 보고를 끕니다. `sendGameToHost`의 로컬 판정을 건너뛰고 서버에 `player_input`을 보냅니다. |
| `public/mp/jelly-host-engine.js` 및 브리지의 호출부 | 웹이 첫 입장자이거나 `host_changed`를 받아도 `startFresh`, `takeOver`로 JS 판정을 시작하지 않습니다. 기존 웹 방에서는 방장 선출과 승계를 유지합니다. |
| `src/scenes/WorldPlaySceneBase.ts` | `stepPlayWorld`의 `suspendAdvance`로 로컬 `ctx.game.advance`를 멈추고 수신한 상태를 그립니다. `welcome.playerId`로 자기 캐릭터를 찾습니다. |
| `src/scenes/SurvivalScene.ts` 및 `survivalLocal` | 별도 이동·점프·착지·낙하 계산도 분리합니다. 키보드와 터치 입력은 유지하고 발판·생존·점수는 호스트 상태를 표시합니다. |

웹 전용 방의 `hostKind`와 경로는 4.3절의 제안입니다. 앱 호스트가 있는 방은 6.1절처럼 실제 명단에 있는 `hostId`를 사용합니다. 준비 실패, 조각 재조립, 중단과 최종 결과 재전송을 두 경로에서 각각 확인합니다. 모의 시험의 `connected`, `report`, `match_interrupted`는 시험용입니다. 실제 중단 통지는 `match_aborted`로 맞추는 것을 권장합니다.

## 7. 시험 순서와 인수 기준

### 7.1 전달본만으로 실행하는 시험

Python 3.7 이상은 표준 라이브러리만 사용합니다. 웹 모의 시험은 Node.js 18과 `ws` 8을 사용합니다. `node -p "require.resolve('ws')"`로 확인하고 모듈이 없으면 시험 폴더에서 `npm install --no-save --package-lock=false ws@8`을 실행합니다. 종료 코드 77은 시험 생략입니다.

```bash
python3 -B examples/HeadlessProcessTest.py ./linux-x86_64/JellyGameHeadless content examples
python3 -B examples/HeadlessIpcTest.py ./linux-x86_64/JellyGameHeadless content examples
node examples/HeadlessWebRoomTest.cjs ./linux-x86_64/JellyGameHeadless content examples
```

```powershell
python -B .\examples\HeadlessProcessTest.py .\windows-x64\JellyGameHeadless.exe content examples
python -B .\examples\HeadlessIpcTest.py .\windows-x64\JellyGameHeadless.exe content examples
node .\examples\HeadlessWebRoomTest.cjs .\windows-x64\JellyGameHeadless.exe content examples
```

두 Python 시험은 각각 `OK`가 나와야 합니다. 분할 헤더, 한글 중간 분할, 연속 입력, 잘못된 길이, 준비 실패, 중복·만료 입력, 중단을 확인합니다. Node 시험은 `127.0.0.1`에서 네 연결과 두 방을 띄웁니다. A방은 클래식 → 잡아먹기 → 색채우기, B방은 서바이벌 도중 강제 종료 → 새 세대에서 재경기를 진행합니다. 마지막에 `four clients, four results, one interruption`과 A방의 틱 진행이 나와야 합니다.

이번 전달본은 Linux에서 `--replay`의 71개 출력이 동봉 기록과 바이트 단위로 일치했습니다. .NET 7 예제 3건과 Python 시험 4건·6건이 모두 통과했습니다. Node 모의 시험에서 한 방의 호스트가 중단된 뒤 다른 방은 틱 50까지 진행했고 정상 결과는 총 4건이었습니다.

### 7.2 실제 JellyPang에서 확인할 항목

| 완료 | 시험 | 통과 조건 |
| --- | --- | --- |
| ☐ | 기존 웹 유지 | 기존 웹에서 `relay_welcome`과 JS 방장 승계가 유지됩니다. C++ 방에서는 JS 판정과 점수 보고가 실행되지 않습니다. |
| ☐ | 앱 방 조회·입장 | `GET /api/modes`가 네 모드를 반환합니다. 방 생성·목록 조회 후 `welcome.playerId`로 대기실에 들어가 10초 이상 유지하고 재입장합니다. |
| ☐ | 준비·투표·배정 | 두 접속자의 명단과 모드가 일치합니다. 웹이 먼저 입장해도 자격 있는 앱이 경기 호스트가 되고, 방장 변경만으로 새 경기나 새 판정자를 만들지 않습니다. |
| ☐ | 일반 중계와 분리 | C++ 방에서 `relay.payload`, 임의 에코, `room_meta`로 경기 단계를 바꾸거나 다른 참가자의 결과를 확정할 수 없습니다. |
| ☐ | 웹 2명과 채팅 1명 | 참가자는 2명, 자식은 1개입니다. 한 명의 준비를 늦추면 시작하지 않습니다. |
| ☐ | 네 모드 각각 실행 | 두 화면의 마지막 틱·순위·점수와 서버 결과가 같고 경기당 한 번만 기록됩니다. |
| ☐ | 입력 검증 | 다른 사람의 `senderId`, 이전 세대, 역순 입력, 웹의 직접 결과 제출이 판정에 반영되지 않습니다. |
| ☐ | 큰 상태와 느린 연결 | 한글 포함 65,536바이트 초과 상태가 복원되고 다른 연결의 진행이 유지됩니다. |
| ☐ | 두 방 동시 경기와 강제 종료 | 한 자식만 종료했을 때 그 방의 결과는 0건이고 다른 방은 정상 종료합니다. |
| ☐ | 재경기와 늦은 응답 | 같은 연결에서 새 경기·세대로 시작합니다. 이전 결과를 재전송해도 중복 저장이나 새 화면 덮어쓰기가 없습니다. |
| ☐ | Windows·Android·웹 혼합 | 앱 호스트를 교대합니다. 앱 게스트의 직접 경로가 끊길 때 그 게스트만 중계로 바뀌고 웹 입력은 유지됩니다. |
| ☐ | 호스트 앱 백그라운드·서버 종료 | 중단 경기는 정상 결과로 남지 않습니다. 종료 후 자식 프로세스와 읽기 작업이 남지 않습니다. |

오류를 전달할 때 사용한 ZIP의 SHA-256, OS, 서버 커밋, 방·경기·세대, 모드·시드, 프로세스 ID, 마지막 메시지 종류와 틱, 종료 코드, 표준 오류를 함께 남깁니다. 정상 종료의 `peakQueue`, `discarded`, `expired`, `maxConsecutiveLate`, `maxDelayUs`는 입력 적체와 실행 지연을 구분할 때 유용합니다. 참가권이나 인증 정보는 제외합니다.

## 8. 코어 담당자가 전달본을 갱신할 때

JellyGame-OpenGL 저장소 루트에서 실행합니다. 기존 `build/headless-integration/JellyGameHeadless-Stage8.zip`과 옆의 `SHA256SUMS`가 필요합니다. 이 명령은 기존 릴리스의 체크섬, 콘텐츠 목록과 저장소의 시험·스키마 일치 여부를 확인하고 안내서와 C# 예제를 넣습니다. C++ 실행 파일은 다시 빌드하지 않습니다.

```bash
python3 -B tools/server-handoff/pack.py
```

`build/server-handoff/`에 `JellyPang-Server-Kit-v1.zip`과 `JellyPang-Server-Kit-v1.zip.sha256`이 생성됩니다. 새 폴더에 풀어 1절과 7.1절을 반복한 뒤 **이 두 파일을 함께 전달**합니다. `build/`는 Git 관리에서 제외되므로 저장소를 pull해도 실행 파일과 ZIP은 내려오지 않습니다. 수정한 안내서는 ZIP 안의 `README.md`에 포함됩니다. 원본 ZIP이나 별도 작업 순서 문서를 함께 전달할 필요는 없습니다.

| 저장소에서 다시 확인할 위치 | 기준이 되는 내용 |
| --- | --- |
| `tools/server-handoff/IpcSmoke/`, `docs/CPP_공통_게임_코어/JellyPang_서버_개발자_연동_가이드.md` | C# 예제와 이 안내서의 원본 |
| `hosts/headless/ControlPipe.cpp`, `LiveMatch.cpp`, `HeadlessMatch.cpp` | 바이너리 프레임, 시간 제한, 입력 처리, 경기 종료 |
| `src/OnlineGame.cpp`, `OnlineMatch.cpp`, `ConnectionRouter.cpp` | 앱의 방 제어, 경로 변경, 조각 분할과 복원 |
| `tests/fixtures/core/`, `tests/HeadlessWebRoomTest.cjs` | 메시지 스키마, 콘텐츠 목록과 모의 경기 검증 |
