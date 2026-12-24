# JellyPang 웹 개발 가이드 · 웹 게스트와 앱의 첫 혼합 경기

이 폴더는 앱과 함께 플레이할 수 있는 웹 클라이언트입니다. 저장소 루트에서 `cd JellyGameWeb_Ver_CPP_Core`로 이동하면 됩니다. 기존 웹은 [JellyGameWeb-main](../JellyGameWeb-main/)에 유지하며, C# 서버는 계속 기존 웹의 빌드 결과를 제공합니다.

2026년 12월 24일 기준 · JellyPang `df08f80` 기반 로컬 브랜치 `feature/cpp-core-integration` · JellyGame-OpenGL `13f194e` · JellyGame-OpenGL-Server- `7408119` · 코어 프로토콜 v1 · 맵 `stage9`

**첫 목표는 PC 웹 사용자와 S22 네이티브 앱 사용자가 같은 방에서 클래식 150초를 끝내고, 결과를 대조한 뒤 같은 방에서 재경기를 시작하는 것입니다.** 첫 경기와 재경기에서 웹은 게스트로 참여합니다. 이 단계에서 브라우저에 판정용 WASM을 설치하거나 웹 호스트를 구현할 필요가 없습니다.

웹 게임을 플레이 기준으로 삼습니다. 게임 규칙이 다르면 웹에서 상황을 재현하고 공통 코어 담당자가 해당 규칙을 수정합니다. 브라우저는 기존 WebGL 화면, HUD, 카메라, 그림자, 키보드·터치 조작과 이모티콘 8종을 유지합니다. 혼합 방에서 판정은 배정된 한 곳이 맡고, 웹은 입력을 보내고 판정 결과를 표시합니다. 기존 웹 전용 방은 계속 C# 릴레이와 JS 방장으로 동작합니다.

> **실행 경로** — 기본 주소 `/`는 기존 C# 릴레이와 JS 방장, `/?mp=cpp`는 C++ 서버의 웹 게스트를 사용합니다. Vite 프록시 대상과 주소의 통신 방식을 함께 선택하세요. 이 브랜치의 웹 클라이언트는 판정 워커를 실행하지 않습니다.

## 1. 연동 범위와 담당자

### 1.1 기존 웹을 확인한 뒤 두 단계로 연동합니다

| 구분 | 경기 판정 | 웹·앱의 역할 | 확인할 내용 |
| --- | --- | --- | --- |
| 기존 웹 회귀 시험 | 첫 브라우저의 `JellyHostEngine` | 기존 웹 두 명 | 현재 게임의 동작, UI, 이모티콘, 방장 승계와 재접속을 기록합니다. |
| A. 현재 서버로 먼저 연결 | C++ 서버의 `MatchRunner` | 웹과 앱 모두 게스트 | 웹 게스트는 구현했습니다. 앱 빌드에서 예약 ID `server`를 허용하는지 확인합니다. 양쪽 입장, 입력, 결과와 재경기를 검증합니다. |
| B. 목표 혼합 방 | 서버가 지정한 앱의 `HostSession` | 앱 한 대가 호스트, 웹은 Relay 게스트 | 서버가 앱 배정·양방향 중계·결과 확정을 구현한 뒤 A의 시나리오를 반복합니다. |

A는 현재 서버로 통신을 먼저 검증하는 경로입니다. B에서 지정된 앱이 월드를 진행할 때 서버의 `MatchRunner`가 같은 경기를 다시 판정하면 안 됩니다. A를 통과해도 B의 호스트 배정과 중계는 따로 검증합니다. 웹 전용 WASM과 전용 호스트는 7절에서 다룹니다.

### 1.2 담당자별로 병행할 작업

| 담당 | 구현과 확인할 사항 | 완료 증거 |
| --- | --- | --- |
| 웹 | [브리지](public/mp/jelly-mp-bridge.js)가 연결 전에 통신 방식을 구분합니다. [C++ 게스트](public/mp/jelly-cpp-room.js)가 방·배정·입력을 관리하고 [표시 모듈](src/scenes/CorePresentation.ts)이 수신 상태를 기존 화면에 연결합니다. | 웹 두 창이 A에서 같은 경기의 입력을 보내고 같은 결과를 받습니다. 두 창 모두 판정 워커가 0개입니다. |
| 앱 | JellyGame-OpenGL의 `src/OnlineMatch.cpp`에서 A에 한해 명단 밖의 예약 ID `server`를 판정자로 허용합니다. 내 ID 누락, 중복 ID, 명단 밖 일반 참가자 호스트는 계속 거부합니다. 기존 앱 호스트 경로와 결과 후 방 복귀를 유지합니다. | A에서 앱이 게스트로 로드되고, B에서 배정된 앱이 호스트로 실행됩니다. |
| 서버 | A의 시험 주소와 코어 빌드를 공유합니다. B에서는 자격 있는 앱을 선정하고 각 웹 게스트의 `route_commit`을 게스트와 앱 양쪽에 보냅니다. 입력의 송신자 확인, 상태 중계, 결과 1회 확정과 중단 처리를 구현합니다. | 웹이 먼저 들어와도 앱이 판정합니다. 양쪽 준비 후에만 시작하고 결과를 전원에게 공지합니다. |
| 공통 코어 | 동일한 초기 상태·입력으로 웹 동작을 기록해 판정 차이를 수정합니다. 적용한 코어 버전을 앱과 서버 담당자에게 전달합니다. | 기준 웹의 결과와 같은 입력을 처리한 코어 결과를 대조합니다. A는 서버에 포함된 코어, B는 지정 앱에 포함된 코어의 빌드를 기록합니다. |

두 클라이언트가 같은 결과를 받았다는 사실은 동기화를 입증합니다. 웹 규칙과의 일치 여부는 별도로 확인합니다. 클래식 전원 성공 시 종료 시점, 잡아먹기 시작 보호와 접촉 거리, 색채우기 동시 접촉, 서바이벌 동시 탈락을 회귀 사례로 남깁니다. 진행 중인 코어 수정은 확인한 빌드에 포함된 경우에만 통과로 기록합니다.

