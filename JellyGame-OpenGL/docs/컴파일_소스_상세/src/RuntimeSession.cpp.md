# RuntimeSession.cpp — 규칙 로딩과 시간 배율 적용

[현재 소스](../../../src/RuntimeSession.cpp)

## 매니페스트 해석

`ReadRules()`는 `play.json`에서 성장 배율 5개, 젤리 RGB 효과, 색 분류·목표 색, 초기 표시·판정 색, 점수·물리·시간 값을 읽어 `Rules`로 변환합니다. 목표 색 RGB는 정규화 실수에서 0~255 정수로 반올림합니다. 양수 성장 배율 5개와 실패 애니메이션 프레임 및 `OnFailAnimationFinished` 콜백을 검사하며, 예외에 `play.json` 문맥을 붙입니다. [로딩과 생성자](../../../src/RuntimeSession.cpp#L16)

## 정지와 프레임 훅

1. `Advance()`는 입력의 정지 에지가 있으면 `SetPaused()`를 호출합니다. 정지 플래그는 결과가 `Playing`인 동안 실제 변경에 대해서만 `Paused` 또는 `Resumed` 이벤트를 냅니다.
2. 호출 시작에 진행 상태를 계산해 `FrameClock`에 게임 시간 배율 1 또는 0을 전달합니다. 각 단계에서 `advanceWorld`를 먼저 실행합니다.
3. 진행 중 `Update`에서 `Session::Update()`를 호출하고 갱신 후의 상태를 `applyStatus`에 넘깁니다. 도움말의 `suspendTimer`는 이 규칙 호출에 전달되므로 시간 배율과 별개입니다.
4. `Ui`에서 `UpdateUnscaled()`를 호출합니다. 게임 시계가 정지된 상태에서도 실패 애니메이션 콜백과 카메라 연출에 필요한 UI 시간을 흘려보냅니다.

`Restart()`는 규칙과 시계를 초기화하고 `paused`를 해제합니다. [시간·정지 구현](../../../src/RuntimeSession.cpp#L80) · [시간원](FrameClock.h.md) · [규칙 구현](MatchRules.cpp.md)
