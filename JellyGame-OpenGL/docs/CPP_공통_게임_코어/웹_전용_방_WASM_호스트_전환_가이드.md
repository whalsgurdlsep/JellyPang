# 웹 전용 방의 WASM 호스트 전환과 공통 통신 규격

2026-12-23 · 호스트 확장판 · WASM 9-7 · C++ 서버 `9d95dee` · JellyPang 통합 웹 `4b6711d` · 코어 9단계

**웹만 있는 방에서 참가자 한 명의 브라우저에만 WASM 워커를 실행합니다.** 이 워커가 전원의 입력을 모아 하나의 월드를 진행합니다. 다른 참가자는 입력을 보내고 받은 상태를 그립니다. 서버가 맡는 일은 방 관리, 호스트 지정, 입력·상태 중계, 결과 접수와 장애 처리입니다. 서버의 물리 연산과 경기별 프로세스 비용을 줄일 수 있습니다.

## 1. 전환은 경기 배정 전에 한 번만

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

서버 설정 예시입니다. 이 값은 웹 클라이언트가 결정하지 않습니다.

```json
{"webOnlyHostPolicy":"browser_only"}
```

`canHost=false`만으로 웹 전용 방이라고 판단하지 않습니다. 경기 도중에는 화면용 스냅샷만으로 물리·난수·예약 상태 전체를 복구할 수 없어 실시간 승계를 지원하지 않습니다.

## 2. 서버 담당자가 수정할 부분

- `src/RoomServer.cpp`의 `Join`에서 플랫폼과 기능 선언을 보관합니다. `platform`, `canHostWasm`, `wasmApiVersion`은 신규 제안 필드입니다. 기존 앱의 `canHost`와 분리합니다. 클라이언트 선언은 후보 판별용이며 권한 부여는 서버가 합니다.
- `src/RoomRules.cpp`의 현행 준비·투표를 거쳐 명단과 모드가 정해지면 `src/ServerRoom.cpp`에서 실행 방식을 선택합니다. `src/ServerRoom.h`의 경기 객체에는 판정 방식, 현재 호스트의 연결 ID, 명단, 경기·세대, 게스트별 경로, 준비 여부와 마지막 정상 상태 시각을 보관합니다.
- **앱 호스트 중계 코드를 공용으로 사용합니다.** 먼저 서버 개발 가이드 3~5절의 실행 분리와 중계 처리를 구현합니다. 웹 호스트는 앱 호스트와 같은 입력·출력 권한을 가지며 모든 경로가 `Relay`입니다. 앱의 `host_endpoint`나 전용 프로세스의 `host_ready`를 기다리지 않습니다.
- 활성 탭, 지원 API·콘텐츠 버전, 짧은 로딩·틱 시험, 연결 안정성과 업로드 여유를 확인해 후보를 정합니다. 입장 순서만으로 선정하지 않습니다. 선택된 한 명만 전체 콘텐츠와 월드를 준비하고 부적합하면 시작 전에 후보를 교체합니다.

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

## 3. 웹 담당자가 수정할 부분

웹 경로는 `JellyPang/JellyGameWeb-main/` 기준입니다.

