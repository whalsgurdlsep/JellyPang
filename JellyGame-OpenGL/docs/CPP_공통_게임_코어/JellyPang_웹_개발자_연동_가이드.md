# JellyPang 통합 웹 개발 가이드

> 2026년 12월 24일 이후 방 진행, 추첨과 네 모드의 구현 기준은 [웹 기준 멀티플레이 확정 사양](웹_기준_멀티플레이_확정_사양.md)을 따른다. [S22 검증 기록](웹_기준_멀티플레이_S22_검증.md)에 적용한 변경과 남은 연동 범위를 정리했다. 서버 `7408119`용 [통합 패치](JellyGameServer_df08f80_웹_규칙_통합.patch)는 별도로 적용한다.

2026-12-23 · 호스트 확장판 · WASM 9-7 · JellyPang `4b6711d` · JellyGame-OpenGL-Server- `9d95dee` · 코어 v1 · 맵 `stage9`

**웹 코드는 `JellyPang/JellyGameWeb-main/`에서 개발합니다.** 먼저 3절의 재생 파일을 표시하고 전달 ZIP에서 웹 호스트 시험을 실행합니다. 첫 연동 목표는 웹 두 명 중 한 명만 WASM 판정을 맡아 클래식 경기와 재경기를 끝내는 것입니다. 서버의 분산 중계 구현을 기다리는 동안 이 두 작업을 병행할 수 있습니다.

| 작업 순서 | 담당 범위와 완료 조건 |
| --- | --- |
| 1. 기준 확인 | 기존 JS 방에서 입장·방장 승계·재접속·싱글 전환을 기록합니다. |
| 2. 화면 출력 | 오프라인 예제, 중계로 받은 상태, 자기 워커 출력을 같은 표시 함수로 처리합니다. |
| 3. 웹 WASM | 모의 중계 2인·4인 → 실제 C++ 시험 방 순서로 진행합니다. 방에 판정 워커 한 개, 게스트의 판정 워커 0개를 확인합니다. |
| 4. 앱·전용 호스트 | 웹이 먼저 접속해도 배정된 앱이나 전용 자식이 판정하면 모든 브라우저는 게스트로 동작합니다. |
| 5. 통합 검증 | 네 모드, 다중 방, 준비 실패·탭 전환·중단·재경기·터치와 장시간 비용을 검증합니다. |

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

## 1. JellyPang 기존 방 실행과 C++ 시험 주소 설정

다음 두 터미널은 기존 JS 방의 회귀 시험용입니다. 두 터미널 모두 JellyPang 저장소 루트에서 시작합니다. `git rev-parse --short HEAD`로 작업 기준을 기록합니다. Node.js 22.12 이상을 권장하며 Node.js 24와 .NET SDK 7.0.410으로 빌드를 확인했습니다. 잠금 파일의 Vite 8은 Node.js `^20.19.0 || >=22.12.0`을 요구합니다.

**터미널 1 — ASP.NET 서버**

```sh
cd WebsocketServer/WebsocketServer
dotnet run --no-launch-profile --urls http://127.0.0.1:5000
```

**터미널 2 — 웹 개발 서버**

```sh
cd JellyGameWeb-main
npm ci --ignore-scripts
VITE_SERVER_URL=http://127.0.0.1:5000 npm run dev
```

PowerShell에서는 같은 폴더에서 `npm.cmd ci --ignore-scripts`를 실행하고 다음 두 줄로 시작합니다.

```powershell
$env:VITE_SERVER_URL = "http://127.0.0.1:5000"
npm.cmd run dev
```

- 위 설치 명령은 기존 콘텐츠로 웹을 실행하고 빌드하는 경우에 사용합니다. 미디어 변환 도구의 설치 스크립트도 생략됩니다.
- Vite가 출력한 주소를 열고 개발자 도구의 Network에서 `/api/status`, `/api/rooms`와 게임 소켓 `/ws/jelly`를 확인합니다. `vite.config.ts`는 시작할 때 `VITE_SERVER_URL`을 읽어 `/api`와 `/ws`를 프록시합니다. 대상 변경 후 Vite를 재시작합니다. 이 설정만으로 C++ 방이 활성화되지는 않습니다.
- 두 브라우저 창으로 같은 방에 입장해 `relay_welcome`, `relay.payload`, 첫 참가자 퇴장 시 `host_changed`를 기록합니다. 현재 `GET /api/modes`는 404입니다. C++ 서버 `9d95dee`는 이미 `/api/modes`에 `classic`을 제공합니다. 개발자 도구에서 연결한 서버가 어느 쪽인지 먼저 확인합니다.

**통합 배포 확인**　`JellyGameWeb-main/`에서 다음 명령을 실행합니다. `public/mp/`의 일반 JavaScript도 별도로 검사합니다.

```sh
node --check public/mp/jelly-host-engine.js
node --check public/mp/jelly-mp-bridge.js
npm run build
```

