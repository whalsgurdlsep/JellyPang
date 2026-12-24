# `StageTwoPhysics.cpp` 상세 분석

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`PhysXWorld.cpp`](src/PhysXWorld.cpp.md) · [`PhysicsWorld.h`](src/PhysicsWorld.h.md) · [`JoltWorld.cpp`](src/JoltWorld.cpp.md)

`StageTwoPhysics.cpp`는 Unity 내보내기로 PhysX 씬과 플레이어 캡슐을 구성합니다. 월드 콜라이더, 젤리, 저울을 관리하며, 전체 맵에서는 NavMesh AI, 소환기, 우유, 초콜릿, 푸딩도 갱신합니다. `Game`이 시간과 호출 순서를 정하고, 물리 월드에서 감지한 저울·우유·흡수 접촉은 `Session`의 상태 변경으로 이어집니다. 렌더러는 젤리 상태, 움직인 물체의 오프셋, 맵 오브젝트의 표시 및 회전 상태를 조회합니다. [공개 헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.h#L8) · [게임의 호출 순서](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L229) · [렌더링 연결](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L651)

## 공개 결과 타입 `GroundHit`

`position`은 지정 콜라이더에 하향 레이가 맞은 월드 지점, `normal`은 그 지점에서 PhysX가 반환한 월드 법선입니다. `ProbeGround`는 충돌을 찾았을 때만 이 구조체를 반환합니다. [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.h#L9) · [결과 생성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L787)

## 내부 도우미와 데이터 타입

| 이름 | 역할 | 소스 |
| --- | --- | --- |
| `Releaser` | `operator()(T* pointer)`에서 PhysX 객체의 `release()`를 호출하는 `unique_ptr` 삭제자입니다. | [삭제자](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L22) |
| `Handle<T>` | `Releaser`를 사용하는 PhysX 전용 소유 포인터 별칭입니다. | [별칭](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L26) |
| `Own(pointer, source)` | PhysX 객체 생성 결과가 널이면 객체를 식별하는 문자열을 붙여 `std::runtime_error`를 던지고, 성공하면 소유권을 `Handle`로 옮깁니다. | [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L28) |
| `Px(glm::vec3)`, `Px(glm::quat)`, `Glm(PxVec3)` | 이미 같은 좌표계를 쓰는 GLM과 PhysX 사이에서 값 표현을 변환합니다. 쿼터니언은 PhysX 생성 인자 순서 `x, y, z, w`를 사용합니다. | [변환 함수](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L36) |
| `WorldVector(value)` | JSON 벡터를 읽고 `UnitySpace::ConvertVector`로 Unity의 Z축을 반사합니다. | [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L51) · [반사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/UnitySpace.h#L11) |
| `ShapeGeometry` | `geometry`는 PhysX 형상 값, `pose`는 형상의 위치와 회전입니다. 액터에 붙일 때는 액터 기준 자세로, 별도의 접촉 질의 볼륨에서는 월드 자세로 쓰입니다. 기본 `pose`는 항등 변환입니다. | [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L56) |
| `MovingActor` | `actor`는 소유하지 않는 액터 포인터, `initial`은 초기 자세입니다. 동적 물체의 렌더링 오프셋과 저울판의 깊이를 계산하는 데 쓰입니다. | [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L61) |
| `JellyActor` | `actor`와 `shapes`는 젤리 액터와 부착 콜라이더를 가리키고, `speed`와 `duration`은 흡수 이동 최고 속도와 완료 시간입니다. `inScene`은 액터가 씬에 남아 있는지, `agent`는 선택적 AI 상태, `fluids`는 현재 겹친 초콜릿 볼륨의 인덱스입니다. 대응하는 게임 상태는 같은 인덱스의 `Jelly`가 보유합니다. | [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L66) |
| `MilkVolume` | `shape`는 우유 겹침 검사, `contact`는 진입·이탈·소모·재등장 판정에 쓰입니다. | [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L75) |
| `ChocolateVolume` | `shape`는 초콜릿 겹침 검사, `flow`는 흐름·파동·부력 규칙, `y`는 액면 높이, `viscosity`는 진입 시 젤리에 적용할 선형·각 감쇠입니다. | [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L80) |
| `PuddingVolume` | `shape`는 푸딩 겹침 검사, `duration`은 애니메이션 길이, `elapsed`는 경과 초이며 `-1`은 비활성입니다. `touching`은 직전 겹침 상태로 진입 순간을 판별하는 데 쓰입니다. | [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L86) |
| `Machine` | `clock`은 소환 및 회전 시계, `position`은 젤리 소환 위치, `pivot`과 `axis`는 로터 회전 중심과 축, `curve`는 회전 진행률 곡선입니다. `choices`의 젤리 템플릿 인덱스와 `weights`의 가중치는 같은 인덱스끼리 대응합니다. | [타입과 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L92) |
| `Overlaps(volume, geometry, pose)` | 검사할 PhysX 형상·자세와 볼륨의 형상·자세를 `PxGeometryQuery::overlap`에 전달합니다. 저울, 우유, 푸딩, 초콜릿 접촉 경로에서 사용합니다. | [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L100) |

## `PhysicsWorld::Impl`의 소유권과 상태

`Impl`은 PhysX의 충돌 보고 인터페이스 `PxUserControllerHitReport`와 질의 필터 `PxQueryFilterCallback`을 상속합니다. `PhysicsWorld`는 구현을 `std::unique_ptr`인 `impl`에 단독 소유합니다. 월드가 `templates`에 씬 JSON 하위 배열을 가리키는 포인터를 저장하므로 전체 맵의 원본 JSON은 월드가 사용되는 동안 살아 있어야 합니다. `Game`도 이 씬을 참조로 보관해 재시작에 사용합니다. [구현 타입](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L106) · [템플릿 저장](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L289) · [Game 소유 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.h#L36) · [공개 클래스의 구현 필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.h#L39)

| 필드 | 역할 |
| --- | --- |
| `root`, `report`, `spawn`, `center` | 메시 파일의 기준 디렉터리, 선택적 이벤트 콜백, 변환된 플레이어 시작 좌표, 플레이어 기준점에서 캡슐 중심까지의 배율 적용 전 오프셋입니다. |
| `pushPower`, `originalScale`, `playerScale` | 밀기 충격량 계수, 내보낸 초기 배율, 현재 플레이어 배율입니다. 초기 배율과 현재 배율의 비로 플레이어 트리거 메시 크기를 조절합니다. |
| `baseRadius`, `baseHeight`, `stepOffset`, `skinWidth`, `minimumMove` | 캡슐의 기본 반경, 양 끝을 포함한 기본 높이, 단차, 접촉 여유폭, 캡슐 이동의 최소 거리 인자입니다. |
| `scaleDepth`, `onScale`, `supportedByScale` | 저울판 깊이, 직전 저울 트리거 접촉, 이번 캡슐 이동에서 저울판이 지지했는지를 나타냅니다. |
| `allocator`, `errors`, `foundation`, `physics`, `dispatcher`, `scene`, `material` | PhysX 할당·오류 콜백과 기반 객체, SDK, 작업 디스패처, 물리 씬, 공용 재질입니다. 선언 순서에 따라 종속 자원이 기반 객체보다 먼저 해제됩니다. |
| `convexMeshes`, `triangles`, `actors`, `manager` | 쿠킹한 볼록·삼각형 메시와 씬 액터, 캡슐 컨트롤러 관리자를 소유합니다. 컨트롤러 매니저와 액터가 참조하는 메시의 소유권을 분리합니다. |
| `player`, `playerTrigger`, `scaleTrigger` | 매니저가 관리하는 플레이어 캡슐의 포인터, 볼록 메시 배열이 소유하는 플레이어 접촉 메시 포인터, 저울 겹침에 쓰는 형상과 자세입니다. |
| `scaleBodies`, `moving`, `pushables`, `pushed`, `moveDirection` | 저울판 액터와 초기 자세, 동적 물체 ID별 액터, 밀 수 있는 액터별 질량, 이번 캡슐 이동에서 이미 민 액터, 이번 이동 요청의 정규화 방향입니다. |
| `jellyIndices`, `worldShapes` | 접촉한 젤리 액터로 젤리 인덱스를 찾는 맵과 월드 콜라이더 ID로 형상·액터를 찾는 맵입니다. |
| `jellies`, `jellyActors`, `pending` | 젤리의 게임 상태와 물리 연결 정보를 동일 인덱스로 유지하는 두 벡터, 충돌 콜백에서 발견해 흡수 초기화를 보류한 젤리 인덱스입니다. 소비된 젤리도 같은 인덱스에 남습니다. |
| `random`, `navigation`, `templates` | 시드가 적용된 공용 난수 생성기, 전체 맵의 NavMesh, 맵 JSON의 젤리 템플릿 배열을 가리키는 비소유 포인터입니다. |
| `milk`, `chocolate`, `pudding`, `machines` | 내보낸 맵의 각 볼륨과 소환기 상태입니다. |
| `milkRenderers`, `puddingRenderers`, `rotorRenderers` | 렌더러 ID를 우유·푸딩·소환기 벡터의 인덱스에 연결합니다. |

[필드 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L510)

## `PhysicsWorld::Impl`의 초기화와 생성 메서드

- `Impl(root, source, report, seed)`는 PhysX 기반 객체, SDK, 스레드 하나의 CPU 디스패처, 내보낸 중력이 적용된 씬, 정·동 마찰 `0.6`과 반발 `0`인 공용 재질을 만듭니다. 월드 콜라이더를 추가하고 `wholeMap`이면 `LoadMap`을 실행한 뒤 배치된 젤리를 추가합니다. 이후 저울 트리거와 플레이어 겹침용 볼록 메시를 만들고, 플레이어의 초기 변환을 역으로 적용해 트리거 정점을 플레이어 기준 좌표로 둡니다. 마지막으로 `playerCollider`의 반경, 높이, 경사, 단계, 여유폭과 중심을 바탕으로 캡슐을 구성하고 자신을 충돌 보고 콜백으로 등록합니다. 캡슐 생성 실패 시 예외를 던집니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L107)
- `CookConvex(source, transform)`은 `meshFile`에서 에셋 ID가 가리키는 정점을 읽고 전달받은 행렬로 위치를 변환합니다. `eCOMPUTE_CONVEX`로 볼록 형상을 만들며 실패 시 이름과 ID를 담은 예외를 던집니다. 성공하면 `convexMeshes`에 소유권을 저장하고 비소유 포인터를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L162)
- `CookTriangles(source, transform)`는 정점 위치를 변환하고 행렬이 와인딩을 반전시키면 삼각형 인덱스의 순서를 바꿉니다. 정점과 삼각형 배열을 쿠킹한 결과를 `triangles`에 저장하고 포인터를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L184) · [와인딩 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/UnitySpace.h#L46)
- `MakeShape(source, actorOrigin, forceConvex)`는 내보낸 중심과 변환을 읽어 액터 원점을 뺀 자세를 계산합니다. 박스의 반변 길이는 축마다 크기와 절대 스케일을 곱하고 최소 `0.002`로 제한합니다. 구의 반경은 최대 축 스케일을 사용합니다. 캡슐의 반경은 길이 축에 수직인 축들의 최대 스케일을 사용하고 기본 X축에서 내보낸 축으로 회전하며 양 끝 반구를 뺀 절반 길이를 계산합니다. 메시에서는 액터 원점을 뺀 변환을 정점에 굽고 형상 자세는 항등으로 둡니다. `forceConvex` 또는 JSON의 `convex`가 참이면 볼록 메시, 그 외에는 삼각형 메시를 만듭니다. 지원하지 않는 콜라이더 유형은 예외 처리합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L208)
- `Attach(actor, source, origin, forceConvex)`는 `MakeShape` 결과와 기본 재질로 배타적 `PxShape`를 만들고 로컬 자세와 `0.01` 접촉 여유폭을 지정해 액터에 붙입니다. 반환값은 부착된 형상의 비소유 포인터입니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L248)
- `AddWorldShape(source)`는 `bodyId`가 있는 콜라이더들을 같은 동적 액터에 붙입니다. 최초 생성 때 액터에 솔버 반복 수 `6, 1`을 지정하고 `moving`과 `pushables`에 등록한 뒤 씬에 추가합니다. 형상을 붙일 때마다 저장된 질량으로 관성을 갱신합니다. `bodyId`가 비어 있으면 개별 정적 액터로 만들며 `scale` 플래그가 켜진 액터는 `scaleBodies`에 포함합니다. 둘 다 콜라이더 ID를 `worldShapes`에 등록합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L258)
- `LoadMap(source)`는 맵의 내비게이션과 템플릿 참조를 저장하고, 우유·초콜릿·푸딩의 질의 형상과 규칙 상태를 구성합니다. 소환기 피치가 0 이하이면 예외를 던지며 클립 길이를 피치로 나눈 값과 쿨다운으로 `MachineClock`을 만듭니다. 소환 위치, 회전 중심·축, 회전 키, 템플릿 선택지와 가중치를 읽고 렌더러 ID를 각 볼륨이나 기계에 연결합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L289)
- `AddJelly(source, placement, visualTemplate)`는 젤리 색, 내보낸 위치, 시각 템플릿, AI 플래그와 흡수 설정을 읽습니다. 선택적 `placement`가 주어지면 액터는 그 좌표에 놓고, 콜라이더의 로컬 형태는 원본 배치 위치를 기준으로 유지합니다. 질량·관성과 솔버를 설정한 뒤 NavMesh가 있고 `agent.kind`가 비어 있지 않으면 에이전트를 구성하고 바인딩 결과를 `AgentBound` 또는 `AgentOffMesh`로 보고합니다. 액터의 키네마틱 여부는 `hasAi`에서 읽은 `jelly.aiEnabled`로 설정됩니다. `jellyIndices`, `jellies`, `jellyActors`, `actors`에 연결 정보를 등록합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L330)

