# Android CMakeLists.txt — libmain.so와 공용 타깃 연결

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/CMakeLists.txt)

## 의존성 조립

Gradle이 전달한 `STAGE7_DEPENDENCIES`에서 Recast를 가져와 별칭 타깃을 만들고, GLM과 nlohmann/json을 헤더 전용 인터페이스 타깃으로 노출합니다. SDL3는 Prefab을 통해 `find_package(SDL3 REQUIRED CONFIG)`로 찾습니다. 공용 CMake 파일로 런타임, Jolt, 월드 및 표현을 순서대로 포함하므로 Windows와 Android가 같은 게임 규칙과 표시 준비 코드를 컴파일합니다. Android 물리는 이 경로에서 Jolt를 사용합니다. [공용 구성](../../../../../../../../android/stage7/app/src/main/cpp/CMakeLists.txt#L4) · [공용 소스 포함](../../../../../../../../android/stage7/app/src/main/cpp/CMakeLists.txt#L26)

## 앱 라이브러리와 계측

`main`은 Android 클라이언트, 프로파일러, 터치 UI, APK 콘텐츠 어댑터, SDL GPU 렌더러와 공용 월드 리플레이를 C++17 공유 라이브러리로 빌드합니다. 월드·표현·SDL·로그 라이브러리에 연결됩니다. Debug 또는 별도 계측 구성에서 `JELLYGAME_DEBUG_PROFILER`가 켜집니다. 상세 계측은 `JELLYGAME_PROFILE_BUILD`가 켜졌을 때 앱과 월드에 정의되며 ATrace용 Android 라이브러리도 함께 연결합니다. [앱 타깃과 매크로](../../../../../../../../android/stage7/app/src/main/cpp/CMakeLists.txt#L33)