서버는 시작할 때 `JellyGameWeb-main/dist/index.html`을 확인합니다. 최초 빌드 뒤 터미널 1의 서버를 재시작하고 `http://127.0.0.1:5000/`에서 `/mp/jelly-mp-bridge.js`와 `/content/play.json`까지 200인지 확인합니다. `/api/status`의 `ready`는 정적 웹 제공 준비를 나타냅니다. 참가자별 경기 준비는 5절의 `world_ready`로 확인합니다. `dist/`와 `node_modules/`는 커밋에서 제외합니다.

### C++ 시험 서버로 전환

서버 담당자에게 분산 중계를 지원하는 시험 주소를 받습니다. 예를 들어 C++ 서버를 5001 포트에 띄운 경우 `JellyGameWeb-main/`에서 `VITE_SERVER_URL=http://127.0.0.1:5001 npm run dev`로 시작합니다. PowerShell에서는 1절의 환경 변수만 바꿉니다. C++ 서버는 정적 웹 파일을 제공하지 않으므로 Vite 주소로 접속합니다. `/api/time`과 `/api/status`가 없는 구성에서는 `ping/pong`으로 시차를 보정하고 `/api/rooms`로 방을 확인합니다.

`VITE_SERVER_URL`은 프록시 대상만 바꿉니다. `connectToSelectedServer` 실행 전에 기존 JS 릴레이와 C++ 경기 연결을 명시적으로 분기하는 기능도 추가합니다. C++ 방에서 `relay_welcome`을 받으면 잘못된 서버로 안내하고 접속을 정리합니다. 현재 C++ 서버는 내부 판정만 지원하므로 새 배정 필드를 받기 전에는 임의로 워커를 시작하지 않습니다.

## 2. 현재 코드에서 먼저 읽을 경로

아래 웹 경로는 모두 `JellyGameWeb-main/` 기준입니다. `index.html`이 `public/mp/`의 JS 두 파일과 `src/main.ts`를 로드합니다. **전경의 두 프레임 루프와 별도 백그라운드 갱신을 모두 점검합니다.** 통신 쪽과 씬 쪽을 함께 점검해야 로컬 판정과 중복 표시를 막을 수 있습니다.

| 현재 진입점 | 동작과 변경할 곳 |
| --- | --- |
| `public/mp/jelly-mp-bridge.js`의 `connectToSelectedServer`, `sendGameToHost` | 현재 첫 게임 참가자가 방장이 됩니다. 나머지는 `relay`로 방장에게 `request_sync`를 보냅니다. 연결 전에 기존 방과 C++ 시험 방을 구분하고 기존 게임 소켓을 재사용합니다. |
| `public/mp/jelly-host-engine.js`와 브리지의 `startFresh`, `takeOver` 호출부 | 기존 방의 준비·투표와 방장 승계를 유지합니다. C++ 방에서는 첫 접속이나 `host_changed`로 JS 엔진을 시작하지 않습니다. |
| 브리지 `tick` → `handleScreenAndNetwork`, `syncMultiplayerToEngine` | 통신·상태 보고와 일부 오버레이를 담당합니다. C++ 게스트는 입력만, 지정 웹 호스트는 워커의 출력도 전송합니다. |
| `src/main.ts`의 `window.__jellyDebug.syncMultiplayer` → `src/scenes/SceneManager.ts`의 `syncMultiplayer` | `src/scenes/types.ts`의 `MultiplayerSyncState` 일부를 `ctx.mp`에 합칩니다. 경기 방식과 현재 경기 식별자를 명시하고, 이전 값은 퇴장·전환 시 직접 비웁니다. |
| `src/main.ts`의 `frameLoop` → `SceneManager.step` → 모드별 씬 | 키·터치 처리, 씬 갱신·렌더링 경로입니다. 씬 진입 전의 `Command.Restart`와 `game.restart`도 C++ 경기에서 차단합니다. |
| `src/scenes/WorldPlaySceneBase.ts`의 `stepPlayWorld`와 `renderPlayWorld` | `suspendAdvance`로 로컬 진행을 멈춰도 그리기는 로컬 게임·물리·카메라 값을 읽습니다. 수신 상태로 그리는 경로를 추가합니다. |

기존 JS 방의 서버 쪽에서 대응되는 파일은 저장소 루트 아래 `WebsocketServer/WebsocketServer/`의 `Program.cs`, `Handlers/RelayWebSocketHandler.cs`, `Services/RelayServerService.cs`입니다. 현재 `/ws/jelly`와 `/ws/relay`는 같은 범용 릴레이를 사용하고 `/ws`는 채팅용입니다. `target="host"`의 목적지는 방장 소켓입니다. 현재 서버에 새 입력 형식을 보내도 C++ 프로세스로 전달되지 않습니다.

### 최신 통합 웹에서 분리해야 하는 경로

