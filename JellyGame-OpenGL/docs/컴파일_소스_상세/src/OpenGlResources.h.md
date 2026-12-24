# `OpenGlResources.h`

Windows의 WIC 이미지 디코드·PNG 인코드, OpenGL 텍스처·메시·셰이더와 캡처 보조 기능을 모은 인라인 구현입니다. Unity에서 추출한 CPU 데이터를 OpenGL 장치 객체로 변환하는 경계입니다. [현재 소스](../../../src/OpenGlResources.h#L21)

## 이미지와 메시

| 구성 | 처리 |
| --- | --- |
| `Texture` | 텍스처 이름을 생성·삭제하는 복사 불가 소유 객체입니다. `WrapMode()`는 `Repeat`와 `Mirror`를 직접 매핑하고 그 외는 가장자리 제한을 사용합니다. |
| `LoadTexture()` | WIC 첫 프레임을 32비트 RGBA로 변환하고 0 또는 16384를 넘는 변 길이를 거부합니다. 행을 뒤집고 sRGB 여부에 따라 내부 포맷을 `GL_SRGB8_ALPHA8` 또는 `GL_RGBA8`로 지정하며 Point/Linear 필터와 두 축의 wrap을 적용합니다. |
| `MeshBuffer` | VAO와 정점·인덱스 버퍼를 소유합니다. 위치 0, UV 1, 법선 2, 탄젠트 3으로 어트리뷰트를 구성하고 서브메시별 최초 인덱스와 개수를 보유합니다. |
| `UpdateVertices()`, `Draw()` | 정점 수가 일정한 스킨 버퍼를 갱신하고 AABB를 다시 계산합니다. 드로 시 서브메시의 최초 인덱스를 바이트 오프셋으로 바꿉니다. |
| `Material`, `Draw` | 색·UV 스케일/오프셋·공유 텍스처·공유 메시와 모델 행렬로 드로 자료를 표현합니다. |

[텍스처 업로드](../../../src/OpenGlResources.h#L33) · [메시 업로드와 드로](../../../src/OpenGlResources.h#L89)

## 셰이더·캡처·종료

`SampleProgram`은 GLSL 330을 사용하며 `Apply()`가 MVP와 머티리얼 uniform을 설정합니다. 모드 0은 단색, 1은 텍스처와 tint의 곱, 그 외는 아틀라스 알파의 거리 경계에서 미분에 따라 글리프의 가장자리를 부드럽게 처리합니다. 초기 셰이더 실패는 컴파일·링크 로그를 포함한 예외이고, 성공한 프로그램은 소멸자에서 삭제합니다. [샘플 셰이더](../../../src/OpenGlResources.h#L174)

`Capture()`는 RGB readback을 화면 위→아래 순서의 PPM으로 씁니다. `CaptureImage()`는 확장자가 `.png`인 경우만 WIC 인코더로 BGR PNG를 작성합니다. 두 경로 모두 OpenGL의 아래쪽 원점과 저장 이미지의 위쪽 원점 차이를 처리합니다. `GlfwLifetime`과 `ComLifetime`은 시작 성공 후 생성되는 스코프 정리 도우미입니다. 그래픽 객체의 생성·갱신·소멸은 호출자의 현재 OpenGL 컨텍스트가 유효해야 합니다. [이미지 캡처와 lifetime](../../../src/OpenGlResources.h#L275)
