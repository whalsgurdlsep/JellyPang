# `WindowsGameClient.h`

Windows 실행 진입점이 게임 씬의 플레이·캡처·검증을 요청할 수 있도록 `RunPlayScene()`을 선언합니다. 헤더가 노출하는 형식은 경로·문자열 뷰와 부가 실행 인수입니다. [현재 소스](../../../src/WindowsGameClient.h#L3)

| 인수 | 의미 |
| --- | --- |
| `root` | `play.json`과 장면 콘텐츠의 기준 폴더입니다. 5단계 화면에서는 `presentation.json`을 추가로 읽습니다. |
| `trace` | 지정하면 세션 이벤트를 CSV로 기록하는 위치입니다. |
| `capture`, `view` | 출력 이미지 위치와 선택적 비교 카메라 또는 화면 이름입니다. 인수 조합의 유효성은 CLI가 검사합니다. |
| `scaleCheckpoint` | 실행할 때 플레이어를 저울 비교 시작점으로 옮길지 지정합니다. |
| `verify`, `stage` | 플레이와 자동 검증을 구분하고, 데이터에 요구하는 기능 범위를 2–5단계로 정합니다. |

반환값은 명령줄 실행 결과입니다. 구현 쪽에서 예외를 받아 오류를 출력하므로 `wmain()`은 성공·실패 코드를 그대로 반환할 수 있습니다. [단계 확인 및 실행](WindowsGameClient.cpp.md) · [옵션 파싱](main.cpp.md)