| `4b6711d`에서 확인한 코드 | 확장 경기에서의 변경 |
| --- | --- |
| `src/main.ts`의 `stepBackgroundSimulation`, `SceneManager.stepSimulationOnly`, 브리지의 `ensureBackgroundTickHook` | 숨김 탭의 기존 20Hz 갱신·상태 보고를 C++ 방에서 중단합니다. UI 갱신과 생존 신호는 분리합니다. 백그라운드 작업자와 WASM 판정 워커를 구분합니다. |
| `ClassicScene`·`EatBattleScene`의 `syncWorldMatchAndJellies`, `PhysicsWorld.setJellySyncConfig` | 기존 `world_jelly_eat`·`world_jelly_consumed`, `applyWorldJellies`와 로컬 젤리 판정을 끕니다. 기존 숫자형 `worldMatchId`와 젤리 번호를 문자열 `matchId`·`jellies[].id`에 섞지 않습니다. |
| `src/scenes/types.ts`의 `MultiplayerSyncState.isHost`, `myId`, `localBump` | 기존 JS 방장 여부와 C++ 경기 역할을 분리합니다. 역할·경기·세대·경로를 별도로 보관하고 로컬 밀치기·레벨·색 보정이 수신 상태를 덮지 않게 합니다. |
| `WorldPlaySceneBase.renderPlayWorld`의 `remotePlayerClips`와 브리지의 `supportsNativeRemoteBears` 분기 | 원격 캐릭터를 WebGL 씬과 오버레이 중 한 경로에만 그립니다. HUD와 효과는 ID별 한 번만 표시합니다. |
| `sessionToken`, `rejoinableRoom`, `msg.rejoined`, `host_changed` | 기존 방의 재진입과 승계는 유지합니다. C++ 방에서 새로고침은 새 연결입니다. 이전 토큰만으로 호스트 권한을 복원하거나 로컬 월드를 되살리지 않습니다. |

## 3. 첫 변경 — 서버 없이 상태를 화면에 표시하기

### 전달 ZIP 준비

`JellyPang-Web-Kit-4b6711d.zip`과 `.zip.sha256`을 같은 폴더에 둡니다. ZIP을 받은 폴더에서 `sha256sum -c JellyPang-Web-Kit-4b6711d.zip.sha256`을 실행합니다. PowerShell에서는 `Get-FileHash .\JellyPang-Web-Kit-4b6711d.zip -Algorithm SHA256` 결과를 체크섬 파일의 첫 값과 대조합니다.

ZIP을 JellyPang 옆의 `JellyPang-Web-Kit-4b6711d/`에 풉니다. **JellyPang 루트**에서 다음을 실행합니다. Node.js 기본 모듈만 사용합니다.

```sh
node ../JellyPang-Web-Kit-4b6711d/verify-fixtures.mjs ./JellyGameWeb-main
```

검사기는 ZIP 내부 파일의 SHA-256, 화면용 예제, 네 모드와 실시간 클래식의 상태·이벤트·결과, 웹 `public/content/play.json`과 젤리 ID·템플릿 호환성을 검사합니다. 통과 후 실제 화면 검사를 진행합니다.

| 파일 | 웹 개발자가 확인할 내용 |
| --- | --- |
| `fixtures/playback.json` | 화면 전용 예제입니다. `localPlayerId="me"`로 시점을 고정합니다. 틱 0에서 상대·나와 젤리 2개, 틱 50에서 나·상대와 젤리 1개, 틱 100에서 나와 젤리 1개가 보입니다. |
| `fixtures/replay/*.jsonl` | C++ 전용 호스트의 모드별 1초 재생 출력입니다. 한 줄에 메시지 하나가 들어 있습니다. `p1`과 `p2` 시점을 각각 확인합니다. |
| `fixtures/replay/*.json` | 위 재생의 설정·참가자·입력·스텝입니다. 초기 모드와 맵·규칙 버전을 확인할 때 씁니다. |
| `fixtures/classic-live.jsonl` | 실시간 출력에서 상태·이벤트·결과를 추린 파일입니다. 틱 사이 간격이 일정하지 않은 경우를 확인합니다. |
| `fixtures/core.schema.json` | 코어 메시지의 JSON Schema입니다. 대기실과 경로 제어 메시지는 5절에서 따로 다룹니다. |

### 브라우저 재생 구현

1. 개발 모드에서만 표시하는 파일 선택기와 다음 틱 버튼을 붙입니다. `File.text()`로 읽으면 `public/`에 자료를 넣지 않아도 됩니다. Vite는 `public/` 파일을 배포 결과에 복사합니다.
2. 아래 예시처럼 읽고 파일 순서대로 한 건씩 상태 표시 함수에 넘깁니다. 자동 재생은 틱 차이에 `fixedSeconds`를 곱해 간격을 정합니다. 네트워크 경로는 6절의 검사를 통과한 메시지만 같은 표시 함수에 넘깁니다. 재생 파일에는 `welcome`과 `route_commit`이 없고 파일 종류에 따라 `hostGeneration`이나 `routeVersion`도 없습니다.
3. 전체 상태, 일회성 이벤트, 최종 결과를 구분합니다. 새 파일을 열 때 이전 경기 개체·보간·이벤트·결과를 비웁니다.

```ts
async function readRecording(file: File) {
    const raw = (await file.text()).trim()
    if (file.name.endsWith(".jsonl")) {
        return raw.split(/\r?\n/).filter(Boolean).map(line => JSON.parse(line))
    }
    const recording = JSON.parse(raw)
    if (!Array.isArray(recording.snapshots)) {
        throw new Error("playback.json 또는 출력 .jsonl 파일을 선택하세요.")
    }
    return recording.snapshots
}
```

