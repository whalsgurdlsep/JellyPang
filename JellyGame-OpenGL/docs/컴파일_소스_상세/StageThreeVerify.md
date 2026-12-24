# `StageThreeVerify.cpp` 상세 분석

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`WorldScenarioChecks.cpp`](src/WorldScenarioChecks.cpp.md) · [`WorldReplay.cpp`](src/WorldReplay.cpp.md)

`StageThreeVerify.cpp`는 Unity 전체 맵 내보내기와 C++ 런타임을 대조하는 자동 검증을 구현합니다. `VerifyMap`만 헤더로 공개하고 나머지 함수는 익명 네임스페이스에 둡니다. 게임 실행 파일의 `--stage3-verify`, `--stage4-verify`, `--stage5-verify` 경로에서 전체 맵 검증을 호출하며, `StageThreeRules` CTest 대상은 별도의 순수 규칙 테스트입니다. [공개 선언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.h#L5) · [모드 파싱](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/main.cpp#L104) · [호출 분기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L859) · [CTest 등록](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/CMakeLists.txt#L39)

## 내부 도우미

- `World(value)`는 JSON 좌표를 `StageAsset::Vec3`로 읽고 `UnitySpace::ConvertVector`로 Z축을 반사합니다. 경로의 입력·기대 코너, 바닥 레이캐스트 위치와 법선, 맵 접촉의 배치 좌표를 동일한 C++ 월드 좌표계에서 다룹니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L17) · [좌표 변환](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/UnitySpace.h#L11)
- `Require(condition, message)`는 조건이 거짓이면 `std::runtime_error`를 던집니다. 검증은 처음 실패한 검사에서 예외 경로로 빠지며, 실행 분기가 예외를 받아 오류를 출력합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L22) · [실행 분기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L859)

## `VerifyNavigation(map, source)`

1. `Navigation`으로 맵을 구성한 뒤 `map.patrolSegments`에 저장된 모든 순찰 구간의 `from`, `to`, `areaMask`로 경로를 요청합니다. 반환 코너가 없으면 `PathInvalid`, 있으면 `complete`에 따라 `PathComplete` 또는 `PathPartial`로 기록합니다. 결과와 Unity의 `status`를 비교해 일치 횟수를 셉니다. [상태 비교](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L29)
2. Unity 코너와 Detour 코너의 개수 및 양 끝점의 거리 오차를 표준 출력에 기록합니다. 자동 단언은 양쪽 시작·끝점이 존재하고 각각의 거리 오차가 `0.25m` 미만이며 상태 문자열이 일치할 것을 요구합니다. 중간 코너의 위치와 전체 코너 수는 이 단언의 입력에 포함되지 않습니다. [오차 측정과 단언](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L38)
3. 첫 `PathComplete` 구간과 첫 `agent.kind == "patrol"` 설정을 고릅니다. 해당 설정의 `waypoints`를 구간 목표 한 점으로 바꾸고 회피를 활성화한 뒤 에이전트 우선순위를 `90`으로 정합니다. 비교에 쓸 경로는 코너가 두 개 이상이어야 합니다. 첫 구간의 방향과 옆 방향으로 각각 반경만큼 떨어진 위치에 우선순위 숫자 `10`인 가상의 이웃을 놓습니다. [비교 데이터와 이웃 구성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L49)
4. 같은 시작점에 바인딩한 두 에이전트를 `0.02초`씩 20회 움직입니다. 한쪽에만 이웃을 전달하며 양쪽이 걷고 최종 위치가 `0.02m`보다 많이 달라졌는지 확인합니다. 모두 통과하면 일치한 경로 수를 반환합니다. [시뮬레이션과 반환](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L69)

## `VerifyMap(root, source, report)`

`root`는 내보낸 에셋의 디렉터리, `source`는 전체 씬 JSON, `report`는 선택적 이벤트 전달 함수입니다. `wholeMap`이 참이며 내보낸 젤리가 `41`개 초과, `world` 항목이 `221`개 초과, 월드 콜라이더가 `182`개 초과인 경우에 검증을 계속합니다. 경로 검사 후 시드 `10`으로 `StageTwo::Game`을 생성합니다. 이 게임에서 발생한 이벤트의 이름과 값을 누적하고, 외부 `report`가 주어지면 함께 전달합니다. `seen`은 이 누적 기록에서 이름을 검색합니다. 개별 시나리오는 같은 게임을 다음 단계로 진행하며, `tick`은 입력 없이 `1/60초`씩 `Game::Advance`를 호출합니다. [실행 환경](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L86) · [이벤트와 고정 프레임 입력](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L96)

