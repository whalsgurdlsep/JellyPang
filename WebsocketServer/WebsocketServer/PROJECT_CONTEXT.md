# WebsocketServer & JellyGameWeb 멀티플레이어 프로젝트 컨텍스트

> **새 세션 이어하기 안내**: 다른 자리나 새 대화에서 이 프로젝트를 이어서 진행할 때 *"PROJECT_CONTEXT.md를 읽고 이어서 진행해줘"*라고 요청하면 지금까지의 모든 맥락과 다음 할 일을 바로 파악할 수 있습니다.

---

## 1. 프로젝트 개요 및 현재 진행 상태

- **목표**: 포트폴리오용 `.NET 9` ASP.NET Core 네이티브 WebSocket 서버 구축 및 3D 웹 게임(**JellyGameWeb**) 실시간 멀티플레이어 연동·부하 검증·운영 설계
- **기술 스택**:
  - **Backend**: ASP.NET Core (.NET 9.0), 네이티브 `System.Net.WebSockets` (SignalR 미사용), `BackgroundService` + `PeriodicTimer`
  - **Frontend (3D 게임)**: `JellygameWeb-main/JellyGameWeb-main` (TypeScript + Three.js + Vite 8)
  - **Frontend (프로토타입)**: `wwwroot/` (Vanilla HTML/CSS/JS + HTML5 Canvas)
- **현재 완료 항목**:
  1. `.NET 9` 네이티브 WebSocket 서버 및 채팅(`/ws`) 구현 완료
  2. 임시 실시간 멀티플레이어 웹 게임 **Circle Arena**(`/ws/game`, `/arena.html`) 구현 및 검증 완료
  3. **JellyGameWeb** 3D 게임 빌드 연동 및 `.NET` 서버 정적 서빙(`/`, `.fbx` 등 MIME 타입 등록) 완료
  4. **JellyGameWeb** 실시간 20Hz 멀티플레이어(`/ws/jelly`) 구현 완료 (공동 목표, 3D 원격 젤리곰·이름표·애니메이션·RGB·크기 동기화, 충돌 튕김, 젤리 먹기 동기화, 클리어 순위 알림, 미니맵, 인게임 채팅)
  5. Release 빌드 기준 동시 접속 스트레스 테스트(단일 방 10~200명, 다중 방 100~500명) 완료
  6. 모바일 전화 수신/백그라운드 전환 분석 및 라이브 운영 데이터 수집(밸런스·유지보수) 설계 정리 (`AntigravityMemo.csv` 반영 완료)

---

## 2. 디렉터리 구조 및 주요 파일

```text
WebsocketServer/
├── Program.cs                        # /ws/jelly, /ws/game, /ws, /api/status, 정적 서빙 & MIME 설정
├── WebsocketServer.csproj            # .NET 9, wwwroot 출력 복사, JellygameWeb-main MSBuild 제외
├── appsettings.json                  # KeepAliveIntervalSeconds=30, MaxMessageSizeBytes=65536
├── Properties/launchSettings.json    # 기본 실행 URL: http://localhost:5000
├── Models/
│   ├── JellyMultiplayerModels.cs     # /ws/jelly 클라이언트·서버 JSON 메시지 모델
│   ├── GameModels.cs                 # /ws/game (Circle Arena) 모델
│   └── ChatMessage.cs                # /ws (단독 채팅) 모델
├── Services/
│   ├── JellyMultiplayerService.cs    # 20Hz 방별 상태 브로드캐스트, 공동 목표·클리어·채팅 관리
│   ├── GameEngineService.cs          # 30Hz Circle Arena 서버 권한형 게임 루프
│   └── ConnectionManager.cs          # 단독 채팅 연결/방 브로드캐스트 관리
├── Handlers/
│   ├── JellyWebSocketHandler.cs      # /ws/jelly WebSocket 수신 루프
│   ├── GameWebSocketHandler.cs       # /ws/game WebSocket 수신 루프
│   └── ChatWebSocketHandler.cs       # /ws WebSocket 수신 루프
├── wwwroot/
│   ├── arena.html / game.css / game.js   # Circle Arena 멀티플레이어 게임 UI
│   └── chat.html / style.css / app.js    # 단독 채팅 UI
├── JellygameWeb-main/JellyGameWeb-main/
│   ├── dist/                         # Vite 프로덕션 빌드 출력 (.NET 서버가 / 경로로 직접 서빙)
│   ├── public/assets/                # 84개 파일, 51.43MB (.fbx 32, .png 31, .mp3 13, .otf 4 등)
│   └── src/
│       ├── main.ts                   # 싱글플레이 / 멀티플레이 진입 및 콜백 연결
│       ├── style.css                 # Jelly Bear 테마 + 멀티플레이 타이틀/HUD/채팅 스타일
│       ├── ui/GameUI.ts              # 닉네임·방 입력, 접속자/순위 패널, Enter 채팅 HUD
│       └── game/
│           ├── MultiplayerManager.ts # /ws/jelly 클라이언트, 3D 원격 젤리곰·이름표·충돌 튕김
│           ├── GameEngine.ts         # Three.js 메인 루프 + MultiplayerManager 통합
│           ├── Player.ts             # 로컬 젤리곰 (input 포커스 가드, getNetworkState, applyMultiplayerBump)
│           ├── DataManager.ts        # 목표 색/레벨 로직 + applyRoomGoal()
│           ├── JellyManager.ts       # 젤리 AI/흡수 + onLocalJellyEaten / removeNearestJelly()
│           └── MinimapRenderer.ts    # 미니맵 + 원격 플레이어 마커 표시
├── AntigravityMemo.csv               # Excel 호환(UTF-8 BOM) 프로젝트 정리 시트
├── PROJECT_CONTEXT.md                # 이 문서 (세션 간 컨텍스트 인계용)
└── README.md
```

