# StageFourMotion.cpp · 4스테이지 플레이어 천 변형

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`ClothSimulation.cpp`](src/ClothSimulation.cpp.md) · [`PlayerVisualMotion.cpp`](src/PlayerVisualMotion.cpp.md)

`StageFour::Cloth`는 스키닝 포즈의 정점에 메시 로컬 좌표계 오프셋을 더하는 CPU 시뮬레이션입니다. `PlayerVisual::Update()`는 일반 플레이 중 Idle·Walk·Jump 포즈를 샘플링하고 모델 행렬의 선형 부분을 역변환해 월드 중력을 로컬 가속도로 전달합니다. `Cloth::Update()`는 거리 제약과 정점별 이동 한계를 적용한 정점 배열을 반환하고, 호출부에서 결과를 동적 `MeshBuffer`에 올립니다. [PlayerVisual::Update](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L117) · [StageFourMotion.h](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.h#L6)

## `Cloth`와 내부 자료형

| 심볼 | 역할 |
| --- | --- |
| `Cloth` | 초기 메시의 연결 관계와 프레임 간 오프셋 이력을 보관하며, 읽기 전용 스키닝 포즈로부터 변형된 정점 배열을 반환합니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.h#L6) |
| `Point` | 기준 위치를 공유하는 하나 이상의 렌더 정점이 사용하는 시뮬레이션 점입니다. `vertex`는 입력 포즈를 읽을 대표 정점 인덱스이고, `limit`는 허용되는 오프셋 길이입니다. `target`은 현재 포즈의 기준 위치, `offset`과 `previous`는 현재·이전 변위입니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.h#L17) |
| `Edge` | `first`, `second`로 두 시뮬레이션 점을 연결합니다. `stiffness`는 각 반복에서 목표 길이와 현재 길이의 차이를 얼마나 보정할지 정합니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.h#L22) |

| `Cloth` 멤버 | 역할 |
| --- | --- |
| `points`, `edges` | 통합한 위치 단위의 시뮬레이션 점과 늘어남·굽힘 거리 제약을 보유합니다. |
| `groups`, `indices` | `groups`는 렌더 정점 인덱스에서 `Point` 인덱스로의 매핑입니다. `indices`는 원본 삼각형 인덱스를 보관해 변형 후 면 법선을 구하는 데 쓰입니다. |
| `unpinnedIslands` | 고정점이 없는 연결 성분별 `Point` 인덱스입니다. 점들의 상대 변형을 유지하면서 성분 전체가 아래로 밀리는 것을 억제하는 데 사용합니다. |
| `damping` | 직전 오프셋 차에 적용할 감쇠를 `[0, 1]` 범위로 보관합니다. 관성항의 배율은 `1 - damping`입니다. |
| `rebuild`, `remaining` | 스케일 전환 뒤 사용할 재바인딩 프레임 설정값과 현재 남은 수를 보관합니다. |
| `wasScaling`, `wasFailed` | 직전에 관측한 스케일·실패 비활성 상태를 나타냅니다. `wasScaling`은 복귀 프레임을 검출하고, 두 플래그는 `Enabled()`에 반영됩니다. |

[멤버 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.h#L30)

## `Cloth`의 생성과 갱신

| 함수 | 입력, 결과와 호출 시점 |
| --- | --- |
| `Cloth::Cloth()` | 초기 기하 `rest`와 정점별 `maxDistances`를 받아 두 배열의 크기가 같은지 검사합니다. 위치의 각 축을 `100000`배 후 반올림한 키로 같은 위치의 정점을 묶고, 한 점으로 통합한 정점 중 가장 작은 이동 한계를 사용합니다. 삼각형의 고유 변에는 `stretching` 강성을, 공유 변의 맞은편 점 사이에는 `bending` 강성을 부여합니다. 이어 연결 성분을 구해 고정점이 없는 성분을 기록합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L12) |
| `Cloth::Reset()` | `wasScaling`, `wasFailed`, `remaining`을 초기화하고 `ClearMotion()`을 호출합니다. 재시작 시 기존 연결 관계를 유지한 채 시뮬레이션 이력을 비웁니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L119) |
| `Cloth::Update()` | 정점 순서와 인덱스가 초기 메시와 대응하는 포즈, 경과 초, 메시 로컬 가속도 및 스케일·실패 상태를 받습니다. 비활성·재바인딩 단계에는 입력 포즈를 반환하고, 일반 단계에는 오프셋과 재계산한 법선이 반영된 복사본을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L126) |
| `Cloth::Enabled()` | 스케일·실패 플래그가 모두 꺼져 있고 `remaining`이 0인지 조회합니다. [인라인 정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.h#L13) |
| `Cloth::RebuildFrames()` | 현재 남은 재바인딩 프레임 수를 반환합니다. `PlayerVisual`은 카운트가 1보다 크거나 재바인딩을 시작하는 프레임이면 Idle 포즈의 첫 프레임을 고릅니다. [인라인 정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.h#L14) · [호출 위치](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L151) |
| `Cloth::ClearMotion()` | 모든 점의 `offset`, `previous`를 0으로 되돌립니다. `target`은 다음 시뮬레이션 프레임에 입력 포즈에서 다시 샘플링합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L112) |
| `Cloth::AnchorUnpinnedIslands()` | 고정점 없는 성분에서 평균 오프셋을 빼 중심을 스키닝 포즈에 붙입니다. 어느 점이라도 이동 한계를 넘으면 성분 전체에 동일한 축소 비율을 적용해 중심과 상대 변형을 유지합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L85) |
| 생성자의 `root` 람다 | 경로 압축으로 점의 연결 성분 대표를 찾습니다. 생성자는 제약 간선을 따라 성분을 합치고 `limit <= 0`인 점이 들어 있는 성분을 제외합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L57) |

### `Update()`의 상태와 계산 순서

1. `scaling` 또는 `failed`가 켜져 있으면 상태를 기록하고 카운터와 변위를 초기화한 뒤 입력 포즈를 반환합니다. 직전 프레임이 스케일 전환 중이었다면 정상 플래그로 돌아오는 첫 호출에서 `remaining = rebuild`로 설정하고 입력 포즈를 반환합니다. 그다음 호출부터 카운트를 줄이며, 0으로 떨어지는 호출에서 시뮬레이션이 재개됩니다. [상태 전이](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L129)
2. `seconds`를 `0`부터 `1/30`초까지 제한합니다. 각 점의 `target`은 대표 정점의 현재 포즈 위치입니다. 이동 가능한 점은 직전 오프셋 차에 감쇠를 적용한 항과 `acceleration * delta * delta`를 더하는 Verlet 형태로 갱신합니다. [적분](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L148)
3. 거리 제약을 세 번 반복합니다. 목표 길이는 같은 프레임의 두 `target` 사이 거리이며, 실제 길이는 각 점에 `offset`을 더한 뒤 측정합니다. 양쪽이 움직일 수 있으면 보정량을 나누고, 한쪽이 고정이면 움직일 수 있는 점에 적용합니다. 각 반복에서 오프셋 길이 제한과 `AnchorUnpinnedIslands()`를 적용합니다. [제약 풀이](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L157)
4. `groups`를 이용해 입력 정점의 위치에 변위를 더합니다. 삼각형 변의 외적을 통합 점 단위로 합산하여 법선을 재구성하고, 길이가 충분한 결과는 입력 법선과 같은 반구를 향하도록 방향을 맞춥니다. 복사본의 UV와 탄젠트는 초기 입력 포즈의 값을 유지합니다. [정점 출력](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourMotion.cpp#L184)
