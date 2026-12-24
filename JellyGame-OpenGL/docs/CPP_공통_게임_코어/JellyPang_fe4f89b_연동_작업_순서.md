# JellyPang에서 C++ 공통 코어를 연동하는 작업 순서

2026년 12월 23일 · JellyPang `fe4f89b` · JellyGame-OpenGL `3f70c63` · 전용 호스트 IPC v1

**첫 작업은 기존 C++ 앱이 방 목록을 열고 입장해 대기실 연결을 유지하도록 만드는 것입니다.** 이 단계에는 전용 호스트 실행 파일도, 4개 모드 구현도 필요하지 않습니다. 그다음 웹 두 명으로 클래식 한 판과 재경기를 완성합니다. 마지막에 앱 호스트와 혼합 방을 연결합니다.

이 문서는 공통 C++ 코어로 멀티플레이를 판정한다는 기존 계획을 전제로 한 구현 제안입니다. 아래의 신규 서비스와 메시지 분기는 현재 JellyPang에 적용되지 않았습니다.

## 전달 자료를 읽는 순서

1. 서버와 웹 담당자는 이 문서에서 입장 규격과 역할을 먼저 확인합니다. 서버 작업은 기존 JellyPang 저장소에서 합니다.
2. `JellyPang-Server-Kit-v1.zip`의 개정된 `README.md`는 이 작업 순서와 시험 결과를 포함합니다. 첫머리에서 `fe4f89b` 기준인지 확인합니다. 저장소에서는 [서버 개발자 연동 가이드](JellyPang_서버_개발자_연동_가이드.md)에서 같은 내용을 볼 수 있습니다.
3. ZIP의 1·2절은 실행·배치, 3.3절과 4·5절은 자식 프로세스와 IPC, 7.1절은 독립 시험에 사용합니다. C++ 실행 파일과 콘텐츠 35개는 그대로 사용합니다. ZIP의 모의 시험만으로 실제 JellyPang 연동을 판정하지 않습니다.
4. 웹 담당자는 [통합 웹 개발 가이드](JellyPang_웹_개발자_연동_가이드.md)의 1~4절로 시작합니다. `JellyPang-Web-Kit-fe4f89b.zip`에 같은 안내서, 재생 자료와 `verify-fixtures.mjs`가 있습니다. 서버의 C++ 경기 지원을 기다리는 동안 웹에서 재생과 화면 연결을 진행할 수 있습니다.

## 1. 현재 웹을 유지하면서 시험 방 분리하기

| 구분 | 현재 웹 방 | 새 C++ 경기 방 |
| --- | --- | --- |
| 방·접속자·채팅 | `RelayServerService` | 같은 서비스의 연결·방 정보를 사용 |
| 준비·투표·룰렛 | 브라우저 `JellyHostEngine` | 서버의 경기 관리 서비스가 한 번만 진행 |
| 경기 판정 | 브라우저 방장 | 웹 전용이면 `JellyGameHeadless` 한 개, 앱이 있으면 서버가 지정한 Windows 또는 Android 앱 한 대 |
| 방장 이탈 | `host_changed`와 JS `takeOver` | 방장 변경만으로 경기 판정자를 교체하지 않음. 실제 판정자를 잃으면 v1에서는 그 경기만 중단 |
| 게임 메시지 | `relay.payload` | `/ws/jelly`에서 최상위 `type`으로 송수신 |

**첫 시험은 같은 저장소의 별도 테스트 서버 주소에서 진행하는 것을 권장합니다.** 현재 앱은 `GET /api/rooms`에서 `joinable`만 보고 방을 고르며 `POST /api/rooms`에 빈 객체를 보냅니다. 한 목록에 두 종류의 방이 섞이면 앱이 구분할 수 없습니다. 시험 서버의 게임 방을 C++ 방식으로 한정하면 앱의 서버 주소만 바꿔 재현할 수 있습니다. 기존 웹 서버는 원래 설정으로 계속 운영합니다.

이후 한 서버에 두 종류를 함께 둘 경우 생성 시 방의 방식을 고정하고, 목록·생성 응답에 방식 식별자를 추가한 뒤 웹과 앱이 호환되는 방만 표시하게 합니다. 서버는 입장·재입장·방 이동마다 호환성을 확인합니다. 호환되지 않는 연결이 기존 방의 방식을 바꾸지 못하게 합니다.

## 2. 첫 변경 단위 — 서버 입장 호환

C# 경로는 `WebsocketServer/WebsocketServer/` 기준입니다. 범용 방 서비스의 연결 ID와 방 소속을 그대로 사용합니다.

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

### 확인한 범위

Linux에서 `fe4f89b`의 임시 복사본을 .NET 7 Release로 빌드해 현재 `src/OnlineGame.cpp`와 `src/RoomTransport.cpp`를 사용한 시험 프로그램을 연결했습니다.

| 서버 응답 | 관측 결과 |
| --- | --- |
| 기존 `fe4f89b` | `/api/modes`가 404를 반환해 `ROOM REQUEST FAILED` 발생 |
| 모드 목록만 제공 | `/ws/jelly`에 접속한 뒤 약 6초 후 `JOIN TIMEOUT` 발생 |
| 모드 목록과 최상위 `welcome.playerId`, `room`, `phase`를 함께 제공 | `server-1 / waiting`에 진입하고 12초간 대기실 유지 후 퇴장·목록 재조회·재입장 성공 |