| 순서 | 확인하는 동작 | 입력과 판정 | 근거 |
| --- | --- | --- | --- |
| 1 | 바닥 충돌 | 최소 6개의 `floorSamples`를 요구합니다. 각각 지정한 콜라이더 ID와 원점으로 아래 방향 레이캐스트를 하고, 내보낸 거리에는 `1m`를 더해 탐색합니다. 위치 오차 `0.002m` 이하와 법선 내적 `0.999` 이상을 검사하고 최대 위치 오차를 출력합니다. | [바닥 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L107) |
| 2 | 소환기 회전과 주기, 젤리 AI | 첫 소환기의 `clipSeconds / pitch`로 첫 시각을 계산합니다. 중간에 로터가 단위행렬이 아닌지, 첫 주기 직전 젤리 수가 유지되는지, 두 프레임을 더했을 때 각 소환기에서 한 마리씩 추가되는지, 600프레임 뒤 총 두 번씩 생성되었는지 확인합니다. `PatrolDeparted`, `PatrolWaiting`, `WanderDeparted`의 존재와 첫 `MachineSpawnMs`의 시간 오차 `0.018초` 미만도 검사합니다. | [소환기와 AI 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L126) |
| 3 | 우유 표면과 재등장 | 첫 우유 중심에 레벨 1 플레이어를 옮겨 밟기 상태, 레벨 유지, 숨김 이벤트의 부재를 확인합니다. 위로 옮겨 접촉을 해제하고 명령 입력으로 레벨 2를 준비한 뒤 다시 접촉시켜 축소와 자식 렌더러 숨김을 확인합니다. 다시 위로 옮긴 뒤 410프레임 시점에는 재등장 이벤트가 없고, 15프레임 뒤에는 이벤트와 렌더러 복귀가 있는지 검사합니다. | [우유 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L148) |
| 4 | 푸딩 애니메이션 | 첫 푸딩의 콜라이더 중심에 플레이어를 옮기고 두 프레임 뒤 `PuddingWiggle`과 활성 `PuddingTime`을 확인합니다. 75프레임 뒤에는 `PuddingTime`이 비었는지 검사합니다. | [푸딩 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L176) |
| 5 | 초콜릿과 물리 제어 | 첫 초콜릿 중심에 AI가 활성화된 비흡수 젤리를 두고 여덟 프레임 뒤 진입 이벤트, AI와 중력 해제, 속력 `0.02` 초과를 요구합니다. 같은 젤리를 위로 옮기고 여덟 프레임 뒤 이탈 이벤트와 중력 복구를 확인하며 AI가 계속 꺼져 있어야 합니다. | [초콜릿 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L186) |
| 6 | 재시작과 흡수 | `Restart(11)` 뒤 처음 배치된 젤리 수와 우유의 초기 접촉 상태를 확인합니다. 열 프레임을 진행한 뒤 AI가 켜진 젤리들을 대상으로 가까이 배치한 플레이어 캡슐을 `+X`로 이동시켜 흡수를 시작할 수 있는 개체를 찾습니다. AI·중력·걷기 해제와 트리거 전환을 확인한 후 60프레임 안에 소비 완료와 점수 `100` 이상을 검사합니다. | [재시작과 흡수 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L205) |

검증 코드에서 Unity 수치와 직접 대조하는 입력은 내보내기에 들어 있는 순찰 경로와 바닥 표본입니다. 맵 상호작용은 실제 C++ `Game`으로 진행하되 `PlacePlayer`, `PlaceJelly`와 직접 캡슐 이동으로 조건을 구성합니다. 우유 검사는 표면과 렌더러 상태를, 푸딩과 소환기 검사는 애니메이션 시간 또는 변환을 확인합니다. 이 문서는 이 조건들을 정적으로 분석한 결과이며, 화면·오디오나 원본 실행 파일을 이번 문서 작업에서 실측한 결과는 포함하지 않습니다. [내보내기 구성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageThreeExporter.cs#L122) · [맵 상호작용 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageThreeVerify.cpp#L126)
