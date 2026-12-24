# RuntimeSession.h — 공용 프레임 입력과 세션 훅

[현재 소스](../../../src/RuntimeSession.h)

## 데이터와 소유권

`StageTwo::Input`은 이동 축, 규칙에 전달할 `Commands`, 점프 에지, 일시정지 토글을 묶습니다. `RuntimeSession`은 이벤트 콜백, `FrameClock`, `Session`과 정지 플래그를 값으로 소유합니다. 씬 생성자와 이미 파싱된 `Rules` 생성자가 있어 콘텐츠 실행과 단독 테스트 모두 같은 세션을 사용할 수 있습니다. [입력·생성자 선언](../../../src/RuntimeSession.h#L8)

## 훅과 호출 순서

`FrameHook`은 각 `FrameEvent`와 호출 시작의 진행 여부를 받고, `StatusHook`은 게임 규칙이 적용된 뒤의 읽기 전용 `Status`를 받습니다. `Advance()`의 두 콜백은 선택적이며, 설정·도움말에 따른 시간 중단 여부를 독립적인 매개변수로 받습니다. `RulesSession()`의 읽기·쓰기 접근은 게임 조립과 검증이 같은 규칙 인스턴스를 관찰할 수 있게 합니다. [공개 API](../../../src/RuntimeSession.h#L14) · [프레임 훅 구현](RuntimeSession.cpp.md)
