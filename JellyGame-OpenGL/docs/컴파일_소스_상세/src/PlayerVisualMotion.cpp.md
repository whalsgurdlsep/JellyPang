# `PlayerVisualMotion.cpp`

베이크된 스킨 메시 시퀀스로 플레이어의 Idle·Move·Jump 포즈를 재생하고 천 변형을 합성합니다. Windows와 Android 렌더러는 이 파일에서 계산한 CPU 정점을 그래픽 장치에 올립니다. [현재 소스](../../../src/PlayerVisualMotion.cpp#L11)

## 애니메이션 선택과 보간

1. `Update()`는 일시정지 상태에 사용할 기존 정점이 있으면 이를 반환합니다. 새 점프는 직전 모터 모드와 비교해 검출합니다. 시각 점프 클립은 종료 시점까지 유지하며, 걷기에서 정지로 바꿀 때는 `AtWalkExit()`가 루프 안의 이탈 지점 통과를 검사합니다.
2. 모드가 바뀌면 이전 포즈를 `blendFrom`에 담고 클립 시간을 초기화합니다. `playerTransitions`의 블렌딩 시간과 루프 플래그를 읽고, 전환 초기에는 이전 포즈와 새 포즈를 섞습니다.
3. `Sample()`은 `seconds`와 샘플 주파수로 프레임 좌표를 구합니다. 루프는 나머지 시간, 비루프는 제한한 시간을 사용합니다. `Pose()`가 파일명 기준으로 지연 로딩한 프레임을 재사용합니다. 두 프레임의 정점 수가 기준 메시와 다르면 오류를 발생시킵니다.
4. `Interpolate()`는 위치를 선형 보간하고 법선·탄젠트는 보간 뒤 길이가 충분하면 정규화합니다. 탄젠트의 방향 부호는 대상 정점에서 가져옵니다. [포즈 결정](../../../src/PlayerVisualMotion.cpp#L19) · [클립 샘플링](../../../src/PlayerVisualMotion.cpp#L97)

## 크기 변경·실패·재시작

크기 변경 직후에는 블렌드 상태와 시간을 지우고 Cloth 복구 중 일정 프레임 동안 Idle 첫 자세를 사용합니다. 중력은 모델 선형 변환의 역행렬로 스킨 메시 로컬 공간에 옮겨 `Cloth::Update()`에 전달합니다. `DisableCloth()`는 실패 진입 시 한 번 천 상태를 비활성화하며, 호출자는 실패 클립의 메시를 별도로 선택합니다. `Reset()`은 시간과 포즈를 초기화하고 로드된 메시 프레임 캐시는 유지합니다. 비교 캡처의 `SampleReference()`는 지정 시각에 Idle 또는 Jump를 비루프로 샘플링합니다. [재시작과 비교 캡처](../../../src/PlayerVisualMotion.cpp#L47)

[천 제약 구현](ClothSimulation.cpp.md) · [Windows GPU 업로드](WindowsGameClient.cpp.md)
