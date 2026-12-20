# 젤리팡 멀티플레이어 통합 서버 (JellyGameWeb v2 + ASP.NET Core Native WebSocket & REST API)

ASP.NET Core (`.NET 7`) 네이티브 `System.Net.WebSockets` 기반의 **통합 게임 + 채팅 멀티플레이어 서버**입니다.  
원본 3D WebGL2 웹 게임(`JellyGameWeb-main`) 소스를 수정하지 않고, 서버 응답 주입 브릿지(`wwwroot/jelly-mp-bridge.js`)와 REST API · 20Hz WebSocket 허브를 통해 실시간 멀티플레이어, 모드 투표/룰렛, 서버 시간 동기화, 모드 2(서로 잡아먹기)를 구현했습니다.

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
- **게임 모드 2종 (확장 가능한 레지스트리)**
  - **모드 1 (`classic`)**: 젤리를 먹어 목표 색·레벨을 달성해 저울에서 클리어 경쟁
  - **모드 2 (`eat_battle`)**: *"젤리들을 먹어치우세요!"* — 몸집을 키워 나보다 작은 플레이어를 잡아먹는 PvP 배틀 (크기 반비례 이동속도 감속, 3초 부활 + 3.5초 보호막)
- **원본 무수정 3D 브릿지**
  - `#gl-canvas`의 WebGL2 카메라 행렬을 캡처해 오버레이 캔버스에 `/content/meshes.jgmpak`의 실제 3D 원격 젤리곰·애니메이션·이름표·화면 밖 방향 화살표를 렌더링합니다.

---

## 프로젝트 구조

```text
.
├── JellyGameWeb-main/                 # 원본 3D WebGL2 게임 (무수정 유지)
│   ├── public/content/                # 게임 에셋 (.jgmpak, play.json, presentation.json, webp 등)
│   └── src/                           # 커스텀 WebGL2 게임 엔진 소스
└── WebsocketServer/
    └── WebsocketServer/
        ├── Program.cs                 # REST API, 정적/MIME 서빙, HTML 브릿지 주입, WS 라우팅
        ├── WebsocketServer.csproj     # .NET 7 프로젝트 설정
        ├── Models/                    # 통합 게임+채팅+매치/모드 JSON 모델
        ├── Services/                  # 20Hz 매치 상태 머신, 과반수 준비, 투표/룰렛, 모드 2 충돌 판정
        ├── Handlers/                  # 통합 WebSocket 핸들러 (/ws/jelly, /ws)
        ├── jelly-v2-dist/             # 사전 번들된 JellyGameWeb-main JS/CSS/HTML (~185KB)
        ├── vite.jellyv2.config.mjs    # 원본 무수정 외부 번들 설정
        └── wwwroot/
            ├── jelly-mp-bridge.js     # 3D 원격 아바타·투표/룰렛/3-2-1·모드2 이속 브릿지
            ├── jelly-mp-bridge.css    # 매치/로비/채팅 오버레이 스타일
            └── chat.html / app.js     # 통합 서버 채팅 UI
```

---

## 빠른 실행 방법

### 사전 요구 사항
- [.NET 7 SDK](https://dotnet.microsoft.com/download/dotnet/7.0) (미리 번들된 `jelly-v2-dist/`가 포함되어 있어 **Node.js 없이 바로 실행 가능**)

### 1) 로컬 실행
```powershell
cd WebsocketServer/WebsocketServer
dotnet run
```
- 게임 접속: `http://localhost:5000`
- 통합 채팅: `http://localhost:5000/chat.html`
- 서버 상태: `http://localhost:5000/api/status`

### 2) 같은 네트워크(와이파이/LAN) 멀티플레이 실행
```powershell
cd WebsocketServer/WebsocketServer
dotnet run --urls "http://0.0.0.0:5000"
```
- 같은 공유기에 연결된 다른 기기에서 `http://<내-IP>:5000` 으로 접속 (Windows 방화벽 TCP 5000 포트 허용 필요)

---

## REST API & WebSocket 규격

| 구분 | 경로 | 설명 |
| --- | --- | --- |
| `GET` | `/api/time` | 서버 기준 UTC 시각(`serverTimeMs`, `iso`) |
| `GET` | `/api/modes` | 등록된 게임 모드 목록 (`classic`, `eat_battle`) |
| `GET` | `/api/rooms` | 전체 방 목록 (`phase`, `joinable`, 인원수, 준비 현황) |
| `POST` | `/api/rooms` | 새 방 생성 (`{ roomId?, label?, waitSeconds? }`) |
| `GET` | `/api/rooms/{roomId}` | 특정 방 상세(단계, 투표, 룰렛 티켓, 플레이어 목록) |
| `POST` | `/api/rooms/{roomId}/ready` | 대기실 과반수 시작 동의 토글 (`{ playerId, ready }`) |
| `POST` | `/api/rooms/{roomId}/vote` | 게임 모드 투표 (`{ playerId, modeId }`) |
| `POST` | `/api/rooms/{roomId}/start` | 2명 이상 대기 방 즉시 투표 시작 |
| `WS` | `/ws/jelly` | 게임 클라이언트 통합 WebSocket (`join`, `ready_vote`, `vote_mode`, `state`, `jelly_eat`, `cleared`, `chat`, `ping`) |
| `WS` | `/ws` | 통합 채팅 전용 WebSocket (`/chat.html`) |