## 2. 개발 환경과 실행

### 2.1 현재 웹의 기준 동작 확인

두 터미널 모두 JellyPang 저장소 루트에서 시작합니다. `git rev-parse --short HEAD`로 작업 기준을 기록합니다. 웹 예시는 Node.js 22.16과 npm을 기준으로 하며, 기존 릴레이에는 .NET 7 SDK가 필요합니다.

**터미널 1에서 기존 C# 서버를 실행합니다.**

```sh
cd WebsocketServer/WebsocketServer
dotnet run --no-launch-profile --urls http://127.0.0.1:5000
```

**터미널 2에서 웹을 검사하고 Vite를 시작합니다.** 기존 콘텐츠를 사용하는 설치 예시입니다. `--ignore-scripts`는 미디어 변환 도구의 설치 스크립트도 생략합니다. 이미 설치한 의존성을 그대로 쓸 때는 `npm ci`를 건너뜁니다.

```sh
cd JellyGameWeb_Ver_CPP_Core
npm ci --ignore-scripts
node --check public/mp/jelly-host-engine.js
node --check public/mp/jelly-mp-bridge.js
node --check public/mp/jelly-cpp-room.js
npm run test:cpp
npm run build
VITE_SERVER_URL=http://127.0.0.1:5000 npm run dev -- --host 127.0.0.1
```

PowerShell에서는 마지막 줄 대신 아래 두 줄을 사용합니다. 다른 포트로 전환할 때도 같은 방식으로 환경 변수를 변경한 뒤 Vite를 재시작합니다.

```powershell
$env:VITE_SERVER_URL = "http://127.0.0.1:5000"
npm.cmd run dev -- --host 127.0.0.1
```

- Vite 주소를 두 창에서 열고 이름을 달리해 같은 방을 선택합니다. START와 프롤로그를 진행합니다. 개발자 도구의 네트워크 탭에서 `/ws/jelly`와 `relay_welcome`, `relay.payload`를 확인합니다.
- 이모티콘을 양방향으로 보내고 기존 방장이 나갈 때 `host_changed`와 방장 승계를 확인합니다. 텍스트 채팅은 `df08f80`에서 비활성화됐습니다.
- 통합 배포를 확인할 때는 빌드 후 C# 서버를 다시 실행합니다. `/api/status`의 `ready`는 정적 웹 제공 준비 상태입니다. 경기 로딩 완료 신호는 3절의 `world_ready`입니다.

### 2.2 C++ 내부 판정 시험 서버에 연결

서버 담당자가 제공한 시험 주소가 있으면 해당 주소를 사용합니다. 직접 실행하는 경우에는 C++ 서버 실행 파일과 판정용 `content/play.json`이 있는 디렉터리에서 시작합니다. 아래는 같은 PC에서 웹 게스트 두 명을 먼저 시험하는 예입니다.

```sh
./JellyGameServer --host 127.0.0.1 --port 5001 --content ./content --match-seconds 3
```

웹 터미널의 `JellyGameWeb_Ver_CPP_Core/`에서 Vite를 다시 시작합니다.

```sh
VITE_SERVER_URL=http://127.0.0.1:5001 npm run dev -- --host 127.0.0.1
```

`vite.config.ts`가 `/api`와 `/ws`를 같은 대상으로 전달합니다. 브라우저 두 창에서 Vite 주소 끝에 `/?mp=cpp`를 붙입니다. 기본 포트라면 `http://127.0.0.1:5173/?mp=cpp`입니다. 서로 다른 이름을 입력해 같은 방을 선택합니다. 방 목록을 닫고 START와 프롤로그를 진행한 뒤 두 명이 준비하고 같은 모드에 투표합니다. `7408119`는 `GET /api/rooms`, `POST /api/rooms`, `GET /api/time`, `GET /api/modes`와 `/ws/jelly`를 제공합니다. C#의 `/api/status` 응답을 C++ 연결 조건으로 삼지 않습니다.

### 2.3 자동 검증

[단위 시험](scripts/test-cpp-room.mjs)은 서버 없이 `npm run test:cpp`로 실행합니다. [실제 서버 시험](scripts/test-cpp-live.mjs)은 Node.js 22.16에서 로컬 C++ 서버에 방을 하나 만들고 네 모드에서 각 참가자의 입력 반영, 참가자 전체 결과 일치, 대기실 복귀와 새 경기 ID를 확인합니다. 앞 절의 `--match-seconds 3` 설정을 사용합니다. 각 단계는 45초 안에 끝나야 합니다.

```sh
npm run test:cpp:live -- http://127.0.0.1:5001 2
npm run test:cpp:live -- http://127.0.0.1:5001 4
```

### 2.4 S22 혼합 시험

C++ 서버를 두 기기에서 접근 가능한 시험망의 서버 IPv4에 바인딩합니다. 예를 들어 서버의 시험망 주소가 `192.168.0.20`이라면 아래처럼 실행합니다. 웹 PC의 `VITE_SERVER_URL`은 `http://192.168.0.20:5001`로 맞추고 S22 앱의 ONLINE에서 `192.168.0.20:5001`을 선택합니다. S22의 `127.0.0.1`은 휴대전화 자신을 가리킵니다.

```sh
./JellyGameServer --host 192.168.0.20 --port 5001 --content ./content
```

일반 경기 시간으로 시험할 때는 `--match-seconds`를 생략하고 배정의 `config.limitSeconds`가 클래식 150인지 확인합니다. 3초 시험은 통신 점검용입니다. B에서는 서버 담당자가 앱 호스트 배정을 켠 주소와 배정 방식을 확인합니다. 현재 서버에 위 실행 옵션만 적용하면 A가 동작합니다.

## 3. 웹 게스트 구현 순서

