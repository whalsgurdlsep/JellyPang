# `PlayerVisualMotion.h`

공용 플레이어 시각 모션의 CPU 인터페이스입니다. `PlayerMotor`가 내놓은 `MoveMode`와 현재 모델 행렬을 받고, CPU 정점 배열을 결과로 돌려줍니다. GPU 업로드와 드로는 플랫폼의 렌더러에서 수행합니다. [현재 소스](../../../src/PlayerVisualMotion.h#L8)

## 공개 API와 수명

| API | 계약 |
| --- | --- |
| 생성자 | 콘텐츠 소스, 플레이어 메시 레코드와 시각 데이터에서 기준 메시·천 계수를 초기화합니다. |
| `Update()` | 모드·델타·행렬·중력·크기 변경·일시정지 여부로 정점을 갱신합니다. 반환 참조는 내부 버퍼입니다. 계속 보관해야 할 소비자는 다음 갱신 전에 복사하거나 GPU에 업로드해야 합니다. |
| `Reset()`, `DisableCloth()` | 새 게임의 시각 상태 초기화와 실패 애니메이션 진입 시 천 변형 중지를 담당합니다. |
| `RestGeometry()`, `SampleReference()` | GPU 메시 생성에 기준 메시를 제공하거나, 비교 캡처에서 지정한 포즈 정점을 샘플링합니다. |

클래스는 `ContentSource`, 기준 메시, 천 상태와 프레임 메시 캐시를 소유합니다. `visual`은 참조이므로 외부 JSON의 유효 기간이 인스턴스보다 길어야 합니다. `pose`는 현재 스킨 포즈, `blendFrom`은 전환 직전 포즈, `vertices`는 최종 변형 정점입니다. `mode`와 `motorMode`를 따로 관리해 모터와 시각 클립의 전환 시점 차이를 표현합니다. [상태 선언](../../../src/PlayerVisualMotion.h#L20)

[포즈 샘플링과 Cloth 갱신](PlayerVisualMotion.cpp.md)
