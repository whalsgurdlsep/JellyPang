# `GameUi.h`

공용 UI `StageFive::Ui`의 입력·상태 조회·드로 API를 정의합니다. 게임 상태와 화면은 `Status`, `Screen`, `ScreenInput`으로 연결되고, 렌더러는 장치에 독립적인 `StageTen::Sprite` 목록을 받습니다. [현재 소스](../../../src/GameUi.h#L10)

## 호출 경계

- 생성 시 내보낸 화면 JSON, 외부 `Audio&`, 이벤트 수신 함수와 사용자 저장 위치를 받습니다. `touch`는 터치용 표시·입력 차이를 선택합니다. UI가 살아 있는 동안 오디오 참조는 유효해야 합니다.
- `Update()`는 좌표와 화면 입력, 초 단위 델타, 게임 액션을 막는 플래그를 받아 `Command`를 반환합니다. `ResetInput()`은 포커스 변경이나 입력 취소에서 남은 포인터 상태를 처리할 때 호출됩니다.
- `HasWorld()`는 뒤에 월드를 둘 화면인지, `PlaysGame()`은 게임 HUD가 있는 화면인지, `AcceptsGameInput()`은 진입 페이드까지 감안한 실제 게임 입력 허용 여부를 구분합니다.
- `ShowResult()`, `HandleEvent()`, `SetCaptureView()`는 결과, 런타임 사운드·효과, 비교 캡처 상태를 연결합니다. `HitsHudButton()`은 터치 스틱과 HUD 입력을 구분할 때 활용합니다.

`PreloadFiles()`는 시작 화면에 먼저 올릴 텍스처 경로를 제공하고, `Draw()`는 프레임에 필요한 스프라이트를 값으로 반환합니다. `gameOverlay`에 플랫폼 표기를 추가할 수 있고, `viewProjection`과 `canvasScale`은 월드 효과를 UI 좌표로 바꾸는 데 쓰입니다. [공개 메서드 선언](../../../src/GameUi.h#L13) · [UI 조립 구현](GameUi.cpp.md)