웹 경로는 `JellyGameWeb_Ver_CPP_Core/` 기준입니다. [브리지](public/mp/jelly-mp-bridge.js)는 페이지를 열 때 `mp=cpp`를 확인하고 기존 게임 소켓을 [게스트 프로토콜](public/mp/jelly-cpp-room.js)에 연결합니다. 이 경로에서는 [JS 방장 엔진](public/mp/jelly-host-engine.js)의 `startFresh`와 `takeOver`가 실행되지 않습니다. 기존 웹 전용 방으로 돌아가려면 Vite 프록시 대상을 C#으로 바꾸고 기본 주소를 엽니다.

### 3.1 입장부터 투표까지

1. `GET /api/rooms`의 실제 `id`를 사용합니다. C++ 방 목록은 `phase`, `joinable`, `gamePlayers`를 직접 제공합니다. 기존 릴레이의 `meta.phase` 또는 `locked`로 덮어쓰지 않습니다.
2. `/ws/jelly` 연결이 열린 뒤 `join`을 최상위 JSON으로 보냅니다. 기존 `sessionToken`과 `relay.payload` 포장을 사용하지 않습니다. 게스트는 `canHost=false`와 `canHostWasm=false`로 입장합니다.
3. `welcome`의 `playerId`, `room`, `phase`, `serverTimeMs`를 저장합니다. `relay_welcome`이 오면 서버 선택을 확인합니다. `error.code`가 `unsupported_client`이면 프로토콜과 맵 버전부터 확인합니다. `room_full`, `room_not_found`, `match_in_progress`는 방 목록을 갱신해 다시 선택하게 합니다.
4. 현재 서버는 입장 직후 전체 명단을 주지 않으며, 기존 참가자에게 새 참가자 입장을 따로 알리지 않습니다. 기다리는 동안 방 목록의 `gamePlayers`와 `welcome` 또는 `ready_update`의 `playerCount`를 반영합니다. 실제 이름은 배정 명단에서 읽습니다. 혼자 누른 준비는 서버가 무시하므로 두 명이 모인 뒤 준비하고 `readyPlayerIds`, `requiredReady`로 UI를 갱신합니다.
5. `phase_update.phase`가 `voting`일 때 `vote_mode`를 보냅니다. `vote_update.votes`는 참가자 ID에서 모드 ID로 가는 표입니다. 화면용 득표수만 집계하고 최종 모드는 서버 배정에서 읽습니다.

아래는 **서로 다른 시점에 보내는 세 메시지**입니다. 각 줄을 하나의 WebSocket 메시지로 보냅니다. 방 ID와 닉네임은 접속마다 지정합니다.

```jsonl
{"type":"join","room":"server-1","nickname":"WebBlue","clientType":"game","platform":"web","hostProtocol":1,"mapVersion":"stage9","canHost":false,"canHostWasm":false}
{"type":"ready_vote","ready":true}
{"type":"vote_mode","modeId":"classic"}
```

### 3.2 배정과 경로 확인

`host_assigned`에서 `roomId` 또는 `room`, `matchId`, `hostGeneration`, `players`, `hostId`, `config`를 검사합니다. 내 ID는 명단에 정확히 한 번 있어야 합니다. `config.matchId`는 배정 ID와 같고, 현재 `config.version`은 1, `mapVersion`은 `stage9`, `rulesVersion`은 모드 ID에 `-1`을 붙인 값입니다. 지원하지 않는 배정은 `world_failed`로 알리고 대기실 복귀를 기다립니다.

| 배정 방식 | 웹에서 확인할 사항 |
| --- | --- |
| A · 현재 서버 | `hostKind`가 생략되고 `hostId="server"`입니다. 명단에 가상의 서버 플레이어를 추가하지 않습니다. 이 조합은 확인된 내부 판정 서버에서만 허용합니다. |
| B · 앱 호스트 | 확장 규격의 `hostKind="app"`과 명단에 있는 앱 ID를 확인합니다. 웹의 경로는 `Relay`입니다. 앱과 웹 사이에 직접 소켓을 만들지 않습니다. |
| 후속 웹 전용 방 | 예약 ID `server`인 `dedicated` 배정은 게스트로 처리합니다. 이번 범위에 없는 `web_wasm`, 변경분·압축 배정은 `world_failed`로 거절합니다. |

`route_commit`의 경기와 세대를 배정과 비교하고 `playerId`가 나인 `Relay` 경로의 `routeVersion`을 저장합니다. 문자열 `matchId`를 기존 숫자형 `worldMatchId`, 월드 시드와 구분합니다. 새 배정에는 이전 경로를 사용하지 않습니다.

대기실에서 렌더링 자산 준비를 시작합니다. 내 경로와 화면 자산이 모두 준비되면 `world_ready`를 한 번 보냅니다. `playing`에 들어간 뒤 준비를 시작하면 서로 기다리게 됩니다. `match_start`의 `serverTimeMs`, `startAtMs`와 최근 왕복 지연으로 시작 시각을 정합니다. 예약 시각 전에 도착한 상태는 해당 경기용으로 보관하고, 시각이 되면 첫 상태부터 표시합니다. 입력 전송은 시작 승인과 예약 시각을 모두 확인한 뒤 시작합니다.

**현재 서버에서 받은 경로 예시**입니다. 아래는 웹이 두 번째로 입장해 `p2`를 배정받은 경우입니다. 첫 번째 참가자에게는 별도의 `p1` 경로가 전달됩니다.

```json
{"type":"route_commit","matchId":"server-1-1","hostGeneration":1,"playerId":"p2","route":"Relay","routeVersion":1}
```

### 3.3 경기 입력 전송

아래 첫 줄은 로딩을 마친 시점, 둘째 줄은 경기 중 첫 점프 입력입니다. `matchId`, `hostGeneration`, `rulesVersion`, `routeVersion`은 실제 배정과 경로에서 가져옵니다.

```jsonl
{"type":"world_ready","matchId":"server-1-1","hostGeneration":1,"mapVersion":"stage9","rulesVersion":"classic-1","assetsReady":true,"routesReady":true}
{"type":"player_input","version":1,"matchId":"server-1-1","hostGeneration":1,"routeVersion":1,"sequence":1,"moveX":0,"moveY":0,"jumpPressed":true,"jumpId":1}
```