각 모드 재생에는 틱 0~50의 전체 상태 51개와 `match_result` 한 건이 있습니다. 서바이벌은 `p2`가 100점으로 1위, 나머지는 `p1`이 0점으로 1위입니다. 실시간 클래식은 같은 마지막 틱까지 상태 21개입니다. 이 수치는 동봉한 1초 경기의 기대값이며 일반 경기의 순위나 종료 조건으로 사용하지 않습니다.

## 4. 화면과 입력을 연결하는 방법

### 전체 상태를 읽기 전용으로 변환

`src/` 아래에 수신 데이터를 화면용으로 변환하는 TypeScript 모듈을 추가하는 방식을 권장합니다. 기존 브리지의 `syncSnapshot`은 `x`, `y`, `z`, `yaw`, `scaleLevel` 등을 기대하므로 코어의 `players`를 그대로 넘기면 좌표와 크기를 잘못 읽습니다.

| 코어 값 | 웹에 적용할 규칙 |
| --- | --- |
| `players[].id` | 접속 시 보관한 `welcome.playerId`와 같은 항목으로 카메라·HUD를 고정합니다. 내 ID가 없으면 관전·퇴장 상태를 확인하고 다른 사람으로 자동 변경하지 않습니다. |
| `position`, `rotation` | 각각 `[x,y,z]`, `[x,y,z,w]` 순서입니다. 런타임 좌표에 맵 로더의 `worldVector`를 다시 적용하지 않습니다. 웹 원본 `spawn.z`는 약 +52.7이고 클래식 틱 0의 `p1.position[2]`는 약 −52.7입니다. |
| `renderedColor`, `modelScale`, `cameraSize`, `motion` | RGB 0~255를 기존 렌더러의 색 형식으로 한 번 변환합니다. 크기·시야·동작은 수신값을 사용하고 카메라 추적과 애니메이션은 화면 프레임에 맞춰 갱신합니다. |
| `jellies[].id`, `visualTemplate` | 음수 템플릿은 원본 젤리 ID로 `jellyDraws`를 찾습니다. 0 이상은 `spawnedDraws[visualTemplate]`를 씁니다. 생성된 젤리도 개체의 생명 주기는 ID로 추적합니다. |
| `bodies`, `rotors`, `hidden`, `pudding` | 지형의 `bodyId`로 몸체 변환을 찾고 렌더 항목의 `item.id`로 회전·숨김·푸딩 애니메이션을 찾습니다. 16요소 행렬의 열 우선 순서와 기존 모델 곱셈 순서를 유지합니다. |

`src/main.ts`에서 `scene.jellies` 순서대로 `jellyDraws`를 만든 직후 아래처럼 색인을 구성합니다. `JellyRenderJson`이 상속한 `src/engine/PhysicsWorld.ts`의 `JellyJson`에 이미 `id: string`이 있습니다.

```ts
const drawByJellyId = new Map(
    scene.jellies.map((jelly, i) => [jelly.id, jellyDraws[i]] as const)
)
```

클래식 첫 상태의 정적 젤리 55개는 통합 웹 `play.json`의 `jellies[].id`로 55개, `jellies[].draw.id`로 0개가 연결됩니다. `map.templates`는 7개입니다. 없는 ID나 범위 밖 템플릿은 기록하고 건너뜁니다. 웹의 `public/content/`와 `meshes.jgmpak`을 유지합니다. 서버 전용 콘텐츠를 덮어쓰면 웹 재질과 텍스처 경로가 달라질 수 있습니다.

- 새 전체 상태에서 사라진 플레이어·젤리와 이전에만 있던 숨김·색상 정보를 정리합니다. 공통 ID의 위치와 회전만 두 상태 사이에서 보간합니다. 틱이 1씩 증가한다고 가정하지 않습니다.
- `stepPlayWorld`의 로컬 `ctx.game.advance`, `syncServerClock`의 시간·성공 판정, `allowResultScreen`에 따른 로컬 결과 처리를 분리합니다. 수신한 캐릭터와 젤리를 씬이 그리면 브리지의 `state.avatars`, `#mp-gl-overlay`와 모드별 그리기에서 같은 개체를 제외합니다.
- `SceneManager.resolveDesiredSceneId`는 월드가 없거나 연결 중 `phase`가 `playing`이 아니면 대기실을 선택합니다. 대기실에서 자산 준비를 시작하고 `host_assigned.config.mode`로 `selectedModeId`를 설정합니다. 시작 승인과 예약 시각을 확인한 뒤 플레이 씬으로 전환합니다. `playing` 진입까지 로딩을 미루면 양쪽이 준비를 기다리게 됩니다.

### 모드별로 따로 확인할 코드

