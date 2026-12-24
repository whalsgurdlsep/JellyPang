# StageFive.cpp — 타이틀부터 결과까지의 화면 흐름

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`GameUi.cpp`](src/GameUi.cpp.md) · [`ScreenFlow.cpp`](src/ScreenFlow.cpp.md) · [`OpenGlUiRenderer.cpp`](src/OpenGlUiRenderer.cpp.md)

`StageFive::Presentation`은 타이틀·프롤로그·로딩·HUD·설정·도움말·결과 화면을 합성합니다. GLFW에서 받은 프레임 입력을 화면 상태 전이와 명령으로 바꾸고, `StageTwo::Game`의 상태와 이벤트를 HUD·효과·오디오에 반영합니다. `StageTwoRender.cpp`의 `RenderPlay()`가 `Presentation`을 소유하며, 세션 재시작·정지와 월드 렌더링을 연결합니다. [공개 헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.h#L6) · [생성 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L463) · [프레임 루프](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L539)

## 입력과 출력

| 항목 | 역할 |
| --- | --- |
| `root/presentation.json` | `layers`는 이름, PNG 상대 경로, 정규화 사각형, 버튼 영역과 연출 값을 제공합니다. `clips`는 오디오 생성자에 전달하고 `showScore`는 점수 글리프 사용을 결정합니다. Unity 내보내기가 `Main`·`Game` 씬의 UI와 오디오 원본을 읽어 저장합니다. [초기화](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L232) · [내보내기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L35) · [매니페스트 저장](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L245) |
| 프레임 입력 | `Update()`는 `GLFWwindow*`, 실제 프레임 경과 초 `seconds`, 실패 애니메이션 중 게임 화면의 패널 열기를 제한하는 `blockGameActions`를 받습니다. [입력 읽기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L520) · [호출 인자](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L544) |
| 게임 상태와 렌더 입력 | `Draw()`는 `StageTwo::Status`, 프레임버퍼 너비·높이, 월드의 `viewProjection`, 플레이어 위치와 `goalReached`를 받습니다. `HandleEvent()`는 게임 이벤트, `SetFootsteps()`는 이동·우유 접지 여부, `ShowResult()`는 확정된 별 개수를 받습니다. [공개 시그니처](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.h#L18) · [게임 이벤트 연결](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L508) · [후처리와 UI](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L720) |
| 출력 | `Update()`는 `Command`를 반환합니다. `Draw()`는 텍스처 쿼드와 오버레이를 OpenGL로 그립니다. `State::Report()`는 화면 변경을 `Ui.<화면 이름>` 이벤트로 남기며 값은 `0`입니다. 사운드는 `Audio`로 재생 요청을 전달합니다. [화면 이벤트](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L294) · [입력과 명령](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L520) · [화면 합성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L632) |

## 타입과 내부 상태

| 타입 | 멤버와 책임 |
| --- | --- |
| `Screen` | 화면 상태 열거형입니다. `Title`, `FirstLoading`, `Menu`, `TitleHelp`, `TitleAudio`, `TitleExit`, `Prologue`, `GameLoading`, `Game`, `Settings`, `GameAudio`, `Help`, `Result`, `GameMenu`가 있습니다. 열거 순서로 `screenNames`의 렌더·보고용 이름과 대응하며, `Game`부터 월드 위에 합성합니다. [열거형](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.h#L7) · [이름 배열](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L22) · [월드 판정](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L510) |
| `Command` | `None`은 별도 요청 없이 프레임을 진행합니다. `Restart`는 첫 진입 또는 재시도의 세션 초기화를 요청하고, `Exit`는 렌더 루프 종료를 요청합니다. `Title`은 타이틀 복귀에 따른 효과·오디오·호버 초기화를 나타내며 대기 중인 월드 데이터는 다음 게임 진입 때 `Restart`로 초기화합니다. [열거형](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.h#L11) · [명령 처리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L582) · [세션 재시작과 종료](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L549) |
| `Rect` | 화면 영역의 왼쪽 아래 `origin`과 `size`를 보유합니다. `Contains()`는 양쪽 경계를 포함해 점이 영역에 있는지 검사하고, `Center()`는 `origin + size × 0.5`를 반환합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L26) |
| `Flow` | `screen`은 현재 화면, `menuParent`는 `GameMenu`를 닫을 때 돌아갈 화면, `elapsed`는 현재 화면의 경과 시간입니다. `page`는 0부터 시작하는 프롤로그 장 번호, `stars`는 결과 별 개수입니다. `firstLoadingSeconds`, `gameLoadingSeconds`, `resultSeconds`, `slides`는 첫 로딩, 게임 입장 로딩, 결과 버튼 잠금, 프롤로그 각 장 전환의 기준 시간입니다. 생성 시 첫 로딩·결과·프롤로그 시간은 레이어 데이터로 채우며 게임 입장 로딩은 `0.15초`입니다. [필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L43) · [데이터 적용](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L254) |
| `Layer` | `rect`는 그릴 영역, `file`은 PNG 경로, `texture`는 로드된 텍스처, `hits`는 버튼 이름별 영역입니다. `slide`는 이동·로딩 연출 인자, `worldOffset`은 월드 기준 효과 오프셋, `seconds`는 레이어의 지속 시간 또는 시작 지연입니다. `order`는 로딩 아이템 드로 순서, `poolSize`는 효과의 초기 슬롯 수입니다. `alpha`와 `scale`은 효과의 투명도·크기 샘플이며 `scale`은 첫 로딩 레이어의 애니메이션 파라미터 배열로도 쓰입니다. 생성자는 `worldOffset` 필드가 있는 경우 `worldOffset`, `alpha`, `scale`을 함께 읽습니다. 내보내기 타입은 해당 멤버들을 레이어에 포함합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L211) · [파싱](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L237) · [내보내기 타입](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L461) |
| `Presentation` | 화면 UI의 공개 클래스입니다. 비공개 `State`를 `std::unique_ptr<State> state`로 소유합니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.h#L13) |

### `Presentation::State` 필드

| 멤버 | 역할 |
| --- | --- |
| `images`, `audio`, `quad`, `report` | 호출자가 제공한 WIC 이미지 팩터리 포인터, 재생용 `Audio`, 화면에 반복해서 그릴 단위 쿼드 메시, 선택적인 이벤트 콜백입니다. |
| `showScore`, `flow`, `entryFade` | 점수 표시 설정, 화면 상태, 게임 재진입 시 검은 페이드를 그릴 남은 초입니다. |
| `soundRandom`, `volumes`, `hoverProgress` | `soundRandom`은 `mix`·`mix2` 중 재생할 음원을 뽑는 `std::mt19937`입니다. `volumes`는 배경음과 효과음의 슬라이더 값이며 각각 `0.5`에서 시작합니다. `hoverProgress`는 메뉴 카드별 호버 보간값입니다. |
| `layers`, `loadingItems`, `projection` | 이름별 레이어 저장소, `order`로 정렬한 로딩 항목의 이름 뷰, 정규화 Canvas 좌표를 클립 공간으로 변환하는 행렬입니다. |
| `keys`, `mouse`, `extraMouse`, `slider`, `pressed` | 이전 프레임의 키, 왼쪽 버튼, 오른쪽 또는 가운데 버튼 상태를 저장합니다. `slider`는 드래그 중인 슬라이더의 이름, `pressed`는 왼쪽 버튼을 처음 누른 영역 이름입니다. |
| `effects` | 흡수·성장·축소 순으로 구성한 세 벡터입니다. 각 벡터는 슬롯별 경과 초를 저장하며 `-1`은 빈 슬롯입니다. |

[상태 필드 정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L478)

### 내부 상수와 보조 함수

| 이름 | 역할 |
| --- | --- |
| `cardNames`, `effectNames`, `screenNames`, `referenceAspect` | 메뉴 카드 네 개와 효과 세 종류의 레이어 이름, 열거형 순서에 맞춘 화면 이름 14개, 입력과 렌더링이 공유하는 `1280/720` 기준 화면비입니다. `GameAudio`의 레이어와 이벤트 이름은 `audio`입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L20) |
| `ReadRect(source)` | JSON `x`·`y`·`width`·`height`를 `Rect`로 바꿉니다. 레이어의 그림 사각형과 버튼 영역이 같은 표현을 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L38) |
| `MakeQuad()` | 좌표와 UV가 `0~1`인 정점 네 개, 두 삼각형의 인덱스 여섯 개와 드로 범위를 구성합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L170) |
| `OutCubic(time)` | 시간을 `[0, 1]`로 제한해 끝으로 갈수록 느려지는 3차 보간을 계산합니다. 로딩 진입, 프롤로그 이미지 이동, 결과 별 이동에 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L176) |
| `OutBack(time)` | 종료값을 잠깐 넘어서되 최종값 `1`로 끝나는 보간을 계산합니다. 카드 호버 확대와 결과 별 확대에 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L182) |
| `OutBounce(time)` | 로컬 `segment` 람다의 2차 식을 네 시간 구간에 적용해 결과 패널 이동 끝에서 튀는 모션을 계산합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L188) |
| `Curve(samples, progress)` | 제한된 진행률을 샘플 배열 인덱스로 바꾸고 인접 두 점을 선형 보간합니다. 화면 효과의 투명도와 크기에 사용하며 호출되는 배열에는 하나 이상의 샘플이 필요합니다. Unity 내보내기는 효과별로 각각 41점을 기록합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L204) · [샘플 생성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L331) |
| `ResultName(stars)` | 별 개수를 붙여 `result-0`, `result-2`, `result-3` 같은 레이어 조회 이름을 만듭니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L224) |