---

## 3. 실행 · 빌드 방법 및 핵심 구현 포인트

### 실행 및 빌드 명령어
```powershell
# 1) JellyGameWeb 프론트엔드 수정 시 재빌드 (PowerShell 실행 정책 우회를 위해 npm.cmd 사용)
cd JellygameWeb-main\JellyGameWeb-main
npm.cmd run build

# 2) .NET 서버 빌드 및 실행 (프로젝트 루트)
cd ..\..
dotnet build
dotnet run
```
- `bin\Debug\net9.0\WebsocketServer.exe`를 직접 실행해도 `Program.cs`의 `ResolveJellyGameDistPath`가 상위 폴더를 탐색해 `JellygameWeb-main\JellyGameWeb-main\dist`를 자동 서빙합니다.

### URL 및 엔드포인트
- **Jelly Game (3D 멀티플레이어/싱글)**: `http://localhost:5000/` (`ws://localhost:5000/ws/jelly`)
- **Circle Arena (2D 원 게임)**: `http://localhost:5000/arena.html` (`ws://localhost:5000/ws/game`)
- **단독 채팅방**: `http://localhost:5000/chat.html` (`ws://localhost:5000/ws`)
- **서버 상태 API**: `GET http://localhost:5000/api/status`

### 이미 적용된 핵심 기술 해결 사항
1. **비차단(Non-Blocking) 틱 브로드캐스트**: 각 연결에 `SemaphoreSlim` 송신 락을 두고, 주기적 스냅샷 전송 시 `dropIfBusy: true` (`Wait(0)`)로 느린 클라이언트의 프레임만 드롭해 전체 20Hz/30Hz 게임 루프가 멈추지 않도록 설계.
2. **UTF-8 한글 직렬화**: `JavaScriptEncoder.Create(UnicodeRanges.All)` 적용으로 `\uXXXX` 이스케이프 없이 한글 JSON 송수신.
3. **3D 에셋 MIME 타입**: `FileExtensionContentTypeProvider`에 `.fbx` (`application/octet-stream`), `.otf`, `.wav`, `.mp3`, `.svg` 명시 등록.
4. **MSBuild 최적화**: `WebsocketServer.csproj`에 `<DefaultItemExcludes>$(DefaultItemExcludes);JellygameWeb-main\**</DefaultItemExcludes>` 추가로 `node_modules` 및 51MB 에셋이 `.NET` 빌드를 방해하지 않음.

---

## 4. `/ws/jelly` WebSocket 프로토콜 요약

