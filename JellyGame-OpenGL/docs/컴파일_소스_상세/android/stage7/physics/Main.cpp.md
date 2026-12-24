# physics/Main.cpp — Jolt 비교 시나리오 명령행 진입점

[현재 소스](../../../../../android/stage7/physics/Main.cpp)

## 출력과 판정

`VerifyProbePhysics()`에서 받은 최종 X, 계단·경사의 최고 Y, 트리거 진입·이탈 횟수, 센서 접촉 프레임을 한 줄의 `STAGE7 physics Jolt` 기록으로 출력합니다. 이동량이 7.0을 넘고 계단·경사가 각각 0.20·0.30을 넘으며 센서 진입·이탈이 하나씩이고 접촉 프레임이 양수일 때 종료 코드는 0입니다. [출력과 통과 기준](../../../../../android/stage7/physics/Main.cpp#L6)

임계값 미달이면 종료 코드 1로 알려주고 C++ 예외는 표준 오류에 적은 뒤 동일한 실패 코드를 반환합니다. CPP 내부는 샘플만 만들고 이 진입점이 성공 여부를 결정합니다. [비교 데이터 생성](../../../../../android/stage7/physics/ProbePhysics.cpp#L57)
