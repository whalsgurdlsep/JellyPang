# 멀티플레이어 .io 클라이언트 개발 계획

**담당 범위는 JellyGame-OpenGL의 Windows·Android 앱입니다.** [Web·앱 연동 계획](Web_앱_연동_계획.md)과 [JellyPang `ef9223c`의 웹 브릿지](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js)를 기준으로 두 앱에 같은 통신 규격과 경기 흐름을 구현합니다. 아래 체크리스트는 구현 예정 작업입니다. 새 타입명과 테스트 경로는 제안입니다.

첫 작업은 **로컬 캐릭터 한 명을 기존 방식으로 조작하면서 샘플로 받은 상대 한 명을 같은 맵에 표시하는 것**입니다. 앱은 내 위치·방향·동작을 `state`로 보내고, `players_snapshot`의 다른 참가자를 ID별로 그립니다. 서버가 관리하는 부활·탈락·색칠·순위 등은 수신 결과를 적용합니다.

## 역할 분담

| 담당 | 작업 범위 |
| --- | --- |
| 공용 C++ | REST·WebSocket, JSON 변환, 서버 시각, 방과 경기 단계, 로컬 상태 송신, 원격 캐릭터 관리, 모드별 화면 상태와 시험 기록 |
| Windows | GLFW 입력·포커스, OpenGL 다중 캐릭터와 경기장, Windows x64 Release 빌드·실행 |
| Android | 터치·앱 복귀, Vulkan 다중 캐릭터와 경기장, 인터넷 권한과 의존성 패키징, 실기기 30·60 FPS 시험 |
| 서버 담당자 | 테스트 주소·빌드와 판정 기록 제공, 입장 정책·모드별 규칙·메시지 변경 관리 |
| 웹 담당자 | 같은 방에서 브릿지의 송수신 기록과 화면 제공, 캐릭터 방향·클래식 목표·모드별 동작 대조 |

