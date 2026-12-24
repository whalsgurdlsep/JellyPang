# Build.ps1 — Android 개발 APK 빌드 진입점

[현재 소스](../../../../android/stage7/Build.ps1)

## 입력과 의존성

스크립트는 SDK·JDK 경로, 내보낸 콘텐츠, APK 경로, NDK/CMake 버전, CMake/Ninja 경로, 네이티브 출력 위치와 ABI를 받습니다. 기본 ABI는 `x86_64,arm64-v8a`이며 패턴 검사를 통과한 단일 또는 쉼표 구분 ABI만 받습니다. SDK 경로의 NDK `source.properties`, JDK의 `bin/java.exe`, 콘텐츠 경로를 사전에 확인합니다. [인수와 선행 검사](../../../../android/stage7/Build.ps1#L1) · [로컬 경로 검사](../../../../android/stage7/Build.ps1#L44)

`Save-Dependency()`는 SDL 3.4.22, miniaudio 0.11.23, JSON 3.12.0, GLM 1.0.3, Jolt 5.7.0, Recast 1.6.0, Gradle 9.6.0을 `build/stage7`에 준비합니다. 신규 파일은 `.download`에서 SHA-256을 확인한 뒤 완성 파일로 이동하며 이전의 캐시 파일도 해시를 검사합니다. `Expand-Dependency()`는 기대 파일이 이미 있으면 압축을 풀지 않습니다. [다운로드와 무결성 검사](../../../../android/stage7/Build.ps1#L21) · [버전과 캐시 목록](../../../../android/stage7/Build.ps1#L56)

## Gradle 호출과 산출물

프로세스의 Java·SDK·Gradle 캐시와 선택한 도구 경로를 설정한 다음, 프로젝트 속성을 전달해 `:app:assembleDebug`를 실행합니다. 한글 등 비 ASCII 프로젝트 경로인 경우 AGP 경로 확인 옵션을 전달하고, 지정된 네이티브 출력 폴더는 Gradle의 빌드 및 CMake 작업 경로에 반영됩니다. 선택한 Windows 신뢰 저장소 설정도 현재 프로세스에 한정됩니다. Gradle 종료 코드가 0이면 Debug APK를 요청 위치에 복사합니다. 기본 출력 이름은 기존 10단계 개발 APK 경로를 따릅니다. `finally`는 변경한 환경 변수를 복원합니다. [환경, 빌드, 복원](../../../../android/stage7/Build.ps1#L79)

이 스크립트의 결과는 Debug APK입니다. Release와 Profiling 산출물은 앱 Gradle 타깃에서 각각 `:app:assembleRelease`, `:app:assembleProfiling`으로 생성합니다. [빌드 타입](../../../../android/stage7/app/build.gradle#L48)