- `WorldPlaySceneBase.ts`의 `buildPlayInput`에서 키보드·터치 입력을 한 번 소비합니다. 최신 이동축과 아직 보내지 않은 점프를 보관해 약 20ms마다 보냅니다. `moveX`, `moveY`는 각각 −1~1입니다.
- `sequence`는 1부터 증가합니다. `jumpId`는 0으로 시작해 새 점프마다 증가합니다. 송신 후 `jumpPressed`를 내리고 마지막 점프 번호는 유지합니다. `players[].lastSequence`와 `lastJumpId`로 반영을 확인합니다.
- 탭 숨김과 포커스 상실 시 이동과 대기 중인 점프를 초기화하고 연결된 경기에는 정지 입력을 보냅니다. 같은 경기의 경로 변경에서는 입력 번호를 유지합니다. 새 경기에서는 번호를 초기화합니다.
- B에서는 서버가 소켓 소유자로 `senderId`를 결정합니다. 게스트는 자신의 위치, 점수, 젤리 획득, 탈락, 승자와 순위를 서버에 보고하지 않습니다.

## 4. 기존 웹 화면에 경기 상태 연결

### 4.1 기존 방과 혼합 방을 분리할 곳

아래의 동작 변경은 C++ 방을 선택했을 때만 적용합니다. C++ 방에서 오류가 발생하면 해당 연결을 정리하고 오류를 표시합니다. 경기 도중에 JS 방장을 새로 시작하면 두 곳에서 승패와 점수를 판정하게 됩니다.

| 웹 파일과 진입점 | C++ 게스트가 처리할 내용 |
| --- | --- |
| [jelly-mp-bridge.js](public/mp/jelly-mp-bridge.js) · `sendGameToHost`, `sendCurrentStateNow`, `handleScreenAndNetwork` | `ready_vote`, `vote_mode`와 입력을 직접 보냅니다. 기존 `state`, `restart`, `jelly_eat`, `world_jelly_eat`, `cleared`, `survival_fall`, `survival_eat_jelly` 보고를 버튼·타이머·포커스 변경 경로 모두에서 막습니다. |
| [main.ts](src/main.ts) · `frameLoop`, `stepBackgroundSimulation` | 로컬 재시작과 판정을 중지합니다. 숨김 탭의 `SceneManager.stepSimulationOnly`와 브리지 `ensureBackgroundTickHook`에서도 물리·상태 보고가 다시 켜지지 않는지 확인합니다. |
| [SceneManager.ts](src/scenes/SceneManager.ts), [types.ts](src/scenes/types.ts) | `syncMultiplayerToEngine`에서 `syncMultiplayer`로 넘기는 상태에 경기 방식, 식별자, 경로와 최신 상태를 분리해 보관합니다. 기존 `isHost` 하나로 역할을 추론하지 않습니다. |
| [WorldPlaySceneBase.ts](src/scenes/WorldPlaySceneBase.ts) · `stepPlayWorld`, `renderPlayWorld` | `game.advance`와 로컬 반동·충돌·판정은 중지합니다. 그리기가 참조하는 플레이어·젤리·지형·카메라에도 수신 상태를 연결합니다. `suspendAdvance`만 적용하면 로컬 월드가 계속 보일 수 있습니다. |
| [PhysicsWorld.ts](src/engine/PhysicsWorld.ts) · `setJellySyncConfig` | 기존 `syncWorldMatchAndJellies`와 로컬 젤리 접촉 콜백이 새 상태를 덮거나 획득을 재전송하지 않게 합니다. |

### 4.2 수신 상태를 화면 데이터로 변환

[CorePresentation.ts](src/scenes/CorePresentation.ts)는 수신 상태를 웹 표시용으로 변환합니다. 기존 브리지의 `syncSnapshot`은 `x`, `y`, `z`, `yaw`, `scaleLevel` 등을 기대하므로 코어의 `players`를 그대로 넘기면 좌표와 크기를 잘못 읽습니다.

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

부록 A의 클래식 첫 상태에서 정적 젤리 55개는 웹 `play.json`의 `jellies[].id`로 모두 연결됩니다. `jellies[].draw.id`로는 한 개도 연결되지 않습니다. `map.templates`는 7개입니다. 없는 ID나 범위 밖 템플릿은 기록하고 건너뜁니다. 웹의 `public/content/`와 `meshes.jgmpak`을 유지합니다. 서버 전용 콘텐츠를 덮어쓰면 웹 재질과 텍스처 경로가 달라질 수 있습니다.

- 새 전체 상태에서 사라진 플레이어·젤리와 이전에만 있던 숨김·색상 정보를 정리합니다. 공통 ID의 위치와 회전만 두 상태 사이에서 보간합니다. 틱이 1씩 증가한다고 가정하지 않습니다.
- `stepPlayWorld`의 로컬 `ctx.game.advance`, `syncServerClock`의 시간·성공 판정, `allowResultScreen`에 따른 로컬 결과 처리를 분리합니다. 수신한 캐릭터와 젤리를 씬이 그리면 브리지의 `state.avatars`, `#mp-gl-overlay`와 모드별 그리기에서 같은 개체를 제외합니다.
- `SceneManager.resolveDesiredSceneId`는 월드가 없거나 연결 중 `phase`가 `playing`이 아니면 대기실을 선택합니다. 대기실에서 자산 준비를 시작하고 `host_assigned.config.mode`로 `selectedModeId`를 설정합니다. 시작 승인과 예약 시각을 확인한 뒤 플레이 씬으로 전환합니다. `playing` 진입까지 로딩을 미루면 양쪽이 준비를 기다리게 됩니다.

### 4.3 모드별로 확인할 표시와 입력

