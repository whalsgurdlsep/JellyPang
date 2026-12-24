# JellyGame 호스트 기반 Windows·Android 앱 구현 계획

> 이 문서는 초기 앱 호스트 설계입니다. 현재 작업은 [C++ 공통 코어 계획](CPP_공통_게임_코어/CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#진행-현황)을 따릅니다. 여기서 10단계에 해당하는 모드 판정은 공통 코어 5단계에서, LAN과 역할 교대는 [공통 코어 6단계](CPP_공통_게임_코어/CPP_공통_게임_코어_6단계_앱_구현_및_검증.md)에서 다룹니다.

**첫 온라인 지원 범위는 같은 LAN에 있는 Windows·Android 앱, 웹과 JellyPang 서버입니다.** 앱 한 대가 호스트가 됩니다. 다른 앱은 서버 연결을 유지한 채 호스트와 직접 통신하고, 직접 연결에 실패하거나 경기 중 끊기면 해당 앱만 서버 중계로 전환합니다. 웹은 항상 서버와 통신합니다. 외부 인터넷이나 이동통신망을 통한 경기는 이번 구현 범위에서 제외합니다.

**앱 담당자의 첫 목표는 서버 없이 Windows에서 두 플레이어의 클래식 한 경기를 끝내는 것입니다.** 한 명은 실제 키보드, 다른 한 명은 저장된 입력으로 조작합니다. 이때 생성한 상태를 Android와 웹에서 재생할 수 있으면 물리 판정 문제와 네트워크·화면 문제를 구분할 수 있습니다.

[호스트 기반 Web·앱 통합 개발 계획](Windows_Android_호스트_기반_Web_앱_통합_개발_계획.md)의 12단계 번호를 그대로 사용합니다. 기준은 JellyGame-OpenGL `5f212f8`입니다. 아래 체크박스는 앞으로 구현할 작업이며 새 C++ 타입·함수·테스트 이름은 제안입니다.

| 구간 | 이 저장소에서 완성할 결과 | 외부 의존성 |
| --- | --- | --- |
| 1~3단계 | 공통 메시지, 싱글플레이 화면 분리, 두 앱에서 같은 경기 자료 재생 | 임시 샘플로 시작 가능. 정식 규격은 서버·웹과 합의 |
| 4~6단계 | Jolt 월드 하나에서 여러 명의 입력·흡수·성장·저울·순위를 처리하는 호스트 | 로컬에서 독립 검증 가능 |
| 7~9단계 | LAN에서 호스트 직접 연결, 실패 시 중계 전환, Windows·Android 역할 교대와 웹 동시 플레이 | 서버의 호스트 선정·경로 관리·중계 기능과 웹 참가자 빌드 |
| 10~12단계 | 나머지 세 모드, 경로별 지연·발열 측정, 호스트 이탈과 다음 경기 복귀 | 기존 모드별 판정 자료와 LAN 실기기 시험 환경 |

## 구현 범위와 경계

- **앱 담당**　C++ 시뮬레이션과 역할별 세션, 서버 접속, 호스트의 WebSocket 수신 대기, 참가자의 직접 연결과 중계 전환을 구현합니다. 두 플랫폼의 캐릭터 표시, 방·투표·결과 UI, 앱 수명 주기와 계측을 담당합니다.
- **서버 담당**　방·버전 확인, 플레이어 ID 부여, 호스트 배정과 해제, LAN 주소와 일회용 참가권 전달, 참가자별 경로 확정, 입력·상태 중계와 결과 등록을 담당합니다. 앱은 후보 자격과 준비 상태를 알리고 서버가 지정한 역할과 경로를 적용합니다.
- **웹 담당**　웹은 호스트 주소를 받지 않고 JellyPang을 통해서만 입출력합니다. 웹 담당자는 브라우저의 로컬 판정을 중지하고 WebGL 화면을 연결합니다. 앱 담당자는 웹 입력 샘플을 C++에서 재생하고 호스트가 만든 상태·이벤트 샘플을 제공합니다.

[기존 혼합형 앱 계획](멀티플레이어_io_클라이언트_개발_계획.md)의 로비, 화면과 전송 계층은 참고할 수 있습니다. **호스트 방에서 참가자는 `player_input`을 보내고 호스트가 `world_snapshot`을 생성합니다.** 기존 `state` 기반 이동·점수 보고, `jelly_eat`과 `cleared`에 의한 개별 판정 보고를 동시에 실행하지 않습니다.

### 웹·서버 코드를 활용하는 기준

원본은 [JellyGameWeb `4e9955e`](https://github.com/SeongwanChoi/JellyGameWeb/tree/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2)와 [JellyPang `ef9223c`](https://github.com/whalsgurdlsep/JellyPang/tree/ef9223c2e42d439fc206db676ed15f2f5c55540d)입니다. 웹 브릿지 `jelly-mp-bridge.js`는 JellyPang 저장소에 있습니다. 독립 웹과 서버에 포함된 웹의 `main.ts`가 다르므로 시험 기록에 실제 실행한 번들 버전을 남깁니다.

| 활용 방법 | 앱에서 할 일 | 해당 단계 |
| --- | --- | --- |
| 기존 규격·API 활용 | 방 관리와 시각 조회는 JellyPang에 요청합니다. C++에서는 요청·응답과 UI를 연결합니다. | 1, 5, 7 |
| C++ 이식 | C#의 판정 조건과 JavaScript의 계산식을 공용 C++ 함수로 옮깁니다. 같은 입력에서 원본의 결과와 비교합니다. | 3, 5, 6, 10, 11 |
| 데이터·동작 대조 | 맵 ID, 화면 상태, 입력과 퇴장 사례를 시험 자료로 사용합니다. 물리·그래픽·터치 처리는 기존 앱 구현을 활용합니다. | 2, 4, 8, 9, 12 |

호스트 전용 메시지와 경로 전환은 새로 구현합니다. 각 단계에서 원본의 입력과 기대값을 먼저 저장하면 서버·웹 수정이 끝나기 전에도 앱 테스트를 진행할 수 있습니다.

### 설계에서 먼저 구분할 상태

| 소유자 | 관리할 데이터 | 수명 |
| --- | --- | --- |
| 서버 연결 세션 | JellyPang 소켓, 수신 큐, 접속 시각, 방 목록, 내 ID | 직접 연결이 끊겨도 유지합니다. 서버 연결 종료 시 해당 콜백과 큐를 정리합니다. |
| 참가자별 통신 경로 | 직접 소켓, 연결 시도 번호, 시간 제한, 확정 경로와 `routeVersion` | 경로 전환 시 이전 소켓과 미완성 메시지만 폐기합니다. 호스트는 참가자별로, 참가 앱은 자신에 대해서만 관리합니다. |
| 경기 세션 | 방·경기 ID, 역할, 호스트 세대, 모드·목표, 입력 순번과 처리한 이벤트 | 같은 경기의 경로 전환 중 유지합니다. 새 경기와 호스트 교체는 별도로 처리합니다. |
| 호스트의 `MultiplayerWorld` | Jolt 월드, 고정 간격 시계, 맵·소환기·젤리·난수, 경기 결과 | 한 경기에 하나. 참가자별로 복제하지 않음 |
| 호스트의 플레이어별 상태 | `PlayerMotor`, `Session`, 캐릭터·접촉 기록, 입력축, 마지막 입력·점프 번호 | 참가 시 생성, 퇴장 시 흡수 예약과 물리 참조까지 해제 |
| 각 기기의 `WorldView` | 캐릭터와 동적 물체의 표시 상태, 내 카메라·HUD에 필요한 값 | 화면에 적용할 프레임 단위. Jolt 포인터와 GPU 핸들을 전송하지 않음 |

## 1단계. 메시지와 재생 자료 정의

**작업 위치**　[RuntimeTarget.cmake](../src/RuntimeTarget.cmake), [CMakeLists.txt](../CMakeLists.txt), [tests](../tests). 기존 GLM과 `nlohmann_json`을 활용하고 통신·그래픽 장치 없이 자료를 읽을 수 있게 합니다.

- [ ] `NetworkRole`에 `Offline`, `Host`, `Guest`를 둡니다. 호스트 가능 여부와 현재 배정된 역할을 구분합니다. 접속 직후 임의로 호스트 월드를 만들지 않습니다.
- [ ] [통합 계획의 메시지 초안](Windows_Android_호스트_기반_Web_앱_통합_개발_계획.md#통신-규격-제안)을 C++ 값 타입으로 정의합니다. `roomId`, `matchId`, `playerId`, `hostGeneration`, `routeVersion`, `tick`, `sequence`, `jumpId`, `eventId`의 범위와 초기화 시점을 문서화합니다. 기존 서버 시각은 64비트 밀리초로 읽습니다. `NetworkRole`과 별도로 `GameRoute`에 `Pending`, `Direct`, `Relay`를 둡니다. 호스트 본인 입력은 소켓을 거치지 않습니다.
- [ ] 이동축의 방향·범위, 점프가 없는 입력의 표현, 입력 정지 시간, 맵·규칙 버전을 합의합니다. 캐릭터는 `yaw` 라디안, 사탕은 `[x,y,z,w]` 순서로 주고받습니다. GLM 생성자 순서는 `w,x,y,z`이며 [UnitySpace](../src/UnitySpace.h)의 Z축 반전을 수신 위치에 다시 적용하지 않습니다.
- [ ] `tests/fixtures/host/`에 두 명 입장, 이동·점프, 접촉, 흡수, 성장, 종료, 퇴장 순의 JSON과 기대 결과를 둡니다. 같은 ID가 두 번 나오는 자료, 필수 값 누락, 오래된 경기·호스트 세대, 중복 입력을 별도 사례로 만듭니다. 동일한 입력 본문을 직접·중계 양쪽으로 전달하는 사례와 예전 경로에서 늦게 도착하는 상태도 포함합니다.

**재사용과 이식 · C# 메시지를 C++ 값 타입에 연결**

- [ ] [`JellyClientPayload`와 `JellyServerMessage`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs#L70-L218)의 `JsonPropertyName`을 기준으로 `nlohmann_json` 변환 함수를 작성합니다. `welcome.playerId`와 [`JellyPlayerState`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs#L450-L477)의 `players[].id`를 같은 ID로 대조합니다. `x/y/z`는 `glm::vec3`, `r/g/b`는 `glm::ivec3`, 밀리초 시각은 `std::int64_t`로 읽고 송신 시 기존 필드명으로 풉니다.
- [ ] [모드별 데이터 구조](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs#L387-L448)에서 발판 ID는 정수, 젤리 ID는 문자열, 미점유 `ownerId`는 선택값으로 보존합니다. 필드 누락·`null`·0을 구분하는 왕복 시험을 둡니다. 기존 `players_snapshot`은 플레이어 자료로만 사용하고 새 `world_snapshot`에는 젤리·사탕·동적 지형과 입력 확인 번호를 추가합니다.

**완료 기준**　`HostProtocolTest`에서 정상 자료를 읽고 다시 쓴 값이 일치합니다. 잘못된 자료는 마지막 정상 상태를 오염시키지 않습니다. 서버·웹 담당자에게 메시지별 샘플과 기대값을 전달할 수 있습니다.

## 2단계. 싱글플레이 화면을 시뮬레이션에서 분리

- [ ] `BuildLocalWorldView()`가 [Game](../src/GameSimulation.h)에서 읽은 카메라, 내 캐릭터, 젤리, 저울 깊이, 사탕 변환, 숨겨진 지형, 푸딩·소환기 회전과 HUD 값을 채우도록 합니다. 정적 맵·메시·텍스처는 기존 로더가 계속 소유합니다.
- [ ] [WindowsGameClient.cpp](../src/WindowsGameClient.cpp#L422-L561)의 `GetPlayer()`, `GetSession()`, `GetPhysics()` 직접 참조를 화면 데이터로 교체합니다. 기존 비교 캡처와 실패 애니메이션 경로도 유지합니다.
- [ ] [SdlGpuWorldRenderer.h](../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.h)의 `ViewProjection()`과 `Render()`가 화면 데이터를 받게 합니다. [구현부](../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp)의 본 화면·그림자·미니맵이 같은 프레임을 사용하도록 맞춥니다.
- [ ] [GameClientSession::ReadFrame()](../src/GameClientSession.cpp)과 [GameUi](../src/GameUi.h)가 읽는 별점·발소리·우유 접촉·목표를 분리합니다. 결과 화면과 소리는 그리기 호출 횟수에 따라 중복 발생하지 않게 합니다.

**재사용과 이식 · 웹과 공통인 맵과 표시 데이터**

- [ ] [웹 콘텐츠 가져오기](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/scripts/import-opengl-content.mjs#L12-L41)가 참조하는 `play.json`, `presentation.json`, `map-assets.json`을 앱의 `Simulation.zip`과 대조합니다. [기존 맵 비교 결과](Web_앱_연동_계획.md#기존-게임-데이터의-호환-범위)를 바탕으로 충돌체·초기 젤리의 ID와 변환을 확인합니다. 웹용 이미지 경로를 앱에 덮어쓰지 않습니다.
- [ ] [서버 번들 `main.ts`의 화면 구성](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/JellyGameWeb-main/src/main.ts#L557-L646)에서 위치·방향·크기·색·동작·숨김 상태를 추려 `WorldView` 필드와 대응시킵니다. [웹 좌표 변환](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/UnitySpace.ts#L55-L62)과 앱 `UnitySpace`가 같은 원본 위치를 같은 런타임 위치로 바꾸는지 확인합니다. 색상은 정수로 보존하고 렌더러 입력에서만 필요에 따라 각 채널을 255로 나눕니다.

**완료 기준**　변경 전후에 같은 해상도·카메라·시드·입력으로 첫 진입, 사탕 밀기, 성장, 저울 성공, 시간 초과, 재시작과 타이틀 재진입을 대조합니다. 이 단계에서는 게임 규칙을 바꾸지 않습니다.

## 3단계. 서버 없이 참가자 화면 재생

- [ ] `GuestSession::ApplySnapshot()`에서 ID별 상태를 갱신하고 `BuildGuestWorldView()`로 2단계와 같은 표시 형식을 만듭니다. 내 ID가 배열 두 번째인 경우에도 카메라와 미니맵은 내 캐릭터를 따릅니다.
- [ ] Windows는 캐릭터마다 모델 변환·색·동작을 적용합니다. Android는 단일 `playerColor`를 인스턴스별로 분리합니다. 하나의 동적 `playerMesh`에 여러 캐릭터의 정점을 연속으로 덮어쓰지 않습니다. 기본 메시로 먼저 검증하고 애니메이션과 Cloth 비용을 별도 측정합니다.
- [ ] 초기 개체는 원본 ID, 소환 젤리는 경기 내 고유 ID와 외형 종류로 연결합니다. 전체 상태에서 빠진 개체는 제거하고, 이벤트는 한 번만 재생합니다. 늦게 도착한 흡수 효과가 이미 반영된 점수·색을 되돌리지 않게 합니다.
- [ ] 앱 안의 시험 경로에서 샘플을 재생·일시 정지하고 같은 틱의 Windows·Android 화면, 플레이어 수, 젤리 ID, 점수와 사탕 회전을 기록합니다.

**재사용과 이식 · 웹의 캐릭터 생성·갱신·제거**

- [ ] [`syncSnapshot()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L2654-L2722)의 ID별 조회와 방문 목록을 `GuestSession`으로 옮깁니다. 새 ID는 현재값과 목표값을 같은 위치로 초기화하고, 기존 ID는 목표값을 갱신합니다. 완전히 조립한 전체 상태에서만 누락된 ID를 제거합니다.
- [ ] 브릿지에서 자기 ID를 건너뛰는 분기는 이식 대상에서 제외합니다. 참가 앱은 자기 캐릭터도 호스트 상태로 갱신하고 카메라만 내 ID로 선택합니다. [서버의 모드별 정렬](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2960-L2979)로 배열 순서가 바뀌거나 상태 조각이 늦게 도착해도 캐릭터가 교체·삭제되지 않는지 확인합니다.

**완료 기준**　플레이어 배열을 뒤집거나 한 명이 퇴장해도 남은 캐릭터의 색·이름표·위치가 유지됩니다. 참가자 화면만으로 재생할 때 로컬 AI·소환·득점 처리는 실행되지 않습니다.

## 4단계. Jolt 월드 하나에 여러 플레이어 등록

**가장 큰 변경 지점**은 [PhysicsWorld.h](../src/PhysicsWorld.h)와 [JoltWorld.cpp](../src/JoltWorld.cpp)입니다. 현재 `PhysicsWorld::Impl`에는 캐릭터 하나와 그 캐릭터의 접촉 상태가 들어 있습니다. 기존 단일 플레이어 API와 PhysX 빌드를 유지하면서 Jolt 전용 다중 플레이어 경로를 추가합니다.

| 세부 작업 | 현재 코드에서 확인할 부분 | 구현 방법 |
| --- | --- | --- |
| 4-1. 등록·제거 | [캐릭터 생성](../src/JoltWorld.cpp#L245-L265), [멤버 상태](../src/JoltWorld.cpp#L714-L745) | `AddPlayer()`, `RemovePlayer()`와 ID 조회를 추가합니다. `CharacterVirtual`, 크기, 접지·천장, `characterHits`, 저울 접촉을 플레이어별로 둡니다. 캐릭터 재생성 시 이전 콜백 참조도 교체합니다. |
| 4-2. 이동·충돌 | [MovePlayer()](../src/JoltWorld.cpp#L802-L859) | 캐릭터와 플레이어 ID를 연결하고 접촉 콜백의 결과를 해당 캐릭터에만 기록합니다. 한 사람의 점프·성장·천장 충돌이 다른 사람의 위치에 영향을 주지 않는지 검사합니다. |
| 4-3. 흡수 시작 | `MovePlayer()` 끝의 `StartAbsorption(index)` | 공유 젤리 시험에서는 즉시 흡수 대신 틱별 접촉 후보를 수집합니다. 같은 틱에 여러 명이 닿았을 때 순회 순서로 승자가 정해지지 않도록 거리와 고정 ID 등 동률 기준을 합의합니다. |
| 4-4. 추적과 완료 | [PreparePhysics()](../src/JoltWorld.cpp#L862-L887), [DispatchContacts()](../src/JoltWorld.cpp#L949-L988), [JellyAbsorption.cpp](../src/JellyAbsorption.cpp) | `targetPlayerId`로 흡수 대상을 찾고 그 위치를 `FixedUpdate()`에 전달합니다. 대상의 충돌체에 대해서만 `Stay()`를 평가합니다. 완료 시 해당 세션의 `Absorb()`, 물리 액터 제거, 이벤트 생성을 한 번씩 수행합니다. |
| 4-5. 퇴장과 취소 | `Jelly::Begin()`과 [흡수 시작 처리](../src/JoltWorld.cpp#L499-L512) | 대상이 떠나면 예약과 타이머를 정리합니다. 트리거·중력·AI·충돌 레이어를 흡수 전 상태에 맞게 복구한 뒤 다른 플레이어가 다시 획득할 수 있게 합니다. |
| 4-6. 맵 상호작용 | [PlayerMapContacts()](../src/JoltWorld.cpp#L685-L713), [MapEnvironmentRules.h](../src/MapEnvironmentRules.h) | 우유의 재생성 시계와 개인 발 접촉을 분리합니다. 푸딩·저울은 접촉자 집합과 월드의 시각적 변형을 구분합니다. 서로 다른 플레이어의 `scaleDepth`를 같은 저울에 차례로 덮어쓰지 않습니다. |

**규칙 결정**　한 젤리당 획득자 한 명은 통합 계획의 시험안입니다. 현행 혼합형의 일반 젤리는 기기별로 소비됩니다. 개인별 규칙을 유지할 경우 소비·표시 범위를 플레이어별로 분리하고 한 명의 흡수로 다른 사람의 젤리를 제거하지 않습니다. 우유의 공유 여부, 동시 저울 판정, 플레이어끼리 밀기 여부도 시험 전에 별도로 기록합니다.

**재사용과 이식 · 접촉 판정에 필요한 ID 구분**

- [ ] [`HandleJellyEat()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1526-L1557)가 전송하는 획득자와 반올림한 위치만으로는 같은 위치의 젤리를 구별할 수 없습니다. 웹과 공유하는 초기 젤리 ID 또는 호스트가 발급한 소환 ID를 Jolt 개체와 연결합니다. [서바이벌의 젤리·발판 ID 분리](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs#L387-L409)를 참고해 개체 ID와 흡수 대상 `playerId`를 따로 보관합니다.
- [ ] 같은 좌표에 ID가 다른 젤리 두 개를 배치해 한 개만 흡수하고 다른 개체가 유지되는지 확인합니다. 서버의 위치 알림을 물리 접촉으로 다시 처리하지 않습니다. 다중 캐릭터 등록·접촉·흡수 예약은 앱에서 새로 구현합니다.

**완료 기준**　`MultiplayerWorldTest`에서 두 플레이어를 반대 방향으로 움직이고 한 명만 성장·점프시킵니다. 같은 젤리 접촉 순서를 바꾸는 시험과 흡수 도중 대상 퇴장 시험을 통과합니다. 등록·제거를 반복해도 물리 캐릭터와 연결 정보가 남지 않습니다.

## 5단계. 실행 역할과 시간 처리 분리

- [ ] `Offline`은 [GameClientSession::Advance()](../src/GameClientSession.cpp#L16-L36)를 유지합니다. `HostSession`만 다중 플레이어 월드를 소유하며 `GuestSession`은 입력 전송과 수신 상태 표시를 담당합니다. 역할 전환 시 이전 세션과 처리 대기 중인 입력을 함께 정리합니다. 참가자의 통신 경로만 바뀌면 `GuestSession`과 호스트의 기존 캐릭터를 유지합니다.
- [ ] [FrameClock](../src/FrameClock.h)과 [현재 Game::Advance()](../src/GameSimulation.cpp#L100-L144)를 대조합니다. 현재 이동은 `Update`에서, 물리는 고정 스텝에서 실행됩니다. 호스트 전용 루프에서 이동을 고정 간격으로 처리할 경우 기존 이동 거리와 점프 정점·착지 시각을 입력 재생으로 확인합니다.
- [ ] [RuntimeSession](../src/RuntimeSession.cpp)은 시계와 한 명의 규칙을 함께 소유합니다. 온라인에서는 월드 시계 한 개와 플레이어별 [Session](../src/MatchRules.h)을 두고 시뮬레이션을 분리합니다. 플레이어마다 `Game::Advance()`나 물리 시계를 다시 돌리지 않습니다.
- [ ] 호스트의 키보드·터치도 원격 입력과 같은 `SubmitInput()`을 거칩니다. 최신 이동축과 점프 누름을 구분하고, 같은 점프 ID는 한 번만 처리합니다. 전송 사이의 짧은 누름을 보존하고 조작 중단·입력 만료 시 축을 0으로 되돌립니다.

**호스트 한 틱의 처리 순서 제안**

```text
경기와 발신자 확인 → 플레이어별 입력 선택 → 모터와 캐릭터 이동
→ 모든 접촉 후보 수집 → 월드 물리와 AI 갱신 → 접촉 결과·흡수 확정
→ 개인별 성장·모드 규칙 갱신 → 월드 상태 확정 → 필요한 틱에만 전송
```

**재사용과 이식 · 서버 시각과 호스트 물리 시계**

- [ ] [`GET /api/time`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Program.cs#L139-L145)과 [`ping` 응답 처리](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Handlers/JellyWebSocketHandler.cs#L202-L208)를 이용해 [`syncClockFromServer()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L1744-L1758)를 이식합니다. 왕복 시간은 단조 시계로 재고, 수신 시점의 시각 차이는 `serverTimeMs + rttMs / 2.0 - localUnixMs`로 구합니다. 첫 표본이나 기존 보정값과 차이가 250ms를 넘는 표본은 즉시 적용합니다. 그 외에는 기존 값 75%와 새 값 25%를 합칩니다.
- [ ] 보정 시각은 카운트다운과 서버가 지정한 경기 시작·종료 시각 비교에 사용합니다. 물리 누적 시간은 단조 시계로 진행합니다. 기존 보정값이 0ms일 때 새 값이 각각 +250ms와 +251ms인 두 사례를 독립적으로 재생합니다. 결과가 +62.5ms와 +251ms이고 이미 처리한 틱은 반복되지 않는지 검사합니다.

**완료 기준**　`HostCadenceTest`에서 같은 입력 기록을 30·60 FPS로 재생합니다. 틱 수와 점프 수, 소환 횟수를 대조하고 참가자가 늘어도 방의 `Simulate()`와 `AdvanceMap()`이 틱당 한 번만 실행되는지 확인합니다. 기존 [PlaybackCadenceTest](../tests/PlaybackCadenceTest.cpp)는 싱글플레이 회귀 검사로 유지합니다.

## 6단계. 네트워크 없이 클래식 한 경기 완성

- [ ] 호스트가 방의 `Goal`과 시작 시각을 받으면 모든 플레이어의 `Session::Restart(seed, goal)`에 같은 목표를 넣습니다. 제한 시간은 방 기준으로 관리하고 개인별 성공·실패와 경기 전체 종료를 구분합니다.
- [ ] [MatchRules.cpp](../src/MatchRules.cpp#L211-L255)의 저울 판정에 개인 접촉과 색·레벨을 연결합니다. 먼저 성공한 사람의 순위를 고정하고 나머지 참가자의 경기는 계속 진행합니다. 같은 틱 클리어 순위와 시간 종료 시 우승 기준은 서버·웹과 합의한 자료로 고정합니다.
- [ ] 입력과 초기 시드, 틱, 플레이어·젤리 ID, 흡수 예약·취소·완료, 득점, 순위와 종료 사유를 기록합니다. [기존 월드 재생 경로](../src/WorldReplay.cpp)를 참고해 두 명의 입력을 받는 별도 테스트를 추가합니다.
- [ ] 호스트가 만든 전체 상태와 이벤트를 저장하고 3단계 참가자 경로로 다시 읽습니다. 같은 이벤트를 두 번 넣거나 중간 스냅샷을 생략해도 마지막 정상 상태로 복구되는지 확인합니다.

**재사용과 이식 · 클래식 목표와 순위**

- [ ] [목표 필드](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs#L192-L202)와 [웹 목표 표시](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L2084-L2087)를 기준으로 `targetColor`를 `StageTwo::ColorType`으로 명시적으로 변환하고 `targetScaleLevel`과 함께 `StageTwo::Goal`을 만듭니다. [웹 저울 판정](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/Rules.ts#L543-L551)과 앱의 색·레벨·접촉 조건을 비교합니다. 방 목표가 누락되면 준비 실패로 처리해 세션마다 임의의 목표를 뽑지 않도록 합니다.
- [ ] [`HandlePlayerClearedAsync()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1559-L1596)의 중복 성공 방지와 순위 증가 조건을 호스트로 옮깁니다. 성공 순서는 호스트의 판정 틱과 합의한 동률 기준으로 정합니다. [시간 종료 시 우승자 선택](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1862-L1870)과 [클래식 정렬 순서](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2971-L2978)에 따라 클리어 여부·순위·레벨·점수를 차례로 비교합니다. 미클리어·동시 성공·중복 성공 사례에서 우승자가 기대값과 일치하는지 확인합니다.

**완료 기준**　`ClassicHostReplayTest`에서 한 경기를 끝내고 바로 두 번째 경기를 시작합니다. 첫 경기의 목표·점수·흡수 대상이 남지 않습니다. 웹 담당자에게 시작·성장·클리어·종료 시점의 상태와 기대값을 제공할 수 있습니다.

## 7단계. LAN 직접 연결과 서버 중계 전환

**선행 자료**　[통합 계획의 경로 전환 절차](Windows_Android_호스트_기반_Web_앱_통합_개발_계획.md#앱-직접-연결과-중계-전환)를 서버 담당자와 맞춥니다. [JellyPang 기존 규격](Web_앱_연동_계획.md#3-websocket-메시지와-시간)을 기준으로 호스트 배정·해제, 주소 등록, 참가권 확인, 경로 확정과 게임 중계는 새로 필요한 기능입니다. 실제 서버 연결 전에는 메시지 샘플과 모의 소켓으로 전환을 시험합니다.

**재사용과 이식 · 기존 방 API와 신규 게임 경로**

- [ ] [`Program.cs`의 REST·WebSocket 경로](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Program.cs#L119-L209)를 공용 통신 모듈에 연결합니다. `GET /api/modes`, `GET /api/rooms`로 목록을 읽고 `POST /api/rooms`로 방을 생성합니다. [웹의 입장 요청](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L2752-L2775)처럼 선택한 방의 ID를 `join.room`으로 보내고 `welcome`을 받은 뒤 대기실을 갱신합니다.
- [ ] [`JellyWebSocketHandler.cs`의 분기](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Handlers/JellyWebSocketHandler.cs#L146-L208)를 기준으로 `ready_vote`, `vote_mode`, `chat`, `ping`을 연결합니다. 준비와 투표는 WebSocket 한 경로로 보내며 같은 요청을 REST로 반복하지 않습니다. 방 관리·룰렛 처리는 서버에 둡니다.
- [ ] 기존 `state`, `jelly_eat`, `survival_fall`, `survival_eat_jelly`, `cleared` 송신은 호스트 방에서 끕니다. 신규 `direct_offer`, `route_commit`, `player_input`, `world_snapshot`은 모의 응답으로 먼저 검증합니다. 기존 서버에서 방 입장에 성공한 결과와 호스트 방에서 중계까지 성공한 결과를 따로 기록합니다.

### 7-1. 서버 연결과 방 화면

- [ ] [Windows CMake](../CMakeLists.txt)와 [Android CMake](../android/stage7/app/src/main/cpp/CMakeLists.txt)에 WebSocket 클라이언트와 수신 대기를 지원하는 공용 모듈을 연결합니다. [AndroidManifest.xml](../android/stage7/app/src/main/AndroidManifest.xml)의 `android.permission.INTERNET` 설정을 확인하고 누락 시 추가합니다.
- [ ] 같은 공유기에 유선 또는 Wi-Fi로 연결한 기기에서 JellyPang의 LAN 주소와 포트를 설정합니다. 다른 기기에서는 서버 PC의 LAN 주소를 사용합니다. 신뢰할 수 있는 시험 인증서로 WSS 연결과 정상 종료를 확인합니다. 외부 주소 검색, 포트 포워딩과 NAT 통과는 구현하지 않습니다.
- [ ] `RelayWebSocketTransport`가 방 입장부터 퇴장까지 `/ws/jelly` 연결을 유지합니다. 직접 경로에서도 채팅, 준비, 투표, 시간 동기화, 경로 변경과 `match_result`는 이 연결로만 처리합니다.
- [ ] [ScreenFlow](../src/ScreenFlow.h), [GameUi](../src/GameUi.cpp), [TouchGameUi](../android/stage7/app/src/main/cpp/TouchGameUi.h)에 닉네임·방 선택, 후보 대기, 준비·투표·룰렛, 맵 로딩, 경기, 결과와 중단을 연결합니다. 아직 지원하지 않는 모드는 투표 대상에서 제외하도록 서버와 맞춥니다.
- [ ] `welcome`의 내 ID와 `host_assigned`의 호스트 ID를 비교합니다. 역할에 맞는 월드 또는 표시 자산을 준비합니다. 경로와 자산이 준비되면 `world_ready`를 보내고 서버가 지정한 시작 시각부터 경기를 진행합니다.

### 7-2. 호스트 수신 대기와 참가자 연결

- [ ] 호스트에만 `HostListener`를 엽니다. 허용한 LAN 인터페이스의 실제 주소·포트를 서버에 등록합니다. 수신 대기 실패 시 서버에 직접 접속 불가를 알리고 호스트 월드는 유지합니다. 서버가 모든 참가자를 중계로 연결할 수 있으면 경기를 시작합니다.
- [ ] 앱 참가자의 `DirectWebSocketTransport`는 `direct_offer`에 담긴 같은 LAN의 호스트 주소로만 접속합니다. 호스트는 `direct_hello`의 일회용 참가권을 서버와 대조해 만료·재사용·다른 경기의 요청을 거절합니다. 방·경기·세대·플레이어와 소켓을 연결한 뒤 `direct_ack`로 응답합니다. 참가권 원문은 로그에 남기지 않습니다.
- [ ] `ConnectionRouter`는 서버가 `route_commit`으로 확정한 경로 하나만 활성화합니다. 직접 입력은 인증된 소켓에서, 중계 입력은 서버가 붙인 발신자 정보에서 플레이어를 찾아 같은 `SubmitInput()`에 넣습니다. 호스트는 `world_snapshot`과 `game_event`를 직접 앱마다 보내고 중계 대상이 있으면 공통 본문을 서버에 한 번 보냅니다. 서버가 웹과 중계 앱에만 배포합니다.

### 7-3. 연결 실패와 경기 중 전환

| 시점 | 앱에서 처리할 내용 |
| --- | --- |
| 직접 연결 시도 | `Pending`에서 주소 수신·연결·인증에 제한 시간을 둡니다. 앱과 호스트가 각각 서버에 성공을 알립니다. 양쪽 모두 확인되면 서버가 `Direct`를 확정합니다. |
| 주소 없음·접속 거부·인증 실패·시간 초과 | 시도 중인 소켓을 닫고 기존 서버 연결로 `Relay`를 요청합니다. 서버가 방 참가 자격을 거절하면 중계도 중지하고 사유를 표시합니다. |
| 경기 중 직접 소켓 종료·응답 시간 초과 | 해당 참가자의 게임 송신만 보류하고 `route_request`에 기존 `routeVersion`과 사유를 넣습니다. 호스트는 입력 만료 시 이동축을 0으로 처리하고 다른 참가자의 시뮬레이션을 계속합니다. |
| 서버가 중계 확정 | 해당 참가자의 새 `routeVersion`을 적용하고 이전 연결의 콜백·수신 대기 자료·미완성 조각을 버립니다. 양쪽이 동시에 요청해도 한 번만 전환합니다. 직접 연결 성공 보고와 중계 요청이 겹치면 중계를 우선합니다. 뒤늦은 `direct_ack`는 무시합니다. |
| 중계로 경기 재개 | 같은 `playerId`, `matchId`, `hostGeneration`을 유지합니다. 새 경로의 전체 상태와 마지막 처리 입력·점프 번호를 받은 뒤 최신 이동축과 아직 유효한 미처리 점프만 보냅니다. 같은 경기에서는 직접 연결을 재시도하지 않습니다. |

- [ ] 경로 전환 전후에 `sequence`, `jumpId`, `eventId`의 처리 기록을 유지합니다. 이전 경로의 입력·이벤트는 폐기합니다. 중계 확정이나 전체 상태 수신이 지연되면 서버에 현재 경로와 전체 상태를 다시 요청합니다. 서버 연결 자체가 끊기면 12단계 절차를 적용합니다.
- [ ] 수신 콜백은 메시지를 큐에 넣고 게임 스레드가 경기·세대·경로 버전·입력 순번을 검증합니다. 늦은 연결 콜백은 버립니다. 종료 시 통신 작업을 멈춘 뒤 세션과 월드를 해제하고 GPU 자원은 해당 렌더링 환경이 유효할 때 정리합니다.
- [ ] 상태 전송은 20Hz를 시험 시작값으로 사용합니다. 50Hz 물리 기준으로 매 N번째 틱에 고정하지 않고 경과 시간을 누적합니다. 현재 수신 한도 65,536바이트를 기준으로 UTF-8 크기를 기록합니다. 초과 시 경기·세대·경로 버전·틱·조각 번호·전체 개수로 조립하고 미완성 상태는 화면에 적용하지 않습니다.

### 7-4. Windows 두 대로 전환 검증

- [ ] `ConnectionRouterTest`에서 직접 연결 성공, 주소 누락, 만료된 참가권, 늦은 응답, 동시 전환 요청, 이전 경로의 중복 점프·이벤트를 재생합니다. 연결·응답 제한 시간은 설정값으로 두고 시험 로그에 남깁니다.
- [ ] 두 PC에서 정상 접속, 호스트 수신 대기 비활성화, 점프 또는 흡수 도중 직접 소켓만 종료하는 세 경우를 재현합니다. 두 PC의 서버 연결은 유지합니다.

**완료 기준**　첫 경우는 직접 경로로, 나머지는 중계 경로로 경기를 끝냅니다. 재입장이나 캐릭터 재생성 없이 경로가 바뀌며 같은 점프·흡수·득점·결과는 한 번만 처리됩니다. 이전 경기의 상태가 새 방에 섞이지 않습니다.

## 8단계. Windows 호스트와 웹 참가자 통합

- [ ] 웹과 앱이 같은 방에 참가합니다. 웹은 `/ws/jelly`만 사용하고 `direct_offer`를 받지 않는지 서버 담당자와 확인합니다. 앱의 직접 소켓을 끊어도 웹의 경로와 캐릭터가 유지돼야 합니다.
- [ ] 같은 맵 버전과 캐릭터를 사용해 웹의 전진·후진·좌우·대각선·점프 입력을 기록합니다. 호스트의 이동 결과와 웹 화면에서 Z축, 회전 방향, 카메라 중심과 내 캐릭터 ID를 대조합니다.
- [ ] 같은 경기의 시작·흡수·성장·저울 접촉·클리어·결과 시점에 호스트가 보낸 틱과 웹이 적용한 틱을 기록합니다. 사탕의 위치와 회전, 젤리 생성·제거, 색과 순위를 같은 시점에서 비교합니다.
- [ ] 웹 화면과 다르면 먼저 웹이 받은 메시지를 앱의 `GuestSession`에 재생합니다. 앱 재생도 다르면 호스트 출력과 공통 규격을, 앱 재생만 맞으면 웹의 변환·렌더링 경로를 대조합니다. 서버에서 기존 혼합형 결과가 동시에 내려오는지도 확인합니다.

**재사용과 이식 · 웹 입력으로 C++ 호스트 검증**

- [ ] [독립 웹의 입력 수집](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/main.ts#L580-L592)과 [서버 번들의 입력 수집](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/JellyGameWeb-main/src/main.ts#L490-L502)에서 이동축과 점프 누름을 기록합니다. 웹 담당자와 `moveX`, `moveY`, `jumpId`로 변환한 자료를 교환합니다. [웹 `stepAxis()`](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/Game.ts#L44-L53)의 가속·감속을 적용하기 전 입력을 사용해 [앱의 이동축 처리](../src/GameSimulation.cpp#L19-L26)가 한 번만 적용되도록 합니다.
- [ ] [브릿지의 기존 `state` 송신](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3124-L3164)이 호스트 방에서 중단됐는지 송수신 기록으로 확인합니다. 같은 입력을 C++에서 재생한 틱과 웹이 표시한 호스트 틱을 맞추고, 로컬 위치나 점수가 뒤늦게 덮어써지지 않는지 비교합니다.

**완료 기준**　웹 참가자가 직접 조작해 클래식을 끝내고 같은 대기실에서 다음 경기를 시작합니다. 호스트와 웹의 획득자·클리어 순위·최종 결과가 일치합니다.

## 9단계. Android 참가자와 호스트 양쪽 지원

- [ ] [AndroidGameClient.cpp](../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L608-L698)에서 `game->GetPlayer()`, 목표 검사, `GetFixedSteps()`와 프로파일러의 로컬 게임 의존성을 분리합니다. 참가자에게 로컬 `Game`이 없어도 그리기와 계측이 동작해야 합니다.
- [ ] [TouchControls](../src/TouchControls.h)에서 스틱과 점프 누름을 읽어 5단계 공용 입력으로 변환합니다. 멀티터치, 손가락 해제, 설정 화면과 앱 복귀 때 남은 입력을 제거합니다. 30 FPS 분할 갱신에서도 점프와 호스트 스텝이 이중 실행되지 않도록 합니다.
- [ ] 호스트 배정 시 Jolt 월드와 원격 캐릭터 자원을 준비합니다. 초기화가 실패하면 준비 실패를 알리고 대기실로 돌아갑니다. Android가 참가자일 때는 기존 싱글플레이용 월드를 함께 돌리지 않습니다. Wi-Fi 인터페이스에서 수신 대기 성공과 실패를 각각 재현하고, 실패해도 서버 연결과 월드가 유효하면 중계로 진행합니다.

**재사용과 이식 · 모바일 입력의 한 번 소비 규칙**

- [ ] [웹 `MobileControls.consumeInput()`과 `reset()`](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/MobileControls.ts#L92-L108)을 기준으로 [앱 `TouchControls`](../src/TouchControls.h#L73-L82)의 `Axes()`, `TakeJump()`, `Reset()`을 대조합니다. 이동축은 유지하고 `TakeJump()`가 참인 순간에만 새 `jumpId`를 발급합니다. 미확인 점프를 재전송할 때는 같은 번호를 사용합니다.
- [ ] 웹과 Android에서 이동 중 짧은 점프, 버튼 길게 누르기, 두 손가락 해제와 앱 복귀를 기록합니다. Windows에서 검증한 공용 메시지 변환과 경로 전환 코드를 Android에서도 사용하고, 프레임당 물리 틱 수가 달라도 같은 입력 기록의 점프 수가 일치하는지 확인합니다.

| 시험 방 | 앱에서 확인할 항목 |
| --- | --- |
| Windows 호스트 + Android 참가자 | Wi-Fi에서 직접 연결 후 중계 전환, 터치 반응, 30·60 FPS 화면과 점프 횟수 |
| Android 호스트 + Windows 참가자 | LAN 직접 접속과 초기 실패 시 중계, 월드 진행 속도, 키보드 입력, 점수와 시간 |
| Android 호스트 + Android 참가자 | 무선 단말 간 접속이 가능한 경우와 양쪽 모두 유선 서버에만 닿는 경우 비교 |
| Android 호스트 + 웹 참가자 | Windows 앱 없이 서버 중계로 시작·플레이·종료·대기실 복귀 |
| Windows 또는 Android 호스트 + 직접 앱·중계 앱·웹 | 한 앱의 경로만 바뀔 때 다른 참가자의 경로·색·ID·흡수 대상·순위 유지, 중간 퇴장 처리 |
| 웹만 참가 | 서버·웹 담당자가 호스트 대기를 확인합니다. 이후 Android 후보가 들어왔을 때 시작 가능 상태로 바뀌는지 함께 확인합니다. |

**완료 기준**　Android ARM64 실기기에서 호스트와 참가자 역할을 바꿔도 중복 월드·잔류 입력·이전 경기 화면이 남지 않습니다.

## 10단계. 나머지 게임 모드의 판정 이전

[통합 계획의 네 모드 기준](Windows_Android_호스트_기반_Web_앱_통합_개발_계획.md#4-네-가지-게임-모드의-코드-이전)을 따릅니다. 서버 담당자에게 현재 C# 판정의 경계값과 기대 결과를 받고, 각 모드를 로컬 재생 → Windows 호스트 → Android 호스트 순으로 확인합니다.

| 순서 | 앱 호스트 구현 | 참가자 표시와 핵심 시험 |
| --- | --- | --- |
| 10-1. 잡아먹기 | 크기별 이동 감속, 수평 거리와 높이 차이, 레벨·크기 조건, 보호 종료 시각을 한 틱에서 판정합니다. 처치 500점과 부활·보호 시각을 한 번만 기록합니다. | 죽은 캐릭터의 조작 잠금, 3초 후 부활과 이후 3.5초 보호를 확인합니다. 보호 직전·직후와 두 명이 한 대상을 노리는 경우를 재생합니다. |
| 10-2. 서바이벌 | 별도 발판 월드에서 점멸·소멸·복구와 충돌을 같은 시계에 연결합니다. 젤리 두 개당 성장, 낙하 시 레벨 감소·안전 지점 복귀, Lv.1 탈락과 마지막 생존자를 처리합니다. | 발판이 사라지는 틱의 점프·낙하, 부활 순간의 위치 보정, 탈락자 입력 차단과 우승 표시를 확인합니다. |
| 10-3. 색채우기 | [JellyAgent](../src/JellyAgent.cpp)와 [NavMesh](../src/NavMesh.cpp)의 재사용 범위를 확인합니다. 서버의 이동·접촉 예시와 대조해 지정색, 젤리별 소유자, 소유 개수와 순위를 계산합니다. | 레벨 1과 크기 2를 유지합니다. 재색칠 시 이전 소유자 수가 줄고 새 소유자 수가 늘어나는지 검사합니다. 일반 흡수와 성장 연출은 발생하지 않아야 합니다. |

**재사용과 이식 · 서버 판정과 웹 보정식을 모드별로 결합**

서버의 잠금·연결 관리·방송 처리는 서버에 둡니다. 판정 함수에는 호스트가 보유한 플레이어·개체 상태와 현재 시각을 전달하고, 상태 변경과 이벤트 생성을 분리합니다. 아래 C++ 타입명은 제안입니다.

| 이식 대상 | 원본 코드와 옮기는 방법 | 경계값 시험 |
| --- | --- | --- |
| `EatBattleRules` 이동 | [웹 `applyMode2InverseSpeed()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3317-L3332)의 감속 계수 `1 / (1 + 0.032 × (max(2, scale) − 2))`를 기본 이동 속도에 한 번 곱합니다. 다른 모드로 전환할 때 해당 모드의 속도 계산을 복원합니다. | 크기 2와 10에서 기본 속도의 100%와 약 79.6%가 되는지 비교합니다. |
| `EatBattleRules` 포식 | [`ProcessEatBattleCollisionsLocked()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2172-L2245)의 수평 반경 `max(2.4, (a.scale + b.scale) × 0.55)`과 높이 허용치 `max(3.5, max(a.scale, b.scale) × 1.15)`를 Jolt 위치에 적용합니다. 레벨이 더 높거나 상대 크기의 1.12배 이상인지 확인하고, 부활 대기와 [보호 시간](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L240-L248)을 반영합니다. | 같은 레벨의 크기 비율 1.12 직전·일치, 반경 경계, 보호 종료 시각을 시험합니다. |
| `SurvivalRules` 발판 | [초기화와 `ComputeSurvivalPattern()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2292-L2392)의 주기별 안전 시간·점멸 시간·소멸 개수를 표로 옮깁니다. [`ProcessSurvivalTickLocked()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2394-L2492)의 상태 전환에 맞춰 발판 충돌을 끄고 복구합니다. | 사이클 1에서 2로 넘어가면 안전 시간이 5,000ms에서 3,800ms로, 소멸 발판이 6개에서 8개로 바뀝니다. |
| `SurvivalRules` 획득·낙하 | [`TryConsumeSurvivalJellyLocked()`와 `ApplySurvivalFallLocked()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2555-L2676)를 호스트 접촉·낙하 처리에 연결합니다. 젤리 ID별 획득을 한 번만 허용하고 발판 ID로 안전 위치를 찾습니다. | 두 번째 획득의 성장, Lv.1 탈락과 Lv.2 낙하 후 Lv.1 복귀를 대조합니다. |
| `ColorPaintRules` | [`ProcessColorPaintTickLocked()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2760-L2889)의 이동·접촉·소유권 갱신을 분리합니다. 수평 거리 3.3 이하, 높이 차 4.5 이하에서 소유자와 색을 바꾸고, 현재 소유 수에 100을 곱해 점수를 계산합니다. | 같은 소유자의 반복 접촉으로 점수가 늘지 않고, 소유권이 바뀌면 이전 소유자는 100점 감소하고 새 소유자는 100점 증가합니다. |

[모드별 순위 계산](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2960-L2978)도 함께 이식합니다. 잡아먹기는 처치 수·레벨·점수, 서바이벌은 생존 여부·레벨·점수, 색채우기는 소유 수 내림차순과 대소문자를 구분하지 않는 닉네임 오름차순으로 대조합니다. 완전 동률이나 같은 틱에 여러 명이 한 젤리를 칠하는 경우는 서버 담당자와 기대 결과를 합의해 별도 샘플로 둡니다.

**완료 기준**　네 모드를 연속으로 바꿔 실행해도 모드별 이동 속도·타이머·젤리·발판·보호막이 다음 경기에 남지 않습니다. 기존 C# 결과와 다르면 입력·기대값·실제값을 함께 기록하고 규칙 변경 여부를 구분합니다.

## 11단계. 지연과 모바일 부하 측정

- [ ] 원격 캐릭터는 연속된 상태 사이에서 위치와 방향을 보간합니다. 각도는 짧은 방향으로 잇습니다. 부활·순간 이동·퇴장·호스트 교체 때는 이전 상태를 버립니다.
- [ ] 기본 동기화 이후 조작 지연이 큰 경우에만 내 캐릭터 이동 예측을 시험합니다. 호스트의 마지막 처리 입력 순번을 기준으로 남은 입력만 다시 적용합니다. 득점·포식·탈락은 예측으로 확정하지 않습니다.
- [ ] 호스트와 참가자 역할을 바꿔 같은 맵·인원·화질·재생 입력으로 측정합니다. 물리 스텝 수와 소요 시간, CPU 실행 시간, 프레임 간격 P95·P99, 송수신 크기·간격·대기량, 왕복 지연과 보정 거리를 남깁니다.
- [ ] 같은 LAN에서 직접 연결, 중계, 두 경로와 웹을 섞은 구성을 비교합니다. 호스트의 직접 송신량과 서버행 송신량을 분리하고 서버 담당자의 중계량과 대조합니다. 단절 감지부터 첫 정상 전체 상태 적용까지의 시간, 누락·중복 건수와 입력 반영 지연을 남깁니다.
- [ ] Android에서는 [기존 프로파일러](../android/stage7/app/src/main/cpp/AndroidProfiler.cpp)를 활용해 Jolt, AI, 캐릭터별 Cloth, 동적 메시 전송과 렌더링 비용을 구분합니다. 중첩 시간은 합산하지 않습니다. 30·60 FPS에서 같은 시작 온도 범위와 시험 시간으로 열 상태 전환 전후를 비교합니다.

**재사용과 이식 · 원격 캐릭터 표시 지연 비교**

- [ ] [웹 브릿지의 원격 캐릭터 보간](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3547-L3559)을 비교용으로 구현합니다. 프레임 간격 `dt`를 초 단위로 받아 `1 - std::exp(-18.0f * dt)`를 보간 계수로 사용하고, `yaw` 차이는 −π에서 π 사이로 감쌉니다. 표시 위치만 보정하며 호스트 물리와 확정 상태는 유지합니다.
- [ ] 동일한 스냅샷 기록을 30·60 FPS로 재생해 웹의 목표값 추적 방식과 두 스냅샷 사이의 시간 기반 보간을 비교합니다. 179°에서 −179°로 회전할 때의 방향, 입력 반영 지연, 보정 거리, 부활 직후 잔여 이동을 기록합니다.

**완료 기준**　호스트의 연산 지연과 화면 표시 지연을 구분할 수 있고, 지연을 유발한 상태에서도 확정 결과는 동일합니다. 성능 변경은 항목별로 전후를 대조합니다.

## 12단계. 포커스 상실·호스트 이탈·복구

- [ ] **Windows**　[현재 포커스 대기 루프](../src/WindowsGameClient.cpp#L363-L378)와 [최소화 처리](../src/WindowsGameClient.cpp#L426-L433)는 `WaitEvents()`로 갱신을 멈출 수 있습니다. 싱글플레이의 기존 동작은 유지합니다. 호스트는 창 전환·최소화 때 자기 조작과 그리기를 제한하되 통신과 월드 갱신이 무기한 대기하지 않게 합니다.
- [ ] **Android**　[앱 수명 주기 처리](../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L425-L492)에서 화면 표면의 해제와 경기 권한을 구분합니다. 실제 백그라운드 진입 시 가능하면 서버에 알리고, 복귀 시 같은 연결·경기·호스트 세대인지 확인합니다. 정지된 시간을 물리 한 프레임으로 몰아 처리하지 않습니다.
- [ ] **직접 연결 장애**　직접 소켓 종료 시 7단계로 전환합니다. `join`을 다시 보내거나 플레이어를 삭제하지 않습니다. 수신 대기만 중단된 경우 이미 연결된 소켓의 상태는 별도로 확인합니다.
- [ ] **서버 연결 장애**　Wi-Fi 이탈 등으로 서버에 닿지 않으면 중계도 사용할 수 없습니다. 참가자는 입력을 보류하고 서버가 세션과 경로를 재확인할 때까지 기다립니다. 호스트는 서버 연결 상실 시 판정과 결과 등록을 멈춥니다. 세션 복구가 불가능하면 퇴장 또는 경기 중단으로 처리합니다.
- [ ] **일반 참가자 이탈**　해당 캐릭터·접촉·흡수 예약과 남은 입력을 제거합니다. 진행 중인 방으로 새 연결이 거절되면 사유와 방 목록을 표시합니다. 앱 소켓을 다시 열었다는 이유로 이전 경기의 권한을 복원하지 않습니다.
- [ ] **첫 통합의 호스트 이탈**　서버의 중단 통지를 적용하고 결과 등록 없이 대기실로 복귀합니다. 수신 대기와 직접 소켓을 닫고 참가권과 경로 정보를 폐기합니다. 새 호스트가 필요한 다음 경기에는 새 경기 ID와 세대를 적용합니다. 종료 후 기존 싱글플레이로 진입해 결과·재시작을 확인합니다.
- [ ] **선택 확장인 경기 중 호스트 이전**　[복구 절차](멀티플레이어_권한_구조_비교와_이전_계획.md#경기-도중-호스트가-바뀌는-경우)에 따라 물리·AI·난수·타이머·예약·처리 순번을 별도 체크포인트로 저장합니다. Windows에서 Android로, Android에서 Windows로 복원을 시험합니다. 웹은 후보에서 제외하고 복구가 불완전하면 중단합니다.

**재사용과 이식 · 연결 정리와 퇴장 처리의 적용 범위**

- [ ] [웹 `cleanupSocket()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L2724-L2733)의 타이머 해제와 소켓 정리를 연결별 C++ 객체의 종료 처리로 옮깁니다. 직접 소켓만 닫으면 해당 연결의 작업과 콜백만 취소하고 서버 연결·참가 자격·경기 상태는 유지합니다.
- [ ] [서버 `RemoveConnectionAsync()`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L780-L828)가 참가자와 준비·투표 기록을 정리하는 조건을 퇴장 시험에 사용합니다. 서버가 퇴장을 확정했을 때 호스트의 캐릭터와 흡수 예약을 제거합니다. 직접 연결만 끊은 경우와 서버에서 퇴장한 경우의 방 인원·플레이어 ID·다음 경기 준비 상태를 비교합니다.

**완료 기준**　호스트 창 전환, Android 백그라운드 진입, 강제 연결 종료, 후보 부재, 다음 방 입장을 각각 재현합니다. 이전 호스트의 결과가 새 경기에서 반영되지 않아야 합니다. 경기 중 호스트 이전의 성공 여부는 첫 통합과 따로 기록합니다.

## 구현 후 빌드와 검증 기록

[기본 빌드 환경](../README.md#새-pc에서-github-저장소로-빌드하고-실행하기)과 [Jolt 의존성](../src/JoltTarget.cmake)을 준비한 환경에서 사용합니다. 기본 PhysX 구성과 호스트용 Jolt 구성은 다른 폴더에 둡니다. 아래 명령은 구현 후 사용할 예시입니다.

```powershell
# 기존 Windows x64 Release 구성의 회귀 검사
cmake --build build/vs2022-x64 --config Release
ctest --test-dir build/vs2022-x64 -C Release --output-on-failure

# Jolt 호스트용 별도 구성. 기존 추출 경로와 Jolt 5.7.0 설치 위치를 사용합니다.
$content = (Resolve-Path '.\build\stage6-20261203\release-package\content').Path
$dependencies = (Resolve-Path '.\build\stage7').Path
cmake --preset vs2022-x64 -B build/host-jolt -DJELLYGAME_USE_JOLT=ON -DBUILD_TESTING=ON "-DSTAGE7_DEPENDENCIES=$dependencies" "-DJELLYGAME_STAGE9_CONTENT=$content"
cmake --build build/host-jolt --config Release
ctest --test-dir build/host-jolt -C Release --output-on-failure

# Android ARM64
& .\android\stage7\Build.ps1 -Abis arm64-v8a
```

새 테스트는 [CMakeLists.txt](../CMakeLists.txt)의 `BUILD_TESTING` 아래에 등록합니다. 메시지·상태 테스트는 물리 엔진 없이, 다중 캐릭터와 전체 맵 시험은 Jolt와 콘텐츠를 사용할 수 있는 구성에서 실행합니다. CTest 목록에서 새 시험이 실제로 등록됐는지 확인합니다.

웹·서버 코드를 이식한 시험에는 원본 커밋과 함수명, 같은 입력에 대한 원본 기대값과 C++ 결과를 함께 남깁니다. 호스트 방식에서 의도적으로 바꾼 판정이나 메시지는 차이가 발생한 이유를 기록합니다.

| 완료 구분 | 증거 |
| --- | --- |
| 로컬 호스트 완성 · 1~6단계 | 같은 입력의 재생 로그, 두 캐릭터와 흡수·순위 기대값, 기본 PhysX와 Jolt의 싱글플레이 회귀 결과 |
| 클래식 연동 · 7~9단계 | Windows·Android 호스트별 직접 성공·초기 실패·경기 중 전환 기록과 웹이 함께 완주한 뒤 대기실로 복귀한 기록 |
| 모드·운영 검증 · 10~12단계 | 모드별 판정 대조, 역할별 장시간 계측, 연결 중단과 재진입 결과. 선택 사항인 호스트 이전은 별도 표시 |

각 기록에 앱·웹·서버 빌드, 맵·규칙 버전, 기기·역할, LAN 구성, 참가자별 경로·버전과 전환 사유, 초기 시드와 입력, 경기 ID·세대·틱·이벤트 ID, 기대값·실제값과 미확인 범위를 남깁니다. 빌드, 기기 실행, 플랫폼 간 일치와 Unity 기준 빌드 대비 싱글플레이 일치를 구분합니다.
