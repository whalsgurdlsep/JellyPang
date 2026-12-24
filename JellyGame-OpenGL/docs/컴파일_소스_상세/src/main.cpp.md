# `main.cpp`

Windows 실행 파일의 프로그램 진입과 CLI 분기를 담당합니다. Unity 데이터가 준비된 게임, 단계별 검증, 원본 샘플과 초기 OpenGL 데모를 하나의 실행 파일로 제공합니다. [현재 소스](../../../src/main.cpp#L91)

## 실행 경로

| 진입 조건 | 처리 |
| --- | --- |
| 인수 없음 | 실행 파일 옆 `content`, 현재 위치의 개발 내보내기 폴더, 실행 파일에서 역산한 개발 폴더 순서로 `play.json`과 `presentation.json`을 찾습니다. 둘 다 있는 첫 위치를 5단계 게임 데이터로 사용합니다. |
| `--stage{2,3,4,5}-play <export>` | 단계와 내보내기 경로를 `RunPlayScene()`에 넘깁니다. `--trace`로 이벤트 CSV, `--capture`로 캡처, `--checkpoint scale`로 저울 시작 위치를 선택할 수 있습니다. |
| `--stage{2,3,4,5}-verify <export>` | 동일한 진입점에 `verify=true`를 전달합니다. 이 경로에서 허용되는 부가 인수는 `--trace`입니다. |
| `--stage1-sample <export>` | `RunStageOneSample()`을 호출합니다. `--capture`, `--trace`를 쌍으로 받습니다. |
| 앞선 모드에 해당하지 않음 | `RunPrototype()`에서 내장 정점과 셰이더로 초기 데모를 실행합니다. |

`wmain()`의 인수는 Wide 문자로 받아 Windows 경로를 `std::filesystem::path`로 직접 넘깁니다. 지정된 단계 모드에서 필수 경로가 빠졌거나 부가 인수 쌍이 잘못되면 표준 오류에 메시지를 쓰고 1을 반환합니다. `--view`는 4·5단계 플레이의 캡처와 함께 쓰며 저울 체크포인트와 동시에 쓸 수 없습니다. [인수 분기](../../../src/main.cpp#L91)

## 초기 OpenGL 데모

- `CreateSceneProgram()`이 GLSL 330 정점·프래그먼트 셰이더를 컴파일하고 링크합니다. 컴파일 또는 링크 오류가 나면 진단을 출력하고 생성한 셰이더·프로그램을 정리합니다. [셰이더 초기화](../../../src/main.cpp#L18)
- `RunPrototype()`이 바닥과 상자 하나의 VAO/VBO/EBO를 만들고, 바닥·캐릭터·흡수 대상이 인덱스 범위를 나눠 사용합니다. 이동 방향은 카메라의 수평 전방·우측을 기준으로 정규화합니다. 점프는 수직 속도와 바닥 착지로 처리하며 프레임 델타의 상한은 0.05초입니다. [데모 루프](../../../src/main.cpp#L171)
- 축별 중심 거리로 두 상자의 접촉을 식별합니다. 대상이 처음 닿으면 100점을 한 번 기록하고 이후 해당 상자의 렌더를 생략합니다. 루프를 벗어나면 GLFW 컨텍스트가 살아 있는 동안 OpenGL 객체를 삭제합니다. [흡수와 자원 정리](../../../src/main.cpp#L292)

[Windows 게임 실행](WindowsGameClient.cpp.md) · [1단계 샘플](UnitySamplePreview.cpp.md)