- **Client → Server**:
  - `join`: `{ type, nickname, room }`
  - `state` (20Hz): `{ type, x, y, z, yaw, scale, scaleLevel, r, g, b, anim, score, cleared }`
  - `jelly_eat`: `{ type, x, y, z }`
  - `cleared`: `{ type, stars, clearTime }`
  - `restart`: `{ type }`
  - `chat`: `{ type, content }`
  - `ping`: `{ type }`
- **Server → Client**:
  - `welcome`: `{ type, playerId, room, sender, targetColor, targetScaleLevel, players }`
  - `room_goal`: `{ type, room, targetColor, targetScaleLevel }`
  - `players_snapshot` (20Hz): `{ type, room, players: [...] }`
  - `jelly_eaten`: `{ type, playerId, x, y, z }`
  - `player_cleared`: `{ type, playerId, sender, rank, stars, content }`
  - `player_left`, `chat`, `system`, `pong`

---

## 5. 스트레스 테스트 결과 (`/ws/jelly`, Release 빌드)

- **환경**: Windows, 28 논리 코어, 각 가상 플레이어 20Hz `state` 전송 + 1Hz `ping` RTT 측정 + 주기적 `jelly_eat` (단계별 10초 유지)

### 시나리오 A & C: 단일 방 집중 부하 ($O(N^2)$ 브로드캐스트)
| 동시 접속 | 성공/오류 | 평균 RTT | P95 / P99 RTT | 최대 RTT | 수신 스냅샷 | 아웃바운드 | 서버 송신 대역폭 | 서버 CPU | 피크 메모리 | 종료 후 누수 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 10명 (1방) | 10 / 0 | 0.53 ms | 0.80 / 4.24 ms | 6.33 ms | 19.77 Hz | 235 msg/s | 0.36 MB/s | 0.51% | 74.2 MB | 0명 / 0방 |
| 25명 (1방) | 25 / 0 | 0.72 ms | 1.16 / 3.60 ms | 10.77 ms | 19.88 Hz | 681 msg/s | 2.16 MB/s | 0.54% | 78.1 MB | 0명 / 0방 |
| 50명 (1방) | 50 / 0 | 0.46 ms | 0.93 / 1.38 ms | 8.02 ms | 19.73 Hz | 1,660 msg/s | 8.50 MB/s | 1.72% | 86.9 MB | 0명 / 0방 |
| 100명 (1방) | 100 / 0 | 0.52 ms | 1.24 / 2.22 ms | 16.27 ms | 19.56 Hz | 4,472 msg/s | 33.40 MB/s | 2.52% | 106.7 MB | 0명 / 0방 |
| 200명 (1방) | 200 / 0 | 0.73 ms | 2.37 / 7.26 ms | 18.13 ms | 19.20 Hz | 13,509 msg/s | 130.51 MB/s | 4.53% | 146.2 MB | 0명 / 0방 |

### 시나리오 B: 다중 방 분산 부하 (방당 10명)
| 동시 접속 | 성공/오류 | 평균 RTT | P95 / P99 RTT | 최대 RTT | 수신 스냅샷 | 총 처리량 | 서버 송신 대역폭 | 서버 CPU | 피크 메모리 | 종료 후 누수 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 100명 (10방) | 100 / 0 | 0.58 ms | 1.62 / 3.14 ms | 15.38 ms | 19.57 Hz | 4,367 msg/s | 3.52 MB/s | 1.36% | 93.5 MB | 0명 / 0방 |
| 250명 (25방) | 250 / 0 | 1.14 ms | 4.31 / 5.98 ms | 22.58 ms | 19.25 Hz | 10,711 msg/s | 8.63 MB/s | 3.58% | 119.4 MB | 0명 / 0방 |
| 500명 (50방) | 500 / 0 | 1.67 ms | 7.65 / 12.50 ms | 36.70 ms | 18.58 Hz* | 20,681 msg/s | 16.49 MB/s | 4.40% | 140.5 MB | 0명 / 0방 |

- **병목 결론**: 서버 자체는 500명(초당 20,681 msg)에서도 CPU 4.4% / 메모리 140.5MB로 매우 여유롭지만, 단일 방 인원이 몰리면 대역폭이 $O(N^2)$로 급증하고(100명 기준 1방 33.4MB/s vs 10방 3.52MB/s), Three.js 스키닝 3D 모델 렌더링 부하 때문에 **방당 최대 8~16명 권장**.

