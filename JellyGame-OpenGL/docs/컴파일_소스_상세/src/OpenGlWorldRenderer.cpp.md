# `OpenGlWorldRenderer.cpp`

Windows의 OpenGL 3.3에서 Unity 장면의 월드, 그림자, 큐브맵, 미니맵과 후처리를 조립하는 파일입니다. `Passes::State`가 프로그램, 프레임버퍼, 텍스처 캐시 및 카메라 추적 상태를 관리하고 `Passes`가 외부 API를 노출합니다. [현재 소스](../../../src/OpenGlWorldRenderer.cpp#L489)

## 자원과 머티리얼

- `Shader`, `Program`, `Framebuffer`, `ScreenTriangle`은 각각 GLSL 컴파일 객체·프로그램·FBO·화면 삼각형용 VAO를 관리합니다. 프로그램은 uniform 위치를 이름별로 캐시합니다. `Target`은 RGBA16F 색과 깊이, 카메라 깊이 사본을 갖습니다. 타깃의 크기가 바뀔 때 FBO를 구성하고 완전성을 검사합니다. `BloomTarget`은 블룸 단계에 색 텍스처 하나를 사용합니다. [OpenGL 자원](../../../src/OpenGlWorldRenderer.cpp#L49)
- `Catalog`는 `map-assets.json`과 머티리얼·텍스처 레코드를 해석합니다. 텍스처의 캐시 키에 경로, sRGB, 필터, 두 축의 wrap이 포함됩니다. 머티리얼에는 셰이더 이름으로 결정한 표면 종류와 Unity의 blend, cull, queue, alpha clip, depth write, shadow 수신 설정을 반영합니다. 해당 레코드가 없으면 원본 드로 데이터의 색·UV·텍스처를 사용합니다. [콘텐츠 카탈로그](../../../src/OpenGlWorldRenderer.cpp#L264)
- 상태 생성 시 큐브맵·환경광 계수, 주광원, 미니맵 카메라·화살표·아이콘·마스크, 최대 네 개의 그림자 캐스케이드를 준비합니다. 큐브맵은 바이너리의 여섯 면을 RGBA16F로 업로드해 밉맵을 만들고 tint·노출·회전을 적용합니다. [상태 초기화](../../../src/OpenGlWorldRenderer.cpp#L491) · [큐브맵 업로드](../../../src/OpenGlWorldRenderer.cpp#L608)

## 프레임 제출과 패스 순서

| 순서 | 흐름 |
| --- | --- |
| 카메라와 목록 | 미니맵 카메라가 플레이어와 장면 오프셋을 추적합니다. 비교 프레임은 목표 위치를 즉시 씁니다. `MakeCalls()`가 제출된 메시를 서브메시·머티리얼 단위로 나누고 미니맵 표시를 추가합니다. 화살표는 설정에 따라 캐릭터의 yaw만 따라갑니다. |
| 본 화면 그림자 | 카메라 절두체를 깊이로 나누고 광원 좌표에서 텍셀 크기에 맞춰 투영 중심을 고정합니다. 레이어·그림자 caster 플래그와 프러스텀을 검사해 깊이 아틀라스에 그립니다. |
| 본 화면 월드 | HDR 색·깊이 FBO를 지우고 필요한 경우 큐브맵을 배경으로 그립니다. 레이어와 AABB를 검사하고 패스·렌더 큐·거리로 정렬합니다. 불투명은 가깝게, 투명은 멀리서부터 그립니다. |
| 미니맵 | 미니맵 카메라 기준으로 그림자와 월드를 렌더합니다. 본 화면과 다른 Unity 레이어 마스크를 사용합니다. HUD에서 미니맵을 숨겨도 이 구현의 미니맵 패스는 구성된 렌더 순서에 포함됩니다. |
| 블룸과 최종 합성 | 본 화면 HDR 텍스처를 초기 임계값 처리한 뒤 최대 6단까지 축소·확대합니다. 최종 삼각형에 렌즈 왜곡, 블룸, 비네트, Neutral 톤 매핑과 미니맵 마스크·회전·사각형을 적용합니다. 화면 색 변환은 기본 프레임버퍼의 sRGB 설정을 사용합니다. |

[렌더 순서](../../../src/OpenGlWorldRenderer.cpp#L557) · [드로 목록](../../../src/OpenGlWorldRenderer.cpp#L651) · [그림자](../../../src/OpenGlWorldRenderer.cpp#L807) · [월드 정렬과 깊이](../../../src/OpenGlWorldRenderer.cpp#L864) · [후처리](../../../src/OpenGlWorldRenderer.cpp#L924)

## 깊이와 진단

`RenderCamera()`는 깊이 샘플이 필요한 표면의 첫 드로에서 불투명 장면의 깊이를 별도 텍스처로 복사합니다. 물 셰이더가 렌더 타깃에 동시에 붙어 있는 깊이를 읽지 않도록 하기 위함입니다. `DrawCall()`은 머티리얼에 맞춰 컬링·알파·깊이 상태를 바꾸고, 반사 변환에서 면의 앞뒤와 탄젠트 부호를 맞춥니다. 플레이어 Heartbear의 색은 원본색 비교가 아닌 경우 런타임 색을 반영합니다. `CaptureMinimap()`은 후처리와 미니맵 HUD를 제외하고 미니맵 텍스처 자체를 프레임버퍼에 복사해 이미지로 저장합니다. [드로 상태](../../../src/OpenGlWorldRenderer.cpp#L680) · [미니맵 캡처](../../../src/OpenGlWorldRenderer.cpp#L587)

[월드 GLSL](OpenGlWorldShaders.h.md) · [Windows 게임에서의 장면 제출](WindowsGameClient.cpp.md)