| 모드와 파일 | C++ 경기에서 끌 동작 | 수신 상태로 표시할 것 |
| --- | --- | --- |
| `classic` · `ClassicScene.ts` | `syncWorldMatchAndJellies`에 의한 덮어쓰기, 로컬 성공·실패 확정 | `targetType`, `targetLevel`, `remaining`, `score`, `stars`와 목표 달성 |
| `eat_battle` · `EatBattleScene.ts` | 로컬 속도 배율·부활 초기화, 기존 `myEatenUntilMs` 기준 부활 | `alive`, `kills`, `deaths`, `respawnAtMs`, `shieldUntilMs`. 남은 시간은 경기 `elapsedMs`와 비교하며 서버 절대 시각과 섞지 않음 |
| `survival` · `SurvivalScene.ts`와 브리지 | 씬 `update`의 이동·점프·충돌·낙하 판정, `survivalLocal` 및 예비 `stepSurvivalPhysics` 경로, 낙하·섭취 보고 | `tiles[].id/position/phase/untilMs`를 기존 발판 표시 형식으로 변환. `normal`, `blinking`, `gone`과 생존·탈락, 카메라를 확인 |
| `color_paint` · `ColorPaintScene.ts`와 브리지 | `applyLocks`, `applyMode4PaintLocks`가 색·레벨을 재설정하는 동작과 중복 젤리 그리기 | 젤리 `ownerId`·`tint`, 참가자 `paintCount`와 순위. `hideOriginalJellies`로 새 표시까지 숨기지 않도록 확인 |

모드별 선택 필드가 생략된 전체 상태에서는 기본값을 복원합니다. 예를 들어 `alive`는 참, 시간·카운트는 0, 소유자는 없음으로 처리합니다. 짧은 재생에 나오지 않는 부활·보호 종료·발판 소멸·색상 변경은 별도 상태 예제나 실제 경기로 시험합니다.

서바이벌의 진행도는 `absorbedSinceGrowth`에서 읽습니다. 현재 코어의 속도 단계는 `cycle` 두 번마다 한 단계씩 증가합니다. 플레이어 원점과 웹 발판 위 발 위치는 `play.json`의 `playerCollider` 높이·중심과 현재 크기로 맞춥니다. 이미 낙하 위치가 들어 있는 젤리에 브라우저가 중력을 두 번 적용하지 않게 합니다.

### 4.4 이모티콘과 그림자

- 기존 C# 방에서는 `triggerLocalEmote`와 `relay.payload.type="player_emote"`를 유지합니다. `7408119`는 이 메시지를 중계하지 않습니다. 첫 C++ 시험에서는 내 화면에만 보인다고 안내하고, 상대방 표시를 지원한 것으로 기록하지 않습니다.
- 양방향 전달은 서버·앱과 이모티콘 ID 8종, 송신자 확인, 같은 방의 전달 대상과 중복 표시 방지를 합의한 뒤 검증합니다. 기존 `chat`으로 대체하거나 비활성화된 텍스트 채팅을 열지 않습니다.
- 기존 그림자와 저사양 GPU 분기를 유지합니다. 그림자를 그릴 때 수신한 위치와 크기를 사용합니다. 원격 캐릭터는 기본 씬과 `#mp-gl-overlay` 두 곳에 중복 표시하지 않습니다.

## 5. 상태 수신부터 결과와 재경기까지

### 5.1 상태·이벤트·결과를 따로 처리합니다

1. **상태** — 현재 연결의 방·`matchId`·`hostGeneration`을 확인합니다. `world_snapshot`, `snapshot_chunk`와 `game_event`에는 내 `routeVersion`도 일치해야 합니다. 일반 전체 상태는 마지막 틱보다 최신일 때만 적용하고 첫 틱 0을 허용합니다. 게스트 퇴장으로 같은 틱에 처음 종료된 상태는 한 번 반영합니다.
2. **분할 상태** — 같은 경기·세대·경로·틱의 조각을 모읍니다. `count`는 1~96이고 `index`는 0부터 시작합니다. 동일 조각은 한 번만 세고 개수나 내용이 충돌하면 해당 묶음을 폐기합니다. `data`를 인덱스 순서대로 이어 한 번 파싱하고 내부 `type`, `matchId`, `tick`을 다시 확인합니다. 세대와 경로는 외부 조각에서 읽습니다. 현재 서버의 `PackState`는 조각 본문을 UTF-8 기준 최대 28,000바이트로 나눕니다. 소켓 메시지 상한은 65,536바이트입니다.
3. **이벤트** — `game_event`를 경기·세대·`eventId`별 한 번만 재생합니다. 상태 틱과 별개로 수신하며 빈 `playerId`의 공통 이벤트도 처리합니다.
4. **결과** — 마지막 상태에 포함된 `result`는 화면 표시 참고값입니다. 서버의 최상위 `match_result`로 `reason`, `tick`, `winnerId`와 `standings`를 확정합니다. 같은 틱의 최종 상태를 이미 받았어도 결과를 처리합니다. 최상위 결과에는 `routeVersion`을 요구하지 않습니다. 점수만으로 순위를 다시 계산하지 않습니다.

**3초 시험에서 받은 최상위 결과**입니다. 점수가 같아도 서버가 지정한 순위를 그대로 표시합니다. `tick=150`은 이 짧은 시험의 종료 틱입니다. 150초 경기에서는 실제 `match_result.tick`을 읽습니다.

```json
{"type":"match_result","version":1,"matchId":"server-1-1","hostGeneration":1,"tick":150,"reason":"timeout","winnerId":"p1","standings":[{"playerId":"p1","rank":1,"score":0},{"playerId":"p2","rank":2,"score":0}]}
```

### 5.2 종료·중단·재경기

