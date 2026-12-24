# `UnitySamplePreview.cpp`

Unity Game 씬의 1단계 실행 표본으로 메시·카메라·글리프·바닥 히트·프레임 시간을 검증하는 Windows 코드입니다. 플레이 규칙을 연결하지 않고 내보낸 샘플을 재현하는 경로입니다. [현재 소스](../../../src/UnitySamplePreview.cpp#L138)

## CPU 바닥 검증

`VerifyFloorHit()`는 내보낸 플레이어 위치에서 아래로 레이를 쏩니다. `BoxHitDistance()`는 상자의 역모델로 원점과 방향을 옮겨 세 축의 진입·이탈 범위를 교차합니다. `MeshHitDistance()`는 `assets.json`에서 `meshId`를 찾고 변환한 삼각형과 레이의 교차 거리 중 가장 가까운 양수 값을 구합니다. 검출 위치를 Unity의 표본 위치와 비교하며 허용 거리는 0.001입니다. [레이 교차 계산](../../../src/UnitySamplePreview.cpp#L33) · [표본 검증](../../../src/UnitySamplePreview.cpp#L94)

## 초기화와 화면

1. `sample.json`과 `engine.json`을 읽고 바닥 검증을 먼저 실행합니다. GLFW·GLAD와 WIC를 초기화하고 캡처가 요청되면 창을 표시하지 않습니다.
2. `draws`의 Unity 변환과 메시·머티리얼을 읽습니다. 플레이어 표본에는 `previewOffsetY`를 반영합니다. 공유 텍스처는 파일 경로로 재사용합니다. 글리프 쿼드는 정점·인덱스로 바꾸고 폰트 아틀라스와 묶습니다.
3. 원본 카메라 위치·회전을 변환하고 뷰를 구성합니다. 프레임버퍼 비율로 직교 또는 투영 행렬을 설정하고, 모델 행렬의 방향에 따라 면 컬링을 바꿉니다. 월드 뒤에 깊이 테스트를 끄고 기준 해상도의 폭·높이 매칭 지수로 계산한 UI 배율을 적용하여 글리프를 합성합니다. [장면 리소스](../../../src/UnitySamplePreview.cpp#L138) · [카메라와 UI](../../../src/UnitySamplePreview.cpp#L205)

## 시간과 출력

실행 중 P의 눌림 전환으로 게임 시간 배율을 0과 1 사이에서 바꿉니다. 캡처 경로에서는 0.045초의 진행과 0.1초의 일시정지 표본을 동일하게 투입합니다. CSV가 요청되면 `FrameClock`의 프레임·물리 스텝·단계·델타·게임/UI 시간을 저장합니다. 캡처는 PPM으로 한 프레임을 저장한 후 종료하며, 일반 경로는 SwapBuffers를 호출합니다. 그래픽 오류나 파일 오류는 `RunStageOneSample()`이 출력하고 종료 코드 1로 바꿉니다. [시간과 캡처](../../../src/UnitySamplePreview.cpp#L218)

[OpenGL 공용 자원](OpenGlResources.h.md) · [CLI 연결](main.cpp.md)