| 모드와 파일 | C++ 경기에서 끌 동작 | 수신 상태로 표시할 것 |
| --- | --- | --- |
| `classic` · `ClassicScene.ts` | `syncWorldMatchAndJellies`에 의한 덮어쓰기, 로컬 성공·실패 확정 | `targetType`, `targetLevel`, `remaining`, `score`, `stars`와 목표 달성 |
| `eat_battle` · `EatBattleScene.ts` | 로컬 속도 배율·부활 초기화, 기존 `myEatenUntilMs` 기준 부활 | `alive`, `kills`, `deaths`, `respawnAtMs`, `shieldUntilMs`. 남은 시간은 경기 `elapsedMs`와 비교하며 서버 절대 시각과 섞지 않음 |
| `survival` · `SurvivalScene.ts`와 브리지 | 씬 `update`의 이동·점프·충돌·낙하 판정, `survivalLocal` 및 예비 `stepSurvivalPhysics` 경로, 낙하·섭취 보고 | `tiles[].id/position/phase/untilMs`를 기존 발판 표시 형식으로 변환. `normal`, `blinking`, `gone`과 생존·탈락, 카메라를 확인 |
| `color_paint` · `ColorPaintScene.ts`와 브리지 | `applyLocks`, `applyMode4PaintLocks`가 색·레벨을 재설정하는 동작과 중복 젤리 그리기 | 젤리 `ownerId`·`tint`, 참가자 `paintCount`와 순위. `hideOriginalJellies`로 새 표시까지 숨기지 않도록 확인 |

모드별 선택 필드가 생략된 전체 상태에서는 기본값을 복원합니다. 예를 들어 `alive`는 참, 시간·카운트는 0, 소유자는 없음으로 처리합니다. 짧은 재생에 나오지 않는 부활·보호 종료·발판 소멸·색상 변경은 별도 상태 예제나 실제 경기로 시험합니다.

## 5. 역할에 따라 통신과 판정을 분리하기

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

### 5.1 입장부터 시작까지

1. `/ws/jelly`의 최상위 `join`을 사용합니다. 기존 `relay.payload`, `target="host"`로 감싸지 않습니다. `welcome.playerId`, `room`, `phase`, `serverTimeMs`를 보관하고 `error.code`를 표시합니다. 후보 자격은 활성 탭, 지원 ABI와 콘텐츠 버전, 기기 부하와 연결 상태를 고려해 알립니다.
2. `ready_vote.ready`, `vote_mode.modeId`를 서버에 보내고 `ready_update.readyPlayerIds`, `vote_update`, `phase_update.selectedModeId`를 반영합니다. JS 방장의 로컬 추첨과 게임 시작을 끕니다.
3. `host_assigned`의 방·경기·세대·명단, `config.matchId`, `mapVersion="stage9"`, `rulesVersion=mode+"-1"`을 검사합니다. `app`과 `web_wasm`은 `hostId`가 명단에 있어야 합니다. `dedicated`는 `hostId="server"`이고 가상 플레이어를 추가하지 않습니다. 알 수 없는 조합은 `world_failed`로 알립니다.
4. 현재 배정과 경로를 확인하고 자산이 준비되면 `world_ready`를 한 번 보냅니다. `match_start`의 `serverTimeMs`, `startAtMs`와 왕복 시간 추정치로 시작을 예약합니다. 시작 전에는 입력 전송·워커 진행을 보류합니다. `match_init`과 `host_ready`는 서버 내부 IPC입니다.

로딩 중 `match_aborted`와 `waiting`을 받으면 워커와 이전 준비·투표 표시를 정리합니다. 현재 C++ 방 규칙에서는 다시 준비·투표를 거쳐 새 배정을 받습니다. 이전 세대의 늦은 워커 로딩 완료는 무시합니다.

### 5.2 웹 호스트 전용 구현

```ts
const ownsWorld = assignment.hostKind === "web_wasm"
    && assignment.hostId === localPlayerId
```

위 조건과 현재 경기·세대 검사를 모두 통과한 연결만 판정 워커를 생성합니다. `app`, `dedicated`, 다른 브라우저가 호스트인 `web_wasm` 방에서는 코어를 내려받거나 초기화할 필요가 없습니다.