- **정상 종료** — `match_result`를 한 번 표시하고 `ended → waiting`에 맞춰 대기실로 복귀합니다. `LobbyScene.onEnter`가 화면 상태를 비우므로 수신 대기 중인 경기와 확정 결과를 별도로 보관합니다.
- **결과 지연** — `waiting`이 먼저 도착하면 입력을 멈추고 종료한 경기 식별자를 보관합니다. `7408119`에서는 `snapshot_request`로 지난 결과를 다시 받을 수 없습니다. 결과 누락을 알립니다. 다음 배정 전까지 직전 경기의 식별자를 보관해 뒤늦게 받은 결과를 한 번만 안내하고 대기실은 유지합니다. 서버가 결과 보관·재전송을 지원하는 단계에서만 앱과 같은 최대 3초, 1초 간격 요청을 시험합니다.
- **중단** — `match_aborted`를 받으면 해당 경기의 입력과 대기 중인 로딩을 중단합니다. 승리·보상·방장 승계를 발생시키지 않습니다. 이전 경기의 늦은 중단 통지로 새 경기를 닫지 않습니다.
- **같은 방 재경기** — 소켓은 유지하고 입력·점프 번호, 미완성 조각, 타이머, 보간, 이벤트 기록과 이전 경기 표시를 초기화합니다. 새 배정과 경로를 받아 `world_ready`를 다시 한 번 보냅니다.
- **방 변경·연결 종료** — `leaveStage`, `clearStageEntities`, `cleanupSocket`에서 이전 소켓·리스너·콜백을 정리합니다. 기존 C# 방의 `sessionToken`으로 C++ 경기 권한을 복구하지 않습니다. 새로고침 후에는 방의 입장 가능 여부를 다시 확인합니다.

## 6. 인수 시험과 장애 진단

### 6.1 웹 두 창으로 점검한 뒤 PC 웹과 S22에서 클래식을 진행합니다

| 순서 | 실행 | 통과 기준 |
| --- | --- | --- |
| 1 | 웹 두 창과 A의 3초 시험 서버 | 두 창에서 `welcome`과 서로 다른 ID를 받습니다. 두 명이 입장한 뒤 준비하고 클래식에 투표합니다. 브라우저 판정 워커는 0개입니다. |
| 2 | 150초 설정에서 PC 웹 먼저, S22 앱 다음으로 입장 | 같은 방 ID와 두 명의 명단을 확인합니다. 두 기기 중 한쪽의 로딩을 늦춰 양쪽 준비 전에는 시작하지 않는지 확인합니다. |
| 3 | 두 기기 모두 클래식 투표 후 150초 설정으로 진행 | 같은 `matchId`, `hostGeneration`, 모드와 목표를 확인합니다. 양쪽에서 이동·짧은 점프·키 해제·젤리 흡수를 시도하고 입력 번호와 색·레벨·점수를 대조합니다. 한 번의 흡수에 효과가 한 번만 표시되는지도 확인합니다. |
| 4 | 경기 종료와 같은 방 재경기 | 두 화면과 서버 기록에서 종료 사유·틱·승자·순위·점수가 일치합니다. 연결을 유지하고 다시 준비합니다. 새 경기 ID, 새 세대, 첫 입력 순번 1과 이전 표시가 사라진 것을 확인합니다. |
| 5 | 방을 나간 후 S22 앱 먼저, 웹 다음으로 입장 | 2~4를 반복합니다. B에서는 두 입장 순서 모두 앱에만 호스트가 배정됩니다. 앱 이탈 시 해당 경기만 취소되는지 확인합니다. |
| 6 | 나머지 세 모드와 4인 방으로 확대 | 부활·보호 종료, 발판 소멸·탈락, 젤리 소유권 변경을 각각 실제로 발생시킵니다. 다른 방과의 분리, 탭 전환·화면 잠금, 지연·중복·누락 및 재입장도 시험합니다. |

A와 B의 결과는 따로 기록합니다. 각 단계가 끝나면 기존 웹 전용 방에서 준비·투표·방장 승계·이모티콘과 키보드·터치 조작이 유지되는지 확인합니다.

### 6.2 증상별 첫 확인 지점

| 증상 | 먼저 확인할 것 |
| --- | --- |
| 웹에 `unsupported_client` 표시 | `join`의 `hostProtocol=1`과 `mapVersion="stage9"`가 최상위에 있는지 확인합니다. |
| 방이 보여도 입장이 끝나지 않음 | C#의 `relay_welcome.clientId`와 C++의 `welcome.playerId`를 구분합니다. Vite 재시작 여부도 확인합니다. |
| 두 명이 모였는데 준비가 진행되지 않음 | 접속 인원 갱신과 `readyPlayerIds`를 확인합니다. 혼자 있을 때의 준비 요청은 두 명이 모인 후 다시 보냅니다. |
| 투표 뒤 앱에 `WORLD LOAD FAILED` 표시 | A라면 `hostId="server"`에 대한 앱의 명단 검사를 먼저 확인합니다. 실제 `world_failed` 사유와 자산·맵·규칙 버전도 확인합니다. |
| B의 카운트다운이 시작되지 않음 | 각 게스트와 호스트 양쪽에 `route_commit`이 도착했는지, 지정 앱의 준비가 서버의 판정자 준비와 참가자 준비에 모두 반영됐는지 확인합니다. |
| 캐릭터·젤리가 겹치거나 점수가 두 번 오름 | `game.advance`, 브리지의 기존 `state`·획득 보고, 숨김 탭 갱신과 이중 렌더링 여부를 확인합니다. |
| 세대가 바뀐 뒤 화면이 멈춤 | 직전 경기의 `routeVersion`, 보간 상태, 이벤트 ID와 입력 순번이 남았는지 확인합니다. |

### 6.3 인수 기록 양식

시험마다 아래 표를 복사합니다. 오류가 발생하면 같은 틱의 두 화면과 관련 메시지의 직전·직후만 첨부합니다. 세션 토큰과 인증 정보는 제외합니다.

| 항목 | 기록 |
| --- | --- |
| 구분 | A 또는 B, 입장 순서, 모드, 인원, 설정 시간 |
| 빌드 | 웹·앱·서버 커밋과 적용한 코어 버전, 기기와 브라우저 |
| 배정 | 방 ID, 경기 ID, 세대, 판정자 ID, 각 참가자 ID와 경로 버전 |
| 입력 | 두 참가자의 송신 순번, `lastSequence`, `jumpId`, `lastJumpId` |
| 결과 | 양쪽 종료 사유·틱·승자·순위·점수, 서버 확정 횟수 |
| 재경기 | 새 경기 ID·세대, 첫 입력 순번, 잔여 개체·타이머 여부 |
| 판정 | 통과·실패·미검증, 재현 입력, 담당자와 관련 파일 |