별도 Node 연결로 기존 웹 형식은 `relay_welcome`, 제안한 웹 형식은 `welcome`을 받는 것도 확인했습니다. 임시 실험은 입장 응답만 분기했습니다. 같은 C++ 시험 프로그램에서 퇴장 후 다시 입장해 3초 동안 대기실이 유지됐습니다. 방 분리, 브라우저 화면, S22와 Windows 실기기, 경기 진행은 추가 검증 대상입니다.

## 3. 두 번째 변경 단위 — 준비와 투표를 한 곳에서 처리하기

- 서버 담당자는 `Services/JellyMatchService.cs`를 새로 두고 `Program.cs`에 등록합니다. 이름은 제안입니다. 방 서비스는 접속·퇴장·이동을 알리고 경기 서비스는 방별 준비 집합, 투표, 모드, 명단, `matchId`, `hostGeneration`과 판정 주체를 관리합니다.
- C++ 방의 `ready_vote`, `vote_mode`, `world_ready`, `player_input` 등은 `ProcessMessageAsync`에서 일반 에코로 넘어가기 전에 경기 서비스로 전달합니다. `relay.payload`를 통한 우회와 방장의 `room_meta`로 경기 상태가 바뀌는 것도 막습니다. `target="host"`는 방장 소켓을 가리키므로 전용 호스트 입력 경로로 쓸 수 없습니다.
- 대기실은 `ready_update.readyPlayerIds`, 투표는 `phase_update.phase="voting"`과 `vote_update`, 룰렛 종료는 `selectedModeId`로 동기화합니다. 현재 `jelly-host-engine.js`의 준비 과반수·투표·룰렛 규칙을 참고합니다. 준비가 끝날 때까지 카운트다운을 보류합니다.
- 웹 담당자는 `JellyGameWeb-main/public/mp/jelly-mp-bridge.js`에서 C++ 방을 구분합니다. 이 방에서는 `startFresh`, `takeOver`, `sendGameToHost`의 JS 로컬 판정 및 `sendCurrentStateNow`를 끕니다. 최상위 `welcome`과 단계 변경 메시지를 직접 처리합니다. 기존 웹 방은 원래 흐름을 유지합니다.

**완료 기준**　두 클라이언트가 같은 준비 명단·투표 결과·선택 모드를 봅니다. 룰렛이 끝났을 때 서버에서 같은 경기의 준비 작업이 한 번만 생성됩니다.

## 4. 세 번째 변경 단위 — 웹 두 명으로 클래식 완주하기

1. 서버 담당자는 `examples/IpcSmoke/Program.cs`로 정상·중단·버전 거절을 확인하고 `Services/HeadlessHostService.cs`를 추가합니다. 한 경기에 자식 하나를 소유하며 프로세스 입출력은 전역 잠금 바깥에서 수행합니다.
2. 명단과 설정을 고정해 `match_init`을 전송합니다. 전용 호스트의 `host_ready`를 받은 뒤 웹에 배정 정보를 알립니다. 웹 전용 방에는 `host_assigned`에 `hostKind="dedicated"`, 경기·세대·명단·설정을 담고 게스트별 `route_commit`으로 `Relay`를 확정하는 방식을 제안합니다. 이 확장은 웹과 합의할 사항입니다. 전용 호스트를 플레이어로 추가하지 않습니다.
3. 웹 두 명의 `world_ready`를 확인한 뒤 같은 `startAtMs`로 웹과 자식에 `match_start`를 보냅니다. 웹은 `player_input`을 보내고 서버는 실제 연결 ID로 `senderId`를 채웁니다. 웹은 `world_snapshot`과 `game_event`를 표시합니다. JellyPang에 포함된 웹은 `src/scenes/WorldPlaySceneBase.ts`의 `stepPlayWorld`에서 로컬 `ctx.game.advance` 실행도 분리합니다.
4. 최상위 `match_result` 한 건과 자식 종료 코드 0을 확인하고 방·경기·세대별 한 번만 등록합니다. 재경기는 새 ID·세대와 새 프로세스로 시작합니다.

**완료 기준**　두 화면의 마지막 틱, 점수와 순위가 서버 결과와 같습니다. 같은 웹 연결로 재경기할 수 있습니다. 두 방을 동시에 진행할 때 한 자식을 종료해도 나머지 방은 정상 종료합니다.

## 5. 마지막 변경 단위 — 앱 호스트와 혼합 방

웹이 먼저 들어와도 서버가 자격을 확인한 앱 한 대에만 `host_assigned.hostId`를 부여합니다. 앱 호스트가 있는 경기에는 별도 전용 호스트를 띄우지 않습니다. 자격이 있는 앱이 없으면 대기 사유를 알립니다. 첫 시험은 모든 게스트를 `Relay`로 연결합니다. 이후 앱 간 직접 연결과 중계 전환을 추가합니다.

웹 방장이 떠나도 실제 앱 호스트가 유지되면 경기를 계속합니다. 실제 앱 호스트가 백그라운드로 가거나 연결이 끊기면 `match_aborted`로 해당 경기를 중단하고 결과를 등록하지 않습니다. 나머지 세 모드와 호스트 역할 교대까지 검증한 뒤 운영 적용 범위를 넓힙니다.
