# StageFourShaders.h · 4~5스테이지 GLSL 프로그램

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`OpenGlWorldShaders.h`](src/OpenGlWorldShaders.h.md)

`StageFour` 네임스페이스의 인라인 문자열을 `Passes::State` 생성자가 런타임에 OpenGL 3.3 프로그램으로 링크합니다. `world`는 `#version 330 core`, `noiseGlsl`, 월드 정점 또는 프래그먼트 본문을 이어 붙입니다. `sky`, `bloom`, `compose`는 각각의 프래그먼트와 공통 `screenVertex`를 조합합니다. [헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L3) · [프로그램 구성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L491)

## 화면 삼각형과 정점 보조 함수

| 심볼 | 역할 |
| --- | --- |
| `screenVertex` | 스카이·블룸·합성 화면 패스가 공용으로 쓰는 정점 셰이더 문자열입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L4) |
| `screenVertex`의 `main()` | `gl_VertexID` 0–2에서 화면보다 큰 단일 삼각형의 위치를 계산합니다. 화면 안에서 보간된 `uv`가 0–1에 걸치며, 메시 정점 속성 없이 화면을 덮습니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L6) |
| `noiseGlsl` | 월드 정점·프래그먼트 소스 두 곳에 공통으로 붙는 2차원 그래디언트 노이즈 코드입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L13) |
| `noiseDirection()` | 입력 격자 좌표를 289 주기로 제한하고 다항 해시를 적용해 해당 셀의 결정적인 2차원 단위 그래디언트를 반환합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L14) |
| `gradientNoise()` | 좌표를 격자 셀과 소수 부분으로 나누고, 인접 네 꼭짓점에서 구한 그래디언트의 내적을 5차 보간하여 연속적인 스칼라 노이즈를 구합니다. 최종 결과를 0.5만큼 이동합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L22) |
| `worldVertex` | 월드 메시와 그림자 깊이 패스가 공유하는 정점 셰이더 본문입니다. 위치·UV·법선·탄젠트를 `MeshBuffer`가 정의한 속성 위치 0–3에서 받습니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L34) |
| `worldVertex`의 `main()` | 물이면 모델 변환을 적용한 XZ와 시간·UV 노이즈로 만든 높이를 로컬 값에 기록한 뒤 모델 행렬을 적용합니다. UV, 월드 위치·법선·탄젠트, 뷰 공간 앞쪽 거리를 넘깁니다. 그림자 패스에서는 클립 좌표를 구하기 전에 광원 방향과 법선에 따라 캐스터 위치에 깊이·법선 바이어스를 적용합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L49) |

## `worldFragment`와 조명 함수

`worldFragment`는 카메라 컬러 패스에 선형 RGB·알파를 출력하고, 그림자 패스에는 알파 컷을 먼저 적용하여 깊이에 기록될 프래그먼트를 정합니다. `SetCamera()`와 `DrawCall()`이 `surfaceKind`, 조명·카메라 상태와 텍스처를 제공합니다. [셰이더 본문](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L69) · [카메라 uniform](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L680) · [재질 uniform](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L732)

| 함수 | 입력과 결과 |
| --- | --- |
| `environment()` | 샘플 방향 `ray`와 밉 레벨 `lod`를 받습니다. 큐브맵이 있으면 Z 부호를 뒤집고 회전한 방향으로 명시 밉을 샘플링하며 틴트·노출을 적용합니다. 큐브맵이 없으면 방향의 Y에 따라 하늘과 지면 환경광을 보간합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L99) |
| `ambient()` | 법선 `n`에서 방향별 환경광을 구합니다. 프로브가 있으면 Unity 좌표에 맞춘 법선으로 7개 구면 조화 계수를 평가하고 음수 성분을 제한합니다. 프로브가 없으면 하늘·지면 색의 보간과 흐린 환경맵 샘플을 더합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L105) |
| `shadow()` | 그림자를 받는 픽셀의 카메라 거리로 캐스케이드를 골라 월드 위치를 그림자 아틀라스 좌표로 옮깁니다. 경계 패딩과 수신면 기울기 바이어스를 적용하고, `softShadows`이면 3×3 깊이 비교 샘플을 평균냅니다. 그림자 거리 끝 10% 구간과 `shadowStrength`를 이용해 직접광에 곱할 가시도를 반환합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L117) |
| `tangentToWorld()` | 입력 탄젠트를 법선에 직교화하고 길이가 작으면 예비 축을 선택합니다. 탄젠트 부호를 포함한 TBN으로 탄젠트 공간 법선을 월드로 변환합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L147) |
| `unpackNormal()` | 텍셀의 RG를 -1–1 범위로 옮겨 강도를 적용하고, 양의 Z를 복원한 뒤 정규화합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L155) |
| `worldFragment`의 `main()` | UV 변환과 기본색·알파 컷을 처리합니다. 그림자면 여기서 끝내고, 컬러 패스면 앞뒷면과 카메라 투영에 맞춰 법선·시선 방향을 계산합니다. 비조명과 젤리·초콜릿·물의 표면 분기를 적용한 뒤 조명 경로에서는 직사광, 그림자, 환경광·반사, 차폐 및 발광을 합산합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L161) |