1. `public/mp/jelly-mp-bridge.js`에서 `hostKind === "web_wasm" && hostId === localPlayerId`인 참가자만 모듈 워커를 만듭니다. 기존 `JellyHostEngine.startFresh`와 `takeOver`를 막습니다. 이 경기에서 호스트를 포함한 모든 브라우저는 씬의 로컬 판정을 중단하고 같은 수신 상태 렌더링 경로를 사용합니다.
2. 예를 들어 `public/mp/wasm/`에 `WorldDelta.mjs`, `WorldCompression.mjs`, `JellyCore.mjs`, `JellyGameWasm.mjs`, `JellyGameWasm.wasm`, `content-manifest.txt`와 판정용 `content/` 35개를 둡니다. 웹 렌더링용 `public/content/`는 그대로 유지합니다. WASM은 `application/wasm`으로 제공하고 파일명에 있는 `#`는 URL 경로 조각별로 인코딩합니다.
3. 워커는 `loadJellyCore() → createHost() → putAsset() → initialize({config, participants: players})`를 실행합니다. 9단계 모듈은 여러 참가자의 등록과 `submit(senderId, input)`을 이미 지원합니다. 예약 시각에 `start()`를 한 번 실행하고 틱 0을 전송합니다.
4. 호스트 자신의 조작은 워커에 한 번만 제출합니다. 게스트는 기존 방 소켓으로 `player_input`을 보내고 서버는 연결 ID로 `senderId`를 채워 호스트에게 전달합니다. 호스트는 같은 입력을 서버에서 돌려받아 두 번 처리하지 않도록 합니다.
5. 워커는 `config.fixedSeconds`에 따라 약 20ms마다 `step(1)`으로 진행합니다. 표시 프레임과 독립된 단조 시계를 사용합니다. 틱 0과 매 틱에 `readEvents()`로 이벤트를 한 번만 꺼내 로컬 표시와 송신에 공유합니다. 전체 상태는 틱 0, 50ms 단위 경계에 도달한 첫 틱(3, 5, 8, 10, …), 마지막 틱에만 `readSnapshot()`으로 읽습니다. 전송 시각 전에도 `isEnded()`로 종료를 감지합니다. 이벤트만 전달하는 경우 `snapshot`은 `null`입니다. 기존 `readFrame()`도 같은 이벤트 큐를 비웁니다.
6. 호스트가 `world_snapshot` 또는 합의된 `world_delta`와 `game_event`에 `hostGeneration`을 붙입니다. 9-7 압축을 합의한 경우 조건에 맞는 상태는 `world_compressed`로 감싸고, 각 메시지를 서버에 한 번만 보냅니다. 서버는 현재 호스트·경기·세대를 검사하고 수신자별 `routeVersion`을 붙여 게스트에게만 전달합니다. 호스트 화면은 워커 출력을 직접 사용합니다. 65,536바이트를 넘길 수 있는 상태는 기존 `PackState`와 호환되는 `snapshot_chunk`로 분할합니다.
7. `frame.snapshot?.result`가 있으면 마지막 상태와 별도로 최상위 `match_result`를 한 번 제출합니다. 서버가 명단·승자·순위·세대·중복을 검사하고 결과를 전원에게 공지합니다. 화면에 확정 결과를 한 번만 표시하고 타이머, 대기 입력, 조각, 워커를 정리합니다. `dispose()`는 핸들을 해제하고, 워커 종료로 모듈 메모리도 회수합니다.

### 9-6. 웹 전용 방에서 변경분 전송

이 확장은 동봉한 모의 중계에서 사용할 수 있습니다. 실제 웹과 C++ 서버 양쪽에 아래 처리를 연결한 뒤 켭니다. 앱 호스트와 전용 호스트의 전송 형식, 코어 ABI 및 자식 IPC는 그대로 유지합니다.

