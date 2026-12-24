# GameScenarioChecks.h — 플레이·저울 검증의 호출 진입점

[현재 소스](../../../src/GameScenarioChecks.h)

## 선언과 호출 위치

`StageTwo::VerifyPlay(root, scene, report)`는 기본 플레이 데이터의 컨트롤러와 흡수·성장·저울·실패를 검증합니다. `VerifyGrownScale(root, scene, report)`는 성장한 두 크기의 캐릭터가 전체 맵에서 저울에 접근하는 물리 판정을 확인합니다. 둘 다 결과를 값으로 반환하지 않으며 정상 완료하거나 실패 원인과 함께 예외를 냅니다. [공개 선언](../../../src/GameScenarioChecks.h#L6)

`root`는 매니페스트가 참조하는 콘텐츠의 부모 경로, `scene`은 이미 읽은 JSON, `report`는 호출자 추적에 보내는 선택적 이벤트 함수입니다. Windows 실행기는 기본 검증 경로와 시각을 포함한 전체 맵 경로에서 각각 연결합니다. [Windows 분기](../../../src/WindowsGameClient.cpp#L703) · [각 시나리오 구현](GameScenarioChecks.cpp.md)