| `surfaceKind` | 컬러 패스의 동작 |
| --- | --- |
| 0 | 기본·법선·금속성·차폐·발광 텍스처와 재질 값을 이용하는 공용 조명 경로입니다. |
| 1 | 하트 젤리의 두 기본색을 텍스처 반전값으로 섞고 프레넬 테두리와 주광 반사 하이라이트를 더합니다. 결과를 불투명으로 즉시 출력합니다. |
| 2 | 적 젤리는 기본 텍스처에 프레넬·반사를 섞은 색을 공용 조명 입력으로 사용합니다. 그 색에 `textureBrightness`를 곱한 발광을 추가합니다. |
| 3 | 초콜릿은 시간에 따라 움직이는 노이즈의 스크린 미분과 월드 위치의 스크린 미분으로 표면 법선을 변화시킵니다. |
| 4 | 물은 `cameraDepth`의 복사 깊이를 `invProjection`으로 복원하고, 현재 표면까지의 시선 깊이에 대한 두께를 계산합니다. 직교 카메라 분기는 표면 깊이 대신 고정값 1을 사용합니다. 두께로 얕은 색·깊은 색을 혼합하고, 두 파장으로 이동하는 노멀 맵과 가장자리 감쇠를 적용합니다. |
| 5 | 비조명 스프라이트는 기본색과 텍셀의 곱을 즉시 출력합니다. 투명 표면은 샘플 알파를 사용합니다. |
| 6 | 조명 젤리는 금속성 맵의 R과 재질 금속성 값을 곱하며, 공용 조명 결과에 젤리 프레넬 색을 더합니다. |

공용 조명 경로에서는 재질 매끄러움에 선택된 텍스처 알파를 곱하고 거칠기를 도출합니다. 기본색과 금속성으로 확산색과 정반사색을 나누고, 방향광의 직접광에는 `shadow()`를, 간접광에는 차폐 맵의 G를 적용합니다. 환경 반사는 거칠기에 맞는 큐브맵 밉을 사용하며 출력 알파는 `transparentSurface`가 켜졌을 때 표면 알파를 사용합니다. [젤리 분기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L171) · [물·초콜릿 분기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L193) · [공용 조명](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L219)

## 스카이·블룸·합성

| 심볼 | 역할 |
| --- | --- |
| `skyFragment` | 카메라의 `clearFlags`가 스카이를 요구하고 큐브맵이 있을 때 월드 뒤에 그리는 배경 셰이더 문자열입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L246) · [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L872) |
| `skyFragment`의 `main()` | UV와 `skyFov`로 카메라 공간 시선을 구성하고 `invView`의 회전 성분으로 월드 방향을 구합니다. 방향의 Z를 뒤집고 `skyRotation`을 적용해 큐브맵을 샘플링한 뒤 `multiplier`로 색과 노출을 조정합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L254) |
| `bloomFragment` | HDR 메인 컬러의 밝은 성분을 추출·축소하고, 다른 해상도의 텍스처와 혼합하는 블룸 프래그먼트 셰이더입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L260) · [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L924) |
| `bloomFragment`의 `main()` | `pixel` 간격으로 중심·네 사선의 가중 평균을 계산합니다. 모드 0은 가장 밝은 RGB 성분에 완만한 문턱을 적용하고, 모드 1은 필터 결과를 그대로 사용하며, 모드 2는 낮은 해상도 `distantImage`와 `scatter` 비율로 합칩니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L268) |
| `composeFragment` | 메인 또는 캡처용 미니맵 컬러를 입력으로 받아 화면에 쓰는 최종 프래그먼트 문자열입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L288) · [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L965) |
| `neutralCurve()` | RGB 성분별 유리함수 곡선을 구합니다. `main()`은 기준 밝기 5.3의 곡선값으로 흰색 배율을 계산해 Neutral 톤 매핑에 사용합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L300) |
| `distortion()` | 렌즈가 켜진 경우 중심·축·배율로 샘플 UV를 옮기고 반지름 및 강도의 부호에 따라 `tan` 또는 `atan` 기반 왜곡을 적용합니다. 중심 반지름이 매우 작을 때에는 반지름으로 나누는 계산을 건너뜁니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L305) |
| `composeFragment`의 `main()` | 왜곡한 UV로 메인 영상과 블룸을 읽고 비네트와 Neutral 톤 매핑을 적용합니다. 미니맵은 원래 화면 UV를 픽셀 좌표로 바꾸고 앵커·회전·콘텐츠 영역을 반영한 위치에서 합성합니다. 설정에 따라 마스크 텍스처의 알파 또는 원형 경계를 사용하며, 최종 RGB를 음수가 되지 않게 제한합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourShaders.h#L316) |
