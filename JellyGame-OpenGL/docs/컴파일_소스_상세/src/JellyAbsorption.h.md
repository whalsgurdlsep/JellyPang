# JellyAbsorption.h — 젤리의 게임 상태와 물리 연동 필드

[현재 소스](../../../src/JellyAbsorption.h)

## 상태 표현

`StageTwo::Jelly`는 젤리 색 종류, 위치·속도, 회전, 흡수·보행 시각과 템플릿 번호를 값으로 저장합니다. `visualTemplate = -1`은 기본 씬 젤리의 표현 경로에서 쓰이고 생성기 젤리는 월드가 템플릿 번호를 부여합니다. `walking`, `absorbing`, `consumed`, `aiEnabled`, `gravityEnabled`, `trigger`는 시뮬레이션 사실을 렌더와 백엔드가 함께 읽을 수 있는 플래그입니다. [상태 선언](../../../src/JellyAbsorption.h#L6)

## 전이 API

`Begin()`, `FixedUpdate()`, `Stay()`가 각각 흡수 진입, 고정 스텝 속도 설정, 접촉 지속과 소비 확정을 맡습니다. 내부 `stays` 집합은 콜라이더 번호를 키로 중복 접촉을 거릅니다. 렌더러는 `IsConsumed()`로 소비된 젤리 표시 여부를 판단할 수 있고, 월드 구현이 백엔드 액터와 `Jelly` 상태를 연결합니다. [공개 API](../../../src/JellyAbsorption.h#L17) · [흡수 구현](JellyAbsorption.cpp.md)
