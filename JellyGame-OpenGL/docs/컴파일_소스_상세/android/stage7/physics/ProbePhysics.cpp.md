# ProbePhysics.cpp — 캡슐·계단·경사·센서 비교 씬

[현재 소스](../../../../../android/stage7/physics/ProbePhysics.cpp)

## 자원과 장면

`JoltScope`는 기본 할당기와 전역 Jolt 팩토리·타입을 등록하고 자신의 수명에서 해제합니다. `VerifyProbePhysics()`는 크기 제한을 둔 단일 레이어의 `PhysicsSystem`을 만들고, 바닥·턱·회전한 경사·센서를 정적 박스로 배치한 뒤 broad phase를 준비합니다. 센서만 선택하는 `SensorFilter`는 후속 중첩 질의에 사용합니다. [Jolt 초기화와 필터](../../../../../android/stage7/physics/ProbePhysics.cpp#L22) · [장면 배치](../../../../../android/stage7/physics/ProbePhysics.cpp#L57)

## 캡슐 이동과 결과

반경 0.30, 반실린더 높이 0.50의 캡슐을 위로 이동시켜 캐릭터 좌표를 바닥 기준으로 잡습니다. 거상 높이 0.40, 경사 한도 45도, 기본 중력으로 0.02초씩 230회를 전진합니다. 각 단계에서 접지 상태에 따라 지면 또는 캐릭터의 현재 수직 속도를 시작으로 쓰고 고정 수평 속도에 중력을 적용합니다. 계단과 경사의 X 구간 안에서 각각 최고점을 갱신합니다. [캡슐 설정과 이동](../../../../../android/stage7/physics/ProbePhysics.cpp#L86)

매 단계 narrow phase에서 캡슐 자신과 선택한 센서의 중첩을 검사합니다. 지난 상태와 바뀐 경계에서 진입·이탈을 세고 중첩된 단계 수를 저울 접촉 표본으로 수집합니다. 이 단순 재현은 캡슐 이동·공간 중첩 비교에 쓰이며, 전체 맵의 실제 저울 규칙은 별도 월드·리플레이로 검증합니다. [접촉 표본](../../../../../android/stage7/physics/ProbePhysics.cpp#L118) · [전체 맵 리플레이](../../../../../src/WorldReplay.cpp)
