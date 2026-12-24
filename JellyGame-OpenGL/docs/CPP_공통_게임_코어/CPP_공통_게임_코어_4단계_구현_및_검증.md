# C++ 공통 게임 코어 4단계 구현 및 검증

[앱 및 코어 구현 계획](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#4단계-한-jolt-월드에-여러-플레이어-등록)에서 정한 한 월드의 다중 플레이어 처리를 구현했습니다. 검증한 인원은 2명입니다. Windows 기본 PhysX 앱과 기존 Jolt 싱글플레이는 각각 이전 갱신 순서를 유지합니다.

## 1. 소유권과 틱 처리

| 소유자 | 경기당 하나 | 플레이어 ID별 상태 |
| --- | --- | --- |
| [GameCore](../../src/GameCore.cpp) | 경기 설정·씬 수명, `FrameClock`, 틱, 이벤트 번호, 시작과 종료 | 이름, 보류 입력, 처리 완료한 이동 순번·점프 번호 |
| [MultiplayerWorld](../../src/MultiplayerWorld.cpp) | 하나의 물리 월드, 규칙 원본, 이동 기준 회전 | `PlayerMotor`, `Session`, 보정한 이동축, 이벤트 전달 함수 |
| [JoltWorld](../../src/JoltWorld.cpp) | 지형·젤리·강체, 내비게이션·AI, 소환·난수, 우유 재생성, 저울의 실제 변형 | 캐릭터와 콜백, 충돌 목록·천장·접지·저울 및 맵 접촉 |

1. `Initialize`로 준비하고 `AddPlayer`로 서로 다른 ID를 등록합니다. 시작 전에는 제거 및 재등록할 수 있습니다. `StartMatch`가 공통 목표와 시드로 참가자별 규칙을 시작합니다.
2. `SubmitInput`은 ID별로 순번을 검사합니다. 같은 틱 안에서는 최신 이동축을 사용하고, 점프 누름은 한 번 처리합니다. 퇴장한 ID는 진행 중에 재등록할 수 없으며 뒤늦은 입력도 거부합니다.
3. 호스트 루프에서는 `AdvanceTo(std::chrono::steady_clock::time_point)`의 첫 호출을 기준 시각으로 삼습니다. 이후 증가한 시간만 누적하며 한 프레임의 최대 반영 시간은 맵의 `maximumSeconds`를 따릅니다. 직접 틱을 지정하는 테스트에서는 `FixedUpdate`를 사용합니다. 두 방식으로 같은 시간을 중복 적용하지 않습니다.
4. 한 틱에 참가자 전원을 이동시킨 후 흡수 후보를 확정합니다. 맵·소환기, AI와 물리 준비, 물리 진행, 환경 접촉을 각각 한 번 수행합니다. 캐릭터별 접촉과 흡수 판정, 규칙 갱신과 크기 적용을 마친 뒤 공유 저울 깊이를 결정합니다.
5. `GetSnapshot`과 `ConsumeEvents`로 결과를 읽습니다. 한 명이 나가도 남은 참가자는 계속 진행합니다. 마지막 참가자가 나가면 중단 처리합니다. 4단계 당시 classic 시험에서는 성공 또는 실패 결과가 확정된 틱에 경기를 종료했습니다. [5단계](CPP_공통_게임_코어_5단계_구현_및_검증.md)부터는 개인 성공과 경기 종료를 구분합니다.

## 2. 합의 전 시험 규칙

| 항목 | 현재 동작 |
| --- | --- |
| 일반 젤리 | 한 개를 한 명이 획득합니다. 같은 틱의 접촉 후보 중 이동 후 젤리 중심까지의 제곱 거리가 가장 짧은 캐릭터를 고릅니다. 거리가 같으면 문자열 ID가 작은 쪽이 획득합니다. |
| 흡수와 이탈 | [흡수 대상](../../src/JellyAbsorption.h)의 위치를 추적하고 해당 캐릭터의 접촉만 완료 판정에 사용합니다. 도중에 퇴장하면 예약 전 위치·회전·속도·AI·중력·충돌 상태를 복구합니다. 이미 획득한 젤리는 복구하지 않습니다. |
| 우유와 푸딩 | 우유의 재생성 시간은 공유하고 발 접촉은 ID별로 관리합니다. 동시에 소비 가능한 경우 ID 순서대로 검사합니다. 푸딩은 개인별 진입을 검사해 같은 물체의 애니메이션을 시작합니다. |
| 저울 | 각 `Session`이 접촉과 목표를 따로 판단합니다. 실제 저울에는 모든 참가자의 깊이 중 최댓값을 한 번 적용합니다. |
| 캐릭터끼리의 충돌 | 같은 시작 위치를 사용하며 캐릭터끼리 밀지 않습니다. 지형·젤리·이동 강체와의 접촉은 캐릭터별로 처리합니다. |

[공유 JSON 자료](../../tests/fixtures/core/README.md)에 흡수 대상과 월드 이벤트 표기를 추가했습니다. 이 규칙은 로컬 시험을 위한 구현이며 웹·서버 담당자와 확정한 네트워크 계약은 아닙니다.

## 3. 검증 기록

[MultiplayerWorldTest](../../tests/MultiplayerWorldTest.cpp)는 실제 내보내기 맵과 [공통 설정](../../tests/fixtures/core/protocol.json)을 사용합니다. 30·60 FPS는 호스트를 호출하는 시간 간격을 재현한 값입니다. 기기에서 측정한 렌더링 성능과 구분합니다.

| 같은 입력을 6초간 재생 | 30 FPS | 60 FPS |
| --- | ---: | ---: |
| 고정 스텝 | 300 | 300 |
| 소환 수 | 4 | 4 |
| 최종 전체 스냅샷 | 동일 | 동일 |

| 같은 시드·고정 간격의 이동 시험 | 기존 Jolt 싱글플레이 | 공유 월드 |
| --- | ---: | ---: |
| 101~110틱 이동 거리 | 2.52001 | 2.52001 |
| 점프 정점 월드 Y | −27.34 | −27.34 |
| 착지 틱 | 161 | 161 |

- 반대 방향 이동, 한 명만 점프, 동일한 입력 순번의 독립 처리, 이탈 후 지연 입력 거부와 마지막 참가자 퇴장을 확인했습니다.
- 두 캐릭터가 같은 젤리에 닿은 뒤 동률 승자가 흡수 도중 나가도록 했습니다. 다른 캐릭터의 재획득, 두 트리거가 겹쳐도 한 명만 득점, 다섯 개 획득 후 한 명만 레벨 2가 되는 동작을 확인했습니다. 우유 소비, 푸딩 재접촉 중복 방지와 저울 접촉 분리도 검사했습니다.
- Windows x64 Release에서 Jolt 앱 10/10, Jolt 코어 단독 7/7, PhysX 앱 5/5를 통과했습니다. 기존 전체 맵 재생 CSV는 [3단계](CPP_공통_게임_코어_1_3단계_구현_및_검증.md)에서 누적 물리 스텝을 추가한 파일과 SHA-256이 같습니다. 해시는 `0BE8E5B1A9C0AFE5A9A4514BD565A91CBD02A9582A30397ACE2F996A33B8450D`입니다.
- 실제 30 FPS 시험의 110~300틱을 5틱 간격으로 39개 저장했습니다. Windows 앱에서 첫 상태의 두 캐릭터와 HUD·미니맵을 확인했습니다.
- Android ARM64는 [3단계와 같은 로컬 도구 설정](CPP_공통_게임_코어_1_3단계_구현_및_검증.md)으로 서명 전 Release APK 빌드를 확인했습니다. 실기기 실행, Unity 원본과의 재대조, LAN 및 서버 연동은 검증하지 않았습니다.

## 4. 재현 명령

[코어 빌드 절차](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#빌드-및-작업-완료-기록)의 Visual Studio 구성과 콘텐츠를 사용합니다. 마지막 인자를 생략하면 테스트만 실행합니다. 파일을 지정하면 검증에 통과한 경기에서 두 플레이어가 서로 다른 위치에 있는 구간을 저장합니다.

```powershell
$content = (Resolve-Path '.\build\stage6-20261203\release-package\content').Path
$fixtures = (Resolve-Path '.\tests\fixtures\core').Path
$recording = Join-Path $PWD 'build\multiplayer.json'
cmake --build build/core-jolt --config Release --target MultiplayerWorldTest
ctest --test-dir build/core-jolt -C Release -R MultiplayerWorld --output-on-failure
& .\build\core-jolt\Release\MultiplayerWorldTest.exe $content $fixtures $recording
& .\build\vs2022-x64\Release\JellyGameOpenGL.exe --stage4-play $content --snapshots $recording
```

Windows 앱은 파일의 `localPlayerId`를 따라갑니다. F5 키로 처음부터 다시 재생할 수 있습니다. 앱에서 두 기기를 직접 연결하는 기능은 6단계에 해당합니다.
