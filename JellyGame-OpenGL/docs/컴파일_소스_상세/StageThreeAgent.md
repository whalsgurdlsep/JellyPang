# `StageThreeAgent.cpp` 상세 분석

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`JellyAgent.cpp`](src/JellyAgent.cpp.md)

`StageThreeAgent.cpp`는 젤리 한 개의 NavMesh 투영, 순찰·배회 목표 선택, 회피와 가감속, 이동과 회전을 계산합니다. `PhysicsWorld`가 `Agent`를 만들고, 물리 프레임에 그 결과를 키네마틱 액터의 목표 변환으로 전달합니다. [헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.h#L6) · [젤리 생성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L330) · [물리 연동](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L419)

## 입력과 출력 타입

- `AgentNeighbor`는 가까운 젤리의 현재 월드 위치 `position`, 회피 반경 `radius`, 회피 우선순위 `priority`를 담습니다. 물리 월드는 현재 젤리와 제곱 거리가 `36` 미만이고 AI가 활성화된 다른 젤리 중 `Agent`를 가진 대상을 이 목록에 넣습니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.h#L7) · [목록 구성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L419)
- `AgentMotion`의 `position`은 NavMesh 위치에 `baseOffset`을 더한 월드 위치이고, `rotation`은 초기 헤딩에 대한 월드 Y축 회전 변화량입니다. `walking`은 이번 호출에서 실제로 이동했는지, `started`는 코너가 두 개 이상인 경로를 새로 받았는지, `arrived`는 비어 있지 않은 경로의 코너를 모두 소비했는지 나타냅니다. 월드는 이동에 따라 젤리의 걷기 시간을 갱신하고 시작과 종료 이벤트를 보고합니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.h#L13) · [반환](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L136) · [이벤트](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L433)

## 내부 도우미

- `Heading(direction)`은 월드의 `-Z`를 정면으로 삼아 `atan2(-X, -Z)`로 라디안 단위 Y축 헤딩을 계산합니다. 생성 시 초기 방향과 이동 후 회전 목표를 계산할 때 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L12) · [좌표 기준](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/UnitySpace.h#L9)
- `RandomInsideSphere(random)`는 각 축을 `[-1, 1]`에서 뽑은 뒤 제곱 길이가 `1`을 넘는 벡터를 버립니다. 반환값은 배회 반경을 곱하기 전의 단위구 내부 오프셋입니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L17) · [사용](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L64)

## `Agent` 상태

| 필드 | 역할 |
| --- | --- |
| `initialRotation`, `initialHeading`, `heading` | 내보낸 초기 회전과 그 정면을 기준으로 얻은 초기 헤딩, 현재 누적 헤딩입니다. 반환 회전은 현재 헤딩과 초기 헤딩의 차이입니다. |
| `position`, `initial`, `velocity` | 현재 NavMesh 좌표, 마지막 바인딩에서 얻은 배회 기준 좌표, 가속 제한을 반영하는 이동 속도입니다. |
| `speed`, `acceleration`, `angularSpeed` | 목표 이동 속도, 초당 속도 변화 한도, 도 단위 초당 회전 한도입니다. |
| `radius`, `height`, `baseOffset`, `stop` | 이웃 회피 반경, 바인딩 반경과 이웃 높이 검사에 쓰는 높이, NavMesh와 액터 위치 사이의 Y 오프셋, 마지막 코너 도착 거리에 쓰는 정지 설정입니다. |
| `wait`, `wanderRadius`, `minWait`, `maxWait`, `waitRemaining` | 순찰 대기 시간, 배회 목표 후보의 반경, 배회 대기 시간 난수 범위, 현재 남은 대기 시간입니다. |
| `priority`, `areaMask` | 회피 여부를 결정할 우선순위 숫자와 NavMesh 허용 영역 비트 마스크입니다. |
| `avoidance`, `rotate`, `anchored` | 이웃 회피 활성화, 실제 이동 방향을 향한 회전 활성화, 배회 중심을 바인딩 위치에 고정할지 지정하는 설정입니다. |
| `bound`, `waiting` | 바인딩 성공과 대기 구간 여부입니다. |
| `waypoints`, `path`, `cursor`, `corner` | 내보낸 순찰점, 현재 경로 코너, 순찰점의 왕복 인덱스, 현재 접근 중인 경로 코너의 인덱스입니다. |

