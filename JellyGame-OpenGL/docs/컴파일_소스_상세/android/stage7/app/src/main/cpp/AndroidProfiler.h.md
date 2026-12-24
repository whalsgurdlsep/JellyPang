# AndroidProfiler.h — Android 실행 루프의 계측 계약

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.h)

## 프레임과 로딩 수명

`AndroidProfiler`는 시작 시점, 최초 타이틀·게임과 최근 재시작 시간, 현재·이전 프레임 시점 및 `FrameProfiler`의 최근 표본을 가집니다. 앱은 내부 파일 디렉터리 준비 후 `Open()`, 각 루프에서 `BeginFrame()`, 화면을 제출하면 `Presented()`를 호출합니다. 플레이 중 측정 대상 프레임은 CPU 게임 갱신, 렌더링, 스왑 대기와 고정 스텝을 `EndFrame()`에 전달합니다. 캡처나 화면 전환 등은 `ResetFrame()`으로 구간을 끊습니다. [공개 API](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.h#L14) · [표본 상태](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.h#L30)

## 빌드에 따른 상태

`JELLYGAME_DEBUG_PROFILER`가 설정되면 CSV, 순환 버퍼와 통계 계산 API가 존재합니다. `JELLYGAME_PROFILE_DETAILS`가 추가로 설정되면 단계별 측정 배열과 상세 CSV가 붙습니다. 일반 빌드는 같은 메서드 이름의 빈 구현을 제공하며 `Collecting()`은 거짓, `ProfileNow()`는 0으로 컴파일됩니다. 호출부는 이 계약을 이용해 공통 흐름을 유지합니다. [빌드 조건](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.h#L44) · [메인 루프 연결](../../../../../../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L622)
