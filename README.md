# 젤리팡 멀티플레이어 (JellyGameWeb + ASP.NET Core WebSocket & REST API)

3D WebGL2 클라이언트(`JellyGameWeb-main`)와 ASP.NET Core (`.NET 7`) 네이티브 `System.Net.WebSockets` 기반 **통합 게임 · 채팅 멀티플레이어 서버(`WebsocketServer`)**가 분리된 프로젝트입니다.  
클라이언트와 서버 폴더가 독립되어 있어, 프론트엔드와 백엔드를 각자 실행·수정하며 협업할 수 있습니다.

---

## 주요 기능

- **게임 + 채팅 단일 허브 통합**
  - 3D 게임(`/ws/jelly`)과 웹 채팅(`/ws`, `/chat.html`)이 동일한 방(무대) 채널을 공유합니다.
  - 서버(방)별로 플레이어 무대, 3D 아바타, 순위, 채팅이 완전히 격리됩니다.
- **매치 라이프사이클 (서버 시간 기준 통일)**
  1. **대기실 (`waiting`)**: 혼자서는 시작 불가(최소 2명), 2명 이상 모인 뒤 과반수(`⌊N/2⌋ + 1`)가 `투표 시작하자!`에 동의하면 카운트다운 시작
  2. **중간 이탈 롤백**: 카운트다운·투표·룰렛·`3·2·1` 도중 참가 인원이 퇴장하면 자동으로 시작 준비 단계(`waiting`)로 복귀
  3. **모드 투표 (`voting`)**: 시작된 방은 신규 플레이어 입장 자동 차단(`ROOM_ALREADY_STARTED`)
  4. **룰렛 연출 (`roulette`)**: 플레이어들의 투표권 풀에서 공정 추첨 + 가로 슬롯 룰렛 동시 연출
  5. **카운트다운 (`countdown`) → 플레이 (`playing`)**: `/api/time` 및 `ping/pong`으로 보정한 서버 시각 기준 `3 · 2 · 1 · START!` 동시 시작
- **게임 모드 4종 (씬 아키텍처 연동)**
  - **모드 1 · 클래식 젤리팡 (`classic`)**: 젤리를 먹어 목표 색과 크기를 맞추고 저울 위에서 가장 먼저 클리어 경쟁
  - **모드 2 · 젤리곰 잡아먹기 (`eat_battle`)**: 몸집을 키워 나보다 작은 플레이어를 잡아먹는 PvP 배틀 (크기 반비례 이동속도, 부활 + 보호막)
  - **모드 3 · 비스킷 서바이벌 (`survival`)**: 사라지는 비스킷 발판 위에서 생존 경쟁 (Lv.1 낙하 시 즉시 탈락, Lv.2+는 레벨 감소 후 부활)
  - **모드 4 · 젤리 색채우기 (`color_paint`)**: NavMesh 기반 맵 위의 흰색 곰돌이 젤리를 내 고유 색으로 칠해 시간 종료 시 최다 득점 경쟁
- **클라이언트 씬 구조 + 멀티플레이어 연동**
  - `src/scenes/`(`SceneManager`, `LobbyScene`, `ClassicScene`, `EatBattleScene`, `SurvivalScene`, `ColorPaintScene`) 및 `window.__jellyDebug` Hook API를 통해 멀티플레이어 브릿지(`public/mp/jelly-mp-bridge.{js,css}`)와 연동됩니다.

---

## 프로젝트 구조 (클라 / 서버 분리)

```text
JellyPang/
├── JellyGameWeb-main/                 # 클라이언트 전용 (Vite + TypeScript + WebGL2)
│   ├── index.html                     # /mp/jelly-mp-bridge.{css,js} 및 /src/main.ts 직접 로드
│   ├── vite.config.ts                 # 개발 시 /api, /ws -> 서버 프록시 (VITE_SERVER_URL 지원)
│   ├── public/
│   │   ├── content/                   # 게임 에셋 (.jgmpak, play.json, presentation.json, webp 등)
│   │   └── mp/                        # 멀티플레이어 UI/WS/3D 브릿지 (jelly-mp-bridge.js, .css)
│   ├── src/
│   │   ├── engine/                    # WebGL2 렌더러, 물리, 셰이더, 해상도 설정, UI 플로우
│   │   └── scenes/                    # SceneManager 및 모드별 씬 5종
│   └── dist/                          # npm run build 출력 (서버가 정적 서빙)
└── WebsocketServer/
    └── WebsocketServer/               # 서버 전용 (ASP.NET Core .NET 7)
        ├── Program.cs                 # REST API, WS 라우팅, 클라이언트 dist 정적 서빙
        ├── WebsocketServer.csproj     # .NET 7 프로젝트 설정
        ├── Models/                    # 통합 게임+채팅+매치/모드 JSON 모델
        ├── Services/                  # 20Hz 매치 상태 머신, 투표/룰렛, 모드 1~4 서버 판정
        ├── Handlers/                  # WebSocket 핸들러 (/ws/jelly, /ws, /ws/game)
        └── wwwroot/                   # 단독 채팅 UI (chat.html) 및 프로토타입 (arena.html)
```

