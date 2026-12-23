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
  - 방장 전용 불투명 메타데이터/잠금 설정(`room_meta`), 통합 채팅(`/ws`, `/chat.html`), `ping`/`pong` 시각 동기화
- **클라이언트 (`JellyGameWeb-main`) — 방장 권한 게임/매치 엔진**
  - `public/mp/jelly-host-engine.js`: 방장(`isHost === true`)인 브라우저가 20Hz로 매치 라이프사이클(`waiting → voting → roulette → countdown → playing → ended`)과 4개 모드 판정을 수행하고 에코 서버로 결과를 전파
  - 방장이 퇴장하면 서버의 `host_changed` 이벤트를 받은 다음 유저가 직전 스냅샷에서 상태를 이어받아 중단 없이 매치를 계속 진행
  - `public/mp/jelly-mp-bridge.js` + `src/scenes/`: 3D 원격 아바타·HUD·모드별 씬 연동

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
        ├── Handlers/RelayWebSocketHandler.cs # WebSocket 수신 루프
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

### 2) 통합 실행 / 배포 (서버 단일 포트 5000 서빙)

```powershell
# 1) 클라이언트 프로덕션 빌드
cd JellyGameWeb-main
npm.cmd run build

# 2) 서버 실행 (로컬 또는 LAN)
cd ..\WebsocketServer\WebsocketServer
dotnet run --urls "http://0.0.0.0:5000"
```

- 게임 접속: `http://localhost:5000`
- 통합 채팅: `http://localhost:5000/chat.html`
- 서버 상태: `http://localhost:5000/api/status`

---

## 범용 에코/릴레이 프로토콜 규격 (새 게임 코어 연동용)

### REST API
| 메서드 | 경로 | 설명 |
| :--- | :--- | :--- |
| `GET` | `/api/time` | 서버 기준 UTC 시각(`serverTimeMs`, `iso`) |
| `GET` | `/api/rooms` | 방 목록(`id`, `label`, `locked`, `joinable`, `hostId`, `gamePlayers`, `chatUsers`, `meta`) |
| `POST` | `/api/rooms` | 새 방 생성 (`{ roomId?, label? }`) |
| `GET` | `/api/status` | 서버 상태, 접속자 수, 엔드포인트 정보 |

### WebSocket 엔드포인트
- `WS /ws/relay` — 범용 게임/앱 릴레이 기본 엔드포인트 (`clientType = "game"`)
- `WS /ws/jelly` — `/ws/relay` 별칭 (`clientType = "game"`)
- `WS /ws` — 통합 채팅 엔드포인트 (`clientType = "chat"`, 방장 선출 대상에서 제외)

### Client → Server 메시지
| `type` | 페이로드 예시 | 설명 |
| :--- | :--- | :--- |
| `join` | `{ "type": "join", "room": "server-1", "nickname": "유저1", "clientType": "game" }` | 방 입장 (잠긴 방이면 `join_rejected`) |
| `change_room` | `{ "type": "change_room", "room": "server-2" }` | 방 이동 |
| `relay` | `{ "type": "relay", "target": "others", "dropIfBusy": true, "includeChat": false, "payload": { ... } }` | `payload`를 해석 없이 중계 (`target`: `"others"` \| `"all"` \| `"host"` \| `"<clientId>"`) |
| `room_meta` | `{ "type": "room_meta", "locked": true, "meta": { "phase": "playing" } }` | **방장 전용** — 방 잠금 및 방 목록용 불투명 메타데이터 갱신 |
| `chat` | `{ "type": "chat", "content": "안녕하세요" }` | 같은 방 게임+채팅 유저 전원에게 채팅 중계 |
| `ping` | `{ "type": "ping", "clientTimeMs": 1700000000000 }` | RTT 측정 및 서버 시각 동기화 |
| *(기타 임의 JSON)* | `{ "type": "custom_move", "x": 10, "y": 20 }` | 미정의 타입은 자동으로 같은 방의 다른 `game` 피어들에게 `relay`로 순수 에코 |

### Server → Client 메시지
- `relay_welcome` (게임 클라 입장/이동 응답): `clientId`, `room`, `roomLabel`, `hostId`, `isHost`, `locked`, `meta`, `peers`, `users`, `rooms`, `serverTimeMs`
- `joined` / `room_changed` (채팅 클라 응답): `clientId`, `senderId`, `sender`, `room`, `hostId`, `users`, `rooms`
- `peer_joined` / `peer_left`: 피어 입장/퇴장 알림 및 갱신된 `peers`, `users`, `hostId`
- `host_changed`: 방장 이탈 시 새 `hostId`, `previousHostId`, `peers` 알림
- `relay`: `{ type: "relay", senderId, sender, clientType, room, hostId, serverTimeMs, payload }`
- `room_list` / `user_list` / `chat` / `pong` / `join_rejected` / `error`
