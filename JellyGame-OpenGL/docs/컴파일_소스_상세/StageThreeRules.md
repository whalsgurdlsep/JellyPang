# `StageThreeRules.cpp` 상세 분석

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`MapEnvironmentRules.cpp`](src/MapEnvironmentRules.cpp.md) · [`WorldDefinition.cpp`](src/WorldDefinition.cpp.md)

`StageThreeRules.cpp`는 젤리의 순찰 인덱스, 소환기의 재생 주기와 가중치, 우유 접촉 상태, 초콜릿 흐름을 계산합니다. `Agent`가 순찰 인덱스를 사용하고, `PhysicsWorld`가 맵 JSON에서 나머지 규칙 객체를 생성해 프레임마다 갱신합니다. [헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L9) · [맵 구성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L289) · [순찰 경로 선택](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L59)

## 순찰과 회전 곡선

### `PatrolCursor`

`index`는 다음에 반환할 웨이포인트 인덱스이며 기본값은 `0`입니다. `forward`는 다음 인덱스를 계산할 진행 방향으로 처음에는 증가 방향입니다. `Agent`는 웨이포인트 목록에 대응하는 커서를 보유합니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L10) · [에이전트 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.h#L40)

- `Next(count)`는 `count <= 1`이면 커서 상태를 갱신하지 않고 `0`을 반환합니다. 점이 여럿이면 현재 인덱스를 반환하기 전에 양 끝에서 진행 방향을 정하고 다음 인덱스로 한 칸 움직입니다. 점이 네 개이면 반환 순서는 `0 → 1 → 2 → 3 → 2 → 1 → 0`입니다. 호출부는 `IsPatrol()`로 웨이포인트가 있는 경우에만 배열을 인덱싱하며 동일한 목록에 커서를 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L8) · [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L59)

### `CurveKey`

`time`과 `value`는 키의 시간과 출력값입니다. `inTangent`와 `outTangent`는 각각 키로 들어오는 구간과 키에서 나가는 구간의 접선 기울기입니다. 맵 로딩 시 소환기 `rotationKeys` 배열을 이 타입으로 옮깁니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L18) · [키 읽기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L319)

- `CurveValue(keys, time)`는 시간 오름차순인 키 배열에서 `std::upper_bound`로 오른쪽 키를 찾습니다. 키가 비어 있으면 시간을 `[0, 1]`로 제한해 반환하고, 키 범위 밖에서는 가장 가까운 끝 키의 값을 반환합니다. 두 키 사이에서는 구간을 `[0, 1]`로 정규화하고 왼쪽 키의 `outTangent`와 오른쪽 키의 `inTangent`에 구간 길이를 곱해 3차 에르미트 보간을 수행합니다. `RotorTransform`은 반환값에 한 바퀴의 각도를 곱합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L27) · [회전 행렬 적용](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L774)
- `WeightedIndex(weights, chance)`는 양수 가중치의 합에 정규화된 난수를 곱한 뒤 양수 항목을 순서대로 차감해 해당 구간의 원래 인덱스를 반환합니다. 합이 0 이하이면 `std::invalid_argument`를 던집니다. `chance`는 `0`과 `1`보다 작은 가장 가까운 표현값 사이로 제한하고, 누적 차감으로 구간을 고르지 못하면 마지막 양수 항목을 반환합니다. `AdvanceMap`은 이 인덱스로 `Machine::choices`에 저장된 템플릿 인덱스를 찾습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L48) · [소환 처리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L716)

## `MachineClock`

`duration`은 피치를 반영한 클립 길이, `period`는 소환 사이의 간격, `next`는 다음 소환 시각, `elapsed`는 지금까지 받은 시간의 합입니다. 시각과 간격의 단위는 초입니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L25) · [피치 반영](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L308)

- `MachineClock(clipSeconds, cooldown)`은 첫 소환 시각과 애니메이션 길이를 `clipSeconds`로, 다음 소환 간격을 `max(clipSeconds, cooldown)`으로 설정합니다. 클립 길이가 음수이거나 계산한 주기가 0 이하이면 예외를 던집니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L71)
- `Advance(seconds)`는 시간을 누적하고 `next <= elapsed + 1e-8`인 동안 소환 횟수를 세며 `next`를 주기만큼 전진시킵니다. 한 프레임이 여러 소환 시각을 지나면 그 횟수를 모두 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L79)
- `Progress()`는 다음 소환까지 남은 시각과 클립 길이로 현재 회전의 진행률을 구합니다. 회전 구간이 시작되기 전에는 `0`이며, 계산값은 `[0, 1]`로 제한됩니다. 클립 길이가 0이면 `0`을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L90)
- `Time()`은 누적 시간 `elapsed`를 반환하는 인라인 조회 함수입니다. 물리 월드의 `MachineSpawnMs` 이벤트는 이 값을 밀리초로 바꿔 반올림하므로 프레임이 소환을 처리한 시각을 기록합니다. [선언과 구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L30) · [이벤트 기록](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L725)