1. 웹은 `join`에 `worldDeltaVersion: 1`을 선택적으로 추가합니다. 서버와 참가자 전원이 지원하는 `web_wasm` 경기에서만 서버가 `host_assigned`에 같은 값을 넣습니다. 필드가 없거나 버전이 다르면 방 전체가 기존 `world_snapshot`을 사용합니다. 게스트도 복원을 지원해야 합니다.
2. 호스트는 `WorldDelta.mjs`의 `encodeWorldState(previous, current)`에 직전에 보낸 상태와 지금 보낼 원본 상태를 전달합니다. 양쪽 모두 `hostGeneration`을 포함하고 `routeVersion`은 제외합니다. 반환값은 JSON **문자열**이므로 `ws.send(text)`로 한 번만 전송합니다. 이 상태를 다음 전송의 기준으로 기록합니다. 9-7 압축을 사용할 때는 아래 9-7절의 비동기 처리 순서를 따릅니다. 워커와 호스트 화면은 전체 상태를 그대로 사용합니다.
3. 중계기는 지정된 호스트의 연결·경기·세대·버전·틱과 `baseTick`을 검사합니다. 직전 상태 틱과 다르면 변경분을 폐기하고 호스트에 전체 상태를 요청합니다. 각 게스트에게 현재 `routeVersion`을 붙입니다. 중계기에서 물리를 실행하거나 변경분을 전체 상태로 복원할 필요가 없습니다.
4. 게스트는 경로 확정 시 `new WorldReceiver({matchId, hostGeneration, routeVersion}, send)`를 만듭니다. `send`는 요청 객체를 JSON으로 전송하는 함수입니다. `receive(message)`가 돌려준 전체 상태만 표시와 보간에 사용하고, `null`이면 직전 화면을 유지합니다. 이전 상태와 일부 배열을 공유하므로 렌더링 중 원본을 수정하지 않습니다. 재경기·재배정·경로 변경 시 수신기와 송신 기준을 새로 만듭니다.
5. 경기·세대·경로가 다르거나 틱이 오래된 메시지는 무시합니다. 기준 상태 누락 또는 변경분 구조 오류 시 수신기는 `snapshot_request`를 한 번 보내고 전체 상태가 올 때까지 변경분을 무시합니다. 서버는 연결과 경로를 확인해 요청을 합쳐 호스트로 전달합니다. 호스트는 `previous`를 비워 다음 전송 시점에 모든 게스트에게 전체 상태를 보냅니다. `game_event`는 복구 중에도 순서대로 처리합니다.

호스트가 보내는 변경분 예시입니다. `baseTick`은 직전 **전송 상태**의 틱입니다. 물리 갱신이 약 50Hz이고 상태 전송이 약 20Hz이므로 직전 틱과 다를 수 있습니다.

```json
{"type":"world_delta","version":1,"matchId":"web-lab-1","hostGeneration":1,"baseTick":3,"tick":5,"set":{"elapsedMs":100},"patch":{"players":[[0,{"lastSequence":5}]],"jellies":[[2,{"walking":true}]]}}
```

- `set`은 바뀐 최상위 값 전체를 교체합니다. 대상은 `elapsedMs`, `bodies`, `rotors`, `pudding`, `hidden`, `cycle`, `nextWaveMs`입니다. `patch`는 `players`, `jellies`, `tiles`에 대한 `[0부터 시작하는 인덱스, 변경 필드 객체]`의 오름차순 배열입니다. 동일 인덱스 중복이나 ID 교체는 허용하지 않습니다. 벡터와 행렬은 반올림 없이 교체합니다.
- 첫 상태, 50틱 경계를 넘는 첫 상태, 최종 결과, 명단·배열 순서·필드 구조 변경은 전체 상태로 전달합니다. 직전 상태와 같은 틱에 끝나도 최종 전체 상태를 한 번 반영합니다. `game_event`와 최상위 `match_result`는 분리해서 보냅니다.
- 변경분의 UTF-8 크기가 전체 이상이거나 65,408바이트를 넘으면 전체 상태를 선택합니다. 실제 연동에서 큰 전체 상태는 기존 `snapshot_chunk` 규칙으로 분할하고 조립·검증 후 수신기에 전달합니다. 예제는 단일 메시지 한도 안의 데이터로 시험했습니다.

### 9-7. 변경분과 주기적 전체 상태의 선택 압축

`WorldCompression.mjs`와 `Client.mjs`를 함께 참고합니다. 웹 전용 방의 호스트가 한 번 압축하고 각 게스트가 복원합니다. C++ 방 서버는 외부 JSON만 읽어 중계할 수 있습니다. 기존 텍스트 WebSocket과 호환되며 WebSocket 확장 압축을 켤 필요가 없습니다.

