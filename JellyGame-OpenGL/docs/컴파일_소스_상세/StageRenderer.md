# StageRenderer.h · 공용 OpenGL 렌더링과 이미지 입출력

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`OpenGlResources.h`](src/OpenGlResources.h.md)

`StageRender` 네임스페이스는 스테이지 코드가 공유하는 GL 리소스, 단순 메시·HUD 셰이더 및 화면 저장을 제공합니다. `StageAsset`의 `Geometry`, `Vertex`, `Submesh`를 GPU에 올리고 Windows Imaging Component로 텍스처를 읽거나 PNG를 저장합니다. `fs`는 `std::filesystem` 별칭이며 `ComPtr`은 WIC 인터페이스의 COM 참조 수명 관리에 사용합니다. GPU 객체를 생성·사용·해제할 때에는 현재 스레드에 유효한 OpenGL 컨텍스트가 필요합니다. [헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L21) · [스테이지 진입 시 수명 배치](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L433)

## 텍스처와 수명 관리

| 심볼 | 역할 |
| --- | --- |
| `CheckImageResult()` | WIC 및 COM 호출의 `HRESULT`를 검사합니다. 실패하면 대상 경로와 오류 코드를 포함한 `std::runtime_error`를 던집니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L26) |
| `Texture` | 한 OpenGL 텍스처 이름을 `handle`에 보유하는 RAII 구조체입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L33) |
| `Texture::Texture()` | `glGenTextures()`로 텍스처 이름을 얻습니다. 포맷과 크기 지정은 사용자가 바인딩한 뒤 수행합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L35) |
| `Texture::~Texture()` | 보유한 GL 텍스처를 삭제합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L36) |
| `Texture::Texture(const Texture&)`, `Texture::operator=()` | 복사 생성과 복사 대입을 삭제해 같은 `handle`의 중복 소유를 방지합니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L37) |
| `WrapMode()` | Unity 텍스처 설정 `Repeat`를 `GL_REPEAT`, `Mirror`를 `GL_MIRRORED_REPEAT`로 변환합니다. 그 밖의 값은 `GL_CLAMP_TO_EDGE`를 사용합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L41) |
| `LoadTexture()` | WIC로 입력 이미지 첫 프레임을 RGBA 32비트로 디코딩하고, 각 축이 1–16384 픽셀인지 검사합니다. WIC의 첫 행이 화면 위쪽인 점을 고려해 행을 뒤집고, `srgb`에 따라 `GL_SRGB8_ALPHA8` 또는 `GL_RGBA8`에 올립니다. `point`와 `wrapU`, `wrapV`는 필터·반복 상태를 정하며 반환값은 텍스처의 `unique_ptr`입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L52) |
| `GlfwLifetime`, `GlfwLifetime::~GlfwLifetime()` | `glfwInit()` 성공 뒤 선언되어 스코프 종료 때 `glfwTerminate()`를 호출합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L323) |
| `ComLifetime`, `ComLifetime::~ComLifetime()` | `CoInitializeEx()` 성공 뒤 선언되어 스코프 종료 때 `CoUninitialize()`를 호출합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L327) |

## `MeshBuffer`, `Material`, `Draw`

| 심볼 | 역할 |
| --- | --- |
| `MeshBuffer` | GPU 메시와 CPU에 필요한 서브메시 범위·로컬 경계 상자를 소유합니다. `vao`는 속성 설정, `vertexBuffer`는 정점 데이터, `indexBuffer`는 32비트 삼각형 인덱스, `count`는 생성 시점 정점 수입니다. `submeshes`는 인덱스 구간 목록이고 `boundsMin`, `boundsMax`는 현재 정점의 축 정렬 경계 상자입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L89) |
| `MeshBuffer::MeshBuffer()` | 입력 `Geometry`의 정점·인덱스를 GPU에 업로드합니다. `dynamic`은 정점 버퍼의 `GL_DYNAMIC_DRAW` 사용 여부이며, 인덱스는 정적으로 올립니다. 속성 위치 0·1·2·3에 각각 위치·UV·법선·탄젠트를 연결하고 `SetBounds()`로 초기 경계를 구합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L91) |
| `MeshBuffer::~MeshBuffer()` | 인덱스 버퍼, 정점 버퍼, VAO 순서로 삭제합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L114) |
| `MeshBuffer::MeshBuffer(const MeshBuffer&)`, `MeshBuffer::operator=()` | GPU 객체 이름의 중복 소유를 막기 위해 복사 생성과 복사 대입을 삭제합니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L121) |
| `MeshBuffer::UpdateVertices()` | 입력 정점 수가 `count`와 다르면 예외를 던집니다. 기존 정점 버퍼를 `glBufferSubData()`로 덮어쓰고 로컬 경계를 갱신합니다. 정점 순서와 서브메시 토폴로지는 호출부에서 동일하게 유지합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L124) |
| `MeshBuffer::Draw()` | `slot`으로 `submeshes`를 검색하고, 해당 인덱스 구간을 `GL_TRIANGLES`로 제출합니다. `first`는 인덱스 번호에서 바이트 오프셋으로 변환합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L134) |
| `MeshBuffer::SetBounds()` | 비어 있지 않은 정점 목록에서 각 축의 위치 최솟값과 최댓값을 계산합니다. 빈 목록이면 현재 경계를 유지합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L146) |
| `Material` | 단순 셰이더에 전달할 `color`, UV 배율 `scale`, 이동 `offset`, 선택적인 공유 `texture`를 담습니다. 기본 색·배율은 1이고 이동은 0입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L162) |
| `Draw` | 하나의 월드 `model` 행렬, 공유 `mesh`, 슬롯별 `materials`를 묶는 드로 데이터입니다. 4스테이지 고급 패스는 이 공용 메시를 사용하고 자체 `Surface`를 구성합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L168) · [고급 패스 제출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L651) |

