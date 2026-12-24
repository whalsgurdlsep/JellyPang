# physics CMakeLists.txt — Jolt 비교 실행 파일

[현재 소스](../../../../../android/stage7/physics/CMakeLists.txt)

## 독립적인 CMake 프로젝트

CMake 3.21 이상의 C++ 프로젝트 `JellyGameStage7Physics`를 정의합니다. MSVC일 때 `/utf-8`로 표본 소스 인코딩을 고정하고, `JoltProbe.cmake`에서 비교 씬 라이브러리를 포함합니다. `Stage7PhysicsCheck`는 `Main.cpp`를 진입점으로 컴파일하여 `Stage7Physics`에 사적으로 연결합니다. [비교 타깃](../../../../../android/stage7/physics/CMakeLists.txt#L1)

## 검증 범위

별도 Android NDK 툴체인 또는 Windows 호스트 툴체인을 적용할 수 있습니다. 이 프로젝트의 실행 파일은 캡슐·계단·경사와 센서의 최소 장면을 검증합니다. 실게임의 Jolt 월드 및 Gradle APK 태그는 별도의 빌드 구성을 따릅니다. [Jolt 비교 라이브러리](../../../../../android/stage7/physics/JoltProbe.cmake) · [앱 네이티브 빌드](../../../../../android/stage7/app/src/main/cpp/CMakeLists.txt)
