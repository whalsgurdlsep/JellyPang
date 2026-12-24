# GameRandom.h — 재생에서 사용하는 명시적 난수 변환

[현재 소스](../../../src/GameRandom.h)

## 범위

`std::mt19937`의 출력에 직접 정수·실수 변환을 적용합니다. 공용 목표 선택과 조건부 공용 맵 난수 경로에서 표준 라이브러리의 분포 구현 차이가 소비 결과를 바꾸는 범위를 줄입니다. 시드와 엔진은 호출자가 소유하므로 호출 순서와 횟수는 여전히 재현 조건입니다. [공용 목표 선택](MatchRules.cpp.md) · [맵 난수 적용](MapEnvironmentRules.cpp.md)

| 함수 | 변환과 호출 계약 |
| --- | --- |
| `Below(random, count)` | 32비트 난수와 양수인 `count`를 64비트로 곱합니다. 하위 비트가 임곗값보다 낮으면 다시 읽고 상위 32비트로 0 이상 `count` 미만 정수를 반환합니다. `count == 0`을 검사하지 않으므로 호출자가 양수를 보장해야 합니다. |
| `Unit(random)` | 32비트 출력에 2⁻³²를 곱해 0 이상 1 미만의 `double` 값을 만듭니다. |
| `Range(random, minimum, maximum)` | 출력 상위 24비트를 2⁻²⁴로 정규화하고 `minimum + unit × (maximum - minimum)`을 계산합니다. |

[난수 변환 구현](../../../src/GameRandom.h#L6)
