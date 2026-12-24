# settings.gradle — Gradle 프로젝트와 저장소 경계

[현재 소스](../../../../android/stage7/settings.gradle)

## 저장소 해석

`pluginManagement`는 Android 플러그인 검색에 Google Maven, Maven Central, Gradle Plugin Portal을 설정합니다. `dependencyResolutionManagement`는 Google Maven과 Maven Central을 앱 의존성 해석에 사용하며, `FAIL_ON_PROJECT_REPOS`로 각 모듈에서 저장소를 재정의하는 설정을 오류로 처리합니다. 플러그인 저장소와 라이브러리 저장소의 범위가 다릅니다. [저장소 설정](../../../../android/stage7/settings.gradle#L1)

## 프로젝트 구성

루트 이름은 `JellyGameAndroidValidation`이며, 유일하게 포함하는 Gradle 모듈은 `:app`입니다. APK 구성, 빌드 타입, SDL AAR과 콘텐츠 복사 작업의 실제 정의는 앱 모듈에 있습니다. `physics` 비교 실행 파일은 별도 CMake 진입점을 갖습니다. [모듈 등록](../../../../android/stage7/settings.gradle#L17) · [앱 빌드](../../../../android/stage7/app/build.gradle) · [별도 물리 타깃](../../../../android/stage7/physics/CMakeLists.txt)
