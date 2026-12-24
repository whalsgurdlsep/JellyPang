# PhysXWorld.cpp — Windows 기본 PhysX 세계와 캡슐 컨트롤러

[현재 소스](../../../src/PhysXWorld.cpp)

## 월드 생성과 재시작

`PhysicsWorld::Impl`은 프로세스 기반 PhysX Foundation, SDK, 단일 작업자 디스패처, 씬·재질, 메시·액터, 컨트롤러 매니저를 RAII 핸들로 관리합니다. 생성 시 원본 중력·콜라이더·맵·젤리를 읽고, 별도 볼록 플레이어 메시와 원본 배율을 적용한 `PxCapsuleController`를 준비합니다. PhysX는 한 프로세스에서 하나의 Foundation을 사용하므로 `Restart()`는 기존 `Impl`을 해제한 뒤 새로 만듭니다. [생성](../../../src/PhysXWorld.cpp#L100) · [소유 필드](../../../src/PhysXWorld.cpp#L489) · [재시작](../../../src/PhysXWorld.cpp#L542)

## 형상과 이동 처리

`CookConvex()`와 `CookTriangles()`에서 콘텐츠 메시를 읽고 PhysX 형상으로 변환합니다. 정적 콜라이더는 별도 액터에 붙이고 같은 동적 몸체 ID의 형상은 한 액터에 모아 질량과 관성을 적용합니다. 월드 형상은 원본 ID로 조회할 수 있으며 저울 판의 초기 자세도 보관합니다. [형상 조리와 부착](../../../src/PhysXWorld.cpp#L156) · [씬 형상](../../../src/PhysXWorld.cpp#L252)

`MovePlayer()`는 CCT 이동 결과의 아래·위 충돌 플래그를 접지·천장으로 돌려줍니다. 이동 중 `onShapeHit()`가 젤리 후보를 기록하고, 요청 방향의 수평 성분과 방향 조건으로 밀기 임펄스를 액터당 한 번 적용합니다. 호출 후 `StartPending()`은 젤리의 AI와 중력을 끄고 형상을 시뮬레이션 형상에서 트리거로 바꿉니다. 배치·배율·저울 판 위치 변경 때는 CCT의 캐시를 무효화합니다. [콜백과 흡수 시작](../../../src/PhysXWorld.cpp#L343) · [캡슐 이동과 배율](../../../src/PhysXWorld.cpp#L553)

`BodyTransform()`은 액터의 현재 `getGlobalPose()`에 저장한 최초 자세의 역변환을 곱해 렌더링용 월드 변환을 반환합니다. 내보낸 모델 행렬에 적용하면 강체의 위치와 회전이 함께 반영됩니다. [렌더링 변환](../../../src/PhysXWorld.cpp#L707)

## 물리 프레임과 맵

| 단계 | 처리 |
| --- | --- |
| `PreparePhysics()` | 젤리 속도, NavMesh 이동, 초콜릿 가속을 액터에 연결합니다. 동적 지형의 초콜릿 중첩 검사에는 액터에서 조회한 첫 형상을 사용합니다. |
| `Simulate()` | `scene->simulate()`와 `fetchResults(true)`를 통해 한 스텝을 실행한 후 위치·회전·속도를 공용 상태에 복사합니다. |
| `DispatchContacts()` | 플레이어 볼록 메시로 저울과 우유·푸딩을 검사하고, 초콜릿 진입·이탈과 젤리 흡수 지속을 처리합니다. CCT가 저울 판에서 지지될 때만 접촉 오프셋만큼 아래쪽 스윕을 허용합니다. |
| `AdvanceMap()` | 공용 생성 시계를 진행하고 PhysX 경로의 난수로 템플릿을 선택합니다. 우유 부활, 초콜릿 방향, 푸딩 경과 시간도 갱신합니다. |

흡수 완료에서 액터를 물리 씬에서 제거한 뒤 해당 젤리 액터 기록의 `inScene`을 끕니다. 해제할 액터의 핸들은 판 내부 RAII 목록이 관리합니다. 원본 ID에 대한 바닥 단일 형상 레이캐스트, 저울·강체 이동 오프셋과 맵 표현 데이터도 이 구현에서 조회합니다. [고정 스텝과 저울](../../../src/PhysXWorld.cpp#L594) · [접촉 소비](../../../src/PhysXWorld.cpp#L660) · [맵 진행 및 조회](../../../src/PhysXWorld.cpp#L712)