[필드 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.h#L30)

## `Agent` 메서드

- `Agent(source, initialRotation, random)`은 JSON에서 필수 이동·회피·대기 설정을 읽고 `waypoints`를 Unity 좌표계에서 변환합니다. 순찰점이 없는 경우에는 JSON 값을 읽은 뒤 `priority`를 `0`~`99`의 균등 정수 난수로 다시 정합니다. 초기 회전으로 `-Z` 정면을 회전시켜 `heading`과 `initialHeading`을 초기화합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L28)
- `Bind(navigation, position)`은 받은 월드 좌표에서 `baseOffset`을 뺀 점을 반경 `max(1, height + radius)`와 `areaMask`로 투영합니다. 성공하면 `position`과 `initial`을 투영점으로 설정하고 속도를 0으로 만듭니다. 성공 여부와 관계없이 `path`를 비우고 `waiting`을 해제합니다. `cursor`와 `heading`은 이 함수에서 재설정하지 않습니다. 반환값은 `bound`입니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L45)
- `IsBound()`는 `bound`, `Radius()`는 `radius`, `Priority()`는 `priority`를 반환합니다. `IsPatrol()`은 `waypoints`가 비어 있지 않은지 확인합니다. 물리 월드는 이 값들을 갱신 가능 여부, 이웃 정보, 이벤트 이름 선택에 사용합니다. [인라인 API](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.h#L25) · [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L419)
- `ChoosePath(navigation, random)`는 순찰이면 `PatrolCursor::Next`를 호출해 다음 순찰점으로 가는 경로를 찾습니다. 배회이면 `anchored`에 따라 `initial` 또는 `position`을 중심으로 고르고 Y 오프셋을 더합니다. 단위구 안의 임의 벡터에 `wanderRadius`를 곱한 후보를 반경 `1` 안에서 투영하며, 최대 30번 시도 중 처음 투영된 점에 대해 `FindPath` 결과를 즉시 반환합니다. 모든 후보가 투영에 실패하면 빈 `NavPath`를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L59) · [순찰 인덱스](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeRules.cpp#L8)

### `Advance(navigation, seconds, neighbors, random)`

1. 대기 중이면 `waitRemaining`에서 시간을 빼고 0 이하가 되면 같은 호출에서 대기를 해제합니다. 이동 가능하고 `path`가 비어 있으면 `ChoosePath`를 호출해 `corners`만 가져옵니다. `NavPath::complete`를 조건에 사용하지 않아 부분 경로도 코너가 있으면 따라갈 수 있습니다. 코너가 둘 이상일 때 투영 시작점을 건너뛰고 인덱스 `1`부터 접근하며 `started`를 켭니다. [대기와 탐색](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L74)
2. 중간 코너는 `0.22`, 마지막 코너는 `max(0.12, stop)` 이내에 있으면 통과합니다. 코너를 모두 처리했으면 비어 있지 않은 경로에 대해 `arrived`를 켜고, 순찰의 고정 시간 또는 배회의 균등 난수 시간만큼 대기하도록 설정합니다. 속도를 0으로 하고 `path`를 비웁니다. 경로를 얻지 못한 호출에서도 대기에 들어갑니다. [코너 진행과 도착](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L87)
3. 남은 코너가 있으면 코너 방향에 `speed`를 곱해 조향 목표를 만듭니다. `avoidance`가 켜진 경우, 높이 차이가 `height` 이하이고 상대의 `priority` 숫자가 자신의 숫자 이하인 이웃을 대상으로 합니다. 수평 거리가 `0.01`보다 크고 두 반경 합의 `1.5`배보다 작으면 가까울수록 큰 수평 반발 벡터를 더합니다. 우선순위 숫자가 작은 쪽은 큰 쪽을 대상으로 회피 벡터를 추가하지 않습니다. [조향과 회피](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L100)
4. 조향 목표와 현재 속도의 차이를 `acceleration * seconds`만큼 접근시킵니다. 이동 거리는 코너까지 남은 거리와 `속력 × 시간` 중 작은 값입니다. 양수 거리일 때만 `MoveOnSurface`로 표면에 제한된 새 좌표를 구합니다. 실제 이동량의 제곱 길이가 `1e-8`보다 크면 `walking`을 켭니다. [가속과 표면 이동](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L117)
5. 걸었고 `rotate`가 켜져 있으면 `std::remainder`로 최단 회전 차이를 구하고, 해당 프레임의 최대 회전량 만큼 현재 헤딩에 반영합니다. `AgentMotion`의 좌표와 상대 회전, 세 상태 플래그를 반환합니다. [회전과 출력](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L128)

`Advance`는 내부에서 바인딩을 재검사하지 않습니다. 물리 월드는 `jelly.aiEnabled`, `entry.agent`, `IsBound()`를 모두 확인한 후 호출합니다. `StartPending` 또는 `ChocolateContacts`가 AI 제어를 끄면 이후 물리 프레임은 이 이동 경로를 거치지 않습니다. [실행 조건](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L419) · [흡수 전환](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L396) · [초콜릿 전환](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L447)

## 검증 범위

`VerifyNavigation`은 같은 순찰 경로에서 이웃의 유무에 따른 두 에이전트의 조향 차이를 비교하고, `VerifyMap`은 전체 맵에서 순찰·배회 이벤트와 흡수 전환을 검사합니다. 이 문서는 현재 코드와 검증 조건을 정적으로 분석한 결과입니다. [조향 비교](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L49) · [전체 맵의 AI 전환 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L205)