1. 전달본 `wasm-host-lab/`에서 `WorldDelta.mjs`, `WorldCompression.mjs`, `JellyCore.mjs`, `JellyGameWasm.mjs`, `JellyGameWasm.wasm`, `content-manifest.txt`, `content/`를 예를 들어 `public/mp/wasm/`에 배치합니다. 라이선스 고지를 유지합니다. 기존 WebGL용 `public/content/`를 덮어쓰지 않습니다. `Relay.cjs`는 로컬 시험 도구입니다.
2. `HostWorker.mjs`의 `prepare`처럼 `loadJellyCore()` 후 `core.supportsHostControls && core.supportsSplitRead`를 확인하고 `core.createHost()`로 실시간 월드를 만듭니다. 지원하지 않으면 `world_failed`로 알립니다. `application/wasm`을 확인하고 경로 조각마다 `encodeURIComponent`를 적용합니다. `putAsset`에 원래 상대 경로로 35개를 주입한 뒤 `initialize({config, participants: players})`를 호출합니다. 워커 로드만으로 준비 완료를 알리지 않습니다.
3. 승인 시각에 `start()`를 한 번 호출하고 틱 0을 내보냅니다. 단조 시계로 `config.fixedSeconds`마다 `step(1)`을 진행합니다. 화면의 `requestAnimationFrame` 빈도에 판정 속도를 맞추지 않습니다. 긴 정지 뒤 밀린 틱을 무한히 실행하지 말고 중단을 알립니다.
4. 호스트 조작은 `submit(localPlayerId, input)`으로, 서버가 확인한 게스트 입력은 `submit(senderId, input)`으로 넣습니다. 게스트의 경로 버전과 경기·세대를 확인합니다. 각 `step(1)` 직후 `readEvents()`로 대기 이벤트를 한 번만 꺼내 로컬 표시와 전송에 공유합니다. 상태를 보내지 않는 틱의 이벤트도 즉시 처리합니다.
5. 전체 상태는 틱 0, 경기 시작 기준 50ms 경계를 넘는 첫 틱, 종료 틱에 `readSnapshot()`으로 읽습니다. `snapshot_request`에도 이벤트를 건드리지 않고 최신 상태로 응답할 수 있습니다. 전송 시각 전이라도 `isEnded()`가 참이면 최종 상태와 최상위 결과를 각각 한 번 보냅니다. 이벤트만 있는 워커 메시지에서는 `snapshot`이 `null`이므로 기존 화면 상태를 유지합니다.
6. 큰 상태는 `src/ConnectionRouter.cpp`의 `PackState` 규격에 맞춥니다. 전송 메타데이터를 뺀 코어 JSON을 UTF-8 경계로 나눠 `snapshot_chunk`를 생성합니다. 송신 시에는 세대만 붙이고 수신자용 경로 버전은 중계 서버가 추가합니다. 크기·순서·수신 검사는 6절을 따릅니다.
7. 워커 로드 실패는 `world_failed`로, 경기 중 호스트의 탭 숨김·중단은 경기와 세대를 담은 `app_background` 또는 연결 종료로 알립니다. 서버의 `match_aborted`, `host_revoked`, 퇴장·재배정 시 송신·리스너를 끊고 `dispose()` 후 워커를 종료합니다. 늦게 끝난 비동기 로딩과 이전 세대의 콜백을 무시합니다.

**9-6 변경분 전송**　`join`에서 `worldDeltaVersion: 1`을 선언하고 `web_wasm` 배정 응답에 같은 값이 있을 때만 사용합니다. `Client.mjs`처럼 호스트는 `encodeWorldState`의 반환 문자열을 전송하고 게스트는 경로별 `WorldReceiver`가 복원한 상태만 화면에 넘깁니다. 호스트에서 `snapshot_request`를 받으면 전송 기준을 비워 다음 상태를 전체로 보냅니다. 미지원 방은 전체 전송을 유지합니다.

**9-7 선택 압축**　호스트와 게스트 모두 `supportsWorldCompression()`을 확인하고 변경분까지 지원할 때 `join`에 `worldCompressionVersion: 1`을 추가합니다. `host_assigned`에서 두 버전이 모두 1인 `web_wasm` 경기만 압축합니다. 지원하지 않는 참가자가 있으면 9-6 또는 전체 전송으로 시작합니다.

- 호스트는 첫 상태, 복구용 전체 상태, 최종 상태를 그대로 보냅니다. 나머지는 `encodeWorldState`의 문자열을 `await compressWorldState(text)`에 넣고 반환 문자열을 `ws.send`에 한 번 전달합니다. 압축 전에 다음 기준을 기록해야 대기 중 받은 복구 요청을 보존합니다.
- 게스트는 `world_compressed`의 경기·세대·경로·틱을 확인한 뒤 `await decompressWorldState(packet)`의 결과를 `WorldReceiver.receive`에만 전달합니다. 오류 시 `receiver.requestSnapshot()`을 호출하고 마지막 정상 화면을 유지합니다.
- `Client.mjs`의 `inOrder`처럼 워커 출력과 소켓 수신을 각각 직렬 처리합니다. 비동기 작업 뒤에는 세대와 경로가 여전히 유효한지 확인합니다. 압축 중 받은 이벤트와 종료 결과의 순서를 지킵니다. `codec` 소요 시간과 복구 요청 수를 기기별로 기록합니다.

**9-5 분리 읽기**　`HostWorker.mjs`와 런타임 세 파일을 함께 교체합니다. `readFrame()`은 기존 호출을 위해 유지됩니다. `readEvents()`와 같은 큐를 비우므로 같은 이벤트를 두 경로에서 각각 소비할 수 없습니다. 물리·이벤트는 약 50Hz, 전체 상태 전송은 약 20Hz입니다. 서버의 메시지나 전송량은 이 변경으로 달라지지 않습니다.

**9-4 호스트 제어**　`core.create()`는 재생과 싱글플레이에 사용합니다. `core.createHost()`는 마지막으로 수락한 입력이 300ms 지나면 `step()` 직전에 해당 참가자의 이동축만 비웁니다. 중복 입력은 기한을 연장하지 않습니다. 지연된 입력을 거르려면 `submit(senderId, input, receivedAtMs)`에 호스트가 재는 워커 기준 수신 시각을 전달합니다. `Client.mjs`와 `HostWorker.mjs`처럼 창과 워커의 `performance.timeOrigin` 차이를 보정합니다. 게스트가 보낸 시각은 사용하지 않습니다.