1. 웹은 `supportsWorldCompression()`이 참이고 변경분을 지원할 때만 `join`에 `worldCompressionVersion: 1`을 더합니다. 서버와 전원이 두 기능을 지원하는 `web_wasm` 방에서만 `host_assigned`에 `worldDeltaVersion: 1`과 `worldCompressionVersion: 1`을 넣습니다. 압축 미합의 시 9-6, 변경분 미합의 시 9-5로 동작합니다. 앱·전용 호스트와 자식 IPC에는 추가하지 않습니다.
2. 호스트는 9-6의 문자열을 `await compressWorldState(text)`에 넣고 반환 문자열을 그대로 보냅니다. 첫 상태, 복구 요청으로 기준을 비운 직후, 최종 결과가 든 상태는 이 호출을 건너뜁니다. 워커 출력 전체를 순서대로 처리하고, 압축을 기다리기 전에 다음 기준을 기록합니다. 대기 중 `snapshot_request`로 지워진 기준을 덮어쓰지 않습니다.
3. 압축 대상은 변경분과 양수인 50의 배수 틱의 주기적 전체 상태입니다. 원문은 경로 버전을 넣기 전의 완전한 9-6 UTF-8 JSON입니다. 1,024바이트 미만, 65,408바이트 초과, 스트림 오류 또는 외부 JSON까지 합치면 이득이 없는 경우 원문을 유지합니다. 큰 전체 상태는 기존 분할 규칙을 따릅니다. 입력·이벤트·제어·`match_result`는 압축하지 않습니다.

| `world_compressed` 필드 | 규칙 |
| --- | --- |
| `type`, `version` | `world_compressed`, 정수 1 |
| `matchId`, `hostGeneration`, `tick` | 원문과 같은 경기·세대·틱. 지정 호스트 연결에서만 허용 |
| `stateType`, `baseTick` | `world_delta`는 직전 전송 틱인 `baseTick` 필수. `world_snapshot`은 `baseTick` 생략 |
| `rawBytes`, `data` | 원문 바이트 수와 `CompressionStream('deflate')` 출력의 표준 Base64 문자열. 상태마다 독립된 zlib 스트림 사용 |
| `routeVersion` | 서버가 중계할 때 외부 JSON에만 게스트별로 추가 |

4. 중계기는 협상 여부, 연결, 경기·세대, 틱 증가, 외부 본문 크기가 `rawBytes`보다 작은지와 `validCompressedHeader`의 조건을 검사합니다. 압축 여부와 무관하게 같은 기준 틱을 추적합니다. 경로 추가 후에도 65,536바이트를 넘지 않아야 합니다.
5. 게스트는 경기·세대·경로와 틱을 먼저 확인하고, `await decompressWorldState(packet)`의 결과를 `WorldReceiver.receive`에만 넘깁니다. 복원 크기가 `rawBytes`를 넘으면 중지합니다. 정확한 길이, UTF-8, 내부 유형·버전·경기·세대·틱·기준 틱 일치 여부도 확인합니다. 내부 `routeVersion`과 `result`는 거절합니다. 손상 시 `receiver.requestSnapshot()`을 호출하고 전체 상태가 올 때까지 요청을 반복하지 않습니다. 이벤트와 결과가 앞선 상태를 추월하지 않도록 수신도 직렬로 처리합니다.

## 4. 출시 전에 해결해야 할 차이

| 항목 | 처리 |
| --- | --- |
| 입력이 끊긴 게스트 | 9-4의 `createHost()`는 300ms가 지난 이동축을 `step()` 전에 해제하고 순번과 점프를 유지합니다. `submit`의 세 번째 인자는 워커 단조 시계 기준의 수신 시각(ms)입니다. 300ms 이상 대기한 입력은 거절합니다. |
| 게스트 퇴장 | 서버의 `player_left`를 확인한 뒤 `game.removePlayer(playerId)`가 성공하면 다음 틱을 기다리지 않고 `isEnded()`와 `readEvents()`를 확인합니다. 종료 이벤트가 없어도 `isEnded()`가 참이면 `readSnapshot()`을 호출합니다. 같은 틱에 끝나면 최종 상태와 결과를 한 번 보내고 갱신을 멈춥니다. |
| 탭 숨김·잠금·절전·종료 | 숨김이나 정지 위험을 감지하면 서버에 알리고, 서버도 워커가 보낸 최신 틱의 전진 여부를 감시합니다. 소켓에 `ping`만 들어오는 경우를 정상 경기로 간주하지 않습니다. |
| 순위·보상 | 브라우저 소유자가 판정 코드와 출력을 바꿀 수 있습니다. 형식 검증만으로 결과의 정당성을 보장할 수 없습니다. 친선방과 공식 순위를 분리하고 신뢰가 필요한 경기는 전용 호스트를 유지합니다. |
| 성능·정확성 | 9단계 기록상 네이티브와 WASM의 초콜릿 접촉 이벤트 시점에 차이가 있습니다. 한 경기의 판정을 여러 기기에서 독립 실행해 합치는 방식은 피합니다. 실제 WebGL 렌더링과 동시에 S22·저사양 기기에서 장시간 시험합니다. |

