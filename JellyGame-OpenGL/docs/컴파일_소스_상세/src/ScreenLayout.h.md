# ScreenLayout.h — Android 캔버스와 안전 영역

[현재 소스](../../../src/ScreenLayout.h)

## 좌표와 뷰포트

`surfaceSize`는 SDL 표면 크기, `safe`는 HUD나 패널에 쓸 잘림 없는 사각형, `ui`는 공용 UI가 놓일 캔버스입니다. `Make()`는 표면의 각 축을 1 이상으로 제한하고 안전 영역을 표면에 자릅니다. 유효한 면적이 없으면 전체 표면을 사용합니다. Java HUD 인셋은 `safe`에 우선 적용하며 UI 적합 계산에는 SDL 안전 영역이 사용됩니다. [레이아웃 생성](../../../src/ScreenLayout.h#L21)

`CenteredPanelViewport()`는 표면 중심을 유지하며 안전 영역 안에 대칭 사각형을 잡고, 중심을 쓸 수 없으면 안전 영역에 직접 맞춥니다. `CenteredGamePanelViewport()`는 이 패널과 일반 UI의 크기 중 작은 각 축을 취해 게임 패널이 확대되는 일을 막습니다. `HudOffset()`은 캔버스와 안전 영역의 양 끝점 차이로 각 코너 및 상단 중앙의 앵커 이동을 반환합니다. [패널 크기](../../../src/ScreenLayout.h#L34) · [HUD 앵커](../../../src/ScreenLayout.h#L104)

[ViewportFor()](../../../src/ScreenLayout.h#L51)는 플레이와 게임 로딩에서 기본 캔버스를 유지합니다. 설정·소리·도움말·결과·타이틀 복귀 메뉴는 같은 게임 패널 캔버스를 사용합니다. 나머지 화면은 `CenteredPanelViewport()`를 사용합니다. Android에서 그리기와 터치 판정에 동일한 캔버스를 적용합니다.

## 렌더 및 입력

`WorldAspect()`는 전체 표면 비율을 사용합니다. `WorldRenderSize()`는 물리 출력 픽셀에 품질 비율을 곱해 반올림하며, 각 축은 최소 1픽셀입니다. UI는 별도의 배율을 가질 수 있습니다. `UiRect()`는 SDL의 좌상단 원점을 셰이더의 좌하단 기준으로 바꾸고, `CoverRect()`는 화면을 덮는 배경 이미지의 크롭 영역을 잡습니다. `WorldToUiClip()`은 화면 좌표에 투영한 월드 이펙트를 UI 캔버스에 다시 맞춥니다. `IsTouchOnSurface()`는 정규화된 X·Y가 각각 포함 경계 `[0,1]`에 있는지 검사하므로 UI 캔버스 밖과 실제 화면 밖을 서로 구별합니다. [터치 판정과 출력 크기](../../../src/ScreenLayout.h#L74) · [클립 변환](../../../src/ScreenLayout.h#L119)
