# sprite.frag — Android UI 텍스처와 조작 도형

[현재 소스](../../../../../../../../android/stage7/app/src/main/shaders/sprite.frag)

## 사각형과 색

스프라이트 이미지, `tint`, 도형 및 출력 옵션 `params`, `artworkRect`를 받습니다. 화면 사각형의 정규화 좌표를 `artworkRect`의 상대 UV로 변환한 뒤 V축을 뒤집으므로 같은 셰이더로 일반 UI, 전체 배경과 크롭 배경을 그립니다. 샘플 색에 틴트를 곱하고 `params.y`가 양수일 때만 RGB를 선형화합니다. 최종 알파에는 이미지와 틴트 알파 및 도형 마스크를 곱합니다. [유니폼](../../../../../../../../android/stage7/app/src/main/shaders/sprite.frag#L2) · [배경 UV와 출력 색](../../../../../../../../android/stage7/app/src/main/shaders/sprite.frag#L36)

`params.z`는 전체 화면으로 연장하는 이미지에서 테두리를 제외할 거리입니다. 메뉴와 도움말 원본은 모서리에서 세 픽셀까지 투명도가 다릅니다. 가장자리의 UV를 안쪽 네 번째 픽셀 중심(3.5텍셀)으로 제한해 균일한 반투명 배경이 화면 끝까지 이어집니다. 내부의 버튼 위치와 크기는 유지됩니다.

## 조작 도형

`params.x`는 일반 사각형 또는 원·테두리·화살표를 고릅니다. 원과 테두리는 중심으로부터의 거리와 `fwidth` 기반 전이 폭으로 외곽을 보간하고, 테두리는 안쪽 0.42 반경의 영역을 뺍니다. 화살표는 하단의 직사각형 기둥과 상단의 삼각형을 좌우 대칭 조건으로 합칩니다. 원과 테두리는 스틱·노브·점프 원형 터치 조작에 사용됩니다. [도형 마스크](../../../../../../../../android/stage7/app/src/main/shaders/sprite.frag#L16) · [조작 스프라이트 생성](../../../../../../../../android/stage7/app/src/main/cpp/TouchGameUi.cpp#L30)
