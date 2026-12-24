# shadow.frag — 알파를 반영한 그림자 깊이 패스

[현재 소스](../../../../../../../../android/stage7/app/src/main/shaders/shadow.frag)

## 출력과 입력

컬러 출력을 정의하지 않고 rasterization 깊이만 사용합니다. set 2/binding 0에서 알베도, set 3/binding 0에서 재질의 UV 스케일·오프셋과 알파 설정을 받습니다. 공용 `mesh.vert`가 내보낸 UV 중 V축은 샘플 시 반전합니다. [바인딩](../../../../../../../../android/stage7/app/src/main/shaders/shadow.frag#L1)

## 알파 컷아웃

`alpha.x`가 0 이상일 때 샘플 알파에 `alpha.y` 재질 알파를 곱해 임계값보다 낮은 프래그먼트를 폐기합니다. 값이 음수이면 알파 검사를 건너뛰고 깊이 테스트를 진행합니다. 컷아웃 이미지의 투명한 구멍이 그림자에 채워지는 일을 줄이며, 이후 월드 셰이더가 이 패스의 깊이 텍스처를 샘플링합니다. [조건과 깊이 패스](../../../../../../../../android/stage7/app/src/main/shaders/shadow.frag#L9) · [그림자 드로](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L1100)