---

## 실행 및 협업 개발 방법

### 사전 요구 사항
- [.NET 7 SDK](https://dotnet.microsoft.com/download/dotnet/7.0) (서버 실행)
- Node.js / npm (클라이언트 개발 및 빌드 시)

### 1) 협업 개발 모드 (서버 · 클라이언트 독립 실행)

- **서버 실행** (`WebsocketServer/WebsocketServer`만 작업)
  ```powershell
  cd WebsocketServer/WebsocketServer
  dotnet run
  ```
- **클라이언트 실행** (`JellyGameWeb-main`만 작업, 수정 즉시 반영)
  ```powershell
  cd JellyGameWeb-main
  npm.cmd install   # 최초 1회
  npm.cmd run dev
  ```
  - 브라우저에서 Vite 개발 서버(`http://localhost:5173`)로 접속하면 `/api`와 `/ws` 요청이 자동으로 `http://localhost:5000` 서버로 프록시됩니다.
  - 다른 팀원 PC(LAN)의 서버에 붙어서 클라이언트만 개발할 때:
    ```powershell
    $env:VITE_SERVER_URL="http://<서버-IP>:5000"
    npm.cmd run dev
    ```

### 2) 통합 실행 / 배포 (서버 단일 포트 서빙)

클라이언트를 빌드하면 `WebsocketServer`가 `JellyGameWeb-main/dist`를 자동으로 찾아 단일 포트(`5000`)로 서빙합니다.

```powershell
# 1) 클라이언트 프로덕션 빌드
cd JellyGameWeb-main
npm.cmd run build

# 2) 서버 실행 (로컬)
cd ..\WebsocketServer\WebsocketServer
dotnet run

# 또는 같은 네트워크(와이파이/LAN) 멀티플레이 허용
dotnet run --urls "http://0.0.0.0:5000"
```

- 게임 접속: `http://localhost:5000` (LAN: `http://<내-IP>:5000`, 방화벽 TCP 5000 허용 필요)
- 통합 채팅: `http://localhost:5000/chat.html`
- 서버 상태: `http://localhost:5000/api/status`

---

## REST API & WebSocket 규격

| 구분 | 경로 | 설명 |
| --- | --- | --- |
| `GET` | `/api/time` | 서버 기준 UTC 시각(`serverTimeMs`, `iso`) |
| `GET` | `/api/modes` | 등록된 게임 모드 목록 (`classic`, `eat_battle`, `survival`, `color_paint`) |
| `GET` | `/api/rooms` | 전체 방 목록 (`phase`, `joinable`, 인원수, 준비 현황) |
| `POST` | `/api/rooms` | 새 방 생성 (`{ roomId?, label?, waitSeconds? }`) |
| `GET` | `/api/rooms/{roomId}` | 특정 방 상세(단계, 투표, 룰렛 티켓, 플레이어 목록) |
| `POST` | `/api/rooms/{roomId}/ready` | 대기실 과반수 시작 동의 토글 (`{ playerId, ready }`) |
| `POST` | `/api/rooms/{roomId}/vote` | 게임 모드 투표 (`{ playerId, modeId }`) |
| `POST` | `/api/rooms/{roomId}/start` | 2명 이상 대기 방 즉시 투표 시작 |
| `GET` | `/api/status` | 서버 종합 상태, 연결 수, 엔드포인트 정보 |
| `WS` | `/ws/jelly` | 게임 클라이언트 통합 WebSocket (`join`, `ready_vote`, `vote_mode`, `state`, `jelly_eat`, `cleared`, `chat`, `ping` 등) |
| `WS` | `/ws` | 통합 채팅 전용 WebSocket (`/chat.html`) |