## 화면 전이와 입력

`Flow::Set(next)`는 화면을 대입하고 `elapsed`를 0으로 초기화합니다. `Flow::Update(seconds, any, back, menu, button)`는 먼저 경과 시간을 더하고 아래 전이를 적용합니다. `any`는 새 키 또는 마우스 버튼 눌림, `back`은 Escape, `menu`는 Tab, `button`은 클릭이 확정된 UI 버튼 이름입니다. 명령을 반환하지 않는 분기는 `Command::None`으로 끝납니다. [상태 전이 구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L51) · [입력 해석](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L520)

| 현재 화면 | 조건 | 다음 화면 또는 명령 |
| --- | --- | --- |
| `Title` | 새 키 또는 왼쪽·오른쪽·가운데 마우스 눌림 | `FirstLoading` |
| `FirstLoading` | 첫 로딩 시간 경과 | `Menu` |
| `Menu` | `StartBtn` / `HelpBtn` / `OptionBtn` / `ExitBtn` 또는 Escape | `page`를 0으로 설정하고 `Prologue` / `TitleHelp` / `TitleAudio` / `TitleExit` |
| `TitleHelp`, `TitleAudio`, `TitleExit` | `exit` / Escape 또는 `close` | `Exit` 명령 / `Menu`. 실제 타이틀 레이어 중 `exit` 영역은 `TitleExit`에 있습니다. |
| `Prologue` | 현재 장의 슬라이드 시간이 지난 뒤 새 입력 | 다음 장으로 이동하고 경과 시간을 0으로 재설정합니다. 세 번째 장에서는 `GameLoading`으로 전환합니다. |
| `GameLoading` | `0.15초` 경과 | `Game`으로 전환하며 `Restart` 반환 |
| `Game` | Escape 또는 `settings` / `help` / Tab | `Settings` / `Help` / 현재 화면을 `menuParent`에 기록하고 `GameMenu` |
| `Settings` | Escape·`close`·`continue` / `audio` / `retry` / `exit` / Tab | `Game` / `GameAudio` / `GameLoading` / `Exit` 명령 / `menuParent`를 저장하고 `GameMenu` |
| `GameAudio` | Escape 또는 `close` | `Settings` |
| `Help` | Escape 또는 `close` | `Game` |
| `Result` | 연출 잠금 시간 이후 `retry` / 연출 잠금 시간 이후 `exit` / Tab | `GameLoading` / `Exit` 명령 / `menuParent`를 저장하고 `GameMenu`. Tab에는 결과 버튼의 시간 조건이 적용되지 않습니다. |
| `GameMenu` | `title` / `exit` / Escape·Tab·`close` | `Title`로 전환하며 `Title` 반환 / `Exit` 명령 / `menuParent`로 복귀. `Result`로 돌아오는 경우 `Set()`이 진입 경과시간도 초기화합니다. |

