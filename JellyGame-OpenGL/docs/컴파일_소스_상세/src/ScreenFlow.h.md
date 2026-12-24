# `ScreenFlow.h`

Windows와 Android가 공통으로 쓰는 타이틀·게임·모달 화면의 상태 기계 계약입니다. `Screen`은 현재 표시 화면, `Command`는 화면 바깥에서 처리할 재시작·종료·타이틀 복귀를 표현합니다. [현재 소스](../../../src/ScreenFlow.h#L6)

## 상태와 인터페이스

`Flow`는 `screen`과 `elapsed`를 함께 보유합니다. `page`는 프롤로그 페이지, `stars`는 결과 종류, `menuParent`는 메뉴를 닫을 때 복귀할 화면입니다. 최초 로딩, 게임 로딩, 결과 입력 잠금의 기본값은 각각 3.2초, 0.15초, 1.0초이며, 공용 UI가 내보낸 화면 메타데이터로 일부 값을 초기화합니다. 프롤로그의 개별 페이지 시간은 `slides`에 들어갑니다.

`Set(next)`는 화면을 바꾸고 경과 시간을 0으로 초기화합니다. `Update(seconds, any, back, menu, button)`의 `button`은 UI에서 위치 판정까지 마친 이름입니다. 반환된 명령은 플랫폼 실행 흐름이 받아 게임 세션 또는 프로그램 수명에 반영합니다. [상태 선언](../../../src/ScreenFlow.h#L13)

[전환 규칙 구현](ScreenFlow.cpp.md) · [입력과 결과 화면](GameUi.cpp.md)