## `PhysicsWorld::Impl`의 콜백과 상호작용 메서드

- `onShapeHit(hit)`는 아래로 훑는 중 저울판의 위쪽 법선을 맞히면 `supportedByScale`을 켭니다. 젤리 액터의 인덱스를 찾으면 `pending`에 넣습니다. 또한 플레이어가 요청한 전체 이동 방향의 Y가 `-0.3` 이상이고 수평 성분이 있으며 대상이 `pushables`에 속하면 수평 충격량을 적용합니다. `pushed`가 캡슐 이동 한 번당 같은 액터에 대한 중복 충격을 막습니다. 성공 시 `SpherePushed`를 보고합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L363)
- `onControllerHit`와 `onObstacleHit`는 PhysX 충돌 보고 인터페이스에 필요한 빈 오버라이드입니다. 플레이어가 액터의 형상을 맞힌 경우의 처리는 `onShapeHit`에 들어 있습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L384)
- `preFilter`는 트리거 형상을 캡슐 이동에서 제외하고 그 외 형상을 이동을 막는 대상으로 반환합니다. `postFilter`는 추가 분기 없이 `eBLOCK`을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L387)
- `StartPending()`은 캡슐 이동이 끝난 뒤 큐의 각 젤리에 `Jelly::Begin`을 요청합니다. 이미 흡수 중이거나 소비된 젤리는 건너뜁니다. 승인되면 키네마틱과 중력을 끄고 선형·각 속도를 초기화하며 모든 콜라이더를 시뮬레이션 형상에서 트리거로 전환합니다. 캐시를 무효화하고 `AbsorptionStarted`를 보고한 뒤 모두 처리한 큐를 비웁니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L396) · [흡수 상태 전이](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L270)
- `MoveAgent(jelly, entry, index, seconds)`는 AI가 활성화되고 `Agent`가 바인딩된 젤리에만 적용합니다. 자기 자신을 제외하고 AI가 켜져 있으며 `Agent`가 있는 반경 `6` 안의 젤리 위치·반경·우선순위를 수집합니다. `Agent::Advance`의 위치와 회전을 키네마틱 목표로 넘기고, 걷기 시작 시 `walkTime`을 0부터 두고 계속 걸으면 시간을 더합니다. `started`와 `arrived`에 따라 `PatrolDeparted`·`WanderDeparted`와 `PatrolWaiting`·`WanderWaiting`을 보고합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L419)
- `ChocolateContacts(jelly, entry, index)`는 젤리의 콜라이더 중 하나 이상이 겹친 초콜릿 볼륨 인덱스들을 계산합니다. 접촉 없음에서 첫 접촉으로 바뀌면 AI와 걷기·중력을 끄고 키네마틱 해제 후 첫 볼륨의 점도를 선형·각 감쇠에 적용하며 `ChocolateEnter`를 보고합니다. 마지막 볼륨을 벗어나면 감쇠를 `0.05`로 두고 중력을 복구해 `ChocolateExit`를 보고합니다. 이탈 경로는 AI를 복구하지 않습니다. 현재 인덱스는 `entry.fluids`에 남겨 다음 고정 갱신에서 가속도를 적용할 때 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L447)
- `PlayerMapContacts(playerMesh, playerPose, game)`는 보이는 우유와 플레이어 메시의 겹침 및 세션 레벨 `> 1`을 `MilkContact::Touch`에 전달합니다. 소모 결과에서 `Session::DrinkMilk()`를 호출하고 `MilkHidden`을 보고합니다. 일반 진입·이탈은 `MilkStepEnter`·`MilkStepExit`로 전달합니다. 푸딩은 이전에 안 닿았다가 겹치기 시작한 순간에 `elapsed`를 0으로 두고 `PuddingWiggle`을 보고하며, 끝에 현재 접촉을 저장합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L482) · [우유의 세션 규칙](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L125)