- 이동만 해제할 때는 `game.expireMovement(playerId)`를 호출합니다. 순번, 대기 중인 점프와 점프 번호를 유지합니다.
- 경기 중 서버가 알린 `player_left`의 경기·세대·대상을 확인합니다. 게스트의 `game.removePlayer(playerId)`가 `true`이면 즉시 `isEnded()`와 `readEvents()`를 확인합니다. 서바이벌에서 마지막 한 명이 남으면 다음 `step()` 없이 결과가 확정됩니다. 남은 이벤트와 마지막 상태·결과를 전달하고 갱신을 중지합니다. 진행 중 중복 퇴장은 `false`입니다. 호스트 이탈은 경기를 중단합니다.

### 5.3 게스트 입력과 기존 보고 경로 정리

- 기존 `sendCurrentStateNow`는 `welcome` 수신, 프레임 갱신, 주기 타이머와 포커스 변경에서도 호출됩니다. 입장 첫 순간부터 C++ 경로에서는 `state`, `restart`, `jelly_eat`, `cleared`, `survival_fall`, `survival_eat_jelly` 및 기존 JS 엔진의 결과 전송을 막습니다. 지정된 WASM 호스트의 최상위 결과 제출은 허용합니다. 버튼 클릭과 자동 보고 양쪽을 검사합니다.
- `WorldPlaySceneBase.ts`의 `buildPlayInput`이 키보드와 모바일 입력을 한 번 소비하도록 합니다. 최신 이동축과 아직 보내지 않은 점프를 보관했다가 약 20ms마다 전송합니다. 프레임 사이의 짧은 터치도 한 번 반영합니다.
- `moveX`와 `moveY`는 각각 −1~1, `sequence`는 1부터 증가합니다. `jumpId`는 최초 0이며 누르는 순간에만 증가합니다. 전송한 뒤 `jumpPressed`를 내리고 마지막 번호를 유지합니다. 탭 숨김·포커스 상실 시 이동과 미전송 점프를 초기화하고 경기 중이면 정지 입력을 보냅니다.
- `senderId`는 서버가 연결 정보로 채웁니다. `players[].lastSequence`와 `lastJumpId`로 반영 여부를 추적합니다. 같은 경기의 경로 버전만 바뀌면 두 입력 번호를 유지합니다. 새 경기를 배정받을 때 초기화합니다.

## 6. 수신·종료·재경기 처리

아래 경로 버전 검사는 서버에서 받은 게스트용 상태에 적용합니다. 호스트 자신의 워커 출력은 연결된 워커 객체와 경기·세대를 확인하여 화면에 직접 반영합니다.

1. **메시지 선별**　현재 연결과 방에서 배정받은 `matchId`와 `hostGeneration`을 검사합니다. `world_snapshot`, `world_delta`, `world_compressed`, `snapshot_chunk`, `game_event`에는 내 `routeVersion`도 일치해야 합니다. 재배정 시 이전 경로의 미완성 조각을 지웁니다. 일반 상태는 마지막 적용 틱보다 큰 경우만 수용합니다. 퇴장으로 동일 틱에서 처음 종료된 경우에는 해당 틱의 마지막 상태도 한 번 반영합니다. 첫 틱 0도 적용되도록 초기값을 정합니다.
2. **조각 조립**　`snapshot_chunk`는 경기·세대·경로 버전·틱별로 모읍니다. `count`는 1~96이고 `index`는 0부터 시작합니다. 중복을 두 번 세지 않고 개수나 내용이 충돌하면 해당 묶음을 폐기합니다. 모든 `data` 문자열을 순서대로 이어 JSON을 한 번 파싱한 뒤 내부 `type`, `matchId`, `tick`을 다시 검사합니다. 세대와 경로는 외부 조각 기준입니다. 더 새 상태가 완성되면 오래된 미완성 묶음을 폐기합니다. 송신 측과 합의할 상한은 조각 본문 UTF-8 28,000바이트, 최종 메시지 65,536바이트입니다.
3. **이벤트**　상태 틱 검사와 분리해 `game_event`의 효과와 소리를 경기·세대·`eventId`별 한 번만 재생합니다. 빈 `playerId`의 공통 이벤트도 처리합니다.
4. **종료**　마지막 상태의 `result`는 표시 참고용입니다. 서버가 보낸 최상위 `match_result`로 최종 점수와 순위를 확정합니다. 마지막 상태와 같은 틱이어도 처리하고 `routeVersion`을 필수로 요구하지 않습니다. 방·경기·세대별 결과 화면은 한 번만 띄웁니다. `LobbyScene.onEnter`가 화면 상태를 지우므로 수신 대기 중인 경기와 확정 결과는 별도로 보관합니다.
5. **순서 역전·중단**　결과보다 `phase_update`의 `waiting`이 먼저 오면 입력을 멈추고 종료한 경기 정보로 최대 3초간 1초 간격으로 `snapshot_request`를 보냅니다. 응답이 없으면 결과 미수신을 알립니다. `match_aborted`에서는 승리를 표시하거나 JS 방장으로 승계하지 않습니다.
6. **재경기와 퇴장**　재경기에서는 방 소켓을 유지하고 입력 타이머, 점프, 미완성 조각, 보간 상태, 이벤트 ID와 이전 표시를 정리합니다. 퇴장·방 이동·연결 종료에서는 `leaveStage`, `clearStageEntities`, `cleanupSocket` 경로도 확인해 이전 소켓의 콜백과 리스너가 새 경기로 넘어오지 않게 합니다.

