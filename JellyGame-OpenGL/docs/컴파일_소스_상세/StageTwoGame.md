# StageTwoGame.cpp — 게임 세션과 프레임 갱신 조정

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`GameSimulation.cpp`](src/GameSimulation.cpp.md) · [`RuntimeSession.cpp`](src/RuntimeSession.cpp.md) · [`GameScenarioChecks.cpp`](src/GameScenarioChecks.cpp.md)

[소스](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp) · [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.h) · [목차](../컴파일_소스_상세_분석.md)

`Game`은 실행 루프가 만든 입력과 씬 데이터를 받아 게임 규칙·물리·모터를 같은 시간축에 연결합니다. 월드 위치와 세션 상태를 화면 코드에서 읽을 수 있게 제공하고, 플레이와 저울 검증 함수도 이 파일에서 정의합니다.

## 자료형과 소유 관계

| 이름 | 필드와 역할 |
| --- | --- |
| [`Input`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.h#L7) | `axes`는 수평·수직 이동 요청, `commands`는 목표 대입·초기화·레벨 조정, `jump`는 점프 입력, `togglePause`는 정지 토글입니다. 기본 생성은 중립 입력을 뜻합니다. |
| [`Game`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.h#L13) | `root`는 에셋 경로, `scene`은 호출자가 보유하는 씬 JSON의 상수 참조, `report`는 이벤트 수신자입니다. `clock`은 프레임 스케줄, `session`은 규칙 상태, `world`는 고유 소유 물리 월드, `motor`는 플레이어 이동 상태입니다. `cameraRotation`은 씬에서 읽은 Unity 회전이며 `cameraOffset`·`cameraPosition`·`cameraVelocity`·`smoothSeconds`로 카메라 위치를 갱신합니다. `inputAxes`는 보간된 축, `paused`는 정지 상태입니다. |

`scene`은 복사해 보유하지 않으므로 `Game`이 사용하는 동안 유지되어야 합니다. `world`는 재시작에서 교체되므로 이전에 `GetPhysics()`로 받은 참조를 재시작을 넘겨 보관할 수 없습니다. [생성·재시작](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L161)

## 씬 파싱과 보조 함수

| 이름 | 입력·출력과 역할 |
| --- | --- |
| [`WorldVector()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L17) | JSON 벡터를 읽고 `UnitySpace::ConvertVector()`로 런타임 좌표로 바꿉니다. |
| [`Color32()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L22) | JSON의 정수 `r`·`g`·`b`를 `glm::ivec3`로 옮깁니다. |
| [`ReadRules()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L27) | `play.json`의 장면 데이터를 `Rules`로 변환합니다. 양수인 레벨 배율 5개와 실패 애니메이션 프레임, 콜백 이름 `OnFailAnimationFinished`를 검사합니다. 색 효과·분류 임계값·목표 팔레트, 초기 표시/판정 색, 점수·흡수 개수, 이동·점프·카메라·저울 및 제한 시간·성장·감소·실패 시간 필드를 읽습니다. |
| [`StepAxis()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L73) | 현재 축과 요청 축의 부호가 다르면 현재 축을 0부터 시작하게 하고, 한 프레임의 최대 변화량을 `3 × delta`로 제한해 요청값으로 이동합니다. |
| [`Require()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L82) | 검증 조건이 거짓이면 전달받은 메시지로 `runtime_error`를 던집니다. |
| [`AddFixtureBox()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L89) | 이름·위치·크기·회전으로 비교용 박스 충돌체 JSON을 조립하고 `colliders` 배열에 넣습니다. `VerifyController()`는 이 함수가 넣은 마지막 충돌체를 구형 밀기 표본으로 바꿉니다. |
| [`VerifyController()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L106) | 원래 씬을 복사한 후 맵 충돌체와 젤리 배열을 교체해 바닥·0.30m 턱·15° 경사·구체를 구성합니다. 고정 간격으로 캡슐을 이동시켜 접지, 턱과 경사 통과, `SpherePushed` 이벤트와 구체 이동량을 검사합니다. |
| [`ColorName()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L154) | `ColorType`의 값에 대응하는 영문 표기 `RED`부터 `NONE`까지를 반환합니다. 저울 검증 오류 메시지에도 사용합니다. |

## Game 메서드

| 메서드 | 하는 일 |
| --- | --- |
| [`Game()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L161) | 씬에 설정된 시간으로 `FrameClock`을 만들고, 규칙을 읽어 `Session`과 시드가 같은 `PhysicsWorld`를 구성합니다. 시작 위치와 회전으로 모터를 만들고 카메라를 시작 위치와 오프셋의 합으로 잡습니다. |
| [`MakeMotor()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L170) | 위치와 씬의 플레이어 회전·중력·종단 속도·회전 속도로 새 `PlayerMotor`를 반환합니다. 회전은 런타임 좌표로 변환합니다. |
| [`Emit()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L176) | `report`가 연결되어 있으면 문자열 이벤트명과 선택적 수치 값을 전달합니다. |
| [`PlacePlayer()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L183) | 캡슐 위치와 모터를 같이 배치하고, 카메라 위치를 재설정하며 추적 속도를 0으로 만듭니다. |
| [`PlaceAtScale()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L191) | 저울 트리거 중심에서 위로 4단위인 위치를 구해 `PlacePlayer()`로 배치합니다. 체크포인트와 검증 시 실제로 저울에 접근할 수 있게 하는 위치 설정입니다. |
| [`Restart()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L197) | 프로세스에서 사용하는 PhysX 기반 객체 수명 때문에 기존 물리 월드를 먼저 해제합니다. 새 월드를 만든 뒤 세션·시계·입력 축·정지 상태를 초기화하고, 플레이어와 카메라를 시작점에 둡니다. |
| [`UpdateCamera()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L209) | 현재 월드 플레이어 위치에 `cameraOffset`을 더한 목적지에 접근하도록 위치와 속도를 함께 갱신합니다. `smoothSeconds`에 따른 감쇠식을 적용하며 주 카메라의 추적 위치를 계산합니다. |
| [`SetPaused()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L221) | 결과가 `Playing`이고 정지 상태가 달라지는 경우에만 값을 바꾸고 `Paused` 또는 `Resumed`를 발행합니다. |
| [`Advance()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L229) | 프레임 시간·입력·타이머 중단 여부를 받아 프레임 단계별로 물리, 이동, 세션과 카메라를 갱신합니다. `suspendTimer`는 `Session::Update()`에 전달됩니다. |
| [`GetSession()`, `GetPhysics()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.h#L22) | 세션과 물리 월드를 참조로 노출합니다. 둘 다 변경 가능한 오버로드와 `const` 오버로드가 있습니다. |
| [`GetPlayer()`, `GetCameraPosition()`, `GetCameraRotation()`, `IsPaused()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.h#L26) | 렌더·입력·검증에 필요한 읽기 전용 모터, 추적 위치, 원본 카메라 회전과 현재 정지 상태를 돌려줍니다. |

## Advance의 호출 순서

| 프레임 단계 | 내부 동작 |
| --- | --- |
| 전처리 | 입력의 정지 토글을 먼저 반영합니다. 정지 중이거나 세션이 `Playing` 이외 상태면 `FrameClock`에 게임 시간 배율 0을 전달합니다. |
| `Input` | 인수로 입력이 이미 전달되어 별도 작업을 하지 않습니다. |
| `FixedUpdate` → `Physics` → `PhysicsEvents` | 각각 `world->PreparePhysics()`·`Simulate()`·`DispatchContacts()`를 호출합니다. 접촉 처리에서 플레이어 회전과 `session`을 전달해 이벤트를 규칙에 반영합니다. |
| `Update` | 플레이 중에만 맵을 진행하고 축 보간과 모터 갱신을 실행합니다. 모터의 콜백이 `world->MovePlayer()`를 호출하며, 상태 전이는 `Idle`·`Move`·`Jump` 이벤트로 보냅니다. 이어 `session.Update()`의 배율과 저울 눌림 깊이를 물리 월드에 반영합니다. |
| `LateUpdate` | 해당 단계의 게임 시간으로 카메라를 갱신합니다. |
| `Ui` | 배율의 영향을 받지 않는 시간으로 카메라 크기 보간과 실패 완료 이벤트를 처리하는 `session.UpdateUnscaled()`를 호출합니다. |

도움말의 카운트다운만 중단하는 경우는 위의 게임 시간 배율을 0으로 만드는 정지 경로와 다릅니다. 맵·물리 갱신은 계속되고 `Session::Update()`의 타이머 부분에 중단 플래그가 전달됩니다. [시간 분리](공용_시간과_좌표.md) · [호출자](StageTwoRender.md) · [세션의 판정 순서](StageTwoRules.md)

## 실행 가능한 검증 함수

- [`VerifyGrownScale()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L275)는 Lv.4·Lv.5를 차례로 직접 성장시켜 캡슐과 모델 배율이 반영된 뒤, 저울 위 높은 위치에서 낙하시킵니다. 목표 값 대입 명령으로 색·레벨을 맞추고 실제 저울 접촉에서 별 3개 결과가 발생하는지 검사합니다.
- [`VerifyPlay()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L315)는 CCT 비교 씬을 먼저 확인하고 실제 게임 씬에서 이동·점프·착지, 젤리 5마리와 500점·Lv.2, 120초 경계 양쪽의 별, 150초와 실패 이벤트, 재시작 후 초기화를 확인합니다. 일부 케이스는 젤리 바로 옆 배치, 저울 체크포인트, 목표 대입을 사용해 접촉과 판정을 확인합니다.