## `SampleProgram`과 GLSL

| 심볼 | 역할 |
| --- | --- |
| `SampleProgram` | 단색, 텍스처, SDF 텍스트용 공용 GL 프로그램입니다. `program`은 링크된 ID, `mvp`, `tint`, `mode`, `scale`, `offset`은 각각 MVP 행렬·틴트·그리기 모드·UV 배율·UV 이동의 uniform 위치입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L174) |
| `SampleProgram::SampleProgram()` | 두 인라인 GLSL 문자열을 컴파일하고 링크한 뒤 uniform 위치를 조회합니다. 프래그먼트 컴파일이 실패하면 이미 생성한 정점 셰이더를 정리한 뒤 예외를 다시 던지며, 링크 검사에서는 임시 셰이더를 삭제한 뒤 실패한 프로그램도 정리합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L176) |
| `vertex`의 `main()` | 정점 속성 위치 0·1에서 위치와 UV를 받고, `uvScale`·`uvOffset`을 적용한 UV와 `mvp`로 변환한 클립 좌표를 출력합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L178) |
| `fragment`의 `main()` | 모드 0은 `tint`, 1은 `image`의 정점 UV 샘플과 `tint`의 곱입니다. 나머지 모드는 아틀라스 알파를 SDF로 읽고 `fwidth()`와 `smoothstep()`으로 문자 경계의 알파를 부드럽게 계산합니다. [GLSL](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L190) |
| `SampleProgram::~SampleProgram()` | 보유 프로그램을 삭제합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L238) |
| `SampleProgram::SampleProgram(const SampleProgram&)`, `SampleProgram::operator=()` | 프로그램 이름의 중복 소유를 방지하기 위해 복사 생성과 복사 대입을 삭제합니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L239) |
| `SampleProgram::Apply()` | 프로그램을 활성화하고 전달된 변환, 재질 색·UV, 모드를 설정합니다. 텍스처 유닛 0에 재질 텍스처 또는 0을 바인딩한 뒤 실제 메시 제출은 호출부에 맡깁니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L242) |
| `SampleProgram::Compile()` | 전달한 스테이지 종류와 소스 문자열로 GL 셰이더를 컴파일합니다. 성공하면 이름을 반환하고, 실패하면 컴파일 로그를 읽고 셰이더를 삭제한 뒤 예외를 던집니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L255) |

## 화면 저장

| 함수 | 역할 |
| --- | --- |
| `Capture()` | 현재 읽기 프레임버퍼의 지정 크기 영역을 RGB 바이트로 읽습니다. 한 행에 별도 정렬 패딩이 없게 `GL_PACK_ALIGNMENT`를 1로 설정하고, 위쪽 행부터 PPM P6 바이너리로 기록합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L275) |
| `CaptureImage()` | 출력 경로 확장자가 정확히 `.png`이면 BGR 바이트를 읽어 행 순서를 뒤집고 WIC의 24비트 BGR PNG 프레임으로 인코딩합니다. 그 외에는 `Capture()`를 호출합니다. PNG 인코더의 포맷 협상 결과가 24비트 BGR인지 확인한 뒤 프레임과 인코더를 커밋합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageRenderer.h#L288) |
