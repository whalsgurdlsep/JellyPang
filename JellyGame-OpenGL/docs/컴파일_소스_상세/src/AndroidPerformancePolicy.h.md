# AndroidPerformancePolicy.h — Android 적응형 품질 정책

[현재 소스](../../../src/AndroidPerformancePolicy.h)

## 입력과 상태

`preferred`는 사용자 설정이며 `applied`는 현재 렌더링과 프레임 제한에 사용할 값입니다. `SetPreference()`는 두 값을 동기화하고 `windowSeconds`, `stableSeconds`, 프레임 수를 지웁니다. 저장소에 기록하는 값은 Java 옵션이 관리하며, 이 객체는 해당 설정에서 일시적으로 적용값을 낮춥니다. 자동 조절은 기본적으로 꺼져 있습니다. 끄면 저장한 선택으로 복원하고 열 상태와 부하에 따른 조절을 중지합니다. 아래 조건은 켰을 때만 적용됩니다.

## 제한과 복원

| 조건 | 적용 결과 |
| --- | --- |
| Android 열 상태가 3 이상 | `ApplyThermalStatus()`가 해상도 60%, 30 FPS를 즉시 적용하고 기존 측정을 지웁니다. |
| 2초 이상 누적한 창에서 측정 FPS가 적용 제한의 88% 미만 | 120 FPS를 먼저 60 FPS로 낮춥니다. 이후 품질을 20%p씩 60%까지 낮추고, 다음 부족 구간에서는 30 FPS를 적용합니다. |
| 열 상태가 1 이하이고 측정 FPS가 적용 제한의 95% 이상인 창이 연속으로 12초 이상 | 수동 30 FPS에서는 화질만 복원합니다. 그 외에는 30 FPS를 60 FPS로 올린 뒤 품질을 20%p씩 선호값으로 높입니다. 품질 복원이 끝난 뒤 선호 FPS로 복원합니다. |

각 창의 FPS는 프레임 수를 누적 초로 나눕니다. 델타가 0 이하, 0.25초 초과 또는 열 상태가 3 이상이면 창과 복원 카운터가 초기화됩니다. 중간 창에서 복원 조건을 놓쳐도 안정 시간은 다시 0부터 시작합니다. [적용 경로](../../../src/AndroidPerformancePolicy.h#L17) · [강등·복원 순서](../../../src/AndroidPerformancePolicy.h#L62)

## 호출 흐름

Android 메인 루프는 진입 시 열 상태를 적용한 후 현재 값을 렌더 해상도와 주사율 요청에 사용합니다. 성공적으로 제출한 플레이 프레임에서 일반 품질 설정을 사용 중일 때 `ObserveFrame()`을 호출하므로 결과 화면, 캡처, 프로파일 강제 배율에 걸린 지연은 성능 적응에서 제외됩니다. [적응 정책 적용](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L387) · [표본 수집 조건](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L653)
