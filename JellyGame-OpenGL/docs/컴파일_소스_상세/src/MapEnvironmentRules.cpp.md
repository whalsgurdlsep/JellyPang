# MapEnvironmentRules.cpp — 소환 주기와 맵 상호작용 규칙

[현재 소스](../../../src/MapEnvironmentRules.cpp)

## 표와 시계

- `PatrolCursor::Next()`는 조회 인덱스를 먼저 내보내고 양끝에서 방향을 반전합니다. 경유점이 하나 이하이면 0을 반환합니다. [순찰 순서](../../../src/MapEnvironmentRules.cpp#L9)
- `CurveValue()`는 정렬된 키에서 현재 구간을 이진 탐색하고 in/out 접선을 반영하는 3차 Hermite 보간을 합니다. 키가 비어 있으면 0~1의 선형 진행값을 사용하며 양끝은 첫·마지막 값을 반환합니다. [회전 곡선](../../../src/MapEnvironmentRules.cpp#L28)
- `WeightedIndex()`는 양수 가중치의 합을 사용해 확률 좌표의 구간을 선택합니다. 유효한 합이 없으면 예외를 내고 확률 1은 다음 표현 가능한 작은 값으로 제한합니다. [템플릿 분포](../../../src/MapEnvironmentRules.cpp#L49)
- `MachineClock`은 첫 완료를 클립 길이에, 다음 완료 간격을 클립 길이와 쿨다운의 최댓값에 맞춥니다. `Advance()`가 지난 주기의 개수를 반환하고 `Progress()`는 다음 완료에 해당하는 클립 진행률을 반환합니다. [소환 시계](../../../src/MapEnvironmentRules.cpp#L72)

## 우유·초콜릿

`MilkContact::Touch()`는 표시 상태의 중첩이 변할 때만 사건을 반환합니다. 크기를 줄일 수 있는 플레이어가 들어오면 소비 및 부활 타이머가 시작되고, `Advance()`는 남은 시간이 0 이하를 처음 지나는 때를 알립니다. [우유 상태](../../../src/MapEnvironmentRules.cpp#L100)

`FluidFlow`는 지정된 주기에 수평 흐름 방향을 바꾸고, 수평 흐름·정현파 수직 파동·수면 아래 부력을 합칩니다. 간격은 양수여야 합니다. Jolt 공용 맵 빌드에서는 플랫폼 간 차이를 줄이는 명시적 난수 변환을 사용하고, PhysX 경로는 기존 표준 분포 경로를 유지합니다. [초콜릿 힘](../../../src/MapEnvironmentRules.cpp#L126) · [빌드 선택](../../../src/WorldTarget.cmake#L10)
