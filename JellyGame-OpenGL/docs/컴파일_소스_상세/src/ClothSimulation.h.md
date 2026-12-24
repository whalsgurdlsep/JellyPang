# `ClothSimulation.h`

스킨 메시 위에서 작동하는 CPU 천 시뮬레이션의 인터페이스와 내부 상태를 선언합니다. 정점 형식은 `StageAsset::Geometry`와 `StageAsset::Vertex`를 사용합니다. [현재 소스](../../../src/ClothSimulation.h#L5)

## 공개 계약

- 생성자는 기준 메시, 정점별 최대 거리, 감쇠·신축·굽힘 계수와 복구 프레임 수를 받습니다.
- `Update()`의 포즈·가속도는 같은 로컬 좌표계를 사용합니다. 출력은 변형된 정점 배열이며 인덱스와 머티리얼은 호출자가 보유합니다.
- `Reset()`은 포즈를 바꾸기 전에 누적 운동 상태와 모드 플래그를 지웁니다. `Enabled()`와 `RebuildFrames()`는 스케일링·실패·복구 중인지 확인하는 조회 API입니다.

## 자료형과 수명

`Point`는 그룹 대표 정점 번호, 이탈 한계, 현재/직전 변위와 새 포즈의 기준 위치를 가집니다. `Edge`는 제약을 구성하는 두 점과 강성을 가집니다. `groups`는 원본 정점에서 시뮬레이션 점을 찾는 대응표이고, `unpinnedIslands`는 고정점 없는 연결 요소의 목록입니다. 기준 메시에서 구축하는 이 배열들은 `Cloth`가 보유하며 프레임 사이에 재사용됩니다. `remaining`은 크기 변경 뒤 남은 복구 프레임을 뜻합니다. [내부 상태 선언](../../../src/ClothSimulation.h#L16)

[제약과 갱신 구현](ClothSimulation.cpp.md) · [애니메이션 포즈에서의 호출](PlayerVisualMotion.cpp.md)
