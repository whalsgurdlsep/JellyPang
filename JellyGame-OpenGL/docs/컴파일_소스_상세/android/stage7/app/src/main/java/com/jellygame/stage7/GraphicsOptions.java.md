# GraphicsOptions.java — Android 그래픽 옵션 패널

[현재 소스](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/GraphicsOptions.java)

## 설정 모델

`SharedPreferences`의 `graphics`에 사용자 지정 해상도와 프레임 제한, 자동 조절 여부(기본 끄기)를 저장합니다. 읽을 때 해상도는 60·80·100%, 제한은 30·60·120으로 정규화합니다. 화면이 지원하지 않는 120 FPS는 버튼을 비활성화하고 `frameLimit()`에는 60을 반환합니다. 저장해 둔 120 선택은 화면 지원 여부와 별개로 유지합니다. 클릭 시 `save()`가 선택값을 반영한 뒤 버튼 색과 선택 상태를 갱신하고 Activity의 콜백을 실행합니다. [설정 읽기 및 버튼](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/GraphicsOptions.java#L39) · [지원 여부와 저장](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/GraphicsOptions.java#L112)

## 패널과 레이아웃

`openButton`의 표시 여부는 C++ 게임 화면 상태를 반영합니다. 버튼을 누르면 전면 `FrameLayout` 오버레이와 배경 아트, 닫기 버튼, 품질·프레임·자동 성능 조절 세 행이 나타납니다. `close()`가 오버레이를 닫고 현재 화면에서 허용되면 열기 버튼을 복원합니다.

`setInsets()`는 우측·하단 안전 여백을 열기 버튼에 가산하고 좌우·상하 중 각각 큰 여백을 오버레이 양쪽에 적용합니다. 여백과 높이가 그대로면 동일한 레이아웃 요청을 반복하지 않습니다. `layoutPanel()`은 패딩을 제외한 폭·높이 중 작은 값의 94%를 쓰고 패널 크기를 360dp로 제한합니다. 치수가 변할 때만 패널과 버튼 위치를 상대 비율로 재계산합니다. [반복 레이아웃 방지](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/GraphicsOptions.java#L128) · [패널 크기 적용](../../../../../../../../../../../android/stage7/app/src/main/java/com/jellygame/stage7/GraphicsOptions.java#L185)
