# ProbePhysics.h — 비교 씬 측정값 선언

[현재 소스](../../../../../android/stage7/physics/ProbePhysics.h)

## 결과 구조체

`ProbePhysicsResult`에는 `finalX`와 계단·경사의 최대 높이 `stepHeight`, `rampHeight`, 접촉 시작·종료 횟수 `triggerEnters`·`triggerExits`, 센서와 중첩된 고정 갱신 수 `scaleContactFrames`가 있습니다. 위치는 Jolt 월드 좌표 단위로 읽으며 프레임 수는 0.02초 고정 간격의 측정 횟수입니다. [측정 필드](../../../../../android/stage7/physics/ProbePhysics.h#L3)

## 사용

`VerifyProbePhysics()`는 장면을 내부에서 구성하며 시드나 원본 에셋 경로를 인수로 받지 않습니다. 호출자는 결과 값만 받아 명령행 기준을 확인합니다. 이 헤더는 Jolt 구현 타입을 외부로 노출하지 않습니다. [구현](../../../../../android/stage7/physics/ProbePhysics.cpp#L57) · [출력 사용처](../../../../../android/stage7/physics/Main.cpp#L6)