## 5. 비용을 판단할 때 볼 수치

판정용 CPU·메모리는 호스트 브라우저로 이동합니다. 서버에는 소켓, 메시지 검사, 게스트별 전송 큐와 트래픽이 남습니다. 방당 상태 한 벌의 초당 크기를 B, 총 인원을 N이라 하면 같은 메시지 크기와 주기에서 전용 호스트의 서버 외부 상태 송신은 약 `N × B`이고 브라우저 호스트의 서버 외부 상태 송신은 약 `(N−1) × B`입니다. 브라우저 호스트에서 서버로 약 B가 새로 유입되고 서버가 게스트 입력도 중계합니다. 파일 다운로드와 재전송을 포함한 전체 요금은 별도로 측정해야 합니다.

### 로컬 시험 결과

9-5에서 전체 상태를 읽는 횟수만 줄였습니다. 150초 클래식 기준으로 전체 상태를 만드는 횟수는 7,501회에서 3,001회로 줄고, 서버에 보내는 횟수는 3,001회로 유지됩니다. 9-6과 9-7은 이 주기를 유지하면서 전송량을 줄입니다.

9-7 압축과 9-6 변경분 전송을 켜고 Firefox 한 인스턴스의 독립된 iframe 2개 또는 4개에 각각 WebSocket 클라이언트를 넣었습니다. 한 클라이언트만 모듈 워커를 실행하고 Node.js는 로컬 중계와 시험 검증을 담당했습니다. 시드 47, 클래식 3초, 틱 0 포함 상태 61개, Base64와 외부 JSON까지 포함한 기준입니다.

| 참가자 | 판정 워커 | 최종 틱 | 호스트 → 중계 상태·이벤트 본문 | 경기 시간 기준 평균 업로드 |
| --- | --- | --- | --- | --- |
| 2명 | 1개 | 150 | 248,041바이트 | 약 0.66 Mbps |
| 4명 | 1개 | 150 | 251,687바이트 | 약 0.67 Mbps |

양쪽 시험에서 모든 참가자의 이동 입력 순번과 점프 번호가 상태에 반영됐고 마지막 순위와 이벤트 개수가 일치했습니다. 점수는 모두 0점이었습니다. WebSocket·TCP 헤더, 정적 파일, 제어 메시지는 이 전송량에서 제외했습니다. 실제 기기 간 네트워크, WebGL 화면, 네 모드 장시간 경기, 기존 C++ 방 서버와의 통합, 요금 절감률은 측정하지 않았습니다.

4인 150초 Node 재생에서 상태 본문은 전체 88,692,270바이트, 변경분 적용 27,559,768바이트, 압축 추가 14,846,248바이트였습니다. 3,001개 모두 기존 전체 JSON과 일치했습니다. 별도 Firefox 150초 실시간 경기에서 이벤트까지 포함해 약 0.765 Mbps를 기록했습니다.