[타이틀·프롤로그·게임 진입](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L57) · [설정·도움말·결과 전이](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L109) · [타이틀 버튼 영역](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L83)

`Presentation::Update()`는 왼쪽 버튼을 처음 누른 UI 영역을 저장하고, 창에 포커스가 있으며 같은 영역에서 놓았을 때 클릭을 확정합니다. 오른쪽과 가운데 버튼은 합쳐서 새 눌림 감지에 사용합니다. 포인터 좌표는 창의 가운데에 맞춘 16:9 영역을 기준으로 정규화하고 Y축을 뒤집습니다. 볼륨 슬라이더는 누른 동안 가로 위치로 값을 업데이트하고, 메뉴 카드의 호버는 프레임 시간에 따라 약 `0.2초` 기준으로 진행 또는 되돌아갑니다. 화면이 바뀌면 눌림과 드래그를 취소하고 전이를 보고합니다. `FirstLoading`·`GameLoading`을 빠져나오는 자동 전환에는 버튼음을 재생하지 않습니다. 그 외 화면이 바뀌면 `button` 이름이 있을 때 `click`, 없을 때 `button`을 재생합니다. 같은 화면 안에서의 프롤로그 장 넘김이나 화면을 그대로 두고 반환하는 종료 명령은 이 전환음 조건에 들어가지 않습니다. [입력과 전이 후 처리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L520)

