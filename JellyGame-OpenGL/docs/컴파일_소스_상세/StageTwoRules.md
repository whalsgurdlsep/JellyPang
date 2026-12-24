# StageTwoRules.cpp — 게임 규칙과 플레이어·젤리 상태

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`MatchRules.cpp`](src/MatchRules.cpp.md) · [`JellyAbsorption.cpp`](src/JellyAbsorption.cpp.md) · [`PlayerMotor.cpp`](src/PlayerMotor.cpp.md)

[소스](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp) · [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h) · [목차](../컴파일_소스_상세_분석.md)

`StageTwo`의 규칙 계층입니다. `Session`이 색·점수·성장·저울·시간·결과를 소유하고, `PlayerMotor`와 `Jelly`는 이동 및 흡수의 상태 계산을 담당합니다. 월드 좌표와 접촉·캡슐 이동 결과는 `Game`과 `PhysicsWorld`를 통해 들어옵니다.

## 열거형과 데이터 구조

| 이름 | 역할과 필드 |
| --- | --- |
| [`ColorType`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L16) | `Red`, `Green`, `Blue`, `Cyan`, `Magenta`, `Yellow`는 목표이자 색 분류 결과입니다. `White`, `Black`, `Temp`, `None`은 입력 색 종류나 분류되지 않은 상태도 표현합니다. |
| [`Outcome`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L17) | `Playing`은 정상 플레이, `Failing`은 시간 초과 후 실패 연출, `Success`와 `Failure`는 최종 결과입니다. |
| [`MoveMode`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L18) | `Idle`·`Move`·`Jump`로 플레이어 모터의 동작과 표시할 포즈의 기준을 구분합니다. |
| [`ColorRule`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L20) | `minPrimary`와 `primaryDifference`는 단색 채널의 최소값과 다른 채널 대비 차이이고, `minComposite`는 복합색의 두 채널에 필요한 최소값입니다. |
| [`Rules`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L24) | `effects`, `colors`, `goalColors`는 흡수 변화량·분류 임계값·목표 팔레트이고 `scales`는 레벨별 모델 배율입니다. `initialView`·`initialJudged`, `maxImpurity`·`maxDifference`·`darkness`는 초기 색과 분류·표시 색 보정에 사용합니다. `growthCount`·`scorePerJelly`·`targetScore`는 성장·점수 규칙, `spawnScale`·`baseMoveSpeed`·`baseJumpForce`·`jumpBonus`는 모터와 성장 설정입니다. `initialCameraSize`·`baseCameraSize`·`cameraStep`은 카메라 크기 규칙이고 `scaleDepth`·`scaleSpeed`는 저울판 눌림 값입니다. `limitSeconds`·`starSeconds`와 성장·감소·카메라·실패 연출 시간은 장면에서 채웁니다. |
| [`Commands`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L39) | `setTarget`은 판정 색과 현재 레벨을 목표값으로 대입, `reset`은 색·레벨 초기화 입력, `directLevel`은 레벨 직접 지정입니다. |
| [`Goal`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L44) | `color`와 `level`을 묶습니다. 시드 추첨 대신 목표를 지정해 재시작할 때 사용합니다. |
| [`Status`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L49) | `outcome`·`targetType`·`targetLevel`·`level`은 진행과 목표, `score`·`stars`·`absorbedSinceGrowth`·`scoreMission`은 점수·별·성장용 흡수 횟수·점수 도달 상태입니다. `systemColor`는 누적 RGB, `renderedColor`는 표시 RGB, `judgedColor`는 판정이 읽는 RGB입니다. `modelScale`·`cameraSize`·`scaleDepth`·`moveSpeed`·`jumpForce`는 모터·렌더·물리 연동 값이며 `remaining`·`failAnimationTime`은 제한 시간과 실패 연출 진행 시간입니다. |
| [`EventSink`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L59) | 문자열 이벤트명과 `std::size_t` 값을 받는 콜백입니다. 값은 이벤트에 따라 젤리 번호, 레벨, 별, 밀리초 등으로 해석됩니다. |
| [`MoveResult`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L120) | 물리 이동 후 `position`과 바닥·천장 접촉 `grounded`·`ceiling`을 전달합니다. 현재 모터는 위치와 접지를 사용합니다. |
| [`MotionInput`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L125) | 이동 벡터 `axes`와 점프 요청 `jump`를 모터에 전달합니다. |

