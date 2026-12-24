# `src/PresentationTarget.cmake`

플랫폼 공용 UI·오디오·캐릭터 표현 구성입니다. [현재 소스](../../../src/PresentationTarget.cmake)

- `JellyGamePresentation` 정적 라이브러리는 `ClothSimulation.cpp`, `GameUi.cpp`, `GameAudio.cpp`, `ScreenFlow.cpp`, `PlayerVisualMotion.cpp`를 컴파일합니다.
- `MINIAUDIO_INCLUDE_DIR`은 이 타깃의 비공개 헤더 탐색 경로입니다. 상위 CMake는 Windows에서 설치한 포트, Android에서 준비한 헤더 디렉터리를 전달합니다.
- `JellyGameRuntime`은 공개 의존성입니다. 경기 상태·콘텐츠와 공용 화면 로직을 Windows OpenGL UI 렌더러와 Android 터치 UI가 함께 사용합니다.
- Android 공유 라이브러리와 연결할 수 있도록 위치 독립 코드를 생성합니다. 실제 그래픽 장치, 렌더 타깃과 화면 입력은 각 앱의 렌더러·플랫폼 계층에서 관리합니다. [공용 런타임](RuntimeTarget.cmake.md)