## `PhysicsWorld` 공개 메서드

### 수명과 플레이어

- `PhysicsWorld(root, scene, report, seed)`는 `Impl`을 생성해 소유합니다. 헤더에서 `report` 기본값은 빈 콜백, `seed`는 `0`입니다. `~PhysicsWorld()`는 구현 파일에서 기본 정의되며 `Impl`과 물리 자원을 정리합니다. 복사 생성자 `PhysicsWorld(const PhysicsWorld&)`와 `operator=(const PhysicsWorld&)`는 삭제되어 있습니다. [헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.h#L13) · [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L550)
- `PlayerPosition()`은 캡슐 중심에서 `center * playerScale`을 빼 플레이어 기준 위치를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L557)
- `PlacePlayer(position)`는 기준 위치에 같은 중심 오프셋을 더해 캡슐을 옮깁니다. 캡슐 캐시를 무효화하고 저울 지지 상태를 해제합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L563)
- `SetPlayerScale(scale)`은 배율이 달라지면 현재 기준 위치를 기억하고 캡슐 반경, 양 끝 반구를 제외한 높이, 접촉 여유폭, 단차에 새 배율을 적용합니다. 마지막 `PlacePlayer`가 변한 중심 오프셋을 보정해 기준 위치를 보존합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L571)
- `MovePlayer(delta, seconds)`는 이번 이동의 중복 충격 기록과 저울 지지 플래그를 초기화하고, 방향을 저장한 뒤 PhysX의 캡슐 이동을 호출합니다. 충돌 보고를 받은 다음에 `StartPending`으로 흡수를 시작합니다. 아래 충돌 플래그가 없으면 저울 지지를 해제하고, 최종 기준 위치·접지·천장 충돌을 `MoveResult`로 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L585)
- `SetScaleDepth(depth)`는 변경이 있을 때 각 저울판의 초기 자세에서 Y를 깊이만큼 내려 새 자세를 반영하고 캡슐 캐시를 무효화합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L650)

