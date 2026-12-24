# `src/RuntimeTarget.cmake`

공용 런타임 정적 라이브러리 구성입니다. [현재 소스](../../../src/RuntimeTarget.cmake)

- `JellyGameRuntime`은 콘텐츠 로더, 런타임 세션, 사용자 파일, 플레이어 모터, 젤리 흡수, 경기 규칙을 정적 라이브러리로 묶습니다. Windows와 Android의 상위 CMake에서 이 파일을 포함합니다.
- 이 타깃이 요구하는 C++17과 `src/` 헤더 탐색 경로를 `PUBLIC`으로 전파합니다. 헤더에 포함되는 GLM·nlohmann/json도 `PUBLIC` 링크 요구 사항입니다.
- `POSITION_INDEPENDENT_CODE`를 켜 Android의 `libmain.so`에 연결할 수 있게 합니다. GPU, 플랫폼 입력, 물리 엔진은 상위 타깃이나 `JellyGameWorld`의 책임입니다.
- 단위 테스트 중 `StageOneRuntimeTest`와 `StageTwoRulesTest`는 이 타깃에 연결되어 창이나 렌더링 장치 없이 실행됩니다. [공용 월드 타깃](WorldTarget.cmake.md) · [CMake 진입점](../CMakeLists.txt.md)
