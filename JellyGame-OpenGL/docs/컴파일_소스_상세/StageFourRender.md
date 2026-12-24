# StageFourRender.cpp · 4~5스테이지 고급 렌더링

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`OpenGlWorldRenderer.cpp`](src/OpenGlWorldRenderer.cpp.md)

`StageFour::Passes`는 월드 드로 목록을 받아 메인 카메라와 미니맵을 각각 렌더링하고, 블룸·렌즈·비네트·톤 매핑과 미니맵 합성을 거쳐 기본 프레임버퍼에 출력합니다. `RenderPlay()`가 씬 상태와 애니메이션을 반영한 메시·변환을 제출하며, 이 소스는 재질 해석과 가시성 판정부터 GL 제출까지 담당합니다. GL 이미지 로딩과 메시 버퍼는 [StageRenderer](StageRenderer.md), GPU 계산은 [StageFourShaders](StageFourShaders.md)에 정의되어 있습니다. [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L717) · [Passes::State::Render](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L557)

## 공개 헤더와 `Passes`

| 심볼 | 역할 |
| --- | --- |
| `Item` | `source`는 레이어·재질·그림자 플래그를 가진 드로 JSON, `mesh`는 이미 GPU에 준비된 메시를 가리킵니다. `model`은 월드 변환이고 `player`는 플레이어 재질을 런타임 색으로 바꿀 대상인지 표시합니다. 포인터 멤버는 렌더 호출 동안 유효한 외부 데이터를 빌려 씁니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.h#L6) |
| `Frame` | `view`, `projection`, `camera`는 메인 카메라의 행렬과 위치입니다. `player`, `rotation`, `playerColor`는 플레이어 위치·회전·색입니다. `time`은 셰이더 시간, `delta`는 미니맵 추적 경과 시간입니다. `orthographic`은 카메라 투영 모드, `comparison`은 비교용 고정 뷰 여부, `originalColors`는 원본 플레이어 재질 색 사용 여부, `previewLens`는 렌즈 효과 강제 미리보기, `hideMinimap`은 화면 합성에서 미니맵 숨김입니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.h#L13) |
| `Passes` | 공개 인터페이스에서 `State`를 전방 선언하고 `state`의 `unique_ptr`로 구현과 GL 리소스의 수명을 관리합니다. [선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.h#L22) |
| `Passes::Passes()` | 데이터 경로, 시각 설정과 WIC 팩터리를 전달해 내부 `State`를 생성합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L1055) |
| `Passes::~Passes()` | 구현 파일에서 기본 정의되어, 완전한 타입인 `State`와 그 GL 리소스를 해제합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L1060) |
| `Passes::Render()` | `Item` 목록과 `Frame`, 출력 픽셀 크기를 `State::Render()`에 넘깁니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L1062) |
| `Passes::CaptureMinimap()` | 이전에 그린 미니맵을 지정 경로에 저장하도록 위임합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L1067) |
| `Passes::AdvanceMinimap()` | 전달한 플레이어 위치와 경과 초로 카메라 추적 상태만 갱신합니다. 캡처 워밍업이 렌더 없이 카메라를 움직일 때 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L1072) |
| `Passes::ResetCamera()` | 재시작에서 미니맵 추적 위치를 초기화하도록 위임합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L1077) |

## 익명 네임스페이스의 변환과 GL 객체

