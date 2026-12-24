# `vcpkg.json`

Windows 빌드에서 선언하는 C++ 의존성입니다. [현재 소스](../../vcpkg.json)

| 포트 | 저장소 사용처 |
| --- | --- |
| `glfw3`, `glad[gl-api-33]` | Windows 창·입력·컨텍스트와 OpenGL 3.3 함수 로딩에 사용합니다. |
| `glm`, `nlohmann-json` | 공용 벡터·행렬 수학과 내보내기 JSON 파싱에 사용합니다. |
| `miniaudio` | 앱의 오디오 디코딩·재생과 믹서를 구현하는 헤더를 제공합니다. |
| `physx` | Windows 기본 `PhysicsWorld` 구현입니다. 선언은 매니페스트에 항상 있고, 링크 대상은 CMake의 물리 옵션에 따라 정해집니다. |
| `recastnavigation` | 맵 회피·순찰에 쓰는 Recast/Detour를 제공합니다. |

이 파일은 vcpkg 매니페스트 모드가 읽습니다. 패키지의 기준 리비전은 `vcpkg-configuration.json`에서 지정합니다. Android Gradle 빌드는 `Build.ps1`으로 준비하는 의존성과 SDK·NDK를 사용합니다. [레지스트리 구성](vcpkg-configuration.json.md) · [Android 빌드 도구](android/stage7/Build.ps1.md)
