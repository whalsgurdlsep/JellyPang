# 젤리팡 멀티플레이어 (범용 방 기반 WebSocket 에코/릴레이 서버 + 방장 권한 클라이언트)

ASP.NET Core (`.NET 7`) 네이티브 `System.Net.WebSockets` 기반 **게임 무관(Game-Agnostic) 순수 방 에코/릴레이 서버(`WebsocketServer`)**와 **방장 권한(Host-Authoritative) 3D WebGL2 클라이언트(`JellyGameWeb-main`)**로 완전히 분리된 프로젝트입니다.

서버에는 게임 규칙·모드·좌표·에셋 파싱 로직이 전혀 없으므로, **다른 게임 코어로 교체하거나 새 모드를 추가해도 서버 코드를 수정할 필요가 없습니다.**

---

## 아키텍처 개요

- **서버 (`WebsocketServer`) — 범용 방 에코/릴레이 서버**
  - 방(Room) 생성·입장·퇴장·목록 브로드캐스트
  - **방장(Host) 자동 선출 및 이탈 시 자동 승계(Host Migration)**
  - **순수 JSON 릴레이(`relay`)**: 페이로드 내용을 해석하지 않고 대상(`others` / `all` / `host` / 특정 `clientId`)에 그대로 중계
  - **Raw 에코 폴백**: 정의되지 않은 커스텀 JSON 메시지도 같은 방 피어에게 그대로 에코 중계
  - 방장 전용 불투명 메타데이터/잠금 설정(`room_meta`), **`sessionToken` 기반 기존 참가자 재접속 허용**, 통합 채팅(`/ws`, `/chat.html`), `ping`/`pong` 시각 동기화
- **클라이언트 (`JellyGameWeb-main`) — 방장 권한 게임/매치 엔진**
  - `public/mp/jelly-host-engine.js`: 방장(`isHost === true`)인 브라우저가 Web Worker 기반 20Hz 루프로 매치 라이프사이클(`waiting → voting → roulette → countdown → playing → ended`)과 4개 모드 판정을 수행하고 에코 서버로 결과를 전파
  - 방장이 퇴장하면 서버의 `host_changed` 이벤트를 받은 다음 유저가 직전 스냅샷에서 상태를 이어받아 중단 없이 매치를 계속 진행
  - `public/mp/jelly-mp-bridge.js` + `src/scenes/`: 3D 원격 아바타·HUD·모드별 씬 연동, 백그라운드 탭 20Hz 물리 시뮬레이션 유지

---

## 주요 멀티플레이 기능

- **플레이어 간 젤리 충돌 & 교차 PC 지연 보정**
  - 모든 모드에서 플레이어끼리 부딪히면 양쪽 제어권이 잠시 잠기며 반대 방향으로 통통 튕겨나갑니다(상대적으로 작은 곰돌이가 더 멀리 튕기고 경직 시간이 더 깁니다).
  - 모드 2(`eat_battle`)에서 한쪽이 다른 쪽을 잡아먹을 수 있는 조건일 때는 튕김을 생략하고 포식 판정을 우선합니다.
  - 다른 PC 간 접속(RTT 존재)에서도 충돌이 누락되지 않도록:
    - 직전 틱 → 현재 틱 구간의 **연속 스윕(Swept) 최단 거리**로 고속 이동 중 통과(터널링)를 방지합니다.
    - 클라이언트가 로컬 접촉 시 방장에 `bump_contact`를 보고하면, 방장이 교차 PC 지연 허용 오차 및 쿨다운을 검증해 양쪽에 즉시 `player_bump`를 브로드캐스트합니다.
    - 시계 동기화(`syncClockFromServer`)는 릴레이 서버 메시지(`/api/time`, `/api/rooms`, `relay_welcome`, `pong`)에서만 수행하며, 방장 내부 틱(`dt`)과 충돌/낙하 쿨다운은 단조 시계(`performance.now()`)를 사용해 시계 보정 시에도 판정이 멈추지 않습니다.
- **백그라운드 탭 물리 유지**
  - 경기 시작 시점이나 진행 중 방장/참가자가 브라우저 탭을 백그라운드로 내려도 Web Worker 20Hz 타이머와 방장 권한 중력 판정(모드 3 비스킷 서바이벌)으로 캐릭터가 공중에 멈추지 않고 정상적으로 물리·낙하 처리됩니다.
