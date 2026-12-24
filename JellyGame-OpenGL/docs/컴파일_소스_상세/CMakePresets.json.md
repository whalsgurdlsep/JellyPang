# `CMakePresets.json`

Visual Studio Windows x64 빌드 프리셋입니다. [현재 소스](../../CMakePresets.json)

- 구성 프리셋 `vs2022-x64`는 스키마 버전 3, CMake 최소 3.21, Visual Studio 17 2022 생성기, `x64` 플랫폼을 지정합니다.
- 구성 결과는 저장소 아래 `build/vs2022-x64`에 생성합니다. vcpkg 툴체인 파일은 환경 변수 `VCPKG_ROOT`에서 찾고 대상 트리플릿으로 `x64-windows`를 전달합니다.
- 빌드 프리셋 `vs2022-x64-release`는 위 구성에 Visual Studio의 `Release` 구성을 선택합니다. 제품의 물리 엔진은 루트 CMake의 기본값인 PhysX를 따르며, Jolt는 별도 구성에서 켜는 옵션입니다.
- 프리셋은 로컬별 SDK 경로나 콘텐츠 폴더를 지정하지 않습니다. 컴파일러 탐색과 패키지 로딩은 구성 단계에서, 실행 데이터의 탐색은 완성된 앱이 맡습니다. [루트 빌드](CMakeLists.txt.md)