## 프레임·게임 시간과 이벤트 흐름

1. `RenderPlay()`가 GLFW 시간을 읽어 `Presentation::Update()`를 먼저 호출합니다. `Update()`는 `entryFade`를 프레임 경과 초만큼 줄이고 `Game`에서 페이드가 남거나 실패 애니메이션 중이면 `Flow::Update()`를 건너뜁니다. UI 효과는 현재 화면이 `Game` 또는 `Help`일 때 프레임당 최대 `1/3초`만 진행합니다. 이 경과 시간은 게임 타이머의 감소량과 독립적입니다. [렌더 루프 시간](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L539) · [UI 시간 처리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L571)
2. `Restart`·`Title` 명령에서 효과 슬롯을 비우고 배경음을 재시작합니다. `Title`은 카드 호버를 초기화하며, `Restart`는 `entryFade`를 `1초`로 설정합니다. `RenderPlay()`는 `Restart`에 맞춰 새 시드로 `Game::Restart()`를 호출한 프레임에는 `Game::Advance()`에 `0초`를 넘깁니다. `Exit`는 즉시 루프를 종료합니다. [UI 초기화](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L582) · [세션 명령](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L549) · [진입 프레임](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L584)
3. `Game`에서 페이드가 끝나면 플레이어 입력을 적용합니다. 그 전에도 게임 세계는 갱신할 수 있습니다. `Help`에서는 입력을 비우고 월드 갱신을 계속하며 `suspendTimer`로 남은 시간만 고정합니다. 월드가 있는 다른 패널에서는 플레이 중 세션을 일시정지합니다. `FrameClock`은 게임 시간에 스케일·최대 델타를 적용해 고정 물리와 프레임 갱신을 진행하고, UI 단계에는 별도의 비스케일 시간을 전달합니다. [입력과 일시정지 분기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L568) · [게임 갱신](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoGame.cpp#L221) · [시간 분리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/FrameClock.h#L25) · [남은 시간 분기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L235)
4. 게임 이벤트 콜백은 기록용 `report`와 `Presentation::HandleEvent()`에 같은 이벤트를 전달합니다. `SuccessResult`에서 성공음을 재생한 뒤 렌더 루프가 확정 상태를 읽어 `ShowResult(stars)`를 호출합니다. 시간 초과는 `Failing`으로 전환하며 `FailureAnimationStarted`에서 실패음을 재생합니다. 비스케일 업데이트가 실패 애니메이션 콜백 시점에 도달하면 `Failure`가 확정되고, 렌더 루프가 `Result`를 표시합니다. `Help`에서도 확정 상태가 나오면 결과 화면으로 전환할 수 있습니다. [이벤트 전달](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L508) · [성공과 실패 판정](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L218) · [실패 애니메이션 콜백](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRules.cpp#L249) · [결과와 발소리 적용](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L587)

| `HandleEvent()`의 이벤트 | 화면 효과 | 오디오 |
| --- | --- | --- |
| `JellyAbsorbed` | `SpawnEffect(0)`으로 흡수 효과를 생성합니다. | `soundRandom`으로 `mix`와 `mix2` 중 하나를 고릅니다. |
| `GrowthStarted` | `SpawnEffect(1)`로 성장 효과를 생성합니다. | `growth`를 재생합니다. |
| `ShrinkStarted` | `SpawnEffect(2)`로 우유 축소 효과를 생성합니다. | 호출 없음 |
| `Jump` | 호출 없음 | `jump`를 재생합니다. |
| `SuccessResult` | 결과 화면은 렌더 루프가 설정합니다. | `clear`를 재생합니다. |
| `FailureAnimationStarted` | 게임 규칙이 실패 애니메이션을 시작합니다. | `fail`을 재생합니다. |

`HandleEvent()`는 이벤트 이름을 사용하며 수치 인자는 이 구현에서 쓰이지 않습니다. 발소리는 이벤트 표와 별도로 `Game` 화면, `Outcome::Playing`, 이동 모드 `Move`가 모두 성립할 때만 재생을 요청합니다. 접지 중인 우유 여부는 `IsSteppingMilk()`에서 얻습니다. [이벤트 매핑](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L607) · [프레임 발소리 조건](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L587) · [오디오 문서](StageFiveAudio.md)

## `Presentation::State` 내부 함수

| 함수 | 역할 |
| --- | --- |
| `State(root, images, manifest, silent, report)` | `Audio`와 쿼드를 만들고, 레이어·영역·애니메이션 파라미터를 읽습니다. 효과 오프셋은 `UnitySpace::ConvertVector()`를 거칩니다. 프롤로그·로딩·결과 시간을 적용하고 효과 풀을 `poolSize`만큼 준비합니다. 타이틀, 안내, 로딩, 프롤로그, 메뉴와 버튼 영역이 있는 레이어 텍스처를 미리 읽고, `loading-item-*`를 등록해 `order`로 정렬합니다. 배경음을 시작하고 타이틀을 보고합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L232) |
| `Get(name)` | 레이어 정의를 이름으로 반환합니다. 누락 시 해당 이름이 포함된 `std::runtime_error`를 던집니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L276) |
| `GetTexture(name)` | 레이어의 텍스처를 처음 요청할 때 WIC와 `LoadTexture()`로 읽어 캐시합니다. 텍스처 래핑은 두 축에 `GL_CLAMP_TO_EDGE`를 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L285) |
| `Report(screen)` | 콜백이 있으면 `Ui.`를 앞에 붙인 화면 이벤트와 값 `0`을 전달합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L294) |
| `Hit(point)` | 메뉴에서는 카드의 내보낸 `rect`를 검사합니다. 게임은 `hud-buttons`, 결과는 별 개수에 맞는 결과 레이어를 사용합니다. 결과 등장 시간에는 빈 이름을 반환하고, 다른 경우 해당 레이어의 `hits`에서 일치하는 버튼 이름을 찾습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L301) |
| `ApplyVolume(music, value)` | `volumes`에 배경음 또는 효과음 값을 저장하고 `Audio::SetVolume()`에 적용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L332) |
| `SpawnEffect(index)` | 해당 효과 풀에서 `-1`인 슬롯을 `0초`로 초기화합니다. 빈 슬롯이 없으면 새 슬롯을 추가합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L338) |
| `AdvanceEffects(seconds)` | 활성 슬롯에 시간을 더하고 레이어의 지속 시간이 끝나면 `-1`로 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L349) |
| `DrawQuad(program, name, rect, tint)` | 투영 행렬에 위치·크기를 적용하고 색상과 선택적인 텍스처를 머티리얼에 넣어 단위 쿼드를 그립니다. 빈 이름이면 텍스처 없는 사각형을 그립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L361) |
| `DrawLayer(program, name, offset, scale, tint)` | 레이어 사각형에서 중앙 기준 크기 변경과 위치 오프셋을 적용하고 `DrawQuad()`에 전달합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L374) |
| `DrawNumbers(program, numbers, position, scale)` | 글리프에 맞는 `clock-*` 텍스처를 사용합니다. 숫자와 쌍점의 간격을 각각 `22/1280`, `12/1280`으로 계산하고 한 줄을 지정한 X에 가운데 정렬합니다. 원본 글리프의 Y값과 기준선 `0.943`의 차이를 보존합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L383) |
| `DrawVolumes(program, name)` | `bgm`과 `sfx`의 버튼 영역에서 막대의 채움 폭을 슬라이더 값에 비례해 적용하고, 같은 위치에 손잡이 텍스처를 그립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L403) |
| `DrawMenu(program)` | 메뉴 배경과 카드 네 장을 그립니다. 호버값과 `OutBack()`으로 카드 크기를, 호버값에 비례해 RGB 밝기를 변경합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L425) |
| `DrawLoading(program, elapsed)` | 메뉴 위에 첫 로딩 배경을 가로로 진입·이탈시키고, 로딩 아이템을 지연 시간과 레이어 순서에 맞춰 그립니다. 배경의 `scale`은 진입·유지·이탈 시간 세 개, 아이템의 `scale`은 시작·유지·이탈 시 크기와 세 구간 시간, 흔들림 강도·횟수를 전달합니다. 아이템은 진입 시 나타나고, 유지 중 감쇠하는 사인 진동을 보이며, 이탈 시 투명해집니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L435) · [파라미터 내보내기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L46) |
| `DrawHud(program, status, goalReached)` | 남은 시간을 0 이상으로 제한한 뒤 내림해 `MM:SS`로 표시하고, 설정에 따라 점수를 추가합니다. 목표 색·레벨, 현재 색·레벨, 목표 충족 체크와 버튼을 그립니다. 현재 색은 8비트 채널을 정규화한 뒤 `pow(2.2)`로 선형 RGB에 가깝게 변환해 적용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L457) |

