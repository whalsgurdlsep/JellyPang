# PhysicsWorld.h — 두 물리 백엔드의 공통 호출 계약

[현재 소스](../../../src/PhysicsWorld.h)

## 소유권과 구현 선택

`PhysicsWorld`는 CMake 구성에 따라 Jolt 또는 PhysX 구현을 사용합니다. 자체적으로 `ContentSource`, 이벤트 콜백, 백엔드 `Impl`을 보유하며, 씬 JSON은 호출자 소유인 `const` 참조입니다. 복사는 금지됩니다. `Restart()`는 동일 백엔드에서 내부 월드를 다시 구성하므로 `GetJellies()`의 배열 참조나 내부 액터를 재시작 뒤에 재사용할 수 없습니다. [클래스와 수명](../../../src/PhysicsWorld.h#L14) · [빌드 조건](../../../src/WorldTarget.cmake#L10)

## 공개 동작

| 그룹 | 사용 방식 |
| --- | --- |
| 플레이어 | `MovePlayer()`는 변위와 초 단위 델타를 받아 충돌 이후 위치·접지·천장 상태를 반환합니다. `PlacePlayer()`는 위치를 설정하고, `SetPlayerScale()`는 캡슐에 크기 변화를 반영합니다. |
| 고정 물리 | `PreparePhysics()` → `Simulate()` → `DispatchContacts()` 순서로 실행합니다. 접촉 처리에는 플레이어 회전과 게임 규칙 세션이 필요합니다. |
| 맵 조립 | `AdvanceMap()`은 생성기·우유·초콜릿·푸딩의 시간 상태를 진행합니다. `SetScaleDepth()`는 저울의 판정 깊이를 물리 표현에 반영합니다. |
| 표현·검증 | `BodyTransform()`은 씬의 최초 강체 자세를 현재 자세로 옮기는 월드 변환을 반환합니다. 렌더러가 내보낸 모델 행렬 앞에 곱하며, 등록되지 않은 ID는 단위 행렬을 반환합니다. `BodyOffset()`은 검증에서 루트의 위치 변화를 읽습니다. `GetJellies()`, `RendererHidden()`, `IsSteppingMilk()`, `PuddingTime()`, `RotorTransform()`으로 게임과 렌더링 상태를 읽습니다. `ProbeGround()`는 개별 형상의 교차 위치와 법선을 반환하며 `PlaceJelly()`는 체크포인트에 사용합니다. |

[공개 메서드와 GroundHit](../../../src/PhysicsWorld.h#L10) · [Jolt 구현](JoltWorld.cpp.md) · [PhysX 구현](PhysXWorld.cpp.md) · [프레임 순서](GameSimulation.cpp.md)
