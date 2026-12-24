# TouchGameUi.h — 모바일 UI 어댑터 인터페이스

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/TouchGameUi.h)

## 소유권과 전달

`TouchGameUi`는 공용 `StageFive::Ui`를 값으로 소유합니다. 화면 조회, 결과 표시, 포인터 상태 초기화, 플레이 중인지 여부, HUD 버튼 적중 조회는 공용 UI를 위임 호출합니다. `HandleEvent()`는 공용 월드 이벤트의 이름을 UI에 전달하며 이 인터페이스에 들어오는 수치 인수는 사용하지 않습니다. [타입과 조회 API](../../../../../../../../android/stage7/app/src/main/cpp/TouchGameUi.h#L5)

## 호출 계약

`Update()`는 `ScreenInput`, 프레임 초, 게임 버튼 차단 여부로 화면 명령을 반환합니다. `Draw()`는 세션 상태, 스틱 축과 점프 눌림을 받아 SDL GPU 렌더러가 소비할 `Sprite` 목록을 만듭니다. 환경 UI 효과에는 목표 도달 상태, 투영 행렬, 플레이어 위치가 전달됩니다. 미니맵 표시는 플레이 화면에 연동되며 설정·결과 화면의 월드 가시 여부와 동일한 개념이 아닙니다. [갱신과 출력 선언](../../../../../../../../android/stage7/app/src/main/cpp/TouchGameUi.h#L9) · [구현](../../../../../../../../android/stage7/app/src/main/cpp/TouchGameUi.cpp)