## `Presentation` 공개 함수

| 함수 | 역할 |
| --- | --- |
| `Presentation(root, images, silent, report)` | `presentation.json`을 읽어 `State`를 생성합니다. OpenGL 컨텍스트와 WIC 팩터리를 만든 렌더 루프가 호출합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L498) · [호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L450) |
| `~Presentation()` | 기본 정의된 소멸자이며 내부 `state`의 수명을 종료합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L503) |
| `GetScreen()`, `HasWorld()` | `GetScreen()`은 현재 화면을 반환합니다. `HasWorld()`는 `Screen::Game` 이상의 열거값을 월드 합성 대상으로 판정합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L505) |
| `PlaysGame()`, `ShowsMinimap()` | 두 헤더 인라인 함수입니다. `PlaysGame()`은 현재 `Game` 화면 여부를 반환하고 `ShowsMinimap()`은 이를 그대로 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.h#L24) |
| `AcceptsGameInput()` | `Game` 화면이며 `entryFade`가 끝난 경우 게임 입력을 허용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L515) |
| `Update(window, seconds, blockGameActions)` | GLFW 입력과 UI 시간을 한 프레임 진행하고, 필요한 경우 `Flow::Update()`에 전이를 맡깁니다. 볼륨·호버·전환음·페이드·효과와 명령을 위의 프레임 흐름에 따라 처리합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L520) |
| `ShowResult(stars)` | 별 개수를 저장하고 `Flow::Set(Result)`로 결과 애니메이션의 시작 시간을 초기화한 뒤 `Ui.result`를 보고합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L600) |
| `HandleEvent(event, value)` | 게임 이벤트에서 화면 효과와 효과음 요청을 생성합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L607) |
| `SetFootsteps(moving, milk)` | `Audio::SetFootsteps()`로 이동·우유 접지 상태를 전달합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L627) |
| `Draw(program, status, width, height, viewProjection, player, goalReached)` | 화면비 보정 행렬과 OpenGL 합성 상태를 설정한 뒤 현재 화면의 레이어를 그립니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L632) |
| `SetCaptureView(view)` | `fail`·`clear`·`clear2`를 별 `0`·`3`·`2`개의 결과로 설정합니다. `prologue-2`·`prologue-3`은 두 번째·세 번째 장이며 `absorb`·`growth`·`milk`는 해당 효과를 생성해 `0.3초` 진행한 게임 화면입니다. 나머지는 `screenNames`로 찾고 모르는 이름은 예외로 처리합니다. 캡처할 화면의 경과 시간은 결과 `2초`, 그 외 `1초`로 설정하고 화면을 보고합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L739) |
| `Verify(root, scene, report)` | 내보낸 레이어, 독립적인 화면 전이, 오디오와 전체 세션의 일시정지·시간 초과·재시작·저울 성공 경로를 검사합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L765) |