- **경기 중 이탈 유지 & 재접속(Rejoin)**
  - 방이 잠길 때 서버가 참가자들의 `sessionToken`을 기억해, 경기 도중 새로고침·퇴장·탭 종료 후에도 기존 참가자는 같은 방에 재접속할 수 있습니다(외부 신규 유저는 차단).
  - 연결이 끊긴 플레이어의 캐릭터는 맵에서 즉시 사라지지 않고 그 자리에 대기(`🔌` 표시)하며, 다른 플레이어와 부딪히면 방장이 직접 밀림·낙하 물리를 시뮬레이션합니다. 재접속 시 저장된 위치·크기·색상·점수·모드 4 색칠 소유권이 그대로 복구됩니다.

---

## 프로젝트 구조

```text
JellyPang/
├── JellyGameWeb-main/                  # 클라이언트 전용 (Vite + TypeScript + WebGL2)
│   ├── index.html                      # jelly-host-engine.js, jelly-mp-bridge.{css,js}, main.ts 로드
│   ├── vite.config.ts                  # 개발 시 /api, /ws -> 서버 프록시 (VITE_SERVER_URL 지원)
│   ├── public/
│   │   ├── content/                    # 게임 에셋 (.jgmpak, play.json, presentation.json 등)
│   │   └── mp/
│   │       ├── jelly-host-engine.js    # 방장 권한 매치/4개 모드 시뮬레이션 & Host Migration
│   │       ├── jelly-mp-bridge.js      # 에코 릴레이 클라이언트, 3D/2D 오버레이, 매치 UI
│   │       └── jelly-mp-bridge.css
│   ├── src/
│   │   ├── engine/                     # 3D WebGL2 게임 코어 (교체 가능)
│   │   └── scenes/                     # SceneManager 및 모드별 씬 5종
│   └── dist/                           # npm run build 출력 (서버가 정적 서빙)
└── WebsocketServer/
    └── WebsocketServer/                # 범용 에코/릴레이 서버 (.NET 7)
        ├── Program.cs                  # WS 라우팅(/ws/relay, /ws/jelly, /ws), 방/시간 REST API, dist 서빙
        ├── Models/RelayModels.cs       # 릴레이 봉투/방/피어 DTO
        ├── Services/RelayServerService.cs # 방 관리, 방장 선출/승계, 순수 에코/릴레이
        ├── Services/QaEventLogService.cs  # 게임 무관 QA 이벤트 로거 (터미널 + logs/qa-YYYY-MM-DD.jsonl)
        ├── Handlers/RelayWebSocketHandler.cs # WebSocket 수신 루프
        ├── logs/                       # QA 테스트 로그 출력 (.gitignore 제외 대상)
        └── wwwroot/                    # 통합 채팅 UI (chat.html, app.js, style.css)
```

---

## 실행 및 협업 개발 방법