### 고정 스텝과 맵 갱신

- `PreparePhysics(seconds)`는 씬에 남은 젤리의 현재 위치를 가져와 `Jelly::FixedUpdate`를 실행합니다. 이 함수가 계산한 흡수 속도는 PhysX 액터에 적용하고, 이어 AI 이동 목표를 갱신한 뒤 현재 초콜릿 접촉마다 질량과 독립적인 가속도를 적용합니다. `moving`의 동적 물체는 첫 번째 콜라이더로 현재 볼륨 겹침을 검사해 해당 가속도를 적용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L598) · [젤리의 고정 갱신](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L283)
- `Simulate(seconds)`는 씬을 실행하고 `fetchResults(true)`로 결과를 기다립니다. 씬에 남은 젤리의 위치·회전을 게임 상태에 복사하며 흡수 중이 아닌 젤리는 PhysX의 선형 속도도 복사합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L633)
- `DispatchContacts(seconds, playerRotation, game)`는 원래 배율 대비 현재 배율로 플레이어 볼록 메시를 조정하고 현재 위치·회전의 자세를 만듭니다. 저울과 직접 겹치지 않아도 저울판이 캡슐을 지지하면 캡슐 접촉 여유폭만큼 하향 스윕합니다. 저울 접촉 상태가 바뀐 경우에만 `Session::ContactScale(1, onScale)`을 호출합니다. 그 뒤 플레이어의 우유·푸딩, 젤리의 초콜릿 접촉을 갱신합니다. 흡수 중인 젤리의 콜라이더가 플레이어 메시와 겹치면 `Jelly::Stay`에 콜라이더 식별값과 시간을 전달합니다. 완료 시 `Session::Absorb`로 점수·성장 경로를 실행하고 액터를 씬에서 빼 `inScene`을 내립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L664) · [젤리의 흡수 완료 규칙](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L296)
- `AdvanceMap(seconds)`는 일반 `Update`의 시간으로 소환기, 우유, 초콜릿, 푸딩 순서로 진행합니다. 시계가 반환한 횟수만큼 가중치를 뽑고 `AddJelly`로 생성하며 `MachineSpawn`과 `MachineSpawnMs`를 보고합니다. 우유가 재등장하는 호출에서는 `MilkRespawned`를 보고합니다. 초콜릿은 흐름 방향과 파동 시간을 갱신하고, 푸딩은 재생 중 경과 시간이 길이를 넘으면 `-1`로 비활성화합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L716)

