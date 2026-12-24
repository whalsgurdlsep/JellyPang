# AndroidGameClient.cpp — Android 게임 실행과 플랫폼 연동

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp)

## 부팅과 세션 구성

SDL 비디오를 초기화하고 가로 전체 화면 창을 RAII 포인터로 소유합니다. `AndroidContent()`로 `play.json`·`presentation.json`을 읽고 앱 전용 저장소에 이벤트 CSV와 계측 로그를 만듭니다. 공용 오디오와 `TouchGameUi`를 생성한 뒤 Vulkan UI 출력부터 시작합니다. 첫 게임 로딩 화면을 제출한 다음 `Game`과 `GameClientSession`을 지연 생성하고 렌더러의 월드 리소스를 준비합니다. 이후 재시작은 세션을 다시 사용하고 안의 물리 월드를 새 판으로 전환합니다. [부팅과 파일 경로](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L163) · [시뮬레이션 초기화](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L216) · [월드 리소스 로딩 시점](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L666)

## 플랫폼 상태와 입력

JNI는 Android Java 스레드에서 오디오 포커스, 뒤로 가기, 그래픽 설정, 열 상태, HUD 인셋을 게시합니다. 상태 토글과 그래픽 설정은 원자 변수로, 여러 정수를 함께 쓰는 인셋은 뮤텍스로 전달합니다. `AppLifecycle`의 SDL 이벤트 감시가 백그라운드/포그라운드 세대와 새 입력의 허용 시점을 갱신합니다. 전환이나 포커스 상실 시 캡처된 터치와 포인터를 초기화하고 클록을 리셋하며, 세대가 바뀌면 렌더러 표면을 해제합니다. 일시 중단 동안에는 시뮬레이션을 갱신하지 않으며 믹서 일시정지에도 앱 상태와 오디오 포커스를 반영합니다. [이벤트 감시](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L42) · [JNI 진입점](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L133) · [표면과 일시정지](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L458)

`ReadLayout()`과 `applyLayout()`는 SDL 안전 영역과 Android 인셋으로 화면별 캔버스와 HUD 오프셋을 정합니다. 게임 입력을 받을 수 있으면 먼저 이동·점프 컨트롤에 손가락을 할당하고 남은 입력을 UI 버튼 또는 터치 포인터로 전달합니다. 화면 밖으로 움직인 손가락은 취소 처리하고, 수명이 지난 SDL 입력은 버립니다. 키보드 축은 터치 이동이 0일 때 게임 입력으로 쓸 수 있습니다. [안전 영역](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L87) · [레이아웃과 입력 람다](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L278) · [화면 밖 터치와 입력 분기](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L501)

## 프레임, 화면과 계측

1. Java에서 받은 선호 설정을 해석하고 열 상태를 반영한 뒤 적용 FPS를 SDL 표면 요청과 프레임 리미터에 전달합니다.
2. `GameClientSession::Advance()`에 화면, 입력 수락 여부, 월드 표시 상태, 프레임 시간과 입력을 넘깁니다. 적용 제한이 30 FPS일 때 공용 세션은 프레임을 두 번의 시뮬레이션 갱신으로 나눕니다.
3. 결과 별을 읽어 UI를 갱신하고 발소리·우유 상태를 오디오에 반영합니다. 월드 투영과 HUD를 합성해 Vulkan에 제출합니다.
4. 정상 제출한 플레이 프레임의 경과 시간이 자동 품질 정책에 쓰입니다. 성능 계측은 게임, 렌더 CPU, 스왑 대기와 물리 스텝을 나눕니다.

앱의 서비스 입력은 `Y` 리플레이 CSV, F6 오디오 데이터 검증, F9 PNG 캡처, 상세 빌드의 F10 배율 변경입니다. 전용 저장소의 `mute-test-audio` 파일이 있을 때만 오디오를 테스트용으로 음소거하며, 이 시드 47 세션에서 F7은 실패 검사, F8은 저울 성공 체크포인트를 실행합니다. [품질·페이싱](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L387) · [검증 키](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L537) · [시뮬레이션과 제출](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L622)
