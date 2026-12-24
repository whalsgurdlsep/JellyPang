# sky.frag — 큐브맵 하늘 배경

[현재 소스](../../../../../../../../android/stage7/app/src/main/shaders/sky.frag)

## 광선 구성

`screen.vert`에서 받은 UV를 -1~1의 화면 좌표로 바꾸고, `projection.xy`의 카메라 범위를 곱해 카메라 앞쪽 z=-1 광선을 만듭니다. 역뷰 행렬의 평행 이동을 무시하도록 w=0으로 변환하고 정규화합니다. C++는 카메라 FOV 절반의 탄젠트와 타깃 화면 비율로 가로·세로 범위를 채웁니다. [광선 변환](../../../../../../../../android/stage7/app/src/main/shaders/sky.frag#L12) · [카메라 유니폼](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L1161)

## 큐브맵 색

샘플 좌표의 Z를 반전하고 환경 회전을 적용해 원본 큐브맵 방향에 맞춥니다. 큐브맵 RGB에 환경 곱셈 색을 적용하고 알파는 1로 보냅니다. 같은 환경 색과 회전은 월드 재질의 간접 반사에도 전달됩니다. [텍스처와 유니폼](../../../../../../../../android/stage7/app/src/main/shaders/sky.frag#L2) · [월드의 환경 반사](../../../../../../../../android/stage7/app/src/main/shaders/texture.frag#L123)
