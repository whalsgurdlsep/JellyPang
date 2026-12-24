# WorldDefinition.cpp — 공용 생성기 로드와 초콜릿 가속 설정

[현재 소스](../../../src/WorldDefinition.cpp)

## 생성기 구성

`MachineDuration()`은 재생 클립 길이를 피치로 나눠 생성기가 사용하는 실제 길이를 얻습니다. 피치가 양수가 아니면 생성기 ID와 함께 오류가 발생합니다. `MapMachine` 생성자는 그 길이 및 쿨다운으로 시계를 만들고, 생성 위치·회전 중심을 런타임 좌표로 바꿉니다. 회전에서 축을 구하고, 내보낸 곡선 키 및 후보 템플릿 번호와 가중치를 각각 벡터에 저장합니다. [정의 파싱](../../../src/WorldDefinition.cpp#L12)

## 사용 경로

`PickTemplate()`는 가중치 목록의 구간 위치를 실제 템플릿 인덱스로 매핑합니다. `RotorTransform()`은 시계 진행값을 Unity 곡선으로 보간한 뒤 한 바퀴 기준 각도를 만들어 피벗 이동 → 축 회전 → 반대 이동 행렬을 조립합니다. `ReadFluidFlow()`는 초콜릿의 방향 간격, 흐름, 부력과 파동을 읽어 시드의 난수 엔진을 `FluidFlow`에 연결합니다. 두 백엔드가 같은 JSON 필드를 사용하는 경계입니다. [템플릿·회전·유체 조립](../../../src/WorldDefinition.cpp#L37) · [시간·보간 규칙](MapEnvironmentRules.cpp.md)
