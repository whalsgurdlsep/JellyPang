# `StageThreeNavigation.cpp` 상세 분석

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`NavMesh.cpp`](src/NavMesh.cpp.md)

`StageThreeNavigation.cpp`는 Unity가 내보낸 NavMesh 삼각형을 Recast로 재구성하고 Detour로 지점 투영, 경로 검색, 이동 표면 제한을 수행합니다. `PhysicsWorld`는 전체 맵에서 `Navigation`을 만들고, `Agent`는 동일한 월드의 탐색 객체를 참조합니다. [Unity 내보내기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageThreeExporter.cs#L119) · [맵 초기화](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L289) · [Agent 탐색](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L45)

## 공개 타입 `NavPath`

- `corners`는 Detour가 직선 경로로 변환한 좌표 배열입니다. 질의가 실패하면 빈 배열이 반환될 수 있습니다.
- `complete`는 다각형 경로의 마지막 참조가 투영된 목표 다각형과 같은 경우 `true`입니다. 기본값은 `false`이며, 부분 경로도 코너를 포함할 수 있습니다. `Agent`는 코너만 사용하고 `VerifyNavigation`은 코너 유무와 이 플래그를 함께 사용합니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.h#L9) · [반환 구성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L216) · [사용](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L82) · [자동 비교](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L29)

## 내부 도우미

- `Check(success, step)`는 실패 시 단계 이름을 덧붙인 `std::runtime_error`를 던집니다. 메시, 할당, 탐색 객체의 초기화 과정에서 사용됩니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L22)
- `Own<T, Free>(value)`는 `Check`로 널 포인터를 검사하고 Recast 또는 Detour의 해제 함수를 사용자 지정 삭제자로 갖는 `std::unique_ptr`를 반환합니다. 초기화 도중 예외가 발생해도 획득한 객체를 해제합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L29)
- `Value(object, key)`는 필수 JSON 키를 `float`로 읽습니다. 맵의 `height`, `climb`, `slope`, `radius`를 읽을 때 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L36) · [설정 읽기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L80)

## `Navigation::Impl`

`mesh`는 Detour 메시 데이터를 소유하며, `query`는 그 메시를 참조하는 Detour 탐색 객체를 소유합니다. 멤버 선언 순서 덕분에 `query`가 `mesh`보다 먼저 파괴됩니다. `flags`는 Unity 영역 ID 0~31에 대응하는 Detour 비트이며 미등장 영역은 0입니다. `costs`는 같은 영역 ID별 탐색 비용을 저장합니다. [타입](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L42) · [필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L182)

### `Impl(map)`