### 사전 요구 사항
- [.NET 7 SDK](https://dotnet.microsoft.com/download/dotnet/7.0) (서버 실행)
- Node.js / npm (클라이언트 개발 및 빌드 시)

### 1) 협업 개발 모드 (서버 · 클라이언트 독립 실행)

```powershell
# 서버 실행
cd WebsocketServer/WebsocketServer
dotnet run

# 클라이언트 실행 (별도 터미널)
cd JellyGameWeb-main
npm.cmd install   # 최초 1회
npm.cmd run dev
```
- Vite(`http://localhost:5173`)가 `/api`와 `/ws`를 자동으로 `http://localhost:5000`으로 프록시합니다.
- 다른 팀원 PC(LAN)의 서버에 연결할 때:
  ```powershell
  $env:VITE_SERVER_URL="http://<서버-IP>:5000"
  npm.cmd run dev
  ```
- 서버가 경기를 판정하는 C++ 서버(`JellyGameServer`)에도 같은 방법으로 연결합니다. Windows·Android 앱과 한 방에서 경기하려면 이 서버를 사용합니다. [빌드 및 실행](JellyGame-OpenGL/README.md#게임-서버-빌드-및-실행)

### 2) 통합 실행 / 배포 (서버 단일 포트 5000 서빙)

```powershell
# 1) 클라이언트 프로덕션 빌드
cd JellyGameWeb-main
npm.cmd run build

# 2) 서버 실행 (로컬 또는 LAN)
cd ..\WebsocketServer\WebsocketServer
dotnet run --urls "http://0.0.0.0:5000"
```

- 게임 접속: `http://localhost:5000` (다른 PC에서는 `http://<서버-IP>:5000`)
- 통합 채팅: `http://localhost:5000/chat.html`
- 서버 상태: `http://localhost:5000/api/status`
- **협업/테스트 주의**:
  - 서버는 `JellyGameWeb-main/dist`를 우선 서빙하므로, 최신 코드를 받아 직접 서버를 실행할 때는 반드시 `JellyGameWeb-main`에서 `npm.cmd run build`를 먼저 실행하세요.
  - 이미 실행 중인 서버에 다른 PC로 재접속할 때는 브라우저 강력 새로고침(`Ctrl + F5`)으로 최신 클라이언트 스크립트를 불러오세요.

---

## 범용 에코/릴레이 프로토콜 규격 (새 게임 코어 연동용)

### REST API
| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/time` | 서버 기준 UTC 시각(`serverTimeMs`, `iso`) |
| `GET` | `/api/rooms` | 방 목록(`id`, `label`, `locked`, `joinable`, `hostId`, `gamePlayers`, `chatUsers`, `meta`) |
| `POST` | `/api/rooms` | 새 방 생성 (`{ roomId?, label? }`) |
| `GET` | `/api/status` | 서버 상태, 접속자 수, 엔드포인트 정보 |
| `POST` | `/api/qa-log` | 범용 QA 이벤트 기록 (터미널 출력 + `logs/qa-YYYY-MM-DD.jsonl` 저장) |
| `GET` | `/api/qa-logs` | QA 로그 조회 (`?date=YYYY-MM-DD&limit=200`, `?download=1`로 파일 다운로드) |

### WebSocket 엔드포인트
- `WS /ws/relay` — 범용 게임/앱 릴레이 기본 엔드포인트 (`clientType = "game"`)
- `WS /ws/jelly` — `/ws/relay` 별칭 (`clientType = "game"`)
- `WS /ws` — 통합 채팅 엔드포인트 (`clientType = "chat"`, 방장 선출 대상에서 제외)

### Client → Server 메시지
| `type` | 페이로드 예시 | 설명 |
| :--- | :--- | :--- |
| `join` | `{ "type": "join", "room": "server-1", "nickname": "유저1", "clientType": "game", "sessionToken": "..." }` | 방 입장 (잠긴 방은 기존 `sessionToken` 참가자만 재접속 허용, 신규 유저는 `join_rejected`) |
| `change_room` | `{ "type": "change_room", "room": "server-2" }` | 방 이동 |
| `relay` | `{ "type": "relay", "target": "others", "dropIfBusy": true, "includeChat": false, "payload": { ... } }` | `payload`를 해석 없이 중계 (`target`: `"others"` \| `"all"` \| `"host"` \| `"<clientId>"`) |
| `room_meta` | `{ "type": "room_meta", "locked": true, "meta": { "phase": "playing" } }` | **방장 전용** — 방 잠금 및 방 목록용 불투명 메타데이터 갱신 |
| `chat` | `{ "type": "chat", "content": "안녕하세요" }` | 같은 방 게임+채팅 유저 전원에게 채팅 중계 |
| `ping` | `{ "type": "ping", "clientTimeMs": 1700000000000 }` | RTT 측정 및 서버 시각 동기화 |
| `qa_log` | `{ "type": "qa_log", "event": "player_disconnected", "data": { ... } }` | 게임 무관 QA 이벤트를 터미널 및 `logs/qa-YYYY-MM-DD.jsonl`에 기록 |
| *(기타 임의 JSON)* | `{ "type": "custom_move", "x": 10, "y": 20 }` | 미정의 타입은 자동으로 같은 방의 다른 `game` 피어들에게 `relay`로 순수 에코 |

### Server → Client 메시지
- `relay_welcome` (게임 클라 입장/이동 응답): `clientId`, `room`, `roomLabel`, `hostId`, `isHost`, `rejoined?`, `locked`, `meta`, `peers`, `users`, `rooms`, `serverTimeMs`
- `joined` / `room_changed` (채팅 클라 응답): `clientId`, `senderId`, `sender`, `room`, `hostId`, `users`, `rooms`
- `peer_joined` / `peer_left`: 피어 입장/퇴장 알림 및 갱신된 `peers`, `users`, `hostId`
- `host_changed`: 방장 이탈 시 새 `hostId`, `previousHostId`, `peers` 알림
- `relay`: `{ type: "relay", senderId, sender, clientType, room, hostId, serverTimeMs, payload }`
- `room_list` / `user_list` / `chat` / `pong` / `join_rejected` / `error`
