# StageTwoRender.cpp · 2~5스테이지 플레이 실행과 화면 제출

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`WindowsGameClient.cpp`](src/WindowsGameClient.cpp.md) · [`GlfwPlayPlatform.cpp`](src/GlfwPlayPlatform.cpp.md)

`RunPlayScene()`은 [StageTwoRender.h](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.h#L6)가 제공하는 공개 진입점입니다. `main`의 실행 옵션을 받아 `play.json`을 검사하고, 내보낸 데이터를 검증하거나 GLFW 창을 열어 게임 루프를 실행합니다. 2·3스테이지는 `SampleProgram`으로 월드를 직접 그립니다. 4·5스테이지는 월드 메시와 카메라를 `StageFour::Passes`에 전달하며, 5스테이지는 여기에 `StageFive::Presentation`의 화면·입력·오디오 전이를 연결합니다. [호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L137) · [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L837)

## 공개 진입점과 내부 검증 함수

| 함수 | 입력, 출력과 호출 대상 |
| --- | --- |
| `RunPlayScene()` | `root`의 `play.json`을 읽고 요청한 `stage`가 `wholeMap`·`visual` 데이터 포함 여부와 일치하는지 검사합니다. `trace`가 있으면 CSV를 열고, `verify`가 켜지면 2스테이지는 `VerifyPlay()`, 3 이상은 `StageThree::VerifyMap()`을 실행합니다. 시각 자료가 있는 4·5스테이지는 `VerifyVisualData()`와 `VerifyGrownScale()`을, 5스테이지는 `Presentation::Verify()`도 호출합니다. 일반 실행에는 캡처 경로 `capture`, 저울 배치 옵션 `scaleCheckpoint`, 비교 또는 캡처 화면 이름 `view`를 `RenderPlay()`에 넘깁니다. 정상 종료는 0이고 예외는 표준 오류에 기록한 뒤 1을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L837) |
| `RunPlayScene()`의 `report` 람다 | 로그가 열려 있을 때만 이벤트의 순번·이름·값을 CSV 한 줄로 쓰고 즉시 플러시합니다. 검증 경로와 플레이 경로에 같은 이벤트 형식을 제공합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L854) |
| `VerifyVisualData()` | 미니맵이 256×256이고 메인 카메라와 마스크가 다르며 화살표 ID가 있는지 검사합니다. 큐브맵 파일 길이, 천 계수 수와 내보낸 매핑 오차, Idle·Walk·Jump의 유효한 타임라인 및 각 포즈의 정점 수·인덱스 일치를 검사합니다. 워크 포즈는 `VerifyWalkingCloth()`에도 전달합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L792) |
| `VerifyVisualData()`의 `require` 람다 | 전달한 검증식이 거짓이면 조건별 메시지로 `std::runtime_error`를 던집니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L794) |
| `VerifyWalkingCloth()` | 초기 메시와 워크 포즈를 입력받아 60Hz로 20초간 루프 재생하고 `Cloth::Update()`를 수행합니다. 모델의 선형변환을 적용한 스키닝 포즈와 변형 메시에서 각각 최저 Y를 구해, 추가 하강량이 콜라이더 스킨과 플레이어 스케일의 곱을 넘는지 검사합니다. 성공 시 검증 프레임 수를 이벤트로 남깁니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L752) |

## 익명 네임스페이스의 메시와 재질