1. `map.navigation`의 `vertices`, `indices`, `areas`를 읽습니다. 정점과 영역 배열이 비어 있지 않고 영역당 인덱스가 세 개인지 확인합니다. 정점은 공용 `UnitySpace::ConvertVector`로 Z를 반사하고, `ConvertTriangles`로 삼각형의 두 정점을 바꿔 와인딩을 보정한 뒤 인덱스 범위를 확인합니다. [입력 처리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L43) · [좌표 변환](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/UnitySpace.h#L9)
2. 등장한 Unity 영역에 16비트 Detour 플래그를 차례로 하나씩 배정합니다. 영역 ID는 0~31 범위이고 등장한 서로 다른 영역은 최대 16개입니다. Recast에는 0을 비워 두기 위해 `area + 1`을 전달합니다. JSON의 `areaCosts`는 저장 가능한 범위만 복사합니다. [영역 매핑](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L66)
3. 가로 셀 크기 `0.2`, 높이 셀 크기 `0.05`를 사용하고, `height`와 `climb`은 높이 셀 수로 변환합니다. 높이는 올림, 오를 수 있는 높이는 내림 처리합니다. 정점의 경계 상자를 구해 위로 에이전트 높이만큼 확장한 다음 그리드 크기를 계산합니다. 코드의 `walkableSlopeAngle`에 내보낸 경사를 저장하지만, 이 경로에서는 이미 내보낸 영역 배열을 래스터화에 직접 전달합니다. [격자 설정](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L80) · [래스터화](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L96)
4. 높이 필드와 압축 높이 필드를 생성한 뒤 거리 필드, 영역, 윤곽선, 다각형 메시, 상세 높이 메시 순서로 구성합니다. 원래 Unity 메시가 베이크 반경을 이미 반영한다는 소스 주석에 따라 별도의 반경 침식 단계를 수행하지 않습니다. 다각형에는 영역 ID를 다시 `area`로 되돌리고 대응하는 플래그를 지정합니다. [Recast 메시 생성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L96) · [영역 복원](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L119)
5. 다각형과 상세 메시, 맵의 높이·반경·등반 수치, 격자와 경계를 `dtNavMeshCreateParams`에 넣습니다. BV 트리 생성 옵션을 켜고 Detour 데이터를 직렬화합니다. 메시 초기화 성공 시 `DT_TILE_FREE_DATA`로 데이터 소유권을 넘기고, 실패 시 직접 해제한 뒤 예외를 던집니다. 탐색 객체는 최대 노드 수 `8192`로 초기화합니다. [Detour 초기화](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L126)

내보내기에는 활성 `NavMeshLink`와 `NavMeshObstacle` 레코드도 있습니다. 이 생성자가 구성하는 경로망의 연결은 삼각형에서 만든 다각형과 Detour 데이터에 의해 결정되며, 별도로 직렬화된 링크와 장애물 목록은 읽지 않습니다. [Unity의 링크와 장애물 기록](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageThreeExporter.cs#L127) · [현재 재구성 입력](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L47)

### 질의 공통 처리

- `Filter(mask)`는 Unity 영역 마스크의 각 비트를 `flags`의 Detour 비트로 변환해 허용 플래그에 합칩니다. 각 영역 비용이 양수이면 저장된 값을 사용하고, 0 이하이면 `1`을 적용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L157)
- `Nearest(point, radius, filter, result)`는 각 축에 동일한 `radius`를 쓰는 반경 상자에서 `findNearestPoly`를 호출합니다. Detour 오류, 다각형을 못 찾은 경우, 가장 가까운 지점과의 거리가 `radius + 0.001`을 넘은 경우에는 실패를 나타내는 참조 `0`을 반환합니다. 성공 시 `result`에 투영점이 들어갑니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L171)

## `Navigation` 공개 API

- `Navigation(map)`은 `Impl`을 `impl`에 단독 소유해 질의 수명과 자원 수명을 묶습니다. `~Navigation()`은 구현 파일에서 기본 정의되어 `Impl`을 파괴합니다. `Navigation(const Navigation&)`과 `operator=(const Navigation&)`는 헤더에서 삭제되어 복사가 금지됩니다. [생성자와 소멸자](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L188) · [공개 선언과 소유 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.h#L14)
- `Project(point, radius, areaMask)`는 `Filter`와 `Nearest`를 호출해 성공한 투영점만 `std::optional`로 반환합니다. 에이전트의 초기 배치와 배회 목표 후보에 사용됩니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L194) · [에이전트 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeAgent.cpp#L45)
- `FindPath(from, to, areaMask, sampleRadius)`는 양 끝을 NavMesh에 투영한 뒤 `findPath`로 최대 512개의 다각형 통로를 구합니다. 기본 `sampleRadius`는 `3`입니다. 목표 다각형에 이르지 못하면 마지막 다각형에서 목적지와 가장 가까운 점으로 끝점을 수정합니다. 이어 `findStraightPath`로 최대 512개의 코너 좌표를 뽑아 `NavPath`에 담습니다. 양 끝 투영, 통로 또는 직선 경로 계산에 실패하면 빈 결과를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L201) · [기본 인자](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.h#L21)
- `MoveOnSurface(from, to, areaMask)`는 시작점을 반경 `0.7`에서 투영하고 `moveAlongSurface`로 한 번의 이동을 표면에 제한합니다. 지나간 다각형 버퍼의 크기는 16개입니다. 투영이나 이동 질의가 실패하면 `from`을 반환합니다. 이동이 성공하면 마지막 방문 다각형의 Y를 조회하고 높이 조회만 실패한 경우 투영된 시작점의 Y를 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeNavigation.cpp#L235)

## 검증 범위

`VerifyNavigation`은 Unity 내보내기의 순찰 경로 상태와 시작점·끝점 오차를 비교합니다. 중간 코너의 개수는 출력에 포함되며 동일 여부는 단언 조건에 포함되지 않습니다. 이 문서는 재구성과 질의 코드를 정적으로 분석한 결과입니다. [자동 비교](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L29)