## 7. 인수 시험과 전달할 기록

| 시험 | 통과 기준 |
| --- | --- |
| 오프라인 재생 | 틱 0 → 50 → 100에서 카메라가 계속 `me`를 따르고 마지막에 나와 젤리 하나만 남음. 네 모드·실시간 재생의 결과가 3절과 일치 |
| 웹 두 명, 클래식 | 한 명의 로딩을 늦추면 시작 보류. 각 화면에 두 캐릭터가 한 번씩 보이고 양쪽의 이동·짧은 점프·키 해제가 반영됨 |
| 웹 WASM 방의 소켓 기록 | 시작 시각 이후 게스트마다 소켓 하나로 입력을 보냄. 호스트 입력은 워커에 직접 전달. 기존 JS 방장의 보고는 없고 지정 웹 호스트만 워커의 상태·이벤트·결과를 전송 |
| 지연·중복 | 조각 역순·중복·누락, 이전 세대 상태, 같은 이벤트 재수신에서 화면 되감기·부분 렌더링·효과음 중복이 없음 |
| 종료·재경기 | 결과와 대기 전환의 도착 순서를 바꿔도 결과 한 번 표시. 같은 연결에서 새 경기의 첫 입력이 1이며 이전 타이머가 남지 않음 |
| 다른 모드·혼합 방 | 부활·보호, 발판 소멸·탈락, 색 소유권을 실제로 확인. 웹이 먼저 입장해도 앱이 지정된 판정자이고 앱 이탈 시 해당 경기만 중단 |
| 회귀 검사 | 기존 웹 방의 `startFresh`·`takeOver` 유지. 싱글 → 기존 방 → C++ 방 → 싱글 전환, 재입장, 터치 조작, 통합 배포 주소에서 재확인 |

### 운영 전 공통 인수 항목

- [ ] 웹 2인·4인에서 판정 워커가 방 전체에 하나만 생성되고 게스트의 워커 수는 0입니다. 워커가 출력한 틱·입력 반영 번호·점수와 각 화면의 최종 순위를 비교합니다.
- [ ] 호스트 후보가 없을 때 `browser_only`에서 서버 판정 0개를 확인합니다. `browser_preferred`에서는 허용 조건을 갖춘 때만 새 세대에 자식 한 개를 실행합니다. 다른 방과 진행 중인 경기에는 영향이 없습니다.
- [ ] 웹이 먼저 접속한 뒤 자격 있는 앱이 참가하면 `app`만 배정합니다. `dedicated` 방에서는 자식 1개, 웹 워커 0개입니다. 재경기 때 이전 워커·자식·타이머·수신 콜백이 남지 않습니다.
- [ ] 로딩 실패, 탭 숨김, 화면 잠금, 워커 정지, 게스트 이탈, 가짜 결과, 지연된 이전 세대 출력을 시험합니다. 진행 중 호스트를 잃으면 해당 경기만 취소하고 순위와 보상을 등록하지 않습니다.
- [ ] 같은 모드·인원·플레이 시간에 서버 CPU 시간, 메모리, 중계 송수신 바이트, 브라우저 업로드, 상태 간격 상위 99백분위수, 발열·완주율을 비교합니다. 9-7 Firefox 모의 중계의 상태·이벤트 업로드는 3초 기준 2명 약 0.66 Mbps, 4명 약 0.67 Mbps였습니다. 압축만 끈 4명은 약 1.38 Mbps였습니다. 운영비 절감률과 호스트 선정 임계값은 실제 환경에서 결정합니다.

오류를 공유할 때는 웹·서버 커밋, 접속 방식, 모드, 방·경기·세대, 내 ID와 경로 버전, 마지막 입력과 반영된 순번, 마지막 틱·점수·순위를 함께 적습니다. 두 화면과 서버의 같은 틱을 대조하고 문제가 생긴 직전·직후의 메시지만 첨부합니다.

**이 문서의 확인 범위**　JellyPang `4b6711d`의 임시 복사본에서 웹 빌드, 두 JS 파일 문법 검사, .NET Release 빌드, 정적 파일과 Vite 프록시, 두 소켓의 기존 릴레이 및 방장 승계를 확인했습니다. ZIP 검사는 파일과 데이터의 일치 여부를 확인합니다. 브라우저의 WebGL 화면·터치, 신규 C++ 시험 방의 실제 경기와 혼합 방은 구현 후 위 표에 따라 검증합니다.

싱글플레이 WASM 적용은 멀티플레이와 분리해 같은 통합 웹 폴더에서 후속 작업으로 진행합니다. 적용할 때는 기존 TypeScript 판정과 워커의 중복 실행, 모드 전환 시 워커·월드·입력 해제를 따로 시험합니다.