| 심볼 | 역할 |
| --- | --- |
| `PlayGraphics` | `images`는 빌려 쓰는 WIC 팩터리, `root`는 내보내기 경로 기준, `simpleMaterials`는 공용 단순 재질 로딩 여부입니다. `meshes`와 `textures`는 파일 경로 문자열로 키를 잡고 GL 리소스를 공유합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L23) |
| `PlayGraphics::GetMesh()` | 파일 캐시가 비어 있을 때 `LoadGeometry()`로 기하를 읽어 `MeshBuffer`를 만들고 공유 포인터를 반환합니다. `id`는 로딩에 전달하며 캐시 키는 `file`입니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L30) |
| `PlayGraphics::LoadDraw()` | 내보낸 `localToWorld`, `meshFile`, `id`에서 `Draw`의 모델 행렬과 메시를 구성합니다. 단순 재질 모드에서는 재질 색·UV·텍스처를 읽고 텍스처 로딩 오류에 렌더러 ID를 붙입니다. 재질이 적은 경우 서브메시 수만큼 기본값을 채웁니다. 고급 패스에서는 메시와 모델 행렬을 준비하고 재질 해석은 `StageFour::Catalog`에 맡깁니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L39) |
| `WorldDraw` | 정적 지형 또는 물리에 의해 움직이는 월드 렌더러 기록입니다. `draw`는 기본 GL 데이터, `source`는 원본 드로 JSON, `scale`은 저울의 높이 보정 여부, `id`는 렌더러 ID, `bodyId`는 연동할 물리 바디 ID입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L72) |
| `JellyDraw` | 젤리의 `draw`, Unity 좌표에서 변환한 `start`, 선택적 이동 클립 `motion`, 드로 JSON `source`를 담습니다. 초기 배치 젤리와 스폰 템플릿에 같은 형식이 사용됩니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L79) |
| `LoadJellyDraw()` | `draw`, `position`, 선택적인 `agent.motion`을 읽어 `JellyDraw`를 구성합니다. `motion`과 `source`의 포인터는 호출자가 소유하는 JSON을 가리킵니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L86) |
| `AnimatedMesh()` | 클립 길이·주파수·파일 목록에서 현재 샘플 인덱스를 골라 `GetMesh()`에 넘깁니다. 반복이면 시간을 클립 길이로 감고, 끝 인덱스는 마지막 프레임으로 제한합니다. 프레임이 없거나 길이가 0 이하이면 널 포인터를 반환합니다. 젤리 이동과 푸딩에 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L95) |
| `RenderDraw()` | 모델 행렬의 반전 여부에 맞춰 앞면 감김을 지정합니다. 슬롯별 재질에 호출 시 받은 RGB 색을 곱하고, `viewProjection * model`과 재질을 `SampleProgram`에 설정해 텍스처 유무에 따라 모드 0 또는 1로 메시를 제출합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L267) |

## `PlayerVisual`과 동적 플레이어 메시

`PlayerVisual`은 모터의 이동 모드를 렌더링 클립 시간으로 변환하고, 샘플링·전이·천 변형을 거친 정점을 동적 메시로 업로드합니다. `root`와 빌려 쓰는 `visual`에서 파일·설정을 조회합니다. `rest`는 초기 기하, `mesh`는 매 프레임 갱신하는 GPU 메시, `cloth`는 [천 시뮬레이션](StageFourMotion.md), `frames`는 경로별 CPU 포즈 캐시입니다. `pose`와 `blendFrom`은 현재 포즈와 전이 출발 포즈입니다. `mode`는 유지 중인 시각 클립, `motorMode`는 직전 입력 이동 모드, `time`은 클립 경과 초, `transition`은 교차 전이 시간입니다. `wasScaling`은 스케일 전환 종료를 검출하고 `failed`는 실패 시 천 비활성 처리를 한 번으로 제한합니다. [클래스](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L107) · [멤버](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L255)