| 심볼 | 역할 |
| --- | --- |
| `waterKind`, `spriteKind` | 각각 GLSL 분기 번호 4와 5를 정의합니다. 물 표면의 변위·깊이 샘플링 및 스프라이트의 비조명 경로에 대응합니다. [상수](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L21) |
| `Linear()` | sRGB의 채널별 구간 함수를 적용하여 RGB를 선형 색으로 변환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L24) |
| `LinearColor()` | `Linear()`로 RGB를 변환한 뒤 입력 알파를 보존하여 `vec4`로 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L33) |
| `WorldVector()` | JSON의 3성분 벡터를 꺼내 `UnitySpace::ConvertVector()`로 월드 좌표계의 벡터로 변환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L38) |
| `BindTexture()` | 지정한 텍스처 유닛을 활성화하고, 이름을 해당 GL 타깃에 바인딩합니다. `GL_TEXTURE_2D`와 `GL_TEXTURE_CUBE_MAP`에 공통으로 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L43) |
| `Shader` | `handle`에 컴파일된 단일 GLSL 스테이지를 소유합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L49) |
| `Shader::Shader()` | GLSL 문자열을 지정한 스테이지 타입으로 컴파일합니다. 실패하면 로그를 수집하고 이름을 삭제한 뒤 예외를 던집니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L52) |
| `Shader::~Shader()` | 보유한 스테이지 이름을 삭제합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L67) |
| `Program` | `handle`에 링크된 프로그램을, `locations`에 uniform 이름별 위치를 저장합니다. 이름 키는 `std::string_view`이고 호출부는 문자열 리터럴이나 정적으로 보관되는 이름을 넘깁니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L73) · [멤버](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L144) |
| `Program::Program()` | 정점·프래그먼트 `Shader`를 만든 뒤 한 프로그램으로 링크합니다. 실패하면 링크 로그로 예외를 만들기 전에 프로그램을 삭제합니다. 임시 스테이지는 `Shader`의 소멸로 정리됩니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L75) |
| `Program::~Program()` | 링크된 프로그램 이름을 삭제합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L92) |
| `Program::Use()` | GL의 현재 프로그램을 이 객체의 `handle`로 지정합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L97) |
| `Program::Set()` | 현재 활성 프로그램에 이름으로 uniform을 기록합니다. `int` 오버로드는 플래그·샘플러 인덱스·정수, `float`는 실수, `vec2`·`vec3`·`vec4`는 성분 수에 맞는 벡터, `mat3`·`mat4`는 전치 없이 행렬을 전달합니다. [스칼라](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L102) · [벡터](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L112) · [행렬](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L127) |
| `Program::Location()` | uniform 위치를 이름으로 찾아 최초 요청 때 `glGetUniformLocation()` 결과를 캐시합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L138) |
| `Framebuffer`, `Framebuffer::Framebuffer()`, `Framebuffer::~Framebuffer()` | `handle`에 FBO 이름을 생성해 보유하고 소멸 시 삭제합니다. 첨부 텍스처와 크기는 `Target` 또는 `BloomTarget`이 관리합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L148) |
| `ScreenTriangle`, `ScreenTriangle::ScreenTriangle()`, `ScreenTriangle::~ScreenTriangle()` | 화면 패스에 필요한 빈 VAO를 `handle`에 소유합니다. 생성자는 VAO를 생성하고 소멸자는 삭제합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L161) |
| `ScreenTriangle::Draw()` | VAO를 바인딩하고 세 정점을 제출합니다. 정점 위치와 UV는 `screenVertex`에서 `gl_VertexID`로 계산합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L173) |

## 렌더 타깃

