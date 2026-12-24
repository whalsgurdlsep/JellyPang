# `CMakeLists.txt`

Windows 실행 파일과 CTest를 구성하는 CMake 진입점입니다. [현재 소스](../../CMakeLists.txt)

## 타깃과 의존성

| 타깃 | 입력과 연결 |
| --- | --- |
| `JellyGameOpenGL` | `main.cpp`, 샘플 실행기, Windows 클라이언트와 GLFW 플랫폼, 두 OpenGL 렌더러, 게임·월드 검증 코드를 컴파일합니다. 세 공용 정적 라이브러리를 연결하며 GLFW·GLAD·WIC(`windowscodecs`)·COM(`ole32`)을 사용합니다. |
| `JellyGameWorld` | `JELLYGAME_USE_JOLT`가 켜지면 `JoltTarget.cmake`를, 기본값인 꺼진 상태에서는 vcpkg PhysX 패키지를 먼저 로드한 뒤 `WorldTarget.cmake`에서 백엔드를 선택합니다. |
| `StageNineReplay` | Jolt를 선택할 때 전체 맵 고정 입력 재생 실행 파일을 별도로 생성합니다. MinGW에서는 와이드 문자 진입점을 위해 `-municode`를 전달합니다. |

구성에는 CMake 3.21 이상과 C++17이 필요합니다. GLFW와 GLAD의 헤더 중복을 피하기 위해 제품 타깃에 `GLFW_INCLUDE_NONE`을 적용하고 Visual Studio의 초기 실행 프로젝트를 `JellyGameOpenGL`로 정합니다. GLM·nlohmann/json·Recast/Detour는 CMake의 CONFIG 패키지로 확인하며 miniaudio는 헤더 경로를 찾습니다.

## 자동 테스트 구성

`BUILD_TESTING`이 활성화되면 런타임·경기 규칙·환경 규칙·Cloth 테스트 네 개를 등록합니다. Jolt 구성에서 `JELLYGAME_STAGE9_CONTENT`에 전체 맵 `play.json`이 들어 있는 폴더를 지정하면 `StageNineFullMap`과 `PlaybackCadence`도 등록합니다. 테스트의 CTest 이름에는 예전 단계명이 남아 있어도 컴파일하는 파일은 현행 역할명 소스입니다. [공용 월드 타깃](src/WorldTarget.cmake.md) · [Windows 프리셋](CMakePresets.json.md)
