# AndroidProfiler.cpp — 프레임·로딩 기록과 PERF JNI

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.cpp)

## 데이터 파일

`Open()`은 내부 저장소의 `frame-profile.csv`를 새로 열고 프레임·로딩 컬럼을 생성합니다. `Stage()`는 로딩 단계와 걸린 시간을 즉시 기록합니다. 상세 빌드는 `profile-details.csv`를 따로 만들고 호출 수가 0이 아닌 계측 단계만 씁니다. 로딩 단계의 상세 CSV는 프레임 번호 0, 플레이 상세 CSV는 기본 프레임 CSV와 같은 순번을 사용합니다. [CSV 열기](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.cpp#L26) · [상세 기록](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.cpp#L40)

## 측정 시점

`BeginFrame()`과 `EndFrame()` 사이에는 현재 프레임의 CPU 계측값을 보관합니다. 다음 프레임의 시작 시점이 도착하면 두 시작 시각의 차이를 이전 프레임의 전체 간격에 넣고 CPU 단계와 짝지어 순환 버퍼와 CSV에 추가합니다. 수집 토글 또는 구간 초기화는 서로 떨어진 프레임이 하나의 느린 표본으로 이어지는 일을 방지합니다. `Presented()`는 첫 GPU 명령 제출로 타이틀을, 로딩 시작 이후 첫 플레이 제출로 첫 게임 또는 재시작을 계산합니다. 해당 시각은 디스플레이에 표시된 시각보다 이른 앱 쪽 관측점입니다. [수집 시작과 리셋](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.cpp#L76) · [제출과 프레임 확정](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.cpp#L102)

## Java 통계

`setProfilerEnabled()`는 원자적 플래그를 바꾸고 네이티브 메인 루프가 다음 프레임에 적용합니다. `Publish()`는 활성 수집 중 최대 250ms 간격으로 FPS, 평균·P95·최댓값, 느린 표본 개수, 고정 스텝과 게임·렌더·스왑 평균을 문자열로 갱신합니다. Java가 읽는 문자열은 뮤텍스로 보호합니다. 비지원 빌드는 사용 가능 여부를 거짓으로 제공하고 빈 스냅샷을 반환합니다. [스냅샷과 JNI](../../../../../../../../android/stage7/app/src/main/cpp/AndroidProfiler.cpp#L151)