### `Draw()`의 화면별 합성

| 화면 | 합성 내용 |
| --- | --- |
| 공통 | 기준 16:9 영역을 클립 공간에 맞추고 깊이 검사·뒷면 제거를 끕니다. sRGB 프레임버퍼와 `SRC_ALPHA` 블렌딩을 켜며 월드가 없는 경우 배경을 검게 지웁니다. |
| `Title`, `FirstLoading`, `GameLoading` | 타이틀은 안내 레이어의 알파를 코사인으로 바꿉니다. 첫 로딩은 메뉴와 로딩 연출을 함께 그립니다. 게임 로딩은 검은 배경으로 표시합니다. |
| `Menu`, `TitleHelp`, `TitleAudio`, `TitleExit` | 메뉴를 먼저 그리고 타이틀 오버레이를 합성합니다. 소리 설정 화면은 막대와 손잡이도 그립니다. |
| `Prologue` | 첫 장 뒤에는 메뉴를, 이후에는 직전 장의 그림을 두고 현재 장을 `OutCubic()` 이동으로 진입시킵니다. |
| `Game` | HUD를 그린 뒤 플레이어 위치와 효과의 `worldOffset`을 함께 월드 투영합니다. 카메라 앞에서 활성 슬롯마다 `Curve()`로 크기·알파를 계산해 합성하며, 진입 시 마지막에 검은 페이드를 그립니다. |
| `Settings`, `Help`, `GameMenu`, `GameAudio` | 앞서 그려진 월드 위에 해당 패널을 그립니다. 게임 소리 설정은 `settings`와 `audio`에 볼륨 막대·손잡이를 추가합니다. |
| `Result` | 별 개수에 맞는 결과 패널과 목표 색·레벨·시간 라벨 레이어를 함께 `OutBounce()` 이동으로 그립니다. 별은 `0.08초` 간격으로 시작해 `0.35초` 보간으로 내려오고 커집니다. |

