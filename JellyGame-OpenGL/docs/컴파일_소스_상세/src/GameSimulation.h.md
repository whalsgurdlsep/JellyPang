# GameSimulation.h — 게임 세계의 공개 객체와 소유권

[현재 소스](../../../src/GameSimulation.h)

## 상태 배치

`StageTwo::Game`은 `RuntimeSession`, `unique_ptr<PhysicsWorld>`, `PlayerMotor`, 이벤트 콜백, 카메라와 입력 축을 보유합니다. 씬 JSON은 `const` 참조로 보관하므로 호출자가 게임보다 오래 살려야 합니다. `PhysicsWorld`는 공용 객체 하나를 보유하고 내부 구현을 백엔드에서 관리합니다. [멤버 선언](../../../src/GameSimulation.h#L32) · [물리 구현 경계](PhysicsWorld.h.md)

## 생산자와 소비자

- 공개 생성자는 디스크 루트 또는 `ContentSource`를 받아 매니페스트와 시드를 공용 환경으로 연결합니다. 콘텐츠 공급자는 Android 자산 스트림을 넘길 수도 있습니다.
- `Advance()`, `SetPaused()`, `Restart()`로 프레임과 판의 수명을 제어합니다. `PlacePlayer()`와 `PlaceAtScale()`는 물리 쿼리와 체크포인트 검증에서 쓰입니다.
- `GetSession()`·`GetPhysics()`는 수정 가능한 형태와 `const` 형태를 모두 제공합니다. 모터와 카메라 조회는 렌더 코드에 상태를 노출하고, `GetFixedSteps()`는 계측과 재생 대조가 진행량을 확인하는 수단입니다.

`PhysicsWorld` 객체의 API 참조와 내부 액터 또는 젤리 벡터 참조의 수명을 구분해야 합니다. 재시작 시 백엔드가 내부 상태를 다시 만들기 때문에 이전 내부 참조는 사용할 수 없습니다. [게임 공개 API](../../../src/GameSimulation.h#L9) · [재시작 구현](GameSimulation.cpp.md)
