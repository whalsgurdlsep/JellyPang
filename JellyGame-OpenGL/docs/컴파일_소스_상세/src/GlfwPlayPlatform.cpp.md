# `GlfwPlayPlatform.cpp`

Windows의 GLFW 창과 OpenGL 컨텍스트 수명, 키보드·마우스 샘플과 플랫폼 시간을 공용 로직에 연결합니다. [현재 소스](../../../src/GlfwPlayPlatform.cpp#L13)

## 초기화와 수명

`GlfwLibrary`가 오류 콜백을 등록한 뒤 GLFW를 초기화합니다. `State`의 창은 `unique_ptr<GLFWwindow>`가 소유하며, 멤버 파괴 순서상 GLFW 종료 전에 창이 닫힙니다. 생성자는 1280×720 OpenGL 3.3 Core 컨텍스트의 가시성·sRGB 힌트를 설정하고 GLAD를 초기화하며 스왑 간격을 1로 둡니다. GLFW·창·GLAD 초기화 실패는 호출자에게 예외로 전달됩니다. [창 초기화](../../../src/GlfwPlayPlatform.cpp#L26)

`WindowsUserDirectory()`는 Win32의 Wide 환경 변수 API로 `LOCALAPPDATA`를 읽어 `JellyGameOpenGL` 하위 경로를 반환합니다. 경로를 얻지 못하면 빈 경로입니다. 이 함수 자체는 디렉터리를 만들지 않습니다. [사용자 경로](../../../src/GlfwPlayPlatform.cpp#L54)

## 입력과 시간

| 입력 | 매핑 |
| --- | --- |
| WASD/화살표 | 유지 상태를 두 축의 -1–1 방향값으로 합칩니다. |
| Space, P, Enter | 점프, 일시정지 요청, 확인 입력의 눌림 에지입니다. 화면에 따라 실제 사용 여부는 상위 클라이언트가 정합니다. |
| Escape, Tab, F5/F6/F8 | 뒤로 가기와 메뉴, 재시작·투영·렌즈 비교용 신호입니다. Escape의 유지 상태도 전달합니다. |
| O, R, 숫자 1–5 | 목표 조건, 리셋, 직접 레벨의 테스트 명령을 구성합니다. |
| 마우스 | 좌측 버튼은 UI 포인터의 누름 상태입니다. 우측·중간 버튼의 눌림 에지도 임의 입력으로 인정됩니다. |

`ReadInput()`은 현재 키와 이전 키를 비교해 에지를 만들고 이전 상태를 갱신합니다. 창의 논리 픽셀 커서를 프레임버퍼 픽셀로 환산한 뒤, 16:9 캔버스에서 입력 좌표를 구합니다. `DiscardInput()`은 포커스 복귀 시 현재 상태를 새 기준으로 소비하고, 이미 눌린 왼쪽 버튼은 떼기 전까지 화면 입력을 막습니다. `FrameSeconds()`는 전 프레임과의 차이를, `ResetFrameTime()`은 복귀 뒤 첫 델타의 기준을 제공합니다. [입력과 좌표 변환](../../../src/GlfwPlayPlatform.cpp#L69)

[Windows 실행 루프의 포커스 정책](WindowsGameClient.cpp.md) · [공용 프레임 자료형](PlatformFrame.h.md)