| 심볼 | 역할 |
| --- | --- |
| `Target` | `framebuffer`는 주 렌더 타깃, `copiedDepthFramebuffer`는 깊이 복사 전용 FBO입니다. `color`는 HDR 컬러, `depth`는 깊이 테스트용 텍스처, `copiedDepth`는 물 셰이더에서 읽는 깊이 스냅샷입니다. `width`, `height`는 타깃의 현재 픽셀 크기입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L180) |
| `Target::Allocate()` | 기존 텍스처 이름에 지정 크기와 포맷의 2D 저장소를 할당합니다. 깊이는 최근접, 컬러는 선형 필터를 사용하며, 두 축 모두 범위 밖 좌표를 가장자리로 고정합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L185) |
| `Target::Check()` | 현재 바인딩된 FBO가 완전한지 확인하고 실패하면 예외를 던집니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L196) |
| `Target::Resize()` | 크기가 바뀌면 24비트 깊이를 할당하고, `colorPass`이면 RGBA16F 컬러와 복사용 깊이도 붙입니다. 깊이 전용으로 사용하는 FBO의 읽기·쓰기 컬러 버퍼는 `GL_NONE`으로 설정합니다. 셋업 뒤 기본 FBO로 돌아갑니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L203) |
| `Target::Bind()` | 타깃의 FBO와 타깃 전체 크기의 뷰포트를 설정합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L227) |
| `Target::CopyDepth()` | 호출 시 읽기 FBO로 바인딩된 카메라 타깃에서 깊이만 복사 전용 FBO로 블릿합니다. 이후 쓰기 FBO를 본래 타깃으로 복원합니다. 렌더 중인 깊이 첨부와 샘플링 텍스처를 분리합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L233) |
| `BloomTarget` | `framebuffer`와 RGBA16F `color`, 현재 `width`, `height`를 묶어 블룸 단계 하나의 결과를 보유합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L241) |
| `BloomTarget::Bind()` | FBO를 바인딩하고 크기가 달라지면 텍스처 저장소·컬러 첨부를 갱신하여 완전성을 검사합니다. 지정 크기의 뷰포트를 적용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L246) |
| `BloomLevel` | 한 블룸 해상도에서 다운샘플 결과 `down`과 상위 단계 혼합 결과 `up`을 각각 저장합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L260) |

## `Surface`와 `Catalog`

`Surface`는 내보낸 Unity 재질을 GL 상태와 GLSL uniform에 필요한 값으로 풀어낸 구조체입니다. 기본값은 불투명·깊이 쓰기·뒷면 컬링을 쓰는 일반 표면입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L264)

| `Surface` 멤버 | 역할 |
| --- | --- |
| `kind`, `queue`, `cull` | 셰이더 분기 번호, 드로 순서용 렌더 큐, 컬링 설정입니다. `kind` 0은 일반 조명, 1은 하트 젤리, 2는 적 젤리, 3은 초콜릿, 4는 물, 5는 비조명 스프라이트, 6은 조명 젤리입니다. |
| `blend`, `depthWrite`, `clip`, `receiveShadows`, `needsDepth` | 투명 블렌드, 깊이 쓰기, 알파 컷, 그림자 수신, 카메라 깊이 스냅샷 필요 여부입니다. |
| `src`, `dst`, `srcAlpha`, `dstAlpha`, `blendEquation` | 블렌드에서 원본·대상 RGB와 알파에 적용할 인자 및 결합 연산입니다. |
| `albedo`, `normal`, `metal`, `emission`, `occlusion` | 기본색·법선·금속성/매끄러움·발광·주변광 차폐 텍스처의 GL 이름입니다. 이름 0은 해당 텍스처가 없음을 나타냅니다. |
| `base`, `second`, `fresnel`, `reflect`, `lightEmission`, `shallow`, `deep` | 기본·두 번째 젤리 색, 테두리·반사·발광 색, 얕은 물과 깊은 물의 색입니다. |
| `uvScale`, `uvOffset` | 기본 텍스처에 적용할 UV 배율과 이동입니다. |
| `metallic`, `smoothness`, `normalStrength`, `smoothnessFromAlpha`, `cutoff` | 금속성, 매끄러움, 법선의 강도, 매끄러움에 쓸 알파 채널 선택, 알파 컷 기준입니다. |
| `fresnelPower`, `reflectIntensity`, `reflectionSmoothness`, `reflectionScale` | 젤리 표면의 프레넬 지수와 주광 반사 하이라이트의 강도·매끄러움·기준값입니다. |
| `textureBrightness`, `colorBrightness`, `occlusionStrength` | 적 젤리 발광 기여, 하트 젤리의 두 색 혼합 보정, 차폐 텍스처의 강도입니다. |
| `waveSpeed`, `swellSpeed`, `liquidDepth`, `edgeDistortion`, `displacement` | 물의 법선 샘플 이동 속도, 정점 변위의 시간 속도, 깊이 색 혼합 기준, 가장자리에서 법선 효과가 증가하는 범위, 정점 변위 크기입니다. |
| `noiseScale`, `liquidTiling`, `liquidSpeed` | 초콜릿 노이즈의 좌표 확대, UV 타일 배율, 시간에 따른 좌표 이동 속도입니다. |

