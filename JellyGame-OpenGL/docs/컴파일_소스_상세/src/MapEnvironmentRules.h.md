# MapEnvironmentRules.h — 공용 맵 규칙의 상태 인터페이스

[현재 소스](../../../src/MapEnvironmentRules.h)

## 타입과 단위

| 타입 | 지속 상태와 반환값 |
| --- | --- |
| `PatrolCursor` | 순찰 인덱스와 진행 방향을 보관합니다. |
| `CurveKey` | 시간, 값, 입·출력 접선을 담습니다. `CurveValue()`에서 정렬된 키를 읽습니다. |
| `MachineClock` | 클립 길이·주기·다음 시각·경과 초를 보관합니다. 이번 갱신의 소환 횟수, 0–1 진행률과 경과 초를 제공합니다. |
| `MilkContact` | 부활 시간, 남은 초, 플레이어의 표면 접촉 상태를 보관합니다. 네 가지 `MilkEvent` 중 하나와 표시·접촉 여부를 제공합니다. |
| `FluidFlow` | 방향 변경 주기와 남은 시간, 흐름 강도·부력·파동의 계수를 보관합니다. 대상과 표면 높이를 받아 3축 가속값을 계산합니다. |

[맵 규칙 선언](../../../src/MapEnvironmentRules.h#L9)

## 연동 범위

각 타입은 값 중심이며 엔진 액터나 렌더러를 알지 않습니다. 물리 백엔드가 고정·가변 단계에서 갱신하고 반환값을 기준으로 시각 상태와 게임 이벤트를 적용합니다. `WorldDefinition`은 JSON부터 생성기·초콜릿 구성까지 연결합니다. [동작 구현](MapEnvironmentRules.cpp.md) · [월드 정의 변환](WorldDefinition.cpp.md)
