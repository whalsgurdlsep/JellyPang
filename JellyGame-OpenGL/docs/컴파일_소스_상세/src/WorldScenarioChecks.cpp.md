# WorldScenarioChecks.cpp — 전체 맵 대조와 탐색·환경 반응 검증

[현재 소스](../../../src/WorldScenarioChecks.cpp)

## 구조와 경로 검증

`VerifyMap()`은 `wholeMap`과 기준 이상인 젤리·월드·콜라이더 수를 검사합니다. 먼저 `VerifyNavigation()`이 맵의 내보낸 순찰 구간을 Detour로 다시 계산합니다. Unity와 경로 도달 상태를 비교하고 시작·끝 오차가 각각 0.25m 미만인지 확인합니다. 원래 순찰 샘플에서 우선순위가 높은 근접 젤리가 있는 실행과 없는 실행을 만들어 조향 차이도 검사합니다. [탐색 검증](../../../src/WorldScenarioChecks.cpp#L29) · [전체 맵 진입](../../../src/WorldScenarioChecks.cpp#L86)

## 물리·맵 진행

- `ProbeGround()`를 사용해 내보낸 바닥 위치·법선과 현재 백엔드의 결과를 비교합니다.
- 고정된 입력 스케줄로 생성기 회전과 첫 고정 주기·후속 쿨다운 소환, 순찰 대기·배회 이벤트를 확인합니다.
- 우유는 레벨 1의 접촉과 레벨 2의 소비·감소, 가시성 및 재생성을 검증합니다. 푸딩은 렌더러가 사용하는 애니메이션 시간의 시작과 종료를 확인합니다.
- 초콜릿에 젤리를 배치해 진입 후 AI·중력 중단과 움직임, 이탈 후 중력 복원 및 AI 비복원을 확인합니다.
- 재시작 후 원래 젤리 수와 접촉 상태가 돌아오며, 동작하는 에이전트에게 직접 접근해 흡수 전환과 점수도 확인합니다.

이벤트는 내부 목록에 보관하고 외부 `EventSink`가 있으면 함께 전달합니다. 실패를 예외와 표준 출력/오류로 보고하는 Windows 검증 경로이며, 플랫폼별 CSV 비교는 `WorldReplay`에서 별도로 제공합니다. [바닥·생성기](../../../src/WorldScenarioChecks.cpp#L106) · [우유·푸딩·초콜릿](../../../src/WorldScenarioChecks.cpp#L147) · [재시작·인계](../../../src/WorldScenarioChecks.cpp#L205) · [플랫폼 간 재생](WorldReplay.cpp.md)
