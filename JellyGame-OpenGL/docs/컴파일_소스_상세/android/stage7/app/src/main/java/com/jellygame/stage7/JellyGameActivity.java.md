# JellyGameActivity.java — Android Activity와 SDL/JNI 경계

[현재 소스](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java)

## 상태 전달

SDLActivity를 상속해 네이티브 화면과 라이브러리를 이어받습니다. `onCreate()`에서 안전 영역과 레이아웃 리스너, API 33 이상의 뒤로 가기 콜백, 그래픽 패널, 열 상태 리스너, 표면 생성·크기 변경 콜백을 연결합니다. 앱이 debuggable이고 네이티브 계측이 켜졌을 때만 PERF UI를 추가합니다. [초기화](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java#L76)

## 뒤로 가기

API 33 이상에서는 `OnBackInvokedDispatcher`에 등록한 콜백이 제스처를 처리하고, API 29~32에서는 `onBackPressed()`가 같은 `handleBack()`을 호출합니다. [키 입력 처리](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java#L238)에서는 SDL과 Android 양쪽에서 같은 키를 처리하지 않도록 `KEYCODE_BACK`의 누름과 반복을 소비하고, 취소되지 않은 키 해제 때 한 번만 `handleBack()`을 호출합니다. 다른 키와 SDL 라이브러리 로딩 실패 시의 입력은 상위 클래스에 넘깁니다.

`handleBack()`은 그래픽 옵션이 열려 있으면 그 창만 닫습니다. 닫을 창이 없으면 `enqueueBack()`으로 게임에 입력을 전달합니다.

## 화면과 그래픽

`applyGraphicsSettings()`가 디스플레이 지원 모드를 확인해 119Hz 이상일 때 120 FPS 버튼을 활성화하고 선택값을 JNI로 전달합니다. C++에서 받은 적용 제한과 사용자 제한의 작은 값을 디스플레이에 요청합니다. Android 11 이상은 유효한 Surface의 `setFrameRate()`, 이전 버전은 창의 `preferredRefreshRate`를 사용합니다. 두 경로 모두 화면에 프레임 간격을 요청하는 설정이며 실제 FPS 측정과 구별됩니다. [메시지 수신과 모드 요청](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java#L114)

`publishHudInsets()`는 시스템 바와 디스플레이 컷아웃의 큰 인셋을 방향별로 합성해 화면 치수와 함께 JNI로 게시합니다. Android 10 이하에서는 레거시 시스템 바 값에서 현재 숨김 여부를 고려합니다. Java 그래픽 패널에도 같은 여백을 적용합니다. [인셋 게시](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java#L209)

## 수명과 오디오

`onResume()`은 포그라운드 표시와 설정을 동기화하고, 게임용 오디오 포커스를 요청합니다. 포커스 변경 리스너는 포그라운드 상태에서 획득했을 때만 네이티브 믹서에 재개 가능 상태를 보냅니다. `onPause()`는 그래픽 패널을 닫고 프로파일러 갱신을 중단하며 오디오 포커스 반환과 JNI 일시정지를 처리합니다. `onDestroy()`는 열 리스너를 등록 해제합니다. PERF 오버레이는 250ms 간격으로 네이티브 통계 스냅샷을 갱신합니다. [프로파일러 표시](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java#L162) · [Activity 수명](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java#L267)