| `Catalog` 심볼 | 역할 |
| --- | --- |
| `Catalog` | `root`에서 에셋 파일을 찾고 `images`를 빌려 디코딩합니다. `assets`는 ID별 내보낸 에셋 기록, `surfaces`는 재질 ID별 해석 결과, `textures`는 파일·색 공간·필터·두 축 래핑의 조합으로 구분한 소유 텍스처 캐시입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L279) · [멤버](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L438) |
| `Catalog::Catalog()` | `map-assets.json`의 `assets` 배열을 읽고 ID별로 인덱싱합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L281) |
| `Catalog::TextureFile()` | 빈 경로면 0을 반환합니다. 처음 요청한 설정 조합이면 `LoadTexture()`로 읽고 밉맵을 생성합니다. Point·Trilinear·그 외로 축소 필터를 구분하며 GL 이름을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L290) |
| `Catalog::GetSurface()` | 재질 `id`로 캐시를 조회하고 없으면 `LoadSurface()`의 결과를 저장한 뒤 참조를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L307) |
| `Catalog::BlendFactor()` | 내보낸 블렌드 인자 정수를 OpenGL enum으로 매핑하고 범위를 벗어나면 `fallback`을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L315) |
| `Catalog::GetTexture()` | 에셋 ID가 등록된 `Texture2D`이면 디스크립터와 원본 경로를 조회합니다. 원본 경로가 비어 있으면 디코딩 파일을 쓰고 `linear`가 켜지면 sRGB 업로드를 끕니다. 조회 실패나 다른 에셋 타입에는 0을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L323) |
| `Catalog::LoadSurface()` | 재질 파일이 없으면 드로 JSON의 색·UV·텍스처로 표면을 만듭니다. 재질 파일이 있으면 셰이더 이름과 속성·키워드에서 표면 종류, 블렌드·깊이·컬링, 입력 텍스처와 표면별 수치를 추출합니다. 법선과 금속성·차폐 맵은 데이터 채널로 읽습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L338) |
| `LoadSurface()`의 `value`, `number`, `color` 람다 | `value`는 이름으로 4성분 값을 검색하고 누락 때 기본값을 반환합니다. `number`는 첫 성분, `color`는 선형 RGB로 변환한 값을 꺼냅니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L357) |
| `LoadSurface()`의 `texture`, `hasKeyword` 람다 | `texture`는 속성의 텍스처 ID를 `GetTexture()`에 넘깁니다. `hasKeyword`는 재질의 셰이더 키워드 목록에 이름이 있는지 검사합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L367) |

## 카메라와 드로 단위

| 심볼 | 역할 |
| --- | --- |
| `Camera` | `view`·`projection`은 변환 행렬, `position`·`forward`는 월드 위치·시선, `clear`는 선형 클리어 색입니다. `mask`로 레이어를 고르고 `clearFlags`로 스카이 패스를 허용합니다. `fov`는 스카이 시선 계산에 쓰이고 `orthographic`은 거리 계산을 비롯한 카메라 분기를 선택합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L445) |
| `Sprite` | 미니맵 아이콘의 `draw`에 GPU 메시·기본 모델 행렬을, `source`에 아이콘 JSON을, `surface`에 별도로 구성한 비조명 재질을 보유합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L454) |
| `Call` | 하나의 `mesh`와 `surface`, `model`, 정렬 기준인 월드 `center`, 서브메시 `slot`, 카메라 필터용 `layer`를 묶습니다. `cast`, `receive`는 그림자 옵션이고 `player`는 플레이어 색 적용 대상 표시입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L460) |
| `Visible()` | 로컬 AABB를 `padding`만큼 넓히고 모서리 8개를 클립 공간으로 보냅니다. 모든 모서리가 동일한 절두체 평면 밖이면 제외하고, 그 외에는 보수적으로 가시 상태를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L470) |