S22 Chrome 한 대의 4인 150초 모의 경기에서 상태 본문은 같은 경기의 압축 전 27,559,828바이트에서 14,003,672바이트로 49.19% 줄었습니다. 압축 경로는 호스트 평균 3.63ms, 복원은 게스트별 평균 3.08–5.12ms였습니다. 이 수치는 비동기 대기를 포함합니다. `reports/delta-long.json`에서 `wireBytes`는 9-6 기준이며 `transport.bytes`는 압축 후 크기입니다.

**운영 순서**　세 경로가 모두 준비된 뒤 친선방 일부에서 `browser_preferred`를 시험합니다. 정상 완주 한 판당 서버 CPU 시간·최대 메모리·송수신 바이트·호스트 이탈률·틱 지연·기기 발열을 전용 호스트와 비교합니다. 준비 성공률과 플레이 품질이 충분한 환경에서만 `browser_only`를 적용합니다. 변경분과 압축은 각각 켜고 끄며 비교합니다. 압축 부담이나 복원 오류가 크면 다음 경기의 배정에서 `worldCompressionVersion`을 빼고 변경분만 유지합니다. 문제가 생기면 다음 경기부터 `dedicated`로 되돌립니다.

## 6. 동봉한 시험 코드 실행

서버·웹 담당자용 ZIP의 `wasm-host-lab/` 또는 단독 `JellyGame-Web-WASM-Host-Lab.zip`에는 워커 예시 `HostWorker.mjs`, 참가자 예시 `Client.mjs`, 로컬 모의 중계 `Relay.cjs`, 9단계 모듈·콘텐츠와 시험 보고서가 있습니다. `Relay.cjs`가 있는 폴더에서 Node.js, `ws` 8.x와 Firefox를 사용합니다. 압축 시험은 `CompressionStream`과 `DecompressionStream`의 `deflate`가 필요하며 Node.js 18.19.1과 Firefox 162.0에서 확인했습니다. `ws`가 없다면 해당 폴더에서 `npm install --no-save --no-package-lock ws@8`로 준비합니다. Firefox의 실행 명령이 `firefox`가 아니면 `FIREFOX` 환경 변수에 실행 파일 경로를 설정합니다.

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

`4 corrupt`는 p2가 손상된 압축 본문을 받고 전체 상태를 한 번 요청해 복구하는지 확인합니다. `4 plain`은 한 명이 압축을 지원하지 않아 `compressed=0`이고 변경분은 유지됩니다. `WorldCompressionTest.mjs`는 zlib 호환성, 크기 제한, 잘못된 헤더와 본문을 검사합니다. `reports/s22-compression.json`은 S22 한 대의 4인 150초 모의 중계 기록입니다.

`4 gap`은 p2에게 가는 변경분 하나를 생략합니다. `requests=1`과 다음 전체 상태의 `recoveryTick`을 확인합니다. `4 legacy`는 한 브라우저가 지원을 선언하지 않아 `deltas=0`이 되어야 합니다. `4 long`은 150초 동안 7,500틱과 상태 3,001개를 검사합니다. `WorldDeltaTest.mjs --long`은 동일 입력으로 생성한 각 상태를 기존 전체 JSON과 대조합니다. 결과는 `reports/delta-long.json`과 `reports/result-4-long.json`에 있습니다.

`4 controls`는 30틱부터 p3의 입력 중계를 끊고 80틱부터 p4의 퇴장을 두 번 알립니다. p3의 마지막 입력 순번이 보존되고 이동이 멈추는지, p4가 명단과 순위에서 빠지고 남은 세 명의 결과가 일치하는지 확인합니다. `reports/result-4-controls.json`에 예시가 있습니다.

기본 3초 시험이 성공하면 `workers: 1`, `tick: 150`, `allReportsMatch: true`가 출력됩니다. 입력 개수와 바이트 수는 실행마다 조금 달라질 수 있습니다. 시험용 중계는 루프백에서만 열리며 첫 접속자를 고정 호스트로 씁니다. 실제 호스트 선정, 방 투표, 정밀 시계 보정, 큰 상태 분할, 장애 복구는 시험 범위에서 제외했습니다. 운영 서버에는 2~4절의 처리를 적용합니다.