### 상태 조회와 검증용 배치

- `BodyOffset(id)`는 `moving`에 등록된 동적 액터의 현재 위치와 초기 위치 차이를 반환하며, 미등록 ID에는 영벡터를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L704)
- `GetJellies()`는 젤리 게임 상태 벡터의 상수 참조를 반환합니다. 렌더러와 검증 코드는 이 API에서 상태를 읽습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L711)
- `RendererHidden(id)`는 우유에 연결된 렌더러가 재등장 대기 중일 때 `true`이고, 등록되지 않은 ID는 `false`입니다. `IsSteppingMilk()`는 하나 이상의 우유 볼륨이 밟기 상태인지 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L749)
- `PuddingTime(id)`는 ID가 푸딩에 연결되고 애니메이션이 활성일 때 현재 경과 시간을 반환합니다. 그 외에는 `std::nullopt`입니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L762)
- `RotorTransform(id)`는 연결된 소환기의 `MachineClock::Progress`를 `CurveValue`에 넣어 회전량을 계산합니다. 진행률 값에 `2π`를 곱해 로터의 축을 기준으로 피벗 주위의 회전 행렬을 만들며, 등록되지 않은 ID는 단위행렬을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L774)
- `ProbeGround(id, origin, distance)`는 `worldShapes`에서 특정 콜라이더를 찾고 현재 자세의 형상에 하향 레이캐스트를 합니다. ID가 없거나 충돌을 찾지 못하면 `std::nullopt`, 성공하면 `GroundHit`를 반환합니다. 전체 맵 검증은 이 결과를 Unity에서 내보낸 바닥 표본과 맞춰 봅니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L787) · [바닥 검증](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L107)
- `PlaceJelly(index, position)`는 액터의 기존 회전을 두고 위치만 바꾸며, 대응하는 게임 상태에도 같은 위치를 씁니다. 에이전트가 있고 AI가 켜져 있으면 새 좌표로 다시 바인딩하고 플레이어 캡슐 캐시를 무효화합니다. 인덱스 범위는 `at`으로 검사합니다. 전체 맵 검증에서 초콜릿 진입·이탈 조건을 만들 때 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoPhysics.cpp#L802) · [초콜릿 검증](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L186)