---

## 6. 모바일 백그라운드 / 전화 수신 시 동작 및 개선 방향

- **현재 동작**:
  - 백그라운드 전환 시 `requestAnimationFrame` 정지 (`rawDt <= 0.05` 클램핑으로 복귀 시 순간이동 방지), 다른 사람 화면에는 마지막 위치에 정지.
  - 짧은 통화/거절 시 소켓 유지 가능하나, 일반/긴 통화 시 모바일 OS(특히 iOS Safari)가 소켓을 강제 종료 → 복귀 시 `close` 발생.
- **현재 한계**:
  1. `MultiplayerManager.ts`에 자동 재연결 없음 (복귀 시 오프라인 고립)
  2. 세션 복구 미지원 (재입장 시 `Lv.1`·하양 젤리로 초기화)
  3. Half-open 끊김 시 서버 감지까지 최대 ~30초 고스트 잔존
  4. `Player.ts`가 키보드(`WASD`/`Space`) 전용 (모바일 가상 조이스틱 미구현)
- **개선 계획**:
  1. `visibilitychange` + 지수 백오프 자동 재연결
  2. Reconnect Token 기반 서버 상태 60초 임시 보관 및 AFK 표시 후 복구
  3. 하트비트 타임아웃(10~15초) 단축
  4. 모바일 터치 가상 조이스틱 + 점프 버튼 추가

---

## 7. 라이브 운영 데이터 수집 설계 (밸런스 · 유지보수)

- **밸런스 조절용 이벤트**:
  - `match_start / match_clear / match_fail / match_abort`: 색상·레벨별 클리어율/소요 시간 편차 분석 → `RANGE_RULES`, 제한/보너스 시간(150s/120s), 필요 젤리 수(5개) 튜닝
  - `jelly_eat / color_reset`: 색 혼합 난이도 및 스폰 비율 조정
  - `scale_up / milk_hit / fall_respawn`: 낙하 집중 구역 콜라이더 수정, 우유 패널티 조정
  - `scale_judge_fail`: 목표 조건 UX/HUD 개선
  - `player_bump / room_clear_rank`: 충돌 쿨타임·밀림 강도(그리핑 방지) 조절
- **유지보수·장애 대응용 이벤트**:
  - `session_start / assets_loaded`: 기기/GPU 정보, 51MB 에셋 로딩 이탈률 → `.fbx`→`.glb`(Draco) 압축 우선순위 결정
  - `ws_close / ws_reconnect`: 모바일 끊김 비율 및 재연결 성공률 모니터링
  - `perf_summary` (30초 주기/종료 시): 평균·1% Low FPS, P95 RTT, 방 인원수 상관관계 분석
  - `client_error` (즉시): `onerror`, `unhandledrejection`, `webglcontextlost`, 에셋 404 수집
  - `server_metrics`: 동시 접속, 20Hz 틱 지연, `dropIfBusy` 드랍률, CPU/메모리
- **운영 원칙**:
  - 20Hz 루프와 분리된 메모리 큐 배치 저장(5~10초) + 이탈 시 `navigator.sendBeacon('/api/telemetry', ...)`
  - 런칭 전 `Player.ts` 개발용 단축키(`Digit1~5`, `KeyO`) 제거 및 서버 측 검증 강화

---

## 8. 다음 진행 예정 백로그 (우선순위 후보)

- [ ] **모바일 대응**: 자동 재연결 + Reconnect Token(60초 세션 복구/AFK) + 가상 조이스틱/점프 UI
- [ ] **룸 확장성 개선**: 방당 최대 인원 제한(예: 12명) + 방 목록/자동 매칭 로비 UI
- [ ] **네트워크/서버 최적화**: 바이너리 패킷(MessagePack 또는 `Float32Array`) 전환 및 방 단위 락 분리
- [ ] **운영 텔레메트리 프로토타입**: `/api/telemetry` 수집 API + 배치 로그(JSONL/SQLite) + 간단 운영 대시보드
- [ ] **런칭 보안 정리**: `Player.ts` 테스트용 치트 단축키(`1~5`, `O`) 제거 및 기본 서버 검증 추가