## `MilkEvent`와 `MilkContact`

`MilkEvent`의 `None`은 유효한 겹침 상태 유지, `Entered`는 축소할 수 없는 상태에서 진입, `Exited`는 접촉 해제, `Consumed`는 축소할 수 있는 상태에서의 소모를 뜻합니다. `MilkContact`의 `respawnSeconds`는 소모 시 부여할 숨김 시간, `remaining`은 남은 숨김 시간이며 초기값은 `0`입니다. `stepping`은 직전 `Touch` 처리에서 기록한 유효한 겹침 상태입니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L36)

- `MilkContact(respawnSeconds)`는 인라인 생성자로 재등장 시간을 저장합니다. `IsVisible()`은 `remaining <= 0`인지 확인하고, `IsStepping()`은 기록된 `stepping`을 반환합니다. 두 값은 소모한 호출 직후 잠시 다를 수 있습니다. [인라인 API](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L38)
- `Advance(seconds)`는 숨김 시간이 남아 있을 때만 시간을 차감합니다. 이 호출에서 타이머가 0 이하로 넘어가면 `true`를 반환하고 이후 호출은 `false`를 반환합니다. 물리 월드는 `true`일 때 `MilkRespawned`를 보고합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L99) · [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L731)
- `Touch(overlaps, canShrink)`는 우유가 보일 때만 겹침을 유효하게 취급합니다. 유효한 겹침과 `stepping`이 같으면 `None`을 반환합니다. 상태가 바뀌면 `stepping`을 갱신하고, 이탈 시 `Exited`를 반환합니다. 새로운 진입에서 `canShrink`가 거짓이면 `Entered`, 참이면 숨김 시간을 설정하고 `Consumed`를 반환합니다. 소모 시 `stepping`은 이번 진입 값인 `true`를 유지하고 이후 숨겨진 상태의 `Touch`에서 해제됩니다. 접촉 중 레벨만 올라가도 같은 겹침 상태가 계속되면 소모 분기로 들어가지 않습니다. 호출부는 레벨이 1보다 클 때 `canShrink`를 전달하고 `Consumed`에서 `Session::DrinkMilk`를 호출합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L108) · [세션 연동](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L482)

## `FluidFlow`

`interval`은 방향 변경 주기, `remaining`은 방향을 바꾸기까지 남은 시간, `time`은 파동 계산용 누적 시간입니다. `flowForce`는 수평 가속도의 크기, `buoyancy`는 액면 아래의 부력 항, `waveSpeed`는 사인 함수의 위상 변화율, `waveForce`는 파동의 가속도 진폭입니다. `direction`은 월드 XZ 평면의 방향이며 기본값은 `(1, 0)`입니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.h#L51)

- `FluidFlow(interval, flowForce, buoyancy, waveSpeed, waveForce, random)`는 값들을 저장하고 `remaining`을 주기로 초기화합니다. 0 이하의 주기는 예외 처리하고 `ChangeDirection`으로 초기 방향을 뽑습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L125)
- `ChangeDirection(random)`은 두 성분을 각각 `[-1, 1]` 구간에서 뽑습니다. 벡터의 제곱 길이가 `1e-10`을 넘으면 정규화해 새 방향으로 사용하고, 매우 짧으면 이전 방향을 유지합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L134)
- `Advance(seconds, random)`는 파동 시간을 누적하고 남은 시간을 차감합니다. 지나간 방향 변경 시각마다 난수를 다시 뽑고 `interval`을 더하므로 큰 프레임에서 여러 변경을 처리할 수 있습니다. 물리 월드는 맵의 게임 `Update`에서 이 함수를 호출합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L143) · [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L736)
- `Acceleration(bodyY, surfaceY)`는 XZ에 `direction * flowForce`, Y에 `sin(time * waveSpeed) * waveForce`를 배치합니다. `bodyY < surfaceY`일 때만 Y에 `buoyancy`를 더합니다. 월드의 겹침 조건과 실제 PhysX 힘 적용은 `PreparePhysics`에서 결정합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L153) · [힘 적용](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L598)

## 검증 범위

`StageThreeRules` CTest 대상은 순찰 반전과 단일 점, 소환 시각과 다중 주기, 0 가중치 제외, 에르미트 곡선의 표본값, 우유 상태 전이, 부력과 흐름 방향 변경을 검사하도록 구성되어 있습니다. 이 문서는 현재 코드와 테스트 조건을 정적으로 분석한 결과입니다. [테스트](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tests/StageThreeRulesTest.cpp#L18) · [CTest 등록](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/CMakeLists.txt#L39)
