# AndroidManifest.xml — 앱 진입점과 Android 기기 요구 사항

[현재 소스](../../../../../../../android/stage7/app/src/main/AndroidManifest.xml)

## 기능과 Activity

`android.hardware.vulkan.version` 값 `0x00401000`은 Vulkan 1.1을 필수 기기 기능으로 선언합니다. 앱은 하드웨어 가속을 사용하고 자동 백업을 끕니다. `.JellyGameActivity`는 `MAIN` / `LAUNCHER` 인텐트 필터로 공개된 앱 진입점이며, `sensorLandscape`를 지정합니다. [기능과 Activity 선언](../../../../../../../android/stage7/app/src/main/AndroidManifest.xml#L3)

## 실행 연결

Activity는 새 뒤로 가기 콜백을 사용하도록 선언합니다. Android (API) 버전에 따라 Java에서 시스템 뒤로 가기를 옵션 패널 또는 공용 게임 화면으로 전달합니다. 방향·화면 크기·밀도·터치·키보드 등의 구성 변경은 Activity가 처리한다고 선언하므로 SDL 표면 크기 변경과 C++의 안전 영역 갱신 경로가 계속 사용됩니다. 실제 min/target SDK의 정의는 앱 Gradle에 있습니다. [Activity 수명과 뒤로 가기](../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java) · [SDK 설정](../../../../../../../android/stage7/app/build.gradle#L22)