## 7. 후속 작업 · 웹 전용 방의 WASM 호스트

**여기부터는 첫 웹·앱 혼합 경기의 필수 작업에서 제외합니다.** 기존 C# 웹 전용 방도 그대로 사용할 수 있습니다. 새 C++ 웹 전용 방에서 브라우저 판정을 도입할 때 서버 담당자와 아래 확장 규격을 합의합니다. `7408119`의 내부 판정 서버에는 이 배정 기능이 없습니다.

### 7.1 배정과 정책

| 서버 측 정책안 | 전원 웹인 방의 처리 |
| --- | --- |
| `dedicated` | `hostKind="dedicated"`, `hostId="server"`로 지정하고 전용 자식 `JellyGameHeadless --live` 하나를 사용합니다. 웹은 모두 게스트입니다. |
| `browser_preferred` | 자격 있는 웹 후보를 우선합니다. 후보가 없으면 운영 정책과 IPC 준비가 허용하는 경우에만 전용 호스트로 전환합니다. |
| `browser_only` | 지정된 웹 호스트만 허용합니다. 후보가 없으면 시작을 보류하고 사유를 표시합니다. |

1. 후보 탭만 `canHostWasm=true`, `wasmApiVersion=1`을 선언합니다. 앱 자격인 `canHost`는 웹에서 항상 `false`입니다. 배정 전에는 판정 워커를 실행하지 않습니다.
2. `hostKind="web_wasm"`이고 `hostId`가 자기 `welcome.playerId`인 경우에만 판정 워커 하나를 만듭니다. 게스트는 자기 경로 하나, 호스트는 모든 게스트의 경로와 워커 준비를 확인합니다. 호스트 자신에 대한 `route_commit`은 없습니다.
3. 호스트 입력은 워커에 한 번만 넣습니다. 게스트 입력은 서버가 확인한 `senderId`와 경로를 검사한 뒤 제출합니다. 호스트는 세대를 붙여 상태·이벤트를 한 번 업로드하고 서버가 게스트별 경로 버전을 붙입니다. 서버가 최종 결과를 한 번 확정하고 전원에게 공지합니다.
4. 로딩 실패·탭 숨김·중단은 `world_failed`, `app_background` 등 합의된 메시지로 알립니다. 배정 취소 시 타이머와 콜백을 해제하고 워커를 종료합니다. 진행 중 호스트를 잃으면 결과를 등록하지 않고 해당 경기만 취소합니다. 재배정은 새 경기 ID와 세대로 처리합니다.

### 7.2 런타임과 전송

- 부록의 전달본에서 `wasm-host-lab/`의 워커·런타임·콘텐츠·라이선스를 같은 버전으로 사용합니다. `JellyCore.mjs`, `JellyGameWasm.mjs`, `JellyGameWasm.wasm`, `content-manifest.txt`, `content/`와 `licenses/`를 WebGL용 `public/content/`와 구분합니다. 파일명에 `#`이 있을 수 있으므로 HTTP 요청의 경로 조각마다 인코딩하고 `putAsset`에는 원래 상대 경로를 사용합니다.
- `loadJellyCore()` 후 `supportsHostControls`와 `supportsSplitRead`를 확인합니다. `createHost()`로 월드를 만들고 35개 자산을 넣어 `initialize({config, participants: players})`를 호출한 뒤 준비를 알립니다. 시작 승인 시각에 `start()`를 한 번 호출하고 틱 0을 보냅니다.
- 단조 시계로 `config.fixedSeconds`마다 `step(1)`을 수행합니다. 9-5 이상에서 `readEvents()`는 매 틱, `readSnapshot()`은 틱 0과 약 50ms 간격 및 종료 시점에 사용합니다. `readFrame()`과 이벤트 소비를 중복하지 않습니다. 큰 상태는 5.1절에 따라 분할합니다.
- 이동 입력이 끊기면 호스트의 로컬 수신 시각을 기준으로 300ms 뒤 이동축만 해제합니다. 창과 워커의 `performance.timeOrigin` 차이를 보정합니다. `player_left`로 `removePlayer`가 성공하면 같은 틱 종료 여부를 즉시 확인합니다. 최종 상태와 최상위 `match_result`를 각각 한 번 보냅니다.
- 전체 상태 수신부터 검증합니다. 9-6의 `worldDeltaVersion`과 9-7의 `worldCompressionVersion`은 양측 구현과 배정 응답이 모두 지원할 때만 켭니다. 변경분 누락·압축 해제 오류 시 전체 상태를 다시 요청하고, 비동기 처리 후에도 경기와 경로가 같은지 확인합니다. 구 버전 게스트와 함께 접속할 때의 동작도 확인합니다.

### 7.3 모의 중계와 실제 방 인수 시험

아래 명령은 부록의 ZIP 안 `wasm-host-lab/`에서 실행합니다. Node.js, Firefox와 `ws` 8.x가 필요합니다. 필요하면 이 폴더에서 `npm install --no-save --no-package-lock ws@8`로 준비합니다. `FIREFOX` 환경 변수로 실행 파일 경로를 지정할 수 있습니다.

```sh
node Relay.cjs 2
node Relay.cjs 4
node Relay.cjs 4 controls
```

`4 controls`는 p3의 입력 중단과 p4의 중복 퇴장을 다룹니다. 남은 참가자의 결과와 `reports/`의 예시를 비교합니다. 이 모의 시험은 후보 선정, 실제 서버 소켓, WebGL과 실기기 검증을 대신하지 않습니다.

실제 방에서는 웹 2인·4인, 여러 방, 후보 부재, 앱이 나중에 들어온 경우, 화면 잠금과 호스트 이탈을 시험합니다. 브라우저가 판정하는 방은 판정 워커 한 개, 앱 또는 전용 호스트 방은 브라우저 판정 워커 0개여야 합니다. 같은 모드와 인원에서 상태 간격, 업로드량, 중계량, 서버 CPU·메모리, 발열과 완주율을 기록합니다. 10단계 싱글플레이 WASM은 멀티플레이 경로와 별도로 검증합니다.