`Rules`의 헤더 기본값과 정상 런타임에서 읽은 값은 출처가 다릅니다. 5단계에서는 `Game`의 `ReadRules()`가 `play.json`을 사용합니다. [규칙 로드](StageTwoGame.md#씬-파싱과-보조-함수)

## Session과 내부 보간

| 보유 값 | 역할 |
| --- | --- |
| `rules`, `report`, `status` | 장면 규칙 사본, 이벤트 수신자와 현재 세션 상태입니다. |
| `scaleContacts` | 저울을 누르고 있는 콜라이더 ID 집합입니다. 콜라이더별 진입과 이탈을 기록합니다. |
| `scaleDirection`, `directLevel`, `queuedScale` | 자동 성장·감소의 방향, 직접 지정 레벨, 순서대로 적용할 성장·감소 대기열입니다. |
| `queuedCamera`, `colorTween`, `modelTween`, `cameraTween` | 대기 중인 카메라 크기 변경과 색·모델 크기·카메라 크기 보간입니다. |
| `colorStart`, `colorEnd`, `colorCommitPending` | 화면 색 보간의 양 끝과 판정 색을 다음 게임 갱신에서 반영할지를 저장합니다. |
| [`Session::Tween`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L76) | `start`·`end`는 시작·끝 값, `seconds`·`elapsed`는 길이·경과 시간, `active`는 진행 여부입니다. |

| 함수 또는 메서드 | 입력·출력과 역할 |
| --- | --- |
| [`Saturate()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L12) | RGB 정수 벡터의 각 채널을 0–255로 제한하는 내부 함수입니다. |
| [`Tween::Advance()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L18) | 이번 시간만큼 경과를 늘리고 지정 길이를 넘지 않도록 제한합니다. 진행률에 따라 시작과 끝 사이의 선형 보간값을 돌려주며, 끝에 도달하면 `active`를 끕니다. |
| [`Session()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L26) | 규칙·수신자를 소유하고 주어진 시드로 `Restart()`를 호출합니다. |
| [`Restart()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L32) | 시드를 사용해 목표 색 6종과 Lv.4·Lv.5 중 하나를 추첨합니다. 선택적 `Goal`이 있으면 이를 사용합니다. 점수·성장·타이머·색·모델·카메라 값을 초기화하고 저울 접촉, 대기열과 보간을 비운 뒤 `SessionStarted`를 보냅니다. |
| [`Classify()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L61) | RGB에 대해 단색 3종의 조건을 먼저 검사하고, 해당하지 않으면 제외 채널을 기준으로 복합색 3종을 검사합니다. 조건에 맞지 않으면 `None`입니다. |
| [`Emit()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L81) | 수신자가 있을 때에만 이벤트를 전달합니다. |
| [`BeginColor()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L88) | 현재 표시 색에서 목표 색까지 바뀌는 보간을 준비하고, 이전 보간의 판정 색 반영 예약을 지웁니다. |
| [`Absorb()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L96) | 플레이 중 흡수 횟수와 점수를 올리고 `JellyAbsorbed`를 알립니다. 흰색은 시스템·판정 색을 즉시 255로 맞추고 표시 색을 보간합니다. 그 외는 채널별 포화 연산, 색 분류, 팔레트와 어둡기 보정을 거쳐 표시 목표를 정합니다. 성장 기준 횟수에 도달하면 모델·카메라 성장 요청과 점프력 갱신을 처리합니다. |
| [`DrinkMilk()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L125) | Lv.1이거나 플레이 상태가 아니면 `false`입니다. 나머지는 모델 감소와 카메라 크기 감소를 예약하고 `true`를 반환합니다. 실제 우유 볼륨 접촉은 맵·물리 코드에서 알립니다. |
| [`BeginScaleChange()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L136) | 모델 보간이 비어 있을 때 대기열의 방향을 꺼냅니다. 범위를 벗어난 요청은 건너뛰고 유효하면 현재 레벨을 바꾸고 해당 배율까지 보간하며 `GrowthStarted` 또는 `ShrinkStarted`를 발행합니다. |
| [`SetDirectLevel()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L153) | 직접 지정 모델 보간이 완료되면 레벨을 반영합니다. 레벨 차이만큼 이동 속도에 1.2의 거듭제곱을 반영하고 점프력을 갱신한 뒤 `LevelChanged`를 보냅니다. |
| [`ContactScale()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L162) | ID 집합에 추가하거나 제거합니다. 집합이 실제로 바뀔 때마다 `ScaleEnter` 또는 `ScaleExit`를 보냅니다. |
| [`Update()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L170) | 플레이 상태에서만 입력 명령, 색·모델 보간, 저울·성공 판정, 타이머·실패 시작을 순서대로 처리합니다. 아래 프레임 표에 세부 순서를 적었습니다. |
| [`UpdateUnscaled()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L249) | 필요하면 대기 중인 카메라 크기 변경을 시작하고 이번 시간만큼 진행합니다. 실패 연출 중이면 `failEventSeconds`에서 `OnFailAnimationFinished`를 먼저 발행하고 `FailureResult`를 별 0개로 보냅니다. |
| [`GetState()`, `GetRules()`, `IsScaleBlending()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L71) | 상태 및 규칙의 읽기 전용 참조와 모델 보간의 활성 상태를 돌려줍니다. |

### Update의 순서가 결과에 미치는 영향

1. **입력 반영**에서 `reset`은 흡수 횟수·현재 레벨·카메라 기준 크기를 바꾸고 초기 표시 색 보간을 시작합니다. 직접 레벨 명령은 목표 배율로의 모델 보간을 먼저 엽니다.
2. **색·모델 보간**에서 앞선 프레임에 예약된 판정 색을 먼저 반영합니다. 일반 표시 색 보간의 마지막 표본을 그린 프레임에 판정 색을 예약하고, 다음 `Update()`에서 `ColorCommitted`를 보냅니다. 모델 보간이 끝나면 직접 레벨 또는 자동 성장·감소의 속도와 이벤트를 반영하고 다음 요청을 처리합니다.
3. **저울 성공**은 목표 대입 명령을 적용한 후 검사합니다. 접촉이 하나라도 있으면 저울 깊이를 증가시키고, 모두 빠지면 감소시킵니다. 저울이 거의 끝까지 눌렸고 판정 색과 현재 레벨이 목표와 정확히 같으면 즉시 성공합니다. 배포 규칙에서 경과 120초 이하는 별 3개, 이후는 별 2개입니다. 성공 기준은 저울·색·레벨·시간이며 점수 도달 상태는 별도 필드로 집계됩니다.
4. **타이머**는 저울 성공 확인 뒤 처리합니다. `suspendTimer`면 여기서 반환합니다. 남은 시간이 이미 0이면 `Failing`으로 바꾸고 카메라 축소와 실패 연출을 시작합니다. 시간이 양수면 이번 프레임 시간을 빼고 최솟값을 0으로 제한합니다.

## Jelly

[Jelly 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L100) · [구체적인 PhysX 적용](StageTwoPhysics.md)

| 필드 | 역할 |
| --- | --- |
| `type`, `position`, `velocity`, `rotation` | 젤리 색 종류, 위치·속도·회전입니다. 물리와 렌더 코드에서 위치·포즈로 연동합니다. |
| `timer`, `walkTime`, `visualTemplate`, `walking` | 흡수 시간, 보행 클립 진행 시간, 소환 젤리 메시 템플릿 번호, 보행 여부입니다. 템플릿 기본값 −1은 초기에 배치된 젤리를 뜻합니다. |
| `absorbing`, `consumed`, `aiEnabled`, `gravityEnabled`, `trigger`, `stays` | 흡수 시작·완료, AI·중력·트리거 상태와 이번 고정 스텝에서 처리한 접촉 ID입니다. |

| 메서드 | 동작 |
| --- | --- |
| [`Begin()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L270) | 흡수 중이거나 이미 소비됐으면 거절합니다. 최초 호출은 흡수와 트리거를 켜고 AI·중력·보행을 끄며 속도·시간을 초기화합니다. |
| [`FixedUpdate()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L283) | 접촉 ID 기록을 비우고 흡수 중이면 시간을 누적합니다. 목표 위치 방향에 속도를 부여하며, 진행률 제곱으로 초기 속도 2에서 최대 속도까지 변화시킵니다. 목표 방향 벡터가 거의 0이면 정지합니다. |
| [`Stay()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L296) | 흡수 중 처음 처리하는 콜라이더 ID에 대해서만 시간을 더합니다. 설정 시간에 도달하면 `consumed`를 세우고 흡수 중 상태를 끄며 `true`를 반환합니다. 중복 판정 억제 범위는 같은 고정 스텝의 같은 ID입니다. |
| [`IsConsumed()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L114) | 렌더·물리·검증에서 쓰는 흡수 완료 여부를 반환합니다. |

## PlayerMotor

[모터 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L130) · [이동 함수](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L315)

- `position`·`rotation`은 현재 자세이고 `gravity`·`terminal`·`rotateSpeed`는 중력·종단 속도·회전 속도입니다. `verticalSpeed`·`grounded`·`mode`는 프레임을 걸쳐 전달하는 수직 속도·접지·이동 상태입니다.
- `PlayerMotor()`는 시작 자세와 이동 상수를 받습니다. `Update()`는 프레임 시간, 조작, Unity 카메라 회전, 이동 속도·점프력을 받고 물리 이동 콜백으로 요청 변위를 처리합니다. 0 이하 시간은 무시하고, 유효한 수평 입력은 카메라 기준 방향으로 변환해 정규화하며, 회전은 해당 방향으로 보간합니다.
- 이동 중 지상 점프의 상태 전이는 그 프레임의 이동 계산 전에 처리합니다. Idle에서 Move 또는 Jump로 바뀌는 검사는 이동 콜백 이후에 진행하고, 낙하 중 접지를 확인하면 Jump에서 Idle로 돌아갑니다. 접지 유지용 아래 방향 속도, 중력, 종단 속도 제한을 수직 변위에 반영합니다.
- `GetMode()`, `GetPosition()`, `GetRotation()`, `GetVerticalSpeed()`는 상태와 자세·수직 속도를 읽습니다. [조회 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.h#L135)
