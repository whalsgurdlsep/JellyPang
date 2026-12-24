# app/build.gradle — Android 네이티브 빌드와 에셋 패키징

[현재 소스](../../../../../android/stage7/app/build.gradle)

## 플랫폼과 빌드 변형

AGP 9.5.0 및 프로젝트 속성으로 Android 네이티브 빌드를 구성합니다. SDK 설정은 compile/target 36, min 29이며 기본 ABI는 `x86_64`와 `arm64-v8a`입니다. `stage7Content`, `stage7Ndk`, `stage7CMake`, `stage7Abis`, `stage7NativeBuildDir`는 호출 측에서 바꿀 수 있습니다. 외부 네이티브 출력 경로가 지정되면 Gradle 산출물과 CMake staging을 해당 디렉터리 아래에 각각 둡니다. [애플리케이션 설정](../../../../../android/stage7/app/build.gradle#L3)

기본 Debug와 Release 구성에 더해 `profiling`을 Release에서 초기화합니다. 별도 `.profile` 앱 ID와 디버그 서명을 사용하고, CMake에 `RelWithDebInfo`와 `JELLYGAME_PROFILE_BUILD=ON`을 전달합니다. 이 구성으로 배포용 앱과 별개로 장치 내부 계측 자료를 수집할 수 있습니다. [계측 빌드 타입](../../../../../android/stage7/app/build.gradle#L48)

## 패키지 준비 작업

| 작업 | 수행 내용 |
| --- | --- |
| `prepareStage7NativeLibraries` | SDL AAR의 Prefab 디렉터리에서 지정 ABI별 `libSDL3.so`를 추출해 `<ABI>/libSDL3.so`로 배치합니다. 구성 ABI에서 라이브러리가 누락되면 실패합니다. |
| `prepareStage7Assets` | `play.json`, `presentation.json`을 읽어 전체 맵·비주얼·UI·오디오를 확인합니다. JSON 트리를 재귀 순회해 런타임 참조 경로를 수집하고, 메시·텍스처·오디오·씬 데이터와 함께 복사합니다. 참조한 파일이 없는 경우 파일명을 포함해 실패합니다. |
| 셰이더 컴파일 | 선택 NDK에서 빌드 호스트에 맞는 `glslc`를 결정하고 `.vert`와 `.frag` 소스를 `assets/shaders/<이름>.spv`로 컴파일합니다. 프로세스 종료 코드가 0이 아닌 파일을 보고합니다. |

생성된 자산 및 JNI 디렉터리는 앱 소스 세트에 등록되고, `preBuild`는 두 작업에 의존하므로 설치 APK에 함께 포함됩니다. [SDL 라이브러리 준비](../../../../../android/stage7/app/build.gradle#L79) · [콘텐츠 및 셰이더](../../../../../android/stage7/app/build.gradle#L105) · [빌드 의존성](../../../../../android/stage7/app/build.gradle#L159)
