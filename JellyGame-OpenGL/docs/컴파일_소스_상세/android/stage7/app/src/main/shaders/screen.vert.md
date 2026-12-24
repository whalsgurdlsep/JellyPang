# screen.vert — 버퍼 없는 화면 사각형

[현재 소스](../../../../../../../../android/stage7/app/src/main/shaders/screen.vert)

## 정점 생성

여섯 개의 0~1 좌표를 두 삼각형으로 배치합니다. `gl_VertexIndex`로 정점을 고르기 때문에 실제 UI·풀스크린 합성 패스에서는 정점 버퍼가 필요하지 않습니다. 이 0~1 좌표 자체는 `uv`로 프래그먼트에 보간됩니다. [모서리와 UV](../../../../../../../../android/stage7/app/src/main/shaders/screen.vert#L6)

## 화면 좌표

set 1/binding 0의 `rect`에 좌표 원점 `xy`와 크기 `zw`를 받습니다. 사각형 안의 정점을 구한 뒤 `* 2 - 1`로 클립 공간의 x/y를 만들고 z는 0, w는 1로 둡니다. 하늘·합성 패스는 전체 사각형을, 스프라이트는 UI 변환을 반영한 개별 사각형을 밀어 넣습니다. [클립 공간 변환](../../../../../../../../android/stage7/app/src/main/shaders/screen.vert#L10) · [스프라이트 드로](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L1289)