## `Passes::State`

| 멤버 | 역할 |
| --- | --- |
| `settings`, `map`, `post` | 전체 시각 설정과 미니맵 설정은 씬 JSON을 빌려 쓰고, 후처리 설정은 복사하여 보관합니다. |
| `catalog`, `images` | `catalog`가 월드 재질·텍스처를 해석하고 캐시합니다. `images`는 미니맵 캡처 인코딩에 사용하는 WIC 팩터리입니다. |
| `world`, `sky`, `bloom`, `compose` | 월드·깊이, 스카이, 블룸, 최종 합성 GL 프로그램입니다. |
| `main`, `minimap`, `shadows` | 메인과 미니맵의 HDR 컬러·깊이 타깃 및 두 카메라가 번갈아 사용하는 그림자 아틀라스입니다. |
| `pyramid`, `triangle`, `skyTexture` | 최대 6개 블룸 레벨, 화면 패스용 삼각형, 환경 큐브맵입니다. |
| `lightDirection`, `lightColor`, `ambientSky`, `ambientGround` | 방향광 벡터와 세기를 적용한 컬러, 환경광의 하늘·지면 색입니다. |
| `skyMultiplier`, `skyRotation`, `hasSky` | 큐브맵의 틴트·노출 배율과 Y 회전, 유효한 큐브맵의 로딩 여부입니다. |
| `probe`, `hasAmbientProbe` | 7개 `vec4`로 저장된 Unity 환경광 구면 조화 계수와 활성 여부입니다. |
| `lightProjections`, `splitRatios`, `shadowEnds`, `shadowSlopeBias`, `shadowCount` | 최대 4개 그림자 캐스케이드의 광원 투영 행렬, 분할 비율과 끝 거리, 기울기 보정 계수 및 사용 개수입니다. |
| `maskTexture`, `mapPosition`, `arrows`, `icons` | 미니맵 알파 마스크 이름, 선택적인 현재 추적 좌표, 플레이어 화살표 렌더러 ID 집합, 아이콘 메시·재질 목록입니다. |

[멤버 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L1032)

