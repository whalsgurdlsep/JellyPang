# `GlfwPlayPlatform.h`

Windows의 플랫폼 기능을 게임 클라이언트에 제공하는 인터페이스입니다. 외부에 GLFW 창 타입을 공개하지 않고 `State`가 창과 라이브러리를 소유합니다. `GlfwPlayPlatform`은 복사할 수 없습니다. [현재 소스](../../../src/GlfwPlayPlatform.h#L8)

`PlayFrameInput`은 움직임·타이머 조작·테스트 명령을 담는 `game`과 버튼·포커스·메뉴 조작을 담는 `screen`을 함께 제공합니다. 별도 불리언은 Escape 유지와 Enter, 재시작, 투영·렌즈 전환의 이번 프레임 신호입니다. 이런 플랫폼 단축키는 공용 게임 규칙의 입력 구조에 직접 넣지 않습니다.

`PollEvents()`·`WaitEvents()`는 운영체제 입력 대기, `ShouldClose()`·`IsFocused()`는 창 상태, `FramebufferSize()`·`Present()`는 픽셀 크기와 스왑을 제공합니다. `DiscardInput()`과 `ResetFrameTime()`은 창 복귀를 처리할 때 사용됩니다. `WindowsUserDirectory()`는 사용자 파일 저장의 기준 위치를 제공합니다. [플랫폼 API](../../../src/GlfwPlayPlatform.h#L15) · [세부 구현](GlfwPlayPlatform.cpp.md)