| 함수 | 역할 |
| --- | --- |
| `PlayerVisual::PlayerVisual()` | 플레이어 초기 기하를 읽어 동적 `MeshBuffer`를 생성하고, `visual.cloth`의 이동 한계·감쇠·강성·복구 프레임을 `Cloth`에 전달합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L109) |
| `PlayerVisual::Update()` | 비교 뷰면 지정 시간의 Idle 또는 Jump 포즈를 바로 올리고, 일시정지면 현재 메시를 반환합니다. 일반 실행에서는 점프 발생을 모터 모드의 상승 전이로 판정하고 Jump·Walk에 종료 조건을 적용합니다. 클립이 바뀌면 마지막 포즈부터 교차 전이합니다. 스케일 전환이 끝나고 천이 재바인딩되는 동안에는 Idle의 첫 포즈를 샘플링합니다. 마지막으로 로컬 중력으로 천을 갱신하고 동적 메시 참조를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L117) |
| `PlayerVisual::Reset()` | 천, 두 포즈 배열, 클립 모드·시간·플래그를 초기화하고 정점을 초기 메시로 되돌립니다. 게임 재시작 시 호출됩니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L173) |
| `PlayerVisual::DisableCloth()` | 최초 실패 프레임에 `failed = true`인 `Cloth::Update()`를 요청해 시뮬레이션 이력을 비웁니다. 실패 애니메이션의 메시 파일 선택은 `RenderPlay()`에서 수행합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L186) |
| `PlayerVisual::ExitTime()` | 지정 모드에 설정된 `playerTransitions.exitSeconds`를 조회하며, 전이 설정이 없으면 0을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L195) |
| `PlayerVisual::AtWalkExit()` | Walk 종료 시각이 0 이하이면 즉시 종료를 허용합니다. 양수이면 현재 시간과 다음 시간이 반복 클립에서 해당 종료 위상을 사이에 두는지 검사합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L201) |
| `PlayerVisual::Interpolate()` | 두 `Vertex`의 위치를 보간합니다. 길이가 충분한 법선·탄젠트 보간값을 정규화하고, 탄젠트의 부호 성분은 도착 정점에서 가져옵니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L211) |
| `PlayerVisual::Pose()` | 프레임 경로별 `Geometry`를 지연 로딩하며 캐시에 둔 참조를 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L224) |
| `PlayerVisual::Sample()` | 클립 시간과 샘플 주파수로 인접 포즈 두 개를 찾고, 초기 메시와 정점 수가 같은지 검사합니다. 첫 포즈의 정점 복사본에 정점별 보간을 적용해 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L234) |

## HUD와 키 입력

| 심볼 | 역할 |
| --- | --- |
| `Glyph` | `uvMin`, `uvMax`는 아틀라스 영역, `bearing`은 기준선 대비 오프셋, `size`는 글리프 크기, `advance`는 다음 글자까지의 가로 이동량입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L279) |
| `AddQuad()` | 낮은·높은 좌표와 UV 경계로 정점 4개와 인덱스 6개를 `Geometry` 끝에 덧붙입니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L284) |
| `Hud` | `glyphs`에 문자별 레이아웃 데이터를, `text`에 SDF 아틀라스를 포함한 재질을 보유합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L293) · [멤버](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L377) |
| `Hud::Hud()` | 아틀라스를 선형 색 공간 RGBA 텍스처로 읽고 내보낸 문자 메트릭을 글자 키로 등록합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L295) |
| `Hud::DrawHud()` | 화면 비율에 맞춘 720 기준 직교 좌표에서 타이머, 목표 색·레벨, 플레이어 레벨·점수, 우유 접촉 표시를 구성합니다. 일시정지·성공·실패 패널을 함께 구성하며 배경은 단색 모드, 문자는 SDF 모드로 그립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L306) |
| `Hud::Advance()` | 글자의 가로 이동량을 반환합니다. 아틀라스에 없는 문자는 `A` 이동량의 절반을 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L343) |
| `Hud::AddText()` | `A` 높이에 맞춰 크기를 조정하고, 가운데 정렬이면 전체 이동량의 절반만큼 시작 X를 왼쪽으로 옮깁니다. 아틀라스에 등록된 문자마다 쿼드를 추가하며 미등록 문자는 배치 간격만 진행합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L349) |
| `Hud::DrawGeometry()` | 입력 인덱스 전체를 서브메시 하나로 지정한 뒤 임시 `MeshBuffer`를 생성하고, 재질과 모드를 적용하여 그립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L368) |
| `Keyboard` | `previous`에 GLFW 키별 직전 눌림 상태를 보관합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L381) |
| `Keyboard::Press()` | 현재 키 상태를 이전 값과 비교해 새로 눌린 프레임에만 `true`를 반환합니다. 조회 후 해당 키의 이전 값을 갱신합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L384) |
| `Keyboard::Read()` | WASD와 방향키의 연속 상태로 이동 축을 만들고, Space·P·O·R 및 1–5 키의 눌림 전이로 점프·정지·디버그 명령을 구성합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L392) |
| `Keyboard::Read()`의 `held` 람다 | 같은 방향에 대응하는 두 키 중 하나라도 눌렸는지 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L394) |

