# composite.frag — 월드 효과, 미니맵과 출력 합성

[현재 소스](../../../../../../../../android/stage7/app/src/main/shaders/composite.frag)

## 월드 합성

입력 텍스처는 주 월드 RGB, 별도로 그린 미니맵, 선택적 미니맵 마스크 세 개입니다. 주 월드 타깃의 Y축을 반전해 읽습니다. 블룸 강도가 양수면 주변 3×3 표본에서 밝기 임계값을 넘는 양을 모아 원본 장면에 더합니다. 비네팅은 중심·강도·원형/타원 비율·곡선을 사용해 모서리에 색을 곱하고, 설정에 따라 neutral curve와 화이트 스케일로 톤 매핑합니다. [유니폼과 곡선](../../../../../../../../android/stage7/app/src/main/shaders/composite.frag#L2) · [장면 효과](../../../../../../../../android/stage7/app/src/main/shaders/composite.frag#L31)

## 미니맵과 출력 색

미니맵이 활성화되면 화면 픽셀에서 미니맵 중심만큼 뺀 뒤 전달된 회전을 적용합니다. 전체 표시 사각형과 실제 컨텐츠 영역을 각각 정규화해 둘 안에 들어온 부분만 그립니다. 선택적 마스크 알파가 임계값을 넘으면 지정 UV로 읽은 지도 색을 합성합니다. 최종 RGB는 출력 옵션에 따라 수동으로 sRGB 인코딩하거나 음수만 제거합니다. 일반 UI 스프라이트는 이 후처리와 별개로 다음 순서에 그려집니다. [미니맵 영역과 출력](../../../../../../../../android/stage7/app/src/main/shaders/composite.frag#L56) · [합성 유니폼 설정](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L1253)