| 함수 | 동작 |
| --- | --- |
| `State::State()` | `Catalog`와 월드·스카이·블룸·합성 프로그램을 생성합니다. 환경 큐브맵과 유효한 환경광 프로브를 읽고, 미니맵 화살표 ID·아이콘 메시를 준비합니다. GL 최대 텍스처 크기 이내에 그림자 아틀라스를 잡아 깊이 비교를 설정하고, 그림자 분할과 고정 해상도 미니맵을 구성합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L491) |
| `State::Render()` | 화면 크기에 맞춰 메인 타깃을 조정하고 미니맵 추적 위치와 투영을 계산합니다. 같은 `Call` 목록으로 메인 그림자·메인 카메라, 미니맵 그림자·미니맵 카메라 순서로 그립니다. 그림자 아틀라스를 각 카메라에 맞춰 다시 채운 뒤 바로 소비합니다. 마지막에 메인 영상으로 블룸을 만들고 최종 화면에 합성합니다. 비교 또는 숨김 상태에는 화면에 미니맵을 합성하지 않습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L557) |
| `State::CaptureMinimap()` | 미니맵 타깃을 미니맵 크기의 뷰포트로 기본 FBO에 합성하고, 후처리를 끈 상태의 결과를 `CaptureImage()`에 전달합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L587) |
| `State::ResetCamera()` | `mapPosition`을 비워 다음 갱신이 내보낸 초기 위치 또는 현재 목표에서 시작하게 합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L593) |
| `State::AdvanceMinimap()` | 플레이어 위치에 내보낸 오프셋을 더해 목표를 구합니다. 이전 좌표에서 목표까지 `seconds * smooth`를 0–1로 제한한 비율로 보간합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L598) |
| `State::LoadSky()` | 내보낸 RGBA 실수 파일에서 큐브맵 6면을 정해진 순서로 읽어 RGBA16F로 올립니다. 선형 밉 필터와 seamless 큐브맵을 설정하고, 내보낸 틴트·노출·회전을 샘플 방향 및 컬러 보정에 사용할 값으로 변환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L608) |
| `State::ArrowTransform()` | 원래 화살표 위치·회전을 상쇄하고 플레이어 위치·회전과 아이콘 오프셋을 적용할 행렬을 반환합니다. `arrowOnlyYaw`면 초기 기울기를 유지한 채 앞 방향으로부터 계산한 Y축 회전 차만 적용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L636) |
| `State::MakeCalls()` | 제출 메시를 서브메시·재질이 함께 존재하는 슬롯으로 펼치고 월드 중심점과 레이어·그림자 플래그를 붙입니다. ID가 일치하면 화살표 변환을 적용합니다. 미니맵 아이콘은 큐에 추가하되 그림자를 주고받지 않습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L651) |
| `State::SetCamera()` | 카메라·조명·환경광·역투영·캐스케이드·샘플러 uniform을 `world`에 전달합니다. 컬러 패스는 그림자 아틀라스와 복사 깊이, 큐브맵을 바인딩하고 깊이 전용 패스는 그림자·카메라 깊이에 0을 바인딩합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L680) |
| `State::DrawCall()` | 모델의 감김 반전과 재질에 맞춰 컬링·블렌드·깊이 쓰기를 설정합니다. 역전치 법선 행렬, 모델·UV·텍스처·표면 파라미터를 보냅니다. 플레이어 하트 재질은 `originalColors`가 꺼져 있으면 `playerColor`를 반영합니다. 깊이 패스에서는 변위와 알파 컷에 필요한 값까지만 설정하고, 마지막에 해당 서브메시를 그립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L732) |
| `State::RenderShadows()` | 역투영으로 카메라의 근거리·원거리 범위를 구하고 설정된 그림자 거리 안에서 캐스케이드를 나눕니다. 각 구역의 중심을 광원 공간의 텍셀 그리드에 맞추고 직교 광원 카메라를 만듭니다. 하나의 캐스케이드는 아틀라스 전체를, 여러 개면 최대 4개의 사분면을 사용합니다. 레이어·그림자 플래그·표면 종류·절두체로 캐스터를 선별하여 깊이를 그립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L807) |
| `State::RenderCamera()` | 컬러·깊이를 지우고 조건이 맞으면 스카이부터 그립니다. 레이어와 절두체로 드로를 선별하고, 패스·렌더 큐·카메라 거리 순으로 안정 정렬합니다. `needsDepth`인 첫 드로 직전에 깊이를 복사하여 물이 이미 그려진 표면의 깊이를 샘플링할 수 있게 합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L864) |
| `RenderCamera()`의 `distance`, `pass` 람다 | `distance`는 직교 카메라에서 전방 투영 거리, 원근 카메라에서 위치 차의 제곱 길이를 계산합니다. `pass`는 불투명 일반·불투명 깊이 의존·블렌드에 0·1·2를 부여합니다. 같은 패스와 큐에서는 불투명을 가까운 순, 블렌드를 먼 순으로 정렬합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L894) |
| `State::RenderBloom()` | 비활성 설정에는 텍스처 이름 0을 반환합니다. 활성 상태에서는 메인 컬러를 단계마다 절반 해상도로 줄이고 첫 레벨에 밝기 문턱을 적용합니다. 낮은 해상도부터 되올라오며 `scatter`로 혼합한 최종 블룸 텍스처를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L924) |
| `State::Composite()` | 기본 FBO에 sRGB 변환을 켜고 화면 삼각형을 그립니다. 입력 컬러·블룸에 렌즈, 비네트, Neutral 톤 설정을 제공하고, 미니맵 표시에 필요한 캔버스 배율·앵커·피벗·회전·콘텐츠 영역·UV·마스크를 계산해 최종 셰이더에 전달합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFourRender.cpp#L965) |