## `RenderPlay()`의 실행 순서

`RenderPlay()`는 씬 JSON과 데이터 경로, 캡처·체크포인트 옵션, 이벤트 콜백, 비교 화면 이름 및 5스테이지 여부를 받습니다. 창이 닫히거나 캡처를 저장하면 0을 반환합니다. 초기화·로딩·GL 오류는 외부 `RunPlayScene()`에서 처리합니다. [함수 시작](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L413)

1. **비교 화면과 GL 초기화**. 4스테이지 비교 이름은 `visual.cases`에서 찾습니다. `lens`, `perspective`, `map-turn`에 별도 사례가 없으면 첫 사례에서 시작합니다. GLFW 3.3 Core 컨텍스트, GLAD, COM과 WIC를 준비합니다. 캡처용 창은 숨기며, GL 리소스가 컨텍스트보다 먼저 소멸하도록 객체를 구성합니다. [초기화](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L416)
2. **씬 준비**. `PlayGraphics`·`SampleProgram`·`Hud`는 공통으로 생성합니다. 4 이상은 `Passes`·`PlayerVisual`, 5는 `Presentation`도 구성합니다. 지형·초기 젤리·전체 맵 스폰 템플릿·푸딩 클립을 읽고, 플레이어의 내보낸 드로 행렬에서 스폰 행렬을 역으로 곱해 런타임에 재결합할 자식 보정을 얻습니다. `Game`에 넘기는 이벤트 람다는 CSV `report`와 프레젠테이션으로 이벤트를 전달합니다. [씬 준비](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L460)
3. **게임 시간 진행**. 캡처에는 시드 `47`, 대화형 실행에는 시간 기반 시드를 사용합니다. 체크포인트 옵션은 플레이어를 저울에 배치합니다. 비교 화면이 아닌 월드 캡처는 고정 60Hz로 120스텝을 미리 진행하며, 이때 미니맵 위치와 플레이어 변형도 함께 갱신합니다. 라이브 루프는 키 입력·프레젠테이션 명령·재시작을 처리하고 `Game::Advance()`를 호출합니다. 도움말 화면에서는 HUD 시간이 멈추는 동안에도 월드를 갱신하도록 예외 입력을 넘깁니다. [워밍업](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L508) · [프레임 루프](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L539)
4. **카메라와 모델 제출**. 비교 사례가 있으면 고정 위치·크기·회전을 참조하고, 일반 실행에서는 현재 게임 카메라와 플레이어 상태를 사용합니다. 모델 행렬에는 지형 물리 오프셋·저울 깊이·로터 변환을 반영합니다. 푸딩·젤리·실패 애니메이션은 해당 프레임 메시를 선택하고, 일반 플레이어는 `PlayerVisual`의 동적 메시를 사용합니다. `submit` 람다는 고급 패스용 `StageFour::Item`을 추가하거나 공용 셰이더로 즉시 제출합니다. [카메라](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L614) · [제출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L642)
5. **합성과 출력**. 고급 패스에는 카메라·플레이어·시간·비교 플래그를 전달합니다. 이후 5스테이지 화면 또는 비교 모드가 꺼진 일반 실행의 HUD를 그립니다. 월드 렌더링을 마친 뒤 GL 오류를 검사합니다. 캡처면 이미지를 저장한 뒤 종료하며, 4스테이지 캡처는 별도의 `.minimap` 이미지도 저장합니다. 대화형 실행은 버퍼를 교환해 다음 프레임으로 넘어갑니다. [합성과 캡처](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L717)
