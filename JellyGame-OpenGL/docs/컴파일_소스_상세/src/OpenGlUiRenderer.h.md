# `OpenGlUiRenderer.h`

Windows 게임 클라이언트가 5단계 화면을 갱신하고 합성하는 `StageFive::Presentation` 계약입니다. `Ui`와 OpenGL 자원 타입을 사용하며, 내부 리소스는 `State`로 묶습니다. [현재 소스](../../../src/OpenGlUiRenderer.h#L6)

- 생성자는 콘텐츠 루트, 호출자가 소유한 WIC 팩토리, 음향 장치 생략 여부, 이벤트 수신 함수와 사용자 파일 경로를 받습니다. WIC 팩토리와 OpenGL 컨텍스트는 프레젠테이션 자원보다 오래 유효해야 합니다.
- `Update()`는 `Command`를 반환하고, `SetSuspended()`·`SetFootsteps()`는 창 포커스와 게임 상태를 음향 출력에 연결합니다. `ShowResult()`는 별 개수로 결과 화면을 열며, `HandleEvent()`는 이벤트를 공용 UI 효과·음향으로 전달합니다.
- `Draw()`는 공용 상태·프레임버퍼 해상도·뷰 투영·플레이어 위치·목표 충족 여부를 받아 스프라이트를 합성합니다. `ShowsMinimap()`은 게임 HUD가 있는 화면에만 미니맵을 배치하도록 렌더 루프에 신호를 줍니다.
- `SetCaptureView()`와 `Verify()`는 플레이 도중 진행시키지 않고 지정 화면을 캡처하거나, 화면 상태 전이와 저울을 포함한 공용 세션을 검증하는 데 사용됩니다. [공개 API](../../../src/OpenGlUiRenderer.h#L7)

[Windows UI 자원과 검증 구현](OpenGlUiRenderer.cpp.md) · [공용 UI](GameUi.h.md)
