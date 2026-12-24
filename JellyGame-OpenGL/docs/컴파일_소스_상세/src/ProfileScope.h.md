# ProfileScope.h — 범위 기반 로딩·렌더 계측

[현재 소스](../../../src/ProfileScope.h)

## 계측 단계

`ProfilePhase`는 월드 해제·생성, 충돌 메시 읽기·쿠킹, 내비게이션, 셰이더·파이프라인, 업로드, 물리·맵 갱신, 그림자·미니맵·합성·스프라이트·렌더 제출을 구분합니다. 계측 빌드에서 열거값과 CSV용 `profileNames`가 같은 개수인지 컴파일 시 검사합니다. 각 단계에는 누적 밀리초와 호출 수가 있습니다. [단계 정의](../../../src/ProfileScope.h#L11) · [통계 배열](../../../src/ProfileScope.h#L46)

## 범위와 복원

`ProfileCapture`는 현재 스레드의 경로에 자체 통계 또는 외부 집계 배열을 등록합니다. 비활성 캡처는 수집을 중단하며, 소멸자가 이전 배열과 ATrace 상태를 복원하므로 캡처를 중첩할 수 있습니다. `ProfileScope`는 활성 배열이 있을 때만 `steady_clock` 시작점을 잡고 범위 종료 시 경과 시간과 호출 수를 누적합니다. Android 트레이싱이 켜졌으면 같은 이름의 ATrace 구간을 열고 닫습니다. [캡처 수명](../../../src/ProfileScope.h#L65) · [범위 집계](../../../src/ProfileScope.h#L92)

## 빌드 및 해석

`JELLYGAME_PROFILE_DETAILS`가 꺼진 빌드에서는 같은 인터페이스가 빈 스텁으로 컴파일됩니다. 캡처를 등록한 스레드의 CPU 경과 시간을 합산하므로 렌더 GPU 실행 시간으로 해석할 수 없습니다. 바깥 단계와 안쪽 단계의 시간은 겹칠 수 있습니다. [비계측 경로](../../../src/ProfileScope.h#L127) · [Gradle 계측 구성](../../../android/stage7/app/build.gradle#L48)
