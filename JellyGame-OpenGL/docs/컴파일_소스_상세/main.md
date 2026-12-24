# main.cpp — 진입점과 실행 모드

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`main.cpp`](src/main.cpp.md) · [`WindowsGameClient.cpp`](src/WindowsGameClient.cpp.md)

[소스](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp) · [컴파일 소스 상세 분석](../컴파일_소스_상세_분석.md) · [실제 게임 실행 루프](StageTwoRender.md)

`main.cpp`는 실행 모드를 선택하고, 초기 개발용 바닥·큐브 데모의 실행 루프를 직접 제공합니다. 이 파일이 선언하는 C++ 클래스나 구조체는 없으며, 공개 진입점 `wmain()`과 익명 네임스페이스의 두 셰이더 함수로 구성됩니다. `wmain()`은 Windows의 와이드 문자 인수를 받아 경로를 `std::filesystem::path`로 전달합니다.

## 함수와 GLSL 진입점

| 정의 | 입력·결과 | 동작 |
| --- | --- | --- |
| [`CompileShader()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L15) | 셰이더 종류와 GLSL 문자열 → 셰이더 핸들 또는 0 | `glCreateShader()`로 객체를 만들고 소스를 컴파일합니다. 실패하면 컴파일 로그를 표준 오류에 쓰고 실패한 객체를 삭제합니다. |
| [`CreateSceneProgram()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L34) | 별도 인수 없이 데모 프로그램 핸들 또는 0 반환 | 내장 정점·프래그먼트 GLSL을 `CompileShader()`로 컴파일합니다. 한쪽만 성공한 경우 생성된 셰이더를 해제합니다. 링크한 뒤에는 두 셰이더 객체를 삭제하고, 링크 실패 시 프로그램도 삭제합니다. |
| [정점 GLSL의 `main()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L40) | 정점 속성 `position`, 유니폼 `uMvp` → `gl_Position` | 모델·뷰·투영 변환을 합친 행렬로 정점 위치를 클립 공간에 보냅니다. |
| [프래그먼트 GLSL의 `main()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L50) | 유니폼 `uColor` → `fragmentColor` | 전달받은 단색 RGB를 사용하며 알파는 1로 출력합니다. |
| [`wmain()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L88) | `argc`, `argv` → 프로세스 종료 코드 | 데이터 경로나 실행 모드를 선택하고 실제 실행 함수의 코드가 반환되도록 연결합니다. 데모 경로에서는 창·OpenGL 객체를 직접 관리합니다. |

내부 람다 `hasMode`는 `argv[1]`이 존재할 때 첫 번째 인수와 지정한 모드 이름을 `std::wcscmp()`로 비교합니다. 모드 분기 이후에는 나머지 옵션을 이름과 값의 쌍으로 읽습니다.

## 분기별 처리

| 실행 방법 | 선택 조건과 호출 |
| --- | --- |
| 인수 없이 실행 | 실행 파일 옆의 `content`, 현재 작업 디렉터리 기준의 `build/unity-export/Stage 4 화면`, 실행 파일 위치에서 계산한 개발 경로를 순서대로 검사합니다. `play.json`과 `presentation.json`이 함께 있는 첫 폴더를 `RunPlayScene()`의 5단계 플레이 경로에 넘깁니다. |
| `--stage2-play`부터 `--stage5-play`까지 | 데이터 루트와 단계 번호를 `RunPlayScene()`에 전달합니다. `--trace`, `--capture`, `--checkpoint scale`을 읽으며 `--view`는 4·5단계에서만 처리합니다. `--view`에는 캡처가 필요하고 저울 체크포인트와 함께 쓸 수 없습니다. |
| `--stage2-verify`부터 `--stage5-verify`까지 | 데이터 루트와 검증 여부를 `RunPlayScene()`에 전달합니다. CSV 기록을 위한 `--trace`를 허용합니다. |
| `--stage1-sample` | `RunStageOneSample()`에 데이터 루트와 선택적인 캡처·CSV 경로를 넘깁니다. |
| 앞선 분기에 해당하지 않는 경우 | 내장 데모를 실행합니다. 인수 없는 실행에서 두 매니페스트를 모두 가진 폴더를 찾지 못한 경우도 여기에 들어옵니다. 지정된 모드의 인수 형식이 틀리면 사용법 또는 오류를 출력하고 1을 반환합니다. |

## 내장 데모의 상태와 갱신

- **초기화**에서 GLFW 창 `1280×720`을 열고 OpenGL 3.3 Core 컨텍스트와 GLAD를 연결합니다. `vertices`, `indices`는 바닥과 공유 단위 큐브의 좌표와 인덱스입니다. `vao`, `vbo`, `ebo`는 이 데이터를 GPU에 연결하고 `mvpLocation`, `colorLocation`은 각 드로 호출의 변환·색 유니폼을 바꿀 때 사용합니다.
- **이동과 점프**는 `playerPosition`, `verticalSpeed`, `grounded`, `jumpWasDown`, `previousTime`을 갱신합니다. 프레임 간격은 최대 0.05초로 자르고, WASD 또는 방향키는 `cameraForward`와 `cameraRight`로 변환합니다. 대각선 입력은 방향을 정규화합니다. 수평 위치를 ±3.5로 제한하고 스페이스를 누르기 시작한 프레임에 점프한 뒤 바닥 높이 0.5에서 착지시킵니다.
- **젤리 판정**은 플레이어와 젤리 중심 사이의 축별 거리를 두 큐브의 반변 길이 합과 비교합니다. 처음 겹치면 `jellyAbsorbed`를 세우고 `score`에 100을 더해 로그를 남깁니다.
- **그리기와 종료**는 플레이어의 XZ를 따라가는 원근 카메라로 바닥·플레이어·미흡수 젤리를 순서대로 그립니다. 창 크기가 0이면 이벤트를 기다립니다. 루프가 끝나면 VAO·버퍼·프로그램을 해제하고 창과 GLFW를 종료합니다. [데모 초기화](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L159) · [데모 루프와 정리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L272)
