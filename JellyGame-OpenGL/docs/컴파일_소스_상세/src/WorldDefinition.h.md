# WorldDefinition.h — 두 물리 백엔드가 공유하는 월드 정의

[현재 소스](../../../src/WorldDefinition.h)

## 자료형과 연결

`StageThree::MapMachine`은 로드한 생성기 정의와 판에서 진행하는 시계를 묶습니다. 월드가 진행할 수 있도록 `clock`과 생성 위치 `position`을 공개하며, 회전 중심·축·곡선 및 템플릿 번호·가중치는 내부 값으로 소유합니다. 공개 `PickTemplate()`과 `RotorTransform()`은 엔진 액터 형식 없이 선택 결과와 회전 행렬을 돌려줍니다. [생성기 선언](../../../src/WorldDefinition.h#L6)

`ReadFluidFlow()`는 같은 JSON과 난수 엔진을 입력받아 값 타입 `FluidFlow`를 반환합니다. 볼륨의 겹침, 물리 액터에의 힘 적용, 렌더러 ID 연결은 각 백엔드가 보유합니다. [유체 생성 선언](../../../src/WorldDefinition.h#L22) · [정의 변환 구현](WorldDefinition.cpp.md)
