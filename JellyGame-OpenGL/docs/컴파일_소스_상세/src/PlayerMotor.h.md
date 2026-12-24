# PlayerMotor.h — 플레이어 이동 상태와 백엔드 콜백

[현재 소스](../../../src/PlayerMotor.h)

## 공개 자료형과 API

`MoveMode`는 정지·이동·점프 상태를, `MotionInput`은 이동 축과 점프 에지를 표현합니다. `MoveResult`는 충돌을 통과한 위치, 접지, 천장 접촉을 전달합니다. `PlayerMotor::Update()`는 프레임 델타와 Unity 카메라 회전, 세션에서 계산한 이동 속도·점프력, 변위를 결과로 바꾸는 콜백을 받습니다. [공개 타입](../../../src/PlayerMotor.h#L8)

## 내부 유지 상태

모터는 회전과 위치, 중력·종단 속도·회전 속도, 수직 속도, 접지 여부와 현재 이동 모드를 값으로 유지합니다. `GetPosition()`과 `GetRotation()`은 표현 측에서 사용하며, `GetMode()`와 `GetVerticalSpeed()`는 애니메이션·검증에서 상태를 확인할 수 있게 합니다. 게임 재시작이나 체크포인트 배치에서는 `Game`이 새 모터를 구성합니다. [멤버와 조회](../../../src/PlayerMotor.h#L26) · [모터 동작](PlayerMotor.cpp.md) · [플레이어 배치](GameSimulation.cpp.md)
