# `tests/ClothSimulationTest.cpp`

CPU Cloth의 핀·거리 허용치·복귀 회귀 검사입니다. [현재 소스](../../../tests/ClothSimulationTest.cpp)

1. `VerifyUnpinnedIslandFollowsWalkPose()`가 서로 연결되지 않은 두 삼각형과 고정점 하나를 만듭니다. 핀이 없는 삼각형의 스킨 자세를 사인 함수로 이동시키며 60Hz로 1,200프레임을 갱신합니다. 변형 삼각형 중심이 입력 스킨 중심에서 0.01을 초과해 표류하면 실패합니다.
2. `main()`의 별도 삼각형은 정점별 허용 거리를 0, 0.1, 0.2로 주고 강한 하향 중력을 적용합니다. 크기 변경 중 시뮬레이션을 끄고 이후 2프레임의 재구성 단계를 지키는지 확인합니다.
3. 30회 일반 업데이트 동안 고정점의 좌표와 정점별 이동 제한을 검사한 뒤 Cloth가 활성화되고 실패 플래그에서 비활성화되는지 확인합니다.

이 테스트는 CPU 변형과 재진입 상태를 검사합니다. Unity Cloth 기준 캡처와 실제 렌더 패스의 화질은 다른 검증 경로입니다. [표류 회귀 검사](../../../tests/ClothSimulationTest.cpp#L16) · [핀과 상태](../../../tests/ClothSimulationTest.cpp#L41)
