# JellyGameServer 개발 가이드 · 앱 호스트, 웹 WASM 호스트와 자동 선정

2026-12-24 기준 · 서버 담당자용 · C++17 / Jolt / WebSocket · 맵 `stage9`, 프로토콜 1

**첫 목표는 웹이 먼저, Windows 앱이 두 번째로 입장한 클래식 방에서 앱이 두 사람의 경기를 판정하고, 두 사용자가 결과를 확인한 뒤 같은 방에서 재경기하는 것이다.** 서버는 방과 참가자를 관리하고 입력·상태를 전달하며 경기 결과를 한 번만 확정한다. 이 방의 서버 내부 `MatchRunner` 생성 횟수는 0이어야 한다.

이 문서에서 **현재**는 원격 [서버 7408119](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/tree/7408119)에서 확인한 동작이다. **제안**은 다음 개발 범위다. 실제 앱은 [JellyGame-OpenGL 13f194e](https://github.com/hun1hun1/JellyGame-OpenGL/tree/13f194e), 통합 웹은 `JellyPang 5004a76`의 `JellyGameWeb-main`을 기준으로 한다. 별도 표시가 없는 경로는 서버 저장소 루트 기준이다.

**10단계의 목표**는 서버가 투표 종료 시점의 참가자 구성과 방 정책을 보고 경기마다 한 명의 판정자를 정하는 것이다. 앱이 포함되면 자격 있는 앱, 전원이 웹이면 자격 있는 브라우저를 우선한다. 후보가 없을 때의 기본 동작은 시작 보류로 제안한다. 서버 판정을 명시적으로 선택하는 방도 유지한다.

| 서버 개발 단계 | 서버 담당자가 제출할 내용 | 이 문서에서 읽을 곳 |
|---|---|---|
| 1~5 | 기존 서버 판정, 방 관리, 여러 방과 네 모드, 앱 내장 서버를 기준으로 보존 | 1~2절과 8절의 기준 시험 |
| 6~8 | 앱 호스트 선정, 공통 중계, 결과와 장애 처리 | 3~7절과 8절의 `apphost` 검사 |
| 9 | 웹 전용 방에서 브라우저 한 대의 WASM 워커와 중앙 서버 연결 | 9절과 `webhost` 검사 |
| 10 | 고정된 명단에서 자동 선정, 후보 없음 처리, 다음 경기 재선정 | 10절과 `autohost`, `fallback` 검사 |

**착수 순서**　8절의 기준 시험을 먼저 실행하고 3.1절의 실행 방식 분리만 첫 변경으로 제출한다. 앱·웹 담당자는 5절의 호환성 작업을 동시에 진행한다. 9~10절은 **서버 개발 단계**를 가리킨다. 공통 코어의 WASM 빌드 단계와 번호가 겹친다. 11단계 전체 플랫폼 통합 검증과 12단계 운영 안정화는 별도다.

## 1. 먼저 합의할 범위

| 방식 | 실제 판정 실행 위치 | 현재 상태와 이번 작업 |
|---|---|---|
| 전용 서버 | 서버 PC의 `RoomServer → MatchRunner → MatchSimulation → GameCore` | 현재 기본값이다. 유지하고 회귀 시험에 사용한다. |
| 앱에서 `ONLINE → HOST` | 방장 기기 안의 별도 `RoomServer` 스레드 | 서버 저장소의 Windows·Android 앱에서 지원한다. 방장 클라이언트도 `127.0.0.1`로 접속한다. 이 동작은 유지한다. |
| 중앙 서버의 `AppHost` 배정 | 중앙 서버에 이미 접속한 참가 앱의 `HostSession → GameCore` | 6~8단계에서 기존 방 연결을 유지하고 방별로 한 앱만 판정한다. |
| 중앙 서버의 `WebWasmHost` 배정 | 전원이 웹인 방에서 지정 브라우저의 Worker 한 개 | 9단계에서 연결한다. 10단계에서 앱 호스트와 같은 선정 절차를 사용한다. |
| 전용 자식 IPC·LAN 직접 연결 | 별도 프로세스·앱 사이 직접 통신 | 이 문서의 범위 밖이다. 10단계까지는 모든 참가자가 중앙 서버의 Relay를 사용한다. |

**단계별 적용**　6~9단계에서는 시험 방에서 각 위임 방식을 따로 검증한다. 10단계부터 일반 방에서도 자동 선정을 사용할 수 있도록 한다. 정책을 지정하지 않은 기존 방과 앱 내장 서버는 기존 판정을 유지한다. 이미 있는 네 모드·여러 방·입장 거절·시간 API·내장 서버·운영 스크립트는 재사용한다. 경기 중인 월드를 다른 기기로 이전하는 기능은 이번 범위에 포함하지 않는다.

> **용어 주의**　현재 `route_commit.route = "Relay"`는 방 소켓을 쓰라는 뜻이다. 판정자를 알려 주는 값은 `host_assigned.hostId`다. `hostId = "server"`인 동안 참가 앱은 판정 권한을 받지 않는다.

### 이번 검증에서 확인한 사실

서버 원격 `main`과 `server-client-model`은 모두 `7408119`였다. Linux Release 서버를 로컬에서 실행하고 WebSocket 시험 클라이언트로 앱의 `canHost=true`와 웹의 `canHost=false`를 재현했다. 두 참가자의 `welcome`을 모두 받은 뒤 준비했다.

| 입장 순서 | 양쪽이 받은 `hostId` | 각 연결의 경로 | 2초 클래식 시험 |
|---|---|---|---|
| 앱 → 앱 | `server` | Relay 1 | 100틱 종료 |
| 앱 → 웹 | `server` | Relay 1 | 100틱 종료 |
| 웹 → 앱 | `server` | Relay 1 | 100틱 종료 |

이 표는 메시지를 재현한 결과다. 실제 앱·웹 화면의 혼합 경기는 별도 검증이 필요하다. 8절의 패치에는 웹 → 웹도 포함했다.

## 2. 현재 코드를 읽는 순서

기본 포트는 `5000`이다. [RoomServer.cpp](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/RoomServer.cpp#L214)의 `GET /api/modes`, `GET /api/time`, `GET /api/rooms`, `POST /api/rooms`와 WebSocket `/ws/jelly`를 그대로 사용한다. 웹은 방 목록에서 받은 실제 ID로 입장한다. 배정 후에도 같은 방 소켓을 유지한다.

| 위치 | 현재 동작 | 수정 시 유의점 |
|---|---|---|
| [HostInApp.h](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/HostInApp.h#L8), `src/OnlineGame.cpp:68–89,167–169` | 앱이 서버를 새로 만들고 자기 방에 접속한다. | 중앙 방의 배정을 받아도 새 서버를 띄우지 않는다. |
| [RoomServer.cpp](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/RoomServer.cpp#L485) `State::Join` | `hostProtocol`, `mapVersion`, 방과 이름을 검사하고 서버가 `p1` 같은 ID를 발급한다. 방에는 ID와 이름만 전달한다. | 현재 `canHost`와 플랫폼은 배정에 쓰이지 않는다. 입장 성공 시에만 자격을 보관한다. |
| [RoomRules.cpp](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/RoomRules.cpp#L225) `PrepareMatch`, `ReviewLoading` | 투표 후 경기 ID·세대·모드·시드·명단을 고정한다. `serverLoaded`와 전원 `loaded`가 모두 참이어야 카운트다운을 시작한다. | 준비 투표는 과반수, 월드 로딩은 전원이다. 호스트 본인도 참가자 한 명으로 센다. |
| [ServerRoom.cpp](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/ServerRoom.cpp#L226) `PrepareMatch` | 매번 `MatchRunner`를 만들고 서버 ID를 배정한다. 각 참가자에게 자기 ID의 Relay 1을 보낸다. | 앱 위임 분기를 `MatchRunner` 생성 **앞**에 둔다. 경로 키는 게스트 ID다. |
| `src/ServerRoom.cpp:90–136,201–212` | 입력은 `runner->Submit`, 로딩·상태·결과는 `runner->Poll`, 예약 시작은 `runner->Start`에 연결된다. | `hostId`만 바꾸면 중복 판정, 로딩 정체 또는 빈 포인터 호출이 생긴다. 세 지점을 같이 변경한다. |
| `src/ServerRoom.cpp:157–225,260–268` | 퇴장, 종료, 취소를 방 이벤트로 처리한다. 실행기 해제는 비동기다. | 호스트 이탈은 취소하고 일반 참가자 이탈은 현재 규칙을 따른다. 이전 세대의 처리 결과가 새 판으로 넘어가지 않게 한다. |
| `src/RoomServer.cpp:300–350,404–421,444–482` | 방 스레드가 수신 이벤트와 타이머를 처리한다. `Guard` 밖으로 방 오류가 전파되는 것을 막고 문제가 난 방을 다시 연다. | 잘못된 참가자 메시지가 방 전체 초기화로 이어지지 않도록 기존 수신 검증 경계를 유지한다. |
| [ClientConnection.cpp](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/ClientConnection.cpp#L28) `Send` | 오래된 일반 상태를 교체한다. 일반 상태 4건, 전체 대기열 512건이 기준이다. | 조각 묶음 단위로 전송한다. 입력·이벤트·최종 상태·결과는 교체 가능한 상태로 표시하지 않는다. |

현재 기본값은 2~4인, 준비 후 5초, 투표 10초(전원 투표 후 최대 1.5초), 로딩 45초, 카운트다운 3.4초, 결과 5초다. `RoomServerTest.cpp::Settings()`는 시험 시간을 줄여 사용한다. 한 명만 입장했을 때의 준비 요청은 `RoomRules::SetReady`가 거절한다.

### C++ 공통 코어를 재사용하는 범위

서버는 이미 [ServerTarget.cmake](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/ServerTarget.cmake#L13)에서 `JellyGameMatch`에 `JellyGameCore`를 연결한다. 앱도 `ClientTarget.cmake`에서 같은 라이브러리를 사용한다. 서버 판정 방은 기존 실행기를 유지하고, 앱 판정 방에서는 중앙 서버가 공통 코어의 메시지 읽기·쓰기와 검증 기능을 사용한다. 물리 월드는 선택한 앱에서만 만든다.

서버 `7408119`와 앱 `13f194e`의 [CoreTarget.cmake](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/CoreTarget.cmake#L1)에 등록된 Jolt 빌드용 구현 파일 5개와 대응 헤더를 직접 비교했다. 아래 비교는 이 두 커밋에 한정한다.

| 파일 | 비교 결과와 개발 지침 |
|---|---|
| `GameCore`, `CoreProtocol`, `MultiplayerWorld`, `HostReplay` | 네 쌍의 소스와 헤더가 바이트 단위로 일치한다. 앱 호스트의 `HostSession` 소스와 헤더도 일치한다. |
| [서버 ModeRules.cpp](https://github.com/iiewfwte/JellyGame-OpenGL-Server-/blob/7408119/src/ModeRules.cpp#L456) · [앱 ModeRules.cpp](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/src/ModeRules.cpp#L463) | 앱은 `RanksAhead`에서 완전 동점 시 ID 순서를 명시하고 `CanEatOnContact`를 분리했다. 서버는 기존 안정 정렬과 `CanEat`을 쓴다. 소스 차이만으로 판정이 달라졌다고 단정할 수 없다. 동일 이름·동점, 동시 접촉, 보호 시간 경계의 입력을 양쪽에 재생해 비교한다. |
| `ConnectionRouter`, `ClientSessionController` | 공통 코어 밖에도 차이가 있다. 앱 쪽에 점프 직후 상태 송신 시각 조정과 게스트 화면 보간이 있다. 서버에서 비교할 값은 전송한 원본 틱과 상태다. |

서버 담당자는 매 시험에 서버·앱 커밋, `play.json`의 `fixedSeconds`, 맵·규칙 버전, Jolt 빌드 설정을 남긴다. `hostProtocol=1`과 `stage9`가 일치해도 구현 버전까지 보장되지는 않는다. 코어 변경은 양쪽에서 같은 기준 리비전을 정하고 재생 시험을 통과시킨 후 반영한다. 이번 배정 작업은 현재 소스로 시작할 수 있다.

## 3. 서버 작업 순서와 제출 단위

### 3.1 기존 판정 경로를 보존하고 실행 방식을 분리한다

**첫 변경**은 `src/ServerRoom.h`의 `Match`와 `src/ServerRoom.cpp`의 `PrepareMatch / Update / Apply / ReceiveForMatch / ReleaseMatch`다. 처음에는 서버 내부 방식만 활성화해 결과와 타이밍이 유지되는지 검사한다.

- 경기마다 판정 방식, 호스트 ID, 고정한 설정과 명단, 현재 참가자, 게스트별 경로 버전, 마지막 정상 상태 틱·수신 시각, 종료 여부를 관리한다. 기존 `MatchPlan`과 `MakeConfig`의 값은 재사용한다.
- 제안하는 C++ 표현은 `std::variant<InternalMatch, AppMatch>`다. `InternalMatch`만 실행기를 소유한다. `AppMatch`는 위임 대상과 전달 상태를 보관한다. 타입 이름과 표현은 조정 가능하다.
- `Update`의 `!match->runner` 조기 반환은 내부 실행기 처리에만 적용한다. 방 타이머, 취소, 앱 호스트의 진행 정지 감시는 두 방식에서 모두 동작해야 한다.
- `Apply(MatchScheduled)`의 `runner->Start(startAt)`는 내부 방식에서만 호출한다. 기존 서버 시간과 예약 시각의 차이를 담은 `match_start`는 공통으로 한 번 보낸다.
- `ReleaseMatch`에서 내부 실행기의 비동기 회수와 `Settled()` 조건을 유지한다. 앱 방식은 조립 중인 조각·경로·입력 순번·감시 타이머를 정리한다. 소켓 송신, 코어 생성, 스레드 종료 대기를 방 루프에서 직접 수행하지 않는다.

**통과 기준**　기본 설정의 방은 계속 `hostId="server"`를 보낸다. 내부 경기당 실행기 생성 1회, 시작 1회, 해제 1회다. 두 방 중 하나를 종료해도 다른 방은 완주한다.

### 3.2 자격을 수집하고 경기마다 한 대를 배정한다

1. `src/RoomServer.h::ServerSettings`에 기본적으로 꺼진 앱 위임 정책을 추가한다. 예를 들어 시험 서버에서만 `enableAppHost=true`로 두고 `RoomServer.cpp`의 `MatchOptions`를 통해 방에 전달한다. 콘솔 옵션이 필요하면 `hosts/server/ServerMain.cpp`의 값 쌍 파서와 사용법에도 추가한다. 현재 실행 파일에는 이 옵션이 없다.
2. `RoomServer::State::Join`에서 연결을 확인한 뒤 `platform`, `canHost`, 프로토콜·맵 호환 여부를 `ServerRoom::Join`으로 전달한다. 가입에 성공한 ID에만 저장하고 퇴장·연결 종료·방 재생성 시 지운다. 방 요약과 `players`에 소켓이나 내부 자격 정보를 노출하지 않는다.
3. `PrepareMatch`에서 투표가 끝난 고정 명단을 대상으로 한 번만 선정한다. 첫 시험은 신뢰된 개발 환경에서 `platform=windows|android`, `canHost=true`, 호환 버전, 활성 연결을 모두 만족하는 첫 입장 앱을 선택한다. 후보가 여럿이면 명단의 입장 순서를 사용한다. 클라이언트의 자기 선언만으로 공개 경기 권한을 부여하지 않는다.
4. 웹 선입장 여부와 관계없이 같은 정책을 적용한다. 앱 위임 시험에서 후보가 없으면 경기 시작 전에 이유를 알리고 취소한다. 6~8단계에서 기본 서버 방과 웹 전용 방은 기존 내부 판정을 유지한다. 9단계에서 웹 위임을 연결한 뒤 10.3절의 후보 없음 정책을 적용한다.
5. 배정 실패 후 재시도는 대기실에서 새 `matchId`와 `hostGeneration`으로 시작한다. 현재 경기의 판정자를 중간에 바꾸지 않는다.

**호환성 함정**　현재 두 저장소의 앱은 `canHost=true`를 보내지만 `platform`은 생략한다. 위 제안을 채택하면 앱 담당자가 이 필드를 추가해야 한다. 누락된 값을 자동으로 앱으로 간주하지 않는다. 기존 클라이언트는 기본 서버 방에서 계속 시험하고, 앱 위임 시험은 플랫폼 필드가 있는 빌드로 진행한다.

### 3.3 배정·경로·준비를 연결한다

예시에서는 웹 `p1`이 먼저 입장하고 앱 `p2`가 판정한다. 첫 버전은 Relay만 쓴다. 다음은 **제안한 교환 순서**이며 `platform`을 추가한 앱 요청과 `hostKind`는 합의할 확장 필드다. 아래 JSON은 각기 독립된 메시지다. 실제 시드·목표·시간은 서버가 만든 값으로 채운다.

```json
{"type":"join","room":"server-1","nickname":"Blue","clientType":"game","platform":"windows","hostProtocol":1,"mapVersion":"stage9","canHost":true}
```

```json
{"type":"host_assigned","room":"server-1","roomId":"server-1","matchId":"server-1-1","hostGeneration":1,"hostKind":"app","hostId":"p2","players":[{"id":"p1","name":"Red"},{"id":"p2","name":"Blue"}],"config":{"version":1,"type":"match_config","matchId":"server-1-1","mapVersion":"stage9","rulesVersion":"classic-1","mode":"classic","seed":47,"targetType":0,"targetLevel":5,"limitSeconds":150,"fixedSeconds":0.019999992102384567}}
```

**서버는 아래 경로 확정 메시지를 p1과 p2 양쪽에 보낸다.** 앱 호스트의 `OnlineMatch`는 자기 자신을 제외한 참가자마다 경로를 만든다. 호스트에게 `playerId="p2"`를 보내면 일치하는 경로가 없어 `RoutesReady()`가 완료되지 않는다.

```json
{"type":"route_commit","matchId":"server-1-1","hostGeneration":1,"playerId":"p1","route":"Relay","routeVersion":1}
```

| 순서 | 처리와 확인 사항 |
|---|---|
| 1. 경기 배정 | `host_assigned`를 전원에게 전송한다. `hostId`는 명단에 있는 실제 앱 ID이며, 각 참가자의 `matchId`·`hostGeneration`·명단·설정은 동일하다. |
| 2. 호스트 준비 | 앱에서 `localId == hostId`가 성립하면 `StartHost()`가 실행되고 `host_endpoint`를 보낸다. 지정 앱의 메시지만 인정한다. `available=false`도 Relay에서 정상이다. LAN 주소를 다른 참가자에게 제공할 필요가 없다. |
| 3. 경로 확정 | 각 게스트별로 호스트와 해당 게스트에게 동일한 `route_commit`을 보낸다. 4인 방이면 호스트는 게스트 ID 3개, 각 게스트는 자기 ID 1개를 받는다. Relay 배정은 `host_endpoint`를 기다리지 않아도 된다. `route_request`와 `route_query`에는 요청자가 그 경로의 당사자인지 확인한 후 저장된 Relay 경로를 재전송한다. 호스트가 요청한 경로 키는 대상 게스트 ID다. |
| 4. 월드 준비 | 게스트의 `world_ready`는 해당 ID의 `PlayerLoaded`만 처리한다. 호스트의 유효한 `world_ready`는 본인의 `PlayerLoaded`와 실행기 준비를 뜻하는 `ServerLoaded` 양쪽을 충족한다. 서버 내부 방식의 `ServerLoaded`는 기존대로 실행기의 `Loaded`에서만 호출한다. |
| 5. 시작 | 모두 준비되면 `RoomRules::ReviewLoading`이 카운트다운을 예약한다. `MatchScheduled`에서 같은 `serverTimeMs`·`startAtMs`를 전송한다. 준비 메시지 중복, 호스트 선준비·후준비 모두 시작은 한 번이다. |
| 6. 첫 상태 | 예약 시점에 호스트가 입력 없이도 첫 상태를 낸다. 게스트는 첫 상태를 받기 전 입력을 보류한다. 서버가 첫 입력을 기다려야 상태를 전달하는 방식은 양쪽을 멈추게 한다. |

앱의 현재 `world_ready`에는 `mapVersion`, `rulesVersion`, `routesReady`, `assetsReady`가 있다. 앱 위임 모드에서는 연결 ID, 방, 세대, 실제 확정 경로, 호스트의 준비 정보를 대조한다. 현재 `RoomServerTest`의 일부 클라이언트와 `RoomServerLoad`는 최소 필드만 전송한다. 새 필드를 필수로 바꿀 때는 프로토콜 호환성과 시험 도구를 함께 갱신한다.

### 3.4 입력과 상태를 양방향으로 전달한다

`ServerRoom::ReceiveForMatch`에서 판정 방식과 송신자 역할을 먼저 구분한다. 실제 송신자는 연결에 저장한 `client.playerId`로 판별한다. 모든 경기 메시지에서 방 소속, 활성 경기 ID, 세대, 현재 단계를 확인한다. 경로 버전은 해당 경로가 있는 메시지에만 적용한다.

| 메시지 | 앱 위임 방의 처리 |
|---|---|
| 게스트 → `player_input` | 현재 게스트 경로의 `routeVersion`, `ReadInput`, 증가하는 `sequence`를 검사한다. 클라이언트가 보낸 송신자 표시는 신뢰하지 않는다. 서버가 `senderId`를 연결 ID로 채워 지정 앱에만 전달한다. |
| 호스트 본인의 입력 | 앱이 `HostSession`에 직접 제출한다. 서버로 되돌려 두 번 적용하지 않는다. |
| 호스트 → `world_snapshot`, `snapshot_chunk` | 지정 호스트 소켓에서만 받아 조립·검증한다. 각 게스트의 경로 버전을 붙여 전달한다. 호스트에게 되돌리지 않는다. |
| 호스트 → `game_event` | `ReadEvent`와 세대별 `eventId`로 중복을 제거한다. 대상이 있는 이벤트는 해당 경기의 유효한 참가자를 가리켜야 한다. |
| 게스트 → `snapshot_request` | 앱 경로에서는 지정 호스트에 전달해 다음 전체 상태를 앞당긴다. 동시 요청은 합친다. 종료된 경기라면 보관한 확정 결과를 응답한다. |
| 호스트 → `match_result` | 4절에서 정한 마지막 상태와 대조한다. 게스트가 보낸 상태·이벤트·결과는 판정에 쓰지 않는다. |

예를 들어 게스트 `p1`의 입력이 호스트 `p2`에 도착할 때는 다음 형태다. `senderId`가 빠지면 앱의 [OnlineMatch::Receive](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/src/OnlineMatch.cpp#L284)가 해당 입력을 적용하지 못한다.

```json
{"type":"player_input","version":1,"matchId":"server-1-1","hostGeneration":1,"routeVersion":1,"senderId":"p1","sequence":1,"moveX":1,"moveY":0,"jumpPressed":true,"jumpId":1}
```

- **입력 순번과 점프 번호**　같은 점프를 재전송할 수 있다. `sequence`와 `jumpId`를 분리해서 처리하고 번호를 새로 만들지 않는다. 기존 서버와 앱은 각각 입력 수명을 300ms로 본다. 서버에 오래 대기한 입력을 새 입력처럼 넘기지 않는다. 서로 다른 기기의 단조 시각을 직접 빼서 지연을 구하지 않는다.
- **공유 상태 전달**　앱의 [OnlineMatch::Broadcast](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/src/OnlineMatch.cpp#L403)는 Relay용 상태 한 부를 보낸다. `PackState(..., 0)`는 `routeVersion` 필드를 제거한다. 호스트가 보낸 전체 상태에 게스트용 버전 1을 요구하면 첫 상태가 사라진다. 반대로 게스트에게 전달할 때 버전이 빠지면 게스트가 버린다.
- **조각 처리**　현재 WebSocket 메시지 상한은 65,536바이트다. `ConnectionRouter.cpp`는 조각당 최대 28,000바이트, 최대 96개를 사용한다. 송신자·경기·세대가 일치한 뒤 `SnapshotAssembler`로 조립하고 안쪽 `matchId`·`tick`·모드를 검증한다. 미완성 묶음에는 만료 시간을 두고 취소·재배정 시 폐기한다.
- **다시 포장**　검증한 본문을 같은 버전의 게스트끼리 `PackState`로 한 번씩 포장한다. 지금의 `BroadcastWorld`는 모든 멤버에게 고정 버전으로 전송하므로 대상과 버전 선택을 분리한다. `OutgoingMessage.frames`에는 한 상태의 모든 조각을 함께 넣는다. `passing=true`는 결과 없는 완전한 일반 상태에만 사용한다.
- **운영 영향**　방 스레드에서 여러 방의 JSON을 재조립·검증하는 비용을 측정한다. 결과·이벤트·분할 패킷의 순서를 유지한다. 현재 `RoomServer.cpp`는 연결마다 대기 메시지 256개와 초당 메시지 500개로 제한하므로, 큰 상태가 여러 조각으로 나뉠 때도 측정한다.

## 4. 결과 확정과 장애 처리

### 정상 종료

1. Relay 게스트가 한 명 이상 남아 있으면 앱은 [SendSnapshot](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/src/OnlineMatch.cpp#L443)에서 `result`가 든 마지막 상태와 별도 `match_result`를 순서대로 보낸다. 별도 결과에는 `hostGeneration`이 있고 `routeVersion`은 없다. 중첩된 결과를 받자마자 경기를 종료하면 뒤의 결과를 대조할 수 없다.
2. 지정 호스트가 보낸 두 메시지를 짧게 보관하고 `ReadSnapshot`과 `ReadResult`로 읽는다. 경기·세대·마지막 틱·종료 사유·참가 ID·점수·순위·승자 일치를 확인한다. 퇴장 처리 후 유효한 명단을 사용한다. 순위는 1부터 인원수까지 한 번씩 있어야 한다. 승자가 없는 정상 종료 사유도 모드 규칙대로 허용한다.
3. 종료 직전 퇴장으로 같은 틱에 결과가 붙을 수 있다. 일반 중복 틱은 무시하되, `ReceiveHistory::Accept`처럼 같은 틱의 최초 최종 상태는 허용한다. 별도 결과가 오지 않거나 서로 다르면 확정하지 않고 취소한다.
4. 활성 세대에 대해 `RoomRules::FinishMatch`가 성공한 경우에만 최종 상태와 확정 결과를 차례로 보내고 그 후 `Flush`로 `ended`를 알린다. 현재 내부 판정은 결과를 먼저 방송하므로 이 순서를 앱 경로에 그대로 옮기지 않는다. 게스트는 최종 상태만으로도 결과를 표시할 수 있다. 확정 전에 최종 상태를 전송하지 않는다.
5. 재전송에 대비해 방·경기·세대별로 직전 결과와 조회 가능한 참가자를 별도 보관한다. 앱은 결과 대기 중 최대 3초간 1초 간격으로 재요청한다. `ReleaseMatch` 이후의 요청도 처리하려면 `Receive`의 활성 경기 검사 전에 제한된 결과 조회 경로를 둔다. 방 재생성·재시작 시 ID 재사용 가능성이 있으므로 영구 저장에는 별도 실행 식별자가 필요하다.

앱 호스트 자신의 현재 UI는 로컬 결과를 먼저 볼 수 있다. 중앙 서버의 확정이 필요한 화면은 앱 담당자가 잠정 결과와 승인·취소를 구분해야 한다. 이 검사는 제출 내용의 일관성을 확인한다. 앱에서 실행한 물리 판정의 정당성까지 증명하지는 못하므로 경쟁전과 보상이 걸린 방은 서버 내부 판정을 권장한다.

### 취소와 정리

| 상황 | 처리 |
|---|---|
| 로딩 또는 카운트다운 중 참가자 이탈, `world_failed`, 로딩 만료 | 기존 취소 절차를 사용한다. `RoomRules::Leave`가 이미 취소한 세대에 다시 취소를 발행하지 않는다. |
| 경기 중 게스트 퇴장 | 다른 게스트가 남으면 `player_left`에 `playerId`, `matchId`, `hostGeneration`을 붙여 호스트에 전달한다. 그 ID의 입력·경로를 지우고 모드 종료 여부는 호스트가 판단한다. |
| 결과 확정 전 마지막 게스트 퇴장 | 현재 앱은 Relay 대상이 없으면 최종 상태 전송을 생략하고 `match_result`만 보낼 수 있다. 첫 시험에서는 해당 앱 위임 경기를 취소하는 정책을 제안한다. 한 명이 남아도 기존 모드 규칙으로 끝내려면 앱이 중앙 서버로 최종 상태를 항상 제출하도록 먼저 변경한다. |
| 경기 중 앱 호스트 이탈·`app_background`·상태 진행 중단 | 해당 경기만 `CancelMatch`로 취소한다. 남은 사람에게 `match_aborted`를 먼저 보내고 `waiting`으로 복귀한다. 결과 등록과 같은 세대의 자동 승계는 하지 않는다. |
| 호스트 연결은 살아 있으나 게임이 멈춤 | `ping`과 정상 상태 틱의 전진을 따로 기록한다. 첫 상태, 진행 정지, 최종 결과 대기에 각각 기한을 둔다. `RoomRules::Playing`에는 자체 마감이 없다. |
| 서버 종료·방 초기화·재경기 | 기존 `Close`와 `ReleaseMatch`에서 정리한다. 이전 연결의 늦은 데이터와 이전 세대의 이벤트를 새 판에 적용하지 않는다. |

감시는 `ServerRoom::Deadline`에 방 규칙과 앱 기한 중 빠른 시각을 반영하고 `Update`에서 검사한다. `RoomServer::NextTime`은 현재 다른 기한이 없으면 약 1초 뒤에 깨어난다. 게스트의 상태 수신 제한 12초보다 먼저 취소를 알릴 수 있도록 정상 지연과 긴 프레임을 측정해 기한을 정한다. 호스트가 보내는 `ping`만으로 진행 기한을 연장하지 않는다.

**퇴장 이벤트의 순서**　`RoomRules::Leave`는 호스트를 구별하지 않고 `PlayerLeft`를 먼저 쌓는다. `ServerRoom::Apply(PlayerLeft)`에서 위임된 호스트의 이탈을 구분한다. 게스트가 호스트의 `player_left`를 받으면 앱이 `HOST OR PLAYER LEFT` 오류를 내므로 이 경우 일반 퇴장 방송은 생략한다. 아직 활성인 세대에만 취소를 요청하고 `Apply(MatchCancelled)`가 `match_aborted`를 만들 때까지 `ServerRoom::Match`의 ID와 세대를 보존한다.

## 5. 다른 담당자와 맞출 사항

| 담당 | 이번 작업 | 공동 확인 방법 |
|---|---|---|
| 서버 | 방별 정책과 자격, 배정·준비·시작, 송신자와 경로 검증, 입력과 상태 중계, 종료와 취소 | 한 경기에서 내부 실행기 생성 수와 호스트 ID를 양쪽 로그로 대조한다. |
| Windows·Android 앱 | `join.platform` 추가, 호스트·게스트 역할과 결과 처리 확인, 그래픽 로딩 시간과 포커스 복귀 처리 | `OnlineMatch::IsHost`가 지정 앱에서만 참이어야 한다. 게스트는 `StartGuest`, 호스트는 `StartHost`를 한 번 호출한다. |
| 웹 | `join`에 `hostProtocol=1`, `mapVersion=stage9`, `platform=web`, `canHost=false` 추가. C++ 방에서 `welcome`과 최상위 JSON 메시지 처리 | 기존 JS 호스트 자동 시작·승계를 끈다. 앱·서버 판정 시 브라우저 판정 Worker는 0개, 9절의 웹 위임 시 지정 브라우저에만 1개다. |
| 공통 코어 | 모드 규칙과 메시지 스키마의 호환 버전, 동점·동시 접촉·퇴장 표본 관리 | 서버는 호스트가 판정한 점수와 순위를 독자 규칙으로 재계산하지 않는다. 동일 입력 재생과 전송 이후 결과 일치를 따로 검사한다. |

**실제 앱으로 첫 시험을 할 때의 주의점**

- 서버 저장소의 `src/OnlineMatch.cpp:51–53`은 명단 밖의 서버 호스트를 허용한다. 앱 저장소의 [OnlineMatch.cpp:51](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/src/OnlineMatch.cpp#L51)은 명단 밖의 호스트를 거부한다. 기존 서버 판정 방도 지원할 경우 예약된 `server`만 예외로 허용하고 자기 ID·인원·경기 설정 검사는 유지한다. 이 변경은 앱 담당 영역이다.
- [앱 OnlineGame.cpp:236](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/src/OnlineGame.cpp#L236)은 진행 중인 세션 객체가 남아 있으면 다음 배정을 무시한다. 서버 저장소의 클라이언트는 결과 확인 중에도 다음 배정을 받는다. 3~4인 방에서 한 명이 결과 화면에 남아 있을 때 과반수 준비로 시작하는 경우를 시험한다.
- 서버 저장소의 `tests/web/index.html`은 통신 시험용이다. 실제 웹의 `public/mp/jelly-mp-bridge.js`는 현재 `relay_welcome`과 기존 JS 판정 흐름을 쓴다. 시험 페이지와 실제 웹의 통과 기록을 구분한다.
- 실제 웹이나 실기기가 준비되지 않아도 서버 개발자는 8절 시험을 독립적으로 진행할 수 있다. 다른 저장소의 렌더러나 `OnlineGame.cpp` 전체를 가져와 덮어쓸 필요가 없다.

## 6. 제출별 완료 기준

| 제출 | 작업 | 다음 단계로 넘어갈 기준 |
|---|---|---|
| 1. 실행 방식 분리 | 3.1절. 내부 방식만 켜고 시험 패치를 추가한다. | `RoomServer.assignment` 네 조합과 기존 `match`, `results`, `messages`, `modes`, `rooms`, `isolation`, `unread`, `hosting`의 플랫폼별 기준을 유지한다. |
| 2. 후보·준비·경로 | 3.2~3.3절. 앱 후보가 0·1·2명인 경우와 웹 선입장을 시험한다. | 앱 방에 실행기 0개, 지정 앱 하나, 경로는 게스트별 두 수신자에게 확정된다. 중복 준비에도 시작 1회, 로드 실패 시 취소 1회다. |
| 3. 전송과 수명 관리 | 3.4~4절. 입력·상태·이벤트, 결과와 취소를 구현한다. | 아래 8절의 수동 `apphost` 검사가 통과한다. 별도로 실제 호스트와 게스트가 이동·점프를 확인하고 두 경기를 완주해야 한다. |
| 4. 실제 앱·웹 혼합 | Windows 호스트 + 웹, Android 호스트 + 웹, 앱 2대, 앱 1대 + 웹 3대 순으로 늘린다. | 같은 경기와 세대의 공통 틱에서 보간 전 좌표·상태, 마지막 틱·결과가 일치한다. 대기실로 돌아온 뒤 연결을 유지하고 새 세대로 재경기한다. |
| 5. 네 모드·장애 격리 | 클래식, 잡아먹기, 서바이벌, 색채우기. 서버 판정 방과 앱 판정 방을 동시에 실행한다. | 한 앱 호스트를 중단했을 때 그 방만 취소된다. 다른 방의 시계·순위가 유지된다. 기존 부하 시험과 같은 조건으로 대역폭과 지연을 다시 기록한다. |

**서버 회귀 시험에 추가할 실패 사례**

- 잘못된 소켓의 호스트 출력, 다른 사람의 `senderId`, 이미 처리한 입력 순번, 이전 경기·세대·경로 데이터가 월드와 결과를 바꾸지 않는다.
- 조각의 중복·누락·시간 초과, 조립 중 취소, 수신이 느린 게스트를 재현한다. 이전 상태의 일부가 새 상태에 섞이지 않고 최종 상태와 결과가 보존된다.
- 호스트가 준비 직전, 카운트다운 중, 경기 중, 최종 상태만 전송한 직후에 각각 이탈하는 경우를 나눈다. 결과 확정과 경기 취소가 모두 발생한 경우는 실패다.
- 3인 이상 서바이벌에서 게스트 이탈로 생존자가 하나가 되는 경우와 마지막 접속 게스트가 나가는 경우를 구분한다. 마지막 틱이 같은 최종 상태, 결과 재전송, 일치하지 않는 순위표를 시험한다.
- 상태를 보내지 않고 `ping`만 보내는 호스트, 같은 틱만 반복하는 호스트, 방 생성 직후 실패와 연속 재경기를 포함한다.

## 7. 운영 기록과 후속 범위

경기별로 방 ID, 경기 ID, 세대, 방식, 호스트 ID, 배정 사유, 실행기 생성 수, 게스트 ID·경로 버전, 최초·최종 틱, 폐기 사유별 건수, 종료·취소 사유를 남긴다. 입력 수신과 호스트 전달, 상태 수신과 게스트 전송은 서버의 같은 단조 시계에서 잰다. 실제 앱의 체감 지연은 게스트에서 입력을 만든 시점부터 같은 `lastJumpId`가 돌아온 시점까지 별도로 잰다.

| 현상 | 처음 확인할 지점 |
|---|---|
| 웹은 입장을 거절당한다 | `RoomServer::Join`의 버전 필드와 `error.code`, 웹이 기대하는 `welcome` 종류 |
| 앱은 투표 후 `WORLD LOAD FAILED`를 표시한다 | 실제로 빌드한 앱의 저장소·커밋, `hostId`의 명단 포함 여부 |
| 호스트가 계속 로딩 중이다 | 호스트에게 전달된 게스트 ID 수, 각 경로 버전, `PlayerLoaded`와 `ServerLoaded` 호출 여부 |
| 시작했지만 화면이 멈춘다 | 첫 상태 도착 여부, 호스트 발신의 경로 버전 생략, 서버가 붙인 게스트별 버전, 조립 완료 여부 |
| 게스트 입력만 반영되지 않는다 | `senderId`, 게스트의 경로 버전, 실제 송신자, 입력 순번·대기 시간 |
| 한 판 뒤 다른 방까지 멈춘다 | 방 스레드의 동기 대기, 이전 세대 콜백, `ReleaseMatch`와 `Settled()` |

**되돌리는 방법**　신규 배정부터 앱 위임 정책을 끈다. 진행 중인 판은 원래 판정자로 마치거나 명시적으로 취소한다. 기존 서버 판정 시험과 내장 서버 시험으로 복귀를 확인한다. 앱·웹이 서버 판정 방을 지원하지 않으면 입장 전에 호환되지 않는 조합을 표시한다.

위 기준을 통과한 후 9절에서 같은 중계 경로를 웹 WASM 호스트에 연결한다. 전용 자식 IPC와 LAN 직접 연결은 별도로 도입한다. 특히 직접 연결에서는 호스트의 마지막 상태가 중앙 서버를 거치지 않을 수 있다. 전원 Relay를 전제로 한 4절의 결과 확인 절차를 그대로 적용하지 말고 서버용 최종 상태 제출 규격부터 합의한다. 현재 16방·64명 성능 자료는 서버 내부 판정 시험이며 위임 성능은 다시 측정해야 한다.

## 8. 함께 제공하는 C++ 시험 패치

[JellyGameServer_AppHost_기준시험.patch](JellyGameServer_AppHost_기준시험.patch)는 서버 `7408119`의 `CMakeLists.txt`와 `tests/RoomServerTest.cpp` 두 파일에만 적용한다. 기존 `Raw` 시험 클라이언트와 `127.0.0.1`의 임시 포트를 사용한다. 서버 실행 파일을 따로 띄우거나 Node.js·휴대폰을 준비할 필요가 없다. **패치에 서버 기능 구현은 포함되어 있지 않다.**

### Windows x64 Release에서 실행

서버 저장소 루트의 Visual Studio 개발자 PowerShell에서 실행한다. 패치를 서버 저장소의 `docs`에 두거나 `$patch`를 실제 파일 위치로 지정한다. 작업 중 변경은 보존하고 시험용 작업 트리에서 적용한다. 새 환경은 서버의 `docs/전용_서버_0단계_Windows_Jolt_빌드_검증.md`를 따라 vcpkg, Jolt 5.7.0, 게임 콘텐츠를 먼저 준비한다.

```powershell
git status -sb
git rev-parse --short HEAD
$patch = Join-Path $PWD 'docs/JellyGameServer_AppHost_기준시험.patch'
git apply --check "$patch"
if ($LASTEXITCODE -ne 0) { throw '패치 경로 및 서버 버전을 확인하세요.' }
git apply "$patch"
if ($LASTEXITCODE -ne 0) { throw '패치 적용 실패' }

$build = 'build/vs2022-x64-jolt'
$deps = Join-Path $PWD 'build/stage7'
$content = Join-Path $PWD 'build/stage6-20261203/release-package/content'
cmake --preset vs2022-x64 -B "$build" -DJELLYGAME_USE_JOLT=ON -DBUILD_TESTING=ON -DJELLYGAME_BUILD_SERVER=ON -DJELLYGAME_BUILD_CLIENT=ON -DJELLYGAME_REQUIRE_REPLAY=ON -DUSE_TLS=OFF "-DSTAGE7_DEPENDENCIES=$deps" "-DJELLYGAME_STAGE9_CONTENT=$content"
if ($LASTEXITCODE -ne 0) { throw 'CMake 구성 실패' }
cmake --build "$build" --config Release --target RoomServerTest --parallel
if ($LASTEXITCODE -ne 0) { throw '시험 빌드 실패' }
ctest --test-dir "$build" -C Release -R '^RoomServer\.assignment$' --no-tests=error -V
if ($LASTEXITCODE -ne 0) { throw '기본 배정 시험 실패' }
```

정상인 기존 서버에서는 네 조합 모두 `hostId=server`를 출력한다. 두 참가자가 동일한 배정과 시작 시각, 자기 ID의 Relay 1, 같은 최종 결과를 받고 대기실로 복귀해야 통과한다.

### 앱 위임을 개발할 때

다음 수동 검사는 아직 제공되지 않은 동작을 요구하므로 자동 CTest 목록에서 제외했다. 기존 코드에서 실행하면 두 번째 참가자가 호스트로 선택되지 않았다는 오류로 종료하는 것이 예상 결과다.

```powershell
& "$build/Release/RoomServerTest.exe" "$content" apphost
```

위임 설정을 추가한 뒤 패치의 `CheckAssignment`에서 `RoomServer`를 만들기 전에 `expectApp`인 경우에만 시험 정책을 활성화한다. 예를 들어 3.2절의 이름을 사용했다면 `settings.enableAppHost = expectApp;`를 추가한다. 위 빌드 명령을 다시 실행하고 두 시험을 모두 확인한다.

수동 검사는 웹 `p1` → 앱 `p2` 입장, 양쪽 `hostKind=app`과 `hostId=p2`, 앱의 `host_endpoint.available=false`, 양쪽의 `playerId=p1` 경로, 예약 시작, 웹의 첫 점프 입력 전달, **경기 중** 호스트 이탈과 취소·대기실 복귀를 검사한다. 이 시험의 게스트는 경로를 확인하려고 입력을 직접 보낸다. 실제 앱이 최초 상태를 기다리는 동작, 실행기 수, 전체 상태 전달, 결과 일치 및 재경기는 6절에서 별도로 확인한다. 구현이 완료되면 자동 시험으로 등록한다.

### 검증 기록

- Linux x64 Release에서 원본 `7408119`의 별도 복제본에 패치를 적용하고 빌드했다. `RoomServer.assignment`를 연속 두 번 실행해 8경기 모두 통과했다. 수동 `apphost`는 `web p1 + app p2 -> hostId=server`에서 예상대로 실패했다.
- 같은 범위에서 패치 전 12개 중 11개, 패치 후 13개 중 12개가 통과했다. 유일한 실패는 두 경우 모두 `RoomServer.hosting`이었다. 포트 충돌 시 Windows는 `not available`, 이 Linux 환경은 `Address already in use`를 반환한다. `src/RoomServer.cpp::RequireFreePort`와 시험의 문자열 비교를 함께 확인한다. 장기적으로 동일한 오류 식별자를 사용하고 실제 중복 바인드 거부도 계속 검증한다.
- 이 검증은 Windows MSVC, Android, Unity 원본, 실제 통합 웹 화면, 외부 네트워크에서의 앱 위임 완료를 보장하지 않는다.

## 9. 서버 9단계 · 웹 전용 방의 WASM 호스트 연동

**목표**　웹 게스트가 먼저 들어와도 두 번째 웹 참가자에게만 판정을 맡길 수 있어야 한다. 두 브라우저는 같은 방 소켓을 유지한다. 지정 브라우저가 C++ 공통 코어를 WASM으로 실행한다. 중앙 서버의 `MatchRunner` 생성 수는 0, 두 브라우저의 판정 워커 합계는 1이다.

### 9.1 이미 있는 코드와 수정할 곳

| 위치 | 확인한 동작 | 담당자가 추가할 일 |
|---|---|---|
| 서버 `src/RoomServer.cpp`의 `State::Join`, `src/ServerRoom.h` | 프로토콜과 맵 검사 후 ID·이름만 방에 넘긴다. | 3.2절의 연결별 자격에 웹 후보 여부와 API 버전을 추가한다. 플랫폼과 명단은 서버가 승인한 연결에 묶는다. |
| 서버 `src/ServerRoom.cpp`의 `PrepareMatch`, `ReceiveForMatch`, `Apply` | 현행 경기는 내부 실행기를 사용한다. | 6~8단계에서 만든 앱 위임 처리에 호스트 종류를 추가한다. 제안한 `AppMatch`는 `ParticipantMatch`로 확장해 앱·웹의 중계, 감시, 취소와 결과 검증을 공유한다. |
| [웹 브리지](https://github.com/whalsgurdlsep/JellyPang/blob/5004a76/JellyGameWeb-main/public/mp/jelly-mp-bridge.js#L3683) | `relay_welcome` 이후 기존 JS 엔진의 `startFresh`, `takeOver`를 사용한다. | 웹 담당자가 C++ 서버 연결 경로에서 `welcome`과 최상위 메시지를 처리한다. 기존 JS 판정·자동 승계는 이 경로에서 끈다. |
| [시험 클라이언트](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/tests/wasm/Client.mjs#L95)와 [모의 중계기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/tests/wasm/Relay.cjs#L63) | 시험용 `lab` 방에서 닉네임 없이 입장하고 인원 충족 즉시 배정한다. 모의 중계기는 호스트를 `p1`으로 고정한다. | 실제 방 ID·닉네임을 보내고 `welcome.playerId`를 저장한다. 양쪽 입장 후 `ready_vote` → `voting` → `vote_mode` → `host_assigned`를 거친다. `classic-1` 하드코딩도 배정된 `config.rulesVersion`으로 바꾼다. |
| [판정 워커](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/tests/wasm/HostWorker.mjs#L23)와 [WASM 모듈](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/wasm/JellyCore.mjs#L7) | 콘텐츠 적재, 여러 참가자 초기화, 입력 만료·퇴장, 상태·이벤트 분리 읽기가 있다. | 웹 담당자가 워커의 `loaded`와 모든 게스트 경로 확정을 함께 확인한다. 시험 코드의 `failure`는 웹 내부 신호로 처리하고 서버에 `world_failed`를 보낸다. |

웹 호스트 후보는 `platform="web"`, `canHost=false`, `canHostWasm=true`, 정수 `wasmApiVersion=1`을 보낸다. 웹 게스트는 `canHostWasm=false` 또는 생략으로 참여할 수 있다. API 버전이 다르면 위임 대상에서만 제외한다. 방 규격인 `hostProtocol`이나 `mapVersion` 불일치는 기존 `unsupported_client` 입장 거절을 유지한다.

웹 담당자는 후보 선언 전에 활성 탭, 지원 빌드·콘텐츠와 워커 실행 가능 여부를 확인한다. 실제 초기화에서는 `supportsHostControls`와 `supportsSplitRead`를 모두 검사한다. API 번호만 같은 구형 모듈에 주의한다. 게스트가 판정용 월드를 미리 만들 필요는 없다.

### 9.2 웹 2인 클래식의 메시지 순서

아래는 **제안 규격**이다. 첫 번째 참가자는 게스트, 두 번째 참가자는 WASM 후보이다. `server-1-17`은 예시 경기 ID이며 `limitSeconds=1`은 짧은 시험용 값이다. 실제 서버는 `MatchPlan`과 `MakeConfig`로 값을 만든다.

**먼저 각 브라우저에서 입장한다.** 두 요청은 서로 다른 연결에서 보낸다.

```json
{"type":"join","room":"server-1","nickname":"Red","clientType":"game","platform":"web","hostProtocol":1,"mapVersion":"stage9","canHost":false,"canHostWasm":false,"supportsServerHost":true}
```

```json
{"type":"join","room":"server-1","nickname":"Blue","clientType":"game","platform":"web","hostProtocol":1,"mapVersion":"stage9","canHost":false,"canHostWasm":true,"wasmApiVersion":1,"supportsServerHost":true}
```

**준비와 투표 후 서버가 다음 두 메시지를 양쪽에 보낸다.** 두 번째 참가자가 호스트이므로 경로 키는 게스트 `p1`이다. `supportsServerHost`는 10절의 선택적 서버 판정 호환 선언이다.

```json
{"type":"host_assigned","room":"server-1","roomId":"server-1","matchId":"server-1-17","hostGeneration":17,"hostKind":"web_wasm","hostId":"p2","players":[{"id":"p1","name":"Red"},{"id":"p2","name":"Blue"}],"config":{"version":1,"type":"match_config","matchId":"server-1-17","mapVersion":"stage9","rulesVersion":"classic-1","mode":"classic","seed":47,"targetType":0,"targetLevel":5,"limitSeconds":1,"fixedSeconds":0.019999992102384567}}
```

```json
{"type":"route_commit","matchId":"server-1-17","hostGeneration":17,"playerId":"p1","route":"Relay","routeVersion":1}
```

| 순서 | 서버 처리 | 웹과 대조할 항목 |
|---|---|---|
| 1. 배정 | 명단에서 지정한 웹 연결만 호스트로 기록한다. 모든 게스트 경로를 즉시 확정한다. | `hostKind === "web_wasm"`이고 `hostId === localPlayerId`인 브라우저만 워커를 하나 만든다. `host_endpoint`, 직접 연결, 자식 IPC의 `host_ready`는 사용하지 않는다. |
| 2. 로딩 | 호스트의 유효한 `world_ready`에서 `PlayerLoaded`와 `ServerLoaded`를 처리한다. 게스트는 본인의 `PlayerLoaded`만 처리한다. | 호스트는 `createHost()` → `putAsset()` → `initialize({config, participants: players})` 후 워커 `loaded`와 모든 경로를 기다린다. 게스트는 화면 자원과 자기 경로를 준비한다. |
| 3. 시작 | `RoomRules::ReviewLoading`의 전원 준비 조건을 유지한다. 같은 `match_start`를 한 번 보낸다. | 웹은 예약 시각에 `start()`를 한 번 호출하고 틱 0을 보낸다. `performance.now()` 기준으로 `config.fixedSeconds`마다 진행한다. 시작 안내의 지연 보정은 앱과 맞춘다. |
| 4. 입력 | 게스트의 `player_input`은 3.4절대로 검사하고 실제 연결에서 얻은 `senderId`를 덮어써 지정 호스트에만 전달한다. | 본인 입력은 워커에 직접 한 번 제출한다. 게스트 입력의 `receivedAtMs`는 호스트 페이지에서 찍고 워커의 시간 기준으로 변환한다. 300ms 만료와 점프 번호 유지를 확인한다. |
| 5. 상태·이벤트 | 지정 호스트에서 온 `world_snapshot`, `snapshot_chunk`, `game_event`만 검사해 경로 버전을 붙이고 게스트에게 보낸다. | 틱 0, 약 50ms 경계, 마지막 틱에 전체 상태를 읽는다. `readEvents()`는 매 틱 한 번 호출한다. 이벤트만 있는 프레임은 `snapshot=null`일 수 있다. |
| 6. 결과 | 4절대로 최종 상태와 별도 `match_result`를 대조한다. 최종 상태는 게스트에게, 확정 결과는 호스트를 포함한 전원에게 보낸다. | 호스트 화면은 워커 출력을 사용한다. 확정 결과를 한 번 표시하고 타이머·입력·조립 상태를 정리한 뒤 `dispose()`와 워커 종료를 수행한다. |

### 9.3 실패와 재입장

- **초기화 실패**　웹은 유효한 경기 ID·세대와 함께 `world_failed`를 보낸다. 서버는 로딩 중인 해당 경기만 취소한다. 현재 `RoomServer.cpp::CheckClients`는 방이 로딩 중이면 10초 유휴 검사를 건너뛰고 방의 45초 로딩 제한을 적용한다. 로딩이 끝나면 유휴 검사가 재개되므로 페이지는 연결과 주기적인 `ping`을 유지한다.
- **탭 숨김·잠금·종료**　지정 웹 호스트가 숨겨지면 `app_background`에 경기 ID·세대를 붙여 보낸다. 서버는 호스트 역할을 확인해 해당 경기만 취소한다. 통지를 받지 못해도 연결 종료나 정상 틱 진행 기한으로 중단한다. 게스트의 같은 통지로 호스트 권한을 해제하지 않는다.
- **게스트 퇴장**　호스트에 `player_left`를 보낸다. 워커는 `removePlayer` 후 즉시 `isEnded()`를 확인한다. 같은 틱에 결과가 추가될 수 있다. 마지막 게스트가 나가면 첫 버전은 4절의 취소 정책을 따른다.
- **재경기**　브라우저는 이전 워커의 늦은 `loaded`·`frame`·`failure`를 버린다. 서버는 이전 세대의 준비·상태·결과를 폐기하고 새 명단과 세대로 다시 선정한다. 호스트가 바뀌어도 이전 워커와 새 워커가 중복 판정하지 않게 한다.

### 9.4 전송 최적화의 적용 순서

첫 연동은 전체 상태만 사용한다. [변경분 전송](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/wasm/WorldDelta.mjs#L47)과 [압축](https://github.com/hun1hun1/JellyGame-OpenGL/blob/13f194e/wasm/WorldCompression.mjs#L25)은 독립 시험 코드가 있다. 중앙 서버가 해당 규격을 지원하기 전까지는 배정 메시지에서 두 버전 필드를 생략한다.

| 협상 결과 | 서버의 처리 |
|---|---|
| 서버 또는 한 브라우저라도 변경분 미지원 | 방 전체가 전체 상태를 사용한다. 미합의 `world_delta`, `world_compressed`는 거절한다. |
| 서버와 전원이 `worldDeltaVersion=1` 지원 | `web_wasm` 배정에만 버전 1을 넣는다. `baseTick`이 직전 전송 틱과 맞지 않으면 변경분 전송을 멈추고 `snapshot_request`를 합쳐 보낸다. 전체 상태가 오면 기준을 다시 만든다. |
| 위 조건에 더해 서버와 전원이 `worldCompressionVersion=1` 지원 | 두 버전을 함께 알린다. `world_compressed`의 외부 형식·크기·세대·틱·내부 상태 종류를 검증하고 게스트별 경로를 외부에 붙인다. 수신 측은 복원 크기와 내부 헤더를 검사해 상태로만 처리한다. |

첫 상태, 복구용 전체 상태와 최종 상태는 압축하지 않는다. `match_result`, 입력, 이벤트도 원래 메시지를 유지한다. `ClientConnection::Send`는 일반 상태가 네 건 쌓이면 오래된 한 건을 제거한다. 변경분을 지원할 때는 의존하는 기준 상태만 빠지는 상황을 시험한다. 기준 누락을 감지한 게스트가 전체 상태를 다시 받을 수 있어야 한다. 이 최적화는 9단계 기본 연동과 별도로 켤 수 있다.

**9단계 완료 기준**　`webhost` 검사와 함께 실제 웹 두 명이 클래식 한 판을 마치고 같은 연결에서 재경기한다. 양쪽의 첫 틱, 입력 반영, 마지막 틱과 순위가 일치해야 한다. 워커 초기화 실패, 탭 숨김과 호스트 연결 종료를 각각 재현하고 다른 방이 유지되는지 확인한다. 브라우저 수와 관계없이 판정 워커는 경기당 한 개다.

## 10. 서버 10단계 · 참가자 구성에 따른 자동 호스트 선정

**목표**　한 서버에서 기존 서버 판정 방과 자동 선정 방을 함께 열 수 있어야 한다. 자동 방은 매 경기마다 현재 구성으로 판정자를 고른다. 처음 방을 만든 사람, 첫 입장자, 이전 경기의 호스트가 자동으로 권한을 이어받지 않는다.

### 10.1 서버 설정과 변경 위치

아래 이름과 기본값은 **신규 제안**이다. 현재 `7408119`에 관련 옵션은 없다. 3.2절에서 임시로 둔 `enableAppHost`는 이 단계에서 하나의 정책으로 통합한다. 여러 불리언이 서로 다른 판정자를 동시에 선택하지 않게 한다.

| `HostPolicy` 제안값 | 적용 대상 | 선택 규칙 |
|---|---|---|
| `Internal` | 설정이 없는 기존 방, 앱 내장 서버, 서버 판정이 필요한 방 | 현행 `hostId="server"`와 내부 `MatchRunner` 1개를 유지한다. 기존 메시지에 `hostKind`를 강제하지 않는다. |
| `AppOnly` | 6~8단계 시험 | Windows·Android 후보만 선택한다. 없으면 보류한다. |
| `WebOnly` | 9단계 시험 | 명단 전원이 웹인 경우에만 웹 후보를 선택한다. 없으면 보류한다. |
| `Auto` | 자동 선정을 사용하도록 설정한 일반 방 | 10.2절대로 선택한다. `allowInternalFallback`을 명시적으로 켠 방만 10.3절의 예외를 허용한다. |

- `src/RoomServer.h`의 `ServerSettings`에 기본 정책을 둔다. `RoomServer.cpp`의 `State::OpenRoom`에서 서버가 결정한 방별 설정을 `MatchOptions`로 전달한다. 최초 방, `POST /api/rooms`로 만든 방과 오류 후 다시 만든 방에 같은 정책 결정 코드를 사용한다. `CreateRoom`이 방 수 상한에서 기존 빈 방을 반환하는 경우도 정책이 맞는지 확인한다. 클라이언트의 `join`이나 방 생성 요청으로 판정 권한과 정책을 덮어쓸 수 없어야 한다.
- `src/ServerRoom.cpp`의 `PrepareMatch`에서 **명단 고정 후, 실행기 생성 전**에 `SelectHost`를 한 번 호출한다. 입력은 고정 명단, 모드, 승인된 연결별 자격, 방 정책이다. 출력은 선정 종류, ID, 사유다. 선택 함수에는 소켓 송신, 코어 생성, 순위 계산을 넣지 않는다. 정책 변경은 다음 경기부터 읽는다.
- `RoomRules`는 기존 준비·투표·세대·시간 관리를 계속 맡는다. `ServerRoom`은 선정 결과에 맞는 자원만 생성한다. 앱·웹 위임은 서버 실행기 0개, 내부 판정은 1개, 보류는 0개다. `host_assigned`, 경로, `match_start`는 한 세대에서 중복 발행하지 않는다. 요청에 대한 기존 경로 재전송은 허용한다.
- 앞선 확장 설계의 `dedicated`는 별도 자식 프로세스를 뜻한다. 여기서 `Internal`은 이미 있는 `MatchRunner`다. `webOnlyHostPolicy`를 먼저 구현했다면 `browser_only`의 서버 전환 금지를 우선 적용한다. `browser_preferred`라는 이름만으로 내부 판정 전환을 허용하지 않는다.

### 10.2 자동 선정 규칙

1. **전체 명단을 먼저 분류한다.** `MatchPlan::players`의 모든 ID를 승인한 연결과 대조한다. 참가자 중 자격이 없는 앱도 방 구성에는 포함한다. `platform` 누락·미지원 값은 미확인으로 둔다. 연결이 이미 사라진 명단은 현행 이탈 절차로 취소한다.
2. **후보를 거른다.** 게임 참가자이며 프로토콜·맵·선택 모드가 호환되고 활성 연결인 경우만 검사한다. 앱은 `windows` 또는 `android`와 `canHost=true`를 요구한다. 웹은 명단 전원이 `web`이고 9.1절의 조건을 충족해야 한다. 플랫폼이 불명확하면 자동 위임을 보류한다. 누락된 필드와 잘못된 자료형은 자격을 부여하지 않는다.
3. **실행 가능 여부를 확인한다.** 동봉한 시험은 로컬 연결을 사용하므로 시험 설정에서 해당 클라이언트를 허용한다. 실제 방에서는 승인된 빌드, 탭·앱 활성 상태, 모드 지원, 최근 로딩 실패와 통신 상태를 확인한다. 대기실의 상태 변경은 연결별로 갱신한다. 현재 `ServerRoom::Receive`의 경기 ID 검사 앞에서 대기실 통지를 구분해야 한다. 시작 후에는 자격 갱신만으로 판정자를 교체하지 않는다.
4. **같은 자격이면 입장 순서로 결정한다.** 유효한 후보 중 `MatchPlan::players`에서 먼저 나온 사람을 고른다. 문자열 ID 정렬, 해시 순회 순서, 매번 달라지는 난수에 의존하지 않는다. 선정 사유와 제외 사유를 서버에 기록한다.
5. **결과를 한 번 적용한다.** 지정 연결·방·경기·세대를 함께 저장하고 전원에게 같은 배정을 보낸다. 첫 판에 웹만 있다가 대기실에서 앱이 추가되면 다음 판은 앱을 우선한다. 해당 앱이 떠나고 웹만 남으면 다음 판에 웹 후보를 다시 평가한다.

다음 표는 `Auto`에서 서버 전환이 꺼져 있고, 같은 조건의 후보들은 모두 활성 상태인 경우다. 번호는 각 시험의 입장 순서다. 패치의 `candidates`는 같은 입력으로 **기존 내부 판정**을 검사하고, `autohost`는 아래의 **구현 후 결과**를 검사한다.

| 시험 이름 | 첫 번째 참가자 | 두 번째 참가자 | 자동 선정의 기대 결과 |
|---|---|---|---|
| `web-wasm` | 웹 게스트 | 웹 WASM 후보 | 웹 2번 |
| `wasm-wasm` | 웹 WASM 후보 | 웹 WASM 후보 | 웹 1번 |
| `web-wrong-api` | 웹 게스트 | 웹 API 2만 선언 | 보류 |
| `web-web` | 웹 게스트 | 웹 게스트 | 보류 |
| `wasm-windows` | 웹 WASM 후보 | Windows 후보 | Windows 2번 |
| `android-wasm` | Android 후보 | 웹 WASM 후보 | Android 1번 |
| `android-windows` | Android 후보 | Windows 후보 | Android 1번 |
| `unavailable-windows` | 호스트 불가 Android | Windows 후보 | Windows 2번 |
| `unavailable-wasm` | 호스트 불가 Android | 웹 WASM 후보 | 보류. 앱이 섞인 방이다. |
| `unknown-wasm` | 플랫폼 누락, `canHost=true` | 웹 WASM 후보 | 보류. 웹 전용 여부를 확정할 수 없다. |

### 10.3 후보 없음, 서버 판정 전환과 재시도

**기본 제안은 시작 보류다.** 현재 앱 `13f194e`는 명단 밖의 `server`를 거부한다. 기존 앱이 섞인 방에서 권한을 서버로 돌리면 월드 로딩에 실패할 수 있다. 기존 내부 판정 방은 기존 호환 경로를 유지한다.

| 상황 | 서버 처리 |
|---|---|
| 선정 전 후보 없음 | 경기 ID·세대만 보관한 상태에서 `RoomRules::CancelMatch`를 호출한다. `host_assigned`, `route_commit`, `match_start`를 보내지 않는다. 전원에게 `match_aborted`의 `reason="no_eligible_host"`를 한 번 보내고 `waiting`으로 복귀한다. |
| 서버 판정 전환 허용 | `Auto`이고 `allowInternalFallback=true`이며 모든 참가자가 `supportsServerHost=true`를 보낸 검증된 호환 빌드인 경우에만 후보 없음에서 내부 판정을 시도한다. 서버 실행 여유와 방 정책도 확인한다. 미확인 플랫폼, 호환성 미확인, 금지 정책이면 보류한다. |
| 지정 후 월드 로딩 실패 | 현재 세대를 취소하고 실패한 후보의 자격을 내려 같은 실패를 반복하지 않게 한다. 다시 준비·투표한 새 경기에서 다른 유효 후보를 선정한다. 후보가 복구되면 새 자격 확인 후 다시 포함한다. |
| 카운트다운 또는 경기 중 호스트 이탈 | 해당 경기를 취소하고 남은 참가자를 대기실로 돌려보낸다. 진행 중인 틱에서 다른 앱·워커·서버로 인계하지 않는다. |
| 결과가 이미 확정된 뒤 연결 종료 | 확정 결과를 유지한다. 같은 세대에서 취소나 두 번째 결과를 등록하지 않는다. |

**구현 시 주의할 두 곳**　`RoomRules::Cancel`은 이벤트를 쌓은 뒤 자체 `MatchPlan`을 지운다. 현재 `ServerRoom::Apply(MatchCancelled)`는 `match`가 있을 때만 취소를 알린다. 선정 실패 시에도 경기 ID·세대를 보존하거나 취소 이벤트에 이 정보를 담아야 한다. 또 현행 앱은 활성 `OnlineMatch`가 있을 때 `match_aborted`를 처리한다. 배정 전 보류 사유를 표시하려면 앱·웹 담당자가 대기실에서도 해당 알림을 처리해야 한다. 이미 끝난 세대의 늦은 취소로 새 판이 닫히지 않도록 한다.

### 10.4 서버 개발자가 실행할 추가 시험

[9~10단계 호스트 선정 시험 패치](JellyGameServer_호스트_선정_기준시험.patch)는 서버 `7408119`의 `tests/RoomServerTest.cpp`만 변경한다. 8절 패치와 함께 사용할 수 있다. 각 패치는 한 번만 적용한다. 8절의 빌드 환경과 PowerShell 변수 `$build`, `$content`를 사용한다.

```powershell
$selection = Join-Path $PWD 'docs/JellyGameServer_호스트_선정_기준시험.patch'
git apply --check "$selection"
if ($LASTEXITCODE -ne 0) { throw '시험 패치와 서버 버전을 확인하세요.' }
git apply "$selection"
if ($LASTEXITCODE -ne 0) { throw '선정 시험 추가 실패' }
cmake --build "$build" --config Release --target RoomServerTest --parallel
if ($LASTEXITCODE -ne 0) { throw '시험 빌드 실패' }
$test = Join-Path $build 'Release/RoomServerTest.exe'
& $test "$content" candidates
if ($LASTEXITCODE -ne 0) { throw '기존 서버 배정 확인 실패' }
```

서버 정책 구현 후 시험 패치의 `PolicySettings`에서 `ProbePolicy::Internal`, `WebOnly`, `Auto`를 각 서버 설정으로 연결한다. `AutoFallback`은 `Auto`에서 `allowInternalFallback`만 켠 설정이다. 8절의 `apphost`도 임시 플래그를 사용했다면 `AppOnly`로 연결한다. 아래 명령은 각 단계 구현 후 개별 실행한다.

```powershell
cmake --build "$build" --config Release --target RoomServerTest --parallel
if ($LASTEXITCODE -ne 0) { throw '시험 빌드 실패' }
foreach ($part in 'candidates','webhost','autohost','fallback') {
    & $test "$content" $part
    if ($LASTEXITCODE -ne 0) { throw "호스트 선정 시험 실패 $part" }
}
```

| 검사 | 통과 조건 |
|---|---|
| `candidates` | 10개 조합에서 기존 `server` 배정, 본인 ID의 Relay 경로, 로딩 취소와 대기실 복귀를 확인한다. |
| `webhost` | 표의 웹 전용 4개 조합을 검사한다. 웹 호스트는 `host_endpoint` 없이 시작한다. |
| `autohost` | 표의 10개 기대 결과를 검사한다. 배정 성공 시 호스트와 게스트의 경로, 예약 시작, 서버가 바로잡은 입력 송신자, 호스트 백그라운드 전환 시 취소를 확인한다. |
| `fallback` | 미호환 참가자가 있으면 보류, 호환 웹 게스트만 두 명이면 내부 판정, 웹 후보가 있으면 해당 후보 우선의 세 경우를 확인한다. |

이 시험은 방 서버에 직접 접속하는 두 개의 C++ 시험 클라이언트를 사용한다. 경로를 확인하기 위해 첫 상태를 기다리지 않고 입력을 보낸다. 실제 워커·화면, 결과 완주, 세대 간 전환과 실행기 수는 추가 확인 대상이다. 구현이 끝나면 통과하는 검사를 `CMakeLists.txt`의 `RoomServerTest` 목록에 등록한다.

### 10.5 제출과 완료 기준

1. **선정 정책과 회귀 시험**　기존 `Internal` 시험이 유지되고 표의 모든 선택·보류 결과가 일치한다. 후보가 있어도 `Internal`로 고정된 방은 서버가 판정한다. 같은 명단과 정책으로 반복했을 때 결과가 동일하다.
2. **같은 방에서 세 경기**　웹 게스트와 웹 후보로 시작한다. 다음 대기실에서 앱 한 대가 합류하고 그다음 대기실에서 앱이 나간다. 웹 → 앱 → 웹 순서, 서로 다른 경기 ID와 증가한 세대, 매 경기 실제 판정자 한 명을 확인한다. 이전 세대의 입력·상태·결과는 모두 무시한다.
3. **4인 방과 장애 격리**　앱 두 대와 웹 두 명이 있는 방에서 첫 앱의 준비 실패를 재현한다. 새 경기에서 두 번째 앱을 선정한다. 동시에 실행한 별도 웹 전용 방은 중단되지 않아야 한다. 후보가 없는 방은 안내 후 대기실로 돌아와 재시도할 수 있어야 한다.
4. **증빙**　방·경기·세대, 정책, 후보별 제외 사유, 선정 종류·ID, 경로 수, 실행기·워커 수, 종료 또는 취소 사유를 기록한다. 서버는 브라우저의 실제 워커 개수를 직접 볼 수 없으므로 웹 로그와 대조한다. 서버 정책 시험 통과와 실제 브라우저 연동 완료를 각각 기록한다.

### 작성 시점에 실행한 시험

- 서버 `7408119`의 별도 Linux x64 Release 복사본에 두 시험 패치를 적용했다. `candidates`의 10개 모두 `hostId=server`였다. `webhost`와 `autohost`는 `web-wasm`에서 두 번째 참가자 대신 `server`가 배정돼 중단됐다. `fallback`은 첫 미호환 조합에서 보류 없이 `server`가 배정돼 중단됐다. 뒤의 사례는 해당 기능 구현 후 확인해야 한다.
- 두 패치를 함께 적용한 관련 CTest 13개 중 12개가 통과했다. 유일한 실패는 8절과 같은 Linux의 `RoomServer.hosting` 포트 충돌 오류 문구였다.
- 별도 Node 환경에서 WASM 9-7 시험판의 `WorldCompressionTest.mjs`와 `WorldDeltaTest.mjs`를 실행했다. 네 모드의 1초짜리 4인 상태 복원 검사를 통과했다. 9.2절의 2인 예시도 별도로 재생했다. 전달 ZIP의 `samples/WasmHostSample.json`에는 예시 배정과 경로, 실제 WASM 첫 상태·입력·이벤트 17개·최종 상태·결과가 있다. 서버 C++의 `ReadConfig`, `ReadInput`, `ReadEvent`, `ReadSnapshot`, `ReadResult`로 읽어 틱 0과 50, 두 결과의 순위 일치를 확인했다.
- 표본은 오프라인 재생 자료다. 개별 메시지를 한 파일에 모았으므로 전체 파일을 단일 WebSocket 메시지로 보내지 않는다. 실제 C++ 서버의 웹 위임과 자동 선정, 브라우저·Windows·Android 합동 경기는 구현 후 검증해야 한다.