[서버 통신 규격](Web_앱_연동_계획.md#3-websocket-메시지와-시간)과 [경기 진행 및 모드 규칙](Web_앱_연동_계획.md#4-경기-진행과-모드별-판정)은 공통 문서에서 관리합니다. 1~4단계는 저장한 샘플로 진행할 수 있습니다. 5단계부터 실제 서버 주소가 필요하고, 7단계에서 웹과 교차 검증합니다.

## 클라이언트 개발 순서

### 1단계. 공용 메시지와 샘플 재생 만들기

- [ ] [공용 런타임](../src/RuntimeTarget.cmake)의 GLM과 `nlohmann_json`을 활용합니다. [서버 모델](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs)의 JSON 필드명과 타입을 기준으로 `join`, `ready_vote`, `vote_mode`, `state`, `ping`을 만들고 `welcome`, `join_rejected`, 단계 갱신, `players_snapshot`, `pong`을 읽습니다.
- [ ] `tests/fixtures/multiplayer/`에 입장 → 두 명 준비 → 투표 → 추첨 → 시작 → 이동 → 종료 → 퇴장 순서의 메시지를 둡니다. 성공 흐름과 별도로 시작 취소, 입장 거부, 서버가 선택 필드를 생략한 경우를 넣습니다.
- [ ] [CMakeLists.txt](../CMakeLists.txt)에 그래픽·소켓 없이 실행할 메시지 테스트를 등록합니다. 문자열 ID, 64비트 밀리초, `null` 또는 누락된 시각, 알 수 없는 메시지와 잘못된 JSON을 검사합니다. 잘못된 패킷으로 기존 상태를 덮어쓰지 않습니다.

**완료 기준**은 웹과 같은 필드로 만든 요청을 다시 읽고 서버 응답 샘플에서 내 ID, 방, 단계, 모드, 시각과 플레이어 목록을 기대값대로 복원하는 것입니다.

### 2단계. 로컬 게임을 유지하고 원격 상태 분리하기

- [ ] [GameClientSession](../src/GameClientSession.cpp)과 [Game](../src/GameSimulation.cpp)의 로컬 이동·점프·카메라를 재사용합니다. 온라인에서도 내 상태를 기기에서 계산하고 모드별로 허용되는 물리·흡수·성장·타이머만 갱신합니다.
- [ ] 공용 `MultiplayerSession`에서 연결 상태, 현재 방, 내 ID, 경기 단계와 원격 플레이어 목록을 관리합니다. `welcome.playerId`와 `players[].id`를 비교해 내 캐릭터의 중복 생성을 막습니다. 순위가 바뀌어도 ID별 캐릭터와 애니메이션을 유지합니다.
- [ ] `players_snapshot`의 내 항목에서는 순위·처치 수·생존 여부·지정색 등 모드별 서버 값을 읽습니다. 지연된 내 위치로 매번 로컬 이동을 되돌리지 않습니다. 서버가 지정한 서바이벌 부활 위치는 즉시 적용합니다.
- [ ] `player_left`와 최신 목록으로 떠난 참가자를 정리합니다. 다른 방의 패킷과 이전 연결에서 늦게 도착한 콜백을 무시합니다. 방 전환 때 개체·순위·보간 기록을 비웁니다.

**완료 기준**은 내 ID가 배열 두 번째에 있거나 순서가 뒤바뀌어도 내 캐릭터가 한 번만 표시되고, 이동과 카메라가 끊기지 않는 것입니다.

### 3단계. Windows와 Android에서 여러 캐릭터 그리기

| 구현 위치 | 작업 |
| --- | --- |
| [WindowsGameClient.cpp](../src/WindowsGameClient.cpp) | 기존 내 캐릭터와 동적 지형의 그리기를 유지하고, 원격 캐릭터마다 위치·회전·크기·색을 적용해 추가로 그립니다. |
| [SdlGpuWorldRenderer.h](../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.h) · [구현](../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp) | `Render`에 원격 캐릭터 목록을 전달합니다. 현재 단일 `playerColor`를 인스턴스별로 분리합니다. 하나의 `playerMesh`에 서로 다른 변형 결과를 덮어쓰지 않도록 합니다. |
| [GameUi](../src/GameUi.h) · [TouchGameUi](../android/stage7/app/src/main/cpp/TouchGameUi.h) | 내 카메라와 미니맵 중심을 유지합니다. `players[].name`으로 이름표를 그리고 서버 목록의 정렬 순서와 모드별 점수·순위를 표시합니다. |

- [ ] 내 애니메이션과 Cloth는 유지합니다. 원격 캐릭터는 기본 메시로 먼저 확인하고 `idle`, `move`, `jump`, `fail`에 맞춰 동작을 연결합니다. 원격 Cloth 적용 범위는 실기기 비용을 확인한 뒤 결정합니다.
- [ ] [UnitySpace](../src/UnitySpace.h)에서 이미 변환한 런타임 좌표를 사용합니다. 수신한 Z축을 또 반전하지 않습니다. `yaw`를 Y축 회전으로 변환하고 네 방향 정지·이동 샘플을 같은 해상도와 카메라에서 비교합니다.

**완료 기준**은 양쪽 앱에서 위치·색·크기가 다른 두 캐릭터의 동작을 구분할 수 있고, 퇴장 후 메시·이름표와 미니맵 표시가 함께 사라지는 것입니다.

### 4단계. 대기실과 경기 화면을 연결하고 내 상태 만들기

- [ ] [ScreenFlow](../src/ScreenFlow.h)와 [GameUi](../src/GameUi.cpp)에 멀티플레이 진입, 닉네임·방 선택과 생성을 추가합니다. `welcome` 이후 `waiting → voting → roulette → countdown → playing → ended` 순서로 준비 버튼, 투표, 룰렛, 카운트다운, HUD, 결과를 표시합니다.
- [ ] `ready_update`, `vote_update`, `phase_update`로 화면을 갱신합니다. 전원 투표로 남은 시간이 줄거나 참가자 이탈로 대기실에 복귀할 때 진행 중인 연출을 정리합니다. 투표자의 선택과 룰렛 당첨 결과를 구분합니다.
- [ ] [Windows 입력](../src/GlfwPlayPlatform.cpp)과 [Android 터치](../src/TouchControls.h)는 로컬 [Input](../src/RuntimeSession.h)에 적용합니다. 경기 전·탈락·부활 대기 중에는 조작을 잠급니다. 온라인에서는 목표 설정과 레벨 변경 등 로컬 시험 명령을 막습니다.
- [ ] 로컬 갱신이 끝난 뒤 최신 상태를 읽습니다. 송신 시계를 렌더링에서 분리해 기본 50ms 간격으로 보냅니다. 한 프레임을 두 번 갱신하는 Android 30 FPS 경로에서도 같은 상태나 일회성 이벤트를 중복 전송하지 않습니다.

| `state` 필드 | C++에서 읽을 값과 변환 |
| --- | --- |
| `x`, `y`, `z` | `game.GetPlayer().GetPosition()`의 월드 좌표입니다. 서바이벌에서는 별도 경기장의 로컬 위치를 씁니다. |
| `yaw` | [웹 모델 행렬의 방향 계산](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L311-L324)과 대조해 Y축 각도를 라디안으로 보냅니다. |
| `scale`, `scaleLevel` | [Status](../src/MatchRules.h)의 `modelScale`, `level`을 사용합니다. 서바이벌에서는 서버의 성장 값, 색채우기에서는 2와 1을 사용합니다. |
| `r`, `g`, `b` | `renderedColor`의 각 성분을 0~255로 제한합니다. 색채우기는 서버가 지정한 색을 씁니다. |
| `anim` | `GetPlayer().GetMode()`와 실패 상태를 `idle`, `move`, `jump`, `fail`로 변환합니다. |
| `score`, `cleared` | 기본값은 로컬 점수와 `Outcome::Success` 여부입니다. [웹 송신 예시](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3124-L3164)에 맞춰 서바이벌 점수는 0, 색채우기는 소유 수 × 100으로 보냅니다. 클래식 클리어는 별도 메시지도 필요합니다. |

**완료 기준**은 샘플만으로 시작 취소와 다음 라운드까지 재생하고, 키보드·터치와 30·60 FPS 조합에서 같은 방향으로 움직일 때 전송 좌표와 각도의 의미가 같은 것입니다.

### 5단계. REST와 WebSocket을 실제 서버에 연결하기

- [ ] [접속 절차](Web_앱_연동_계획.md#2-접속과-방-입장)에 맞춰 서버 주소를 설정에서 읽고 시간·모드·방 목록을 조회합니다. 방 생성 응답의 `room.id`를 사용해 `/ws/jelly`로 접속합니다. `join`을 보낸 뒤 `welcome`을 받아야 입장 성공으로 처리합니다.
- [ ] 공용 HTTP·WebSocket 코드를 [Windows CMake](../CMakeLists.txt)와 [Android CMake](../android/stage7/app/src/main/cpp/CMakeLists.txt)에 연결합니다. [AndroidManifest.xml](../android/stage7/app/src/main/AndroidManifest.xml)에 `android.permission.INTERNET`을 추가합니다. 로컬 개발 주소와 외부 HTTPS·WSS 주소를 분리하고 외부 연결에서는 인증서 검증을 확인합니다.
- [ ] 통신 콜백에서 받은 메시지는 큐에 넣고 게임 스레드에서 1단계와 같은 처리 함수로 넘깁니다. 오래된 이동 상태가 쌓이지 않게 하되 단계 전환·부활·클리어 알림은 보존합니다. 방 변경, `chat`, `system`, `error`와 정상 종료를 연결합니다.
- [ ] `GET /api/time`과 `ping`·`pong`으로 서버와의 시각 차이와 왕복 지연을 구합니다. `phaseEndsAtMs`와 `matchEndsAtMs`로 남은 시간을 표시합니다. 시간 표시가 0이 되어도 서버의 단계 전환을 기다립니다.

**완료 기준**은 두 앱이 실제 대기실에 접속해 준비·투표·시간 동기화와 상태 송수신을 확인하고, 종료 후 앱 재시작 없이 다른 대기실에 들어갈 수 있는 것입니다.

### 6단계. 모드별 동작과 연결 복귀 구현하기

| 모드 | 앱 구현 | 통과 조건 |
| --- | --- | --- |
| 클래식 | 방 목표를 [Session::Restart](../src/MatchRules.h)의 선택적 `Goal`로 전달할 수 있게 [RuntimeSession](../src/RuntimeSession.cpp)과 경기 시작 경로를 연결합니다. [로컬 흡수](../src/MatchRules.cpp) 시 내 위치로 `jelly_eat`을 보냅니다. 실제 클리어 시 `stars`와 경과 초 `clearTime`을 담은 `cleared`를 한 번 전송합니다. | `player_cleared.rank`와 `players[].clearRank`를 대조합니다. `jelly_eaten`은 원격 효과만 재생하고 로컬 젤리를 삭제하거나 점수를 더하지 않습니다. |
| 잡아먹기 | 로컬 성장에 [웹의 크기별 감속식](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3317-L3332)을 적용합니다. `player_eaten`의 `killerId`, `victimId`, `respawnAtMs`, `shieldUntilMs`를 읽고 피격자 조작을 잠급니다. | 포식자의 처치 수와 점수, 피해자의 초기화·부활·보호막 종료가 서버 시각과 맞습니다. 앱에서 처치 보상을 중복 가산하지 않습니다. |
| 서바이벌 | `survival.tiles`의 좌표와 `normal`, `blinking`, `gone` 상태로 별도 경기장의 바닥과 충돌 가능 여부를 구성합니다. `survival.jellies`의 ID로 `survival_eat_jelly`를 요청하고 낙하 시 `survival_fall`을 보냅니다. | `survival_jelly_eaten`, `survival_respawn`, `survival_eliminated`로 성장, 지정 위치 복귀, 탈락을 구분합니다. 사라진 발판에 서 있을 수 없습니다. |
| 색채우기 | 기존 일반 젤리의 표시·접촉·성장을 멈추고 `colorPaint.jellies`의 ID·위치·소유자·색을 표시합니다. `jelly_painted`는 즉시 연출하고 최신 목록으로 보정합니다. | 레벨 1과 크기 2를 유지합니다. 소유자가 바뀌면 두 사람의 소유 수와 `colorPaint.scores`가 일치합니다. |

- [ ] 각 모드의 경기 시작과 종료에 로컬 타이머·점수·이동 속도·화면을 정리합니다. 싱글플레이 결과 화면이 온라인 경기를 중단하지 않게 합니다. `restart`는 개인 상태를 초기화하므로 방 전체 재시작 용도로 보내지 않습니다.
- [ ] [Windows 포커스](../src/GlfwPlayPlatform.h) 상실과 [Android 백그라운드 전환](../android/stage7/app/src/main/cpp/AndroidGameClient.cpp) 시 키와 터치 입력을 해제합니다. 가능하면 마지막 정지 상태를 전송합니다. 복귀 후 연결이 유지됐으면 새 스냅샷과 서버 시각을 확인합니다.
- [ ] 연결이 종료됐다면 이전 ID·원격 개체·대기 메시지를 정리하고 새 연결로 입장합니다. `join_rejected`의 `ROOM_ALREADY_STARTED`를 받으면 자동 재시도를 멈추고 방 목록을 표시합니다. 이전 경기 복구를 안내하지 않습니다.

**완료 기준**은 각 모드의 서버 이벤트가 화면과 조작에 반영되고, 복귀나 모드 전환 후 이전 이동·효과·점수가 남지 않는 것입니다.

### 7단계. 실제 서버에서 플랫폼별 통합 시험하기

| 순서 | 참가자 | 시험과 기대 결과 |
| --- | --- | --- |
| 1 | Windows 두 개 | 준비·투표·시작과 이전 단계 복귀를 재현합니다. 서로의 이동·점프가 보이고 각자 내 카메라를 유지합니다. |
| 2 | Windows + Web | 모두 클래식에 투표합니다. 첫 경기와 다음 경기에서 목표 색·레벨의 표시와 실제 성공 조건, 흡수 효과, 서버 클리어 순위를 대조합니다. |
| 3 | Windows + Android | 대기실에서 함께 입장해 키보드·터치와 30·60 FPS를 비교합니다. 포커스 상실, 백그라운드 복귀, 연결 유지와 종료를 나눠 시험합니다. |
| 4 | Windows + Web + Android 실기기 | 투표 전에 세 기기를 모읍니다. 전원이 같은 모드에 투표하는 방식으로 네 모드를 각각 실행하고 6단계 조건과 우승자를 비교합니다. 별도 새 연결로 진행 중인 방의 입장 거절도 확인합니다. |

공통 문서의 [통합 시험과 미해결 항목](Web_앱_연동_계획.md#5-통합-시험과-미해결-항목)에 따라 `room`, `matchStartedAtMs`, `serverTimeMs`, 플레이어 ID와 메시지 종류를 함께 기록합니다. 수신 시각이 다를 때는 같은 경기와 같은 사건을 기준으로 비교합니다. 클래식 목표가 다르면 양쪽의 목표·판정값과 서버 메시지를 남깁니다.

### 8단계. 원격 캐릭터 보간과 외부망 성능 검증

- [ ] 같은 방의 연속된 스냅샷에서 원격 위치와 `yaw`를 [보간](https://gafferongames.com/post/snapshot_interpolation/)합니다. 각도는 짧은 방향으로 잇고, 생성·부활·퇴장·방 전환 때 기록을 끊습니다. 내 캐릭터는 기존 로컬 이동을 유지합니다.
- [ ] 외부망에서 지연과 손실을 재현해 왕복 지연, 스냅샷 수신 간격, 송수신량, 대기 큐 길이와 프레임 시간 P95·P99를 비교합니다. Android에서는 원격 인원 증가에 따른 Cloth와 동적 메시 업로드 비용도 확인합니다.

**완료 기준**은 같은 조건에서 보간 전후 수치와 화면을 비교하고, 수신이 지연돼도 다음 경기나 부활 뒤에 이전 위치로 되돌아가지 않는 것입니다.

## 첫 통합 완료 기준

- [ ] 양쪽 앱에서 샘플 재생과 송신 형식 검사를 통과했습니다.
- [ ] 세 기기가 한 대기실에서 시작해 클래식의 이동·점프·클리어 순위와 대기실 복귀를 확인했습니다. 연결 종료 후 대기실 재입장과 진행 중인 방의 거절도 구분했습니다.
- [ ] Windows x64 Release와 Android 실기기에서 온라인 종료 후 싱글플레이의 첫 진입·재진입·결과·재시작을 확인했습니다.

잡아먹기·서바이벌·색채우기는 6~7단계의 모드별 조건을 모두 통과한 뒤 지원 완료로 기록합니다. 8단계 성능 측정 결과와 빌드·실행·플랫폼 간 판정 일치 결과는 구분합니다.

### 구현 후 확인할 명령

저장소 루트에서 [기존 빌드 환경](../README.md)을 준비한 뒤 실행합니다. CTest에는 새 메시지·상태·입력 테스트를 등록합니다. 아래 명령은 구현 후 검증용입니다.

```powershell
cmake --build build/vs2022-x64 --config Release
ctest --test-dir build/vs2022-x64 -C Release --output-on-failure
& .\android\stage7\Build.ps1
```