## 실제 호출 순서와 검증 범위

`FrameClock`은 고정 스텝마다 `FixedUpdate → Physics → PhysicsEvents`를 보내고 이후 프레임의 `Update`를 보냅니다. 이에 따라 `Game::Advance`는 `PreparePhysics → Simulate → DispatchContacts`를 고정 스텝에서 실행합니다. 진행 중인 게임의 `Update`에서는 `AdvanceMap`을 호출한 뒤 `PlayerMotor`가 `MovePlayer`를 호출하고, 세션 갱신 후 `SetPlayerScale`과 `SetScaleDepth`를 반영합니다. 캡슐 접촉에서 시작한 흡수는 후속 고정 스텝에서 물리 이동과 소비 판정을 거칩니다. `Game::Restart`는 기존 물리 월드를 먼저 해제한 뒤 같은 씬 데이터와 새 시드로 월드를 만들어 접촉·소환·젤리 상태를 초기화합니다. [프레임 순서](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/FrameClock.h#L25) · [Game의 갱신](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L229) · [재시작](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L197)

이 문서는 현재 C++ 코드와 검증 조건을 정적으로 분석한 결과입니다. `VerifyMap`의 바닥 표본은 Unity 내보내기와 수치로 대조하고, 소환기·우유·초콜릿·푸딩·AI 흡수는 C++ 월드의 제어된 입력과 결과로 검사합니다. 원본 실행 파일의 플레이 화면과 오디오는 이번 문서 분석 범위 밖입니다. [전체 맵 검증](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L86)