## 부록 A. 서버 개발과 병행할 화면 재생 시험

기존 `JellyPang-Web-Kit-4b6711d.zip`은 선택 자료입니다. 파일명의 커밋은 전달본의 기준입니다. `df08f80` 웹 코드는 유지하고 예제 및 재생 자료만 사용합니다. ZIP에 들어 있는 이전 작업 순서와 이 문서가 다르면 이번 웹 게스트 작업에는 1~6절을 적용합니다.

### A.1 전달 ZIP 확인

`JellyPang-Web-Kit-4b6711d.zip`과 `.zip.sha256`을 같은 폴더에 둡니다. ZIP을 받은 폴더에서 `sha256sum -c JellyPang-Web-Kit-4b6711d.zip.sha256`을 실행합니다. PowerShell에서는 `Get-FileHash .\JellyPang-Web-Kit-4b6711d.zip -Algorithm SHA256` 결과를 체크섬 파일의 첫 값과 대조합니다.

ZIP을 JellyPang 옆의 `JellyPang-Web-Kit-4b6711d/`에 풉니다. **JellyPang 루트**에서 다음을 실행합니다. Node.js 기본 모듈만 사용합니다.

```sh
node ../JellyPang-Web-Kit-4b6711d/verify-fixtures.mjs ./JellyGameWeb_Ver_CPP_Core
```

검사기는 ZIP 내부 파일의 SHA-256, 화면용 예제, 네 모드와 실시간 클래식의 상태·이벤트·결과, 웹 `public/content/play.json`과 젤리 ID·템플릿 호환성을 검사합니다. 통과 후 실제 화면 검사를 진행합니다.

| 파일 | 웹 개발자가 확인할 내용 |
| --- | --- |
| `fixtures/playback.json` | 화면 전용 예제입니다. `localPlayerId="me"`로 시점을 고정합니다. 틱 0에서 상대·나와 젤리 2개, 틱 50에서 나·상대와 젤리 1개, 틱 100에서 나와 젤리 1개가 보입니다. |
| `fixtures/replay/*.jsonl` | C++ 전용 호스트의 모드별 1초 재생 출력입니다. 한 줄에 메시지 하나가 들어 있습니다. `p1`과 `p2` 시점을 각각 확인합니다. |
| `fixtures/replay/*.json` | 위 재생의 설정·참가자·입력·스텝입니다. 초기 모드와 맵·규칙 버전을 확인할 때 씁니다. |
| `fixtures/classic-live.jsonl` | 실시간 출력에서 상태·이벤트·결과를 추린 파일입니다. 틱 사이 간격이 일정하지 않은 경우를 확인합니다. |
| `fixtures/core.schema.json` | 코어 메시지의 JSON Schema입니다. 대기실과 경로 제어 메시지는 3절에서 따로 다룹니다. |

### A.2 브라우저에서 표시 확인

1. 개발 모드에서만 표시하는 파일 선택기와 다음 틱 버튼을 붙입니다. `File.text()`로 읽으면 `public/`에 자료를 넣지 않아도 됩니다. Vite는 `public/` 파일을 배포 결과에 복사합니다.
2. 아래 예시처럼 읽고 파일 순서대로 한 건씩 상태 표시 함수에 넘깁니다. 자동 재생은 틱 차이에 `fixedSeconds`를 곱해 간격을 정합니다. 네트워크 경로는 5절의 검사를 통과한 메시지만 같은 표시 함수에 넘깁니다. 재생 파일에는 `welcome`과 `route_commit`이 없고 파일 종류에 따라 `hostGeneration`이나 `routeVersion`도 없습니다.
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

## 부록 B. 로컬 브랜치 검증 기록

| 확인 방법 | 결과 |
| --- | --- |
| 로컬 웹 빌드와 자동 시험 | JS 문법과 TypeScript·Vite 빌드를 확인했습니다. 준비 지연, 이전 세대, 중복·충돌 조각, 입력 중단, 결과 지연과 재경기 등 단위 시험 9개를 통과했습니다. |
| 기존 웹 방 | Firefox 두 창에서 기본 주소로 C# 방에 입장하고 클래식 시작을 확인했습니다. |
| 기존 예제 ZIP | `verify-fixtures.mjs`로 전달 파일 83개, 젤리 ID 55개, 템플릿 7개와 네 모드 재생 자료를 검사했습니다. |
| C++ 내부 판정과 Node.js 게스트 | 같은 서버에서 2인 방과 4인 방을 동시에 열었습니다. 두 방 모두 네 모드를 차례대로 진행해 참가자별 입력 반영, 각 방의 결과 전체 일치와 대기실 복귀를 확인했습니다. 3초 설정으로 총 8경기를 진행했습니다. |
| Firefox 두 창과 C++ 내부 판정 | 6초 설정으로 네 모드를 같은 방에서 연속 실행해 경기 ID, 점프, 순위·점수 일치 및 대기실 복귀를 확인했습니다. 별도로 시간 단축 없이 클래식 150초 경기를 진행했습니다. 두 창 모두 1위 100점, 2위 0점으로 표시했고 대기실로 돌아왔습니다. |
| Firefox와 Linux 앱 시험 클라이언트 | 4초 설정으로 네 모드를 연속으로 마쳤습니다. 종료 사유·틱·승자·순위·점수가 일치했습니다. 앱은 명단 밖의 예약 ID `server`를 허용한 시험용 빌드입니다. |

**추가 검증이 필요한 범위**에는 실제 S22 앱과 PC 웹의 혼합 경기, B의 앱 호스트 선정 및 중계, 네 모드의 기준 웹과 코어 판정 일치, 실기기 터치·성능이 포함됩니다. 이번 웹 작업으로 앱과 서버 저장소는 수정하지 않았습니다.