[렌더 상태와 타이틀](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L632) · [프롤로그와 게임 HUD](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L676) · [설정·결과](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L709)

## 코드에 포함된 검증과 범위

- `Verify()`는 매니페스트의 모든 레이어에 대해 양수 크기, 비어 있지 않은 `id`, 파일 존재를 확인합니다. 텍스처의 픽셀이나 버튼 클릭은 이 단계에서 확인하지 않습니다. [레이어 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L765)
- `Flow`에 입력을 직접 전달해 타이틀 첫 로딩, 로딩 중 연속 입력, 프롤로그 슬라이드 잠금, 게임 시작, 소리 설정 닫기, 도움말, 등장 중 결과 버튼 잠금, 재시작과 타이틀 복귀를 검사합니다. 실패 시 `require` 람다가 예외를 던집니다. 오디오는 `Audio::Verify()`에 위임합니다. [제어 흐름 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L775) · [오디오 검사](StageFiveAudio.md#코드에-포함된-검증과-범위)
- 실제 `StageTwo::Game`을 시드 47로 만들고, 게임 이벤트 콜백에서 `MachineSpawn` 여부를 기억하며 기존 보고 콜백에도 전달합니다. `remaining`과 `outcome` 람다는 현재 세션 값에 접근하고, `tick` 람다는 필요에 따라 타이머를 정지하며 `1/15초` 간격으로 반복 갱신합니다. 이 경로는 설정에서 카운트다운과 소환이 멈추는지, 도움말에서 카운트다운이 멈춘 채 소환이 진행되는지, 도움말을 닫으면 타이머가 다시 흐르는지 검사합니다. 이후 시간 초과 실패, 시드 48로 재시작한 세션 값, 저울 성공과 타이틀 복귀를 확인합니다. 저울 성공 검사는 `PlaceAtScale()`과 `commands.setTarget`을 사용합니다. [전체 세션 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L814)
- 성공 시 `StageFiveUiLayersVerified`, `StageFiveAudioClipsVerified`, `StageFiveGameFlowVerified` 이벤트와 표준 출력 요약을 남깁니다. `--stage5-verify`는 맵·시각 데이터 검사 뒤에 이 함수를 호출합니다. 이 문서는 검사 구현을 소스에서 확인한 결과입니다. 실제 GLFW 조작, 해상도별 시각 결과, Unity 기준 빌드와의 화면·오디오 대조는 문서 작성 범위에 포함되지 않습니다. [검증 보고](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L870) · [검증 진입점](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L860)
