# C++ 공통 게임 코어 5단계 구현 및 검증

[앱 및 코어 구현 계획](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#5단계-네-게임-모드의-판정을-공통-코어로-이전)의 네 모드를 구현했습니다. 기준은 `30cd169`의 싱글플레이에 [1~3단계](CPP_공통_게임_코어_1_3단계_구현_및_검증.md)와 [4단계 공유 월드](CPP_공통_게임_코어_4단계_구현_및_검증.md)를 적용한 작업 트리입니다. Windows Jolt 빌드에서 서버 없이 두 참가자의 입력으로 한 경기를 실행할 수 있습니다. 기본 앱의 싱글플레이 경로는 유지합니다.

## 1. 한 경기의 판정 순서

1. [GameCore::Initialize](../../src/GameCore.cpp)에서 맵과 모드, 목표, 시드, 시간 설정을 확인합니다. 다음 경기에는 월드와 [ModeRules](../../src/ModeRules.cpp)를 새로 만들어 이전 접촉·흡수 예약·감속·보호·소유권·발판을 지웁니다.
2. `StartMatch`에서 참가자별 [Session](../../src/MatchRules.cpp)에 같은 목표를 주입합니다. [ReadRoomGoal](../../src/CoreProtocol.cpp)은 방의 색 이름 여섯 가지와 레벨 1~5를 검사합니다. 코어 설정에는 `targetType`과 `targetLevel`을 사용합니다.
3. 각 고정 틱의 `Prepare`에서 경기 시작 이후의 밀리초를 계산합니다. `tick × fixedSeconds × 1000`을 반올림해 부활, 보호 만료와 발판 전환을 처리합니다. [MultiplayerWorld::ApplyMode](../../src/MultiplayerWorld.cpp)는 이동 전에 Jolt 충돌 상태를 맞춥니다.
4. 공통 이동·물리·접촉 처리 후 `Resolve`에서 개인 판정과 경기 종료를 확정합니다. 처치·탈락·성공으로 조작이 끝난 캐릭터의 충돌과 흡수 예약을 해제합니다. 퇴장한 플레이어는 순위에서 제외합니다.
5. 마지막 스냅샷의 `result`와 `EndMatch()`가 같은 순위·승자·종료 사유를 반환합니다. 경기 중단은 `aborted`와 빈 순위표로 기록합니다. 전원 탈락은 순위표를 유지하고 승자를 비웁니다. 두 경우 모두 JSON에서 `winnerId`를 생략합니다.

## 2. 모드별 규칙과 비교 기준

| 모드 | 판정 | 종료와 순위 |
| --- | --- | --- |
| 클래식 `classic` | 저울을 누른 당사자의 판정 색과 레벨을 확인합니다. 성공자는 `clearRank`를 한 번만 받고 조작을 마칩니다. 별점은 성공 때까지 경과한 개인 시간으로 계산합니다. | 남은 참가자가 모두 성공하면 `cleared`, 제한 시간이 끝나면 `timeout`입니다. 성공 순위가 우선이며 미성공자는 레벨·점수순입니다. 미성공자의 `clearRank`는 0이어도 최종 순위는 1부터 부여합니다. |
| 잡아먹기 `eat_battle` | 공격자의 레벨이 더 높거나 크기가 상대의 1.12배 이상이어야 합니다. 수평 거리·높이와 피해자의 보호 시각을 함께 검사합니다. 처치당 500점, 3초 후 부활, 부활 후 3.5초 보호를 적용합니다. | `timeout`에 처치 수·레벨·점수순으로 정렬합니다. 크기별 이동 속도는 기본 속도를 `1 + 0.032 × (max(2, 크기) − 2)`로 나눈 값입니다. |
| 서바이벌 `survival` | 5×5 발판을 정상·점멸·소멸 순으로 전환하고 3초 후 복구합니다. 처음에 젤리 16개를 배치합니다. 한 개당 100점, 두 개당 한 단계 성장합니다. 시작 2.5초 이후 Y가 −12.5 이하이면 Lv.1은 탈락하고 Lv.2 이상은 한 단계 낮춰 정상 발판으로 복귀합니다. | 마지막 생존자 `last_survivor`, 전원 탈락 `eliminated`, 시간 종료 `timeout`을 구분합니다. 생존 여부·레벨·점수순입니다. |
| 색채우기 `color_paint` | 맵의 이동 젤리와 내비게이션을 유지하고 일반 흡수·성장·추가 소환을 끕니다. 수평 3.3, 높이 차 4.5 이내에서 가장 가까운 참가자의 색을 칠합니다. 소유권이 바뀌면 양측의 현재 소유 수 × 100점으로 갱신합니다. | `timeout`에 소유 수 내림차순, 이름 오름차순으로 정렬합니다. 퇴장한 참가자의 소유권은 해제합니다. |

[서버의 판정](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2172-L2245)과 [순위](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2960-L2978), [웹 브리지](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3317-L3332)와 [웹 규칙](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/Rules.ts#L543-L551)을 참고했습니다. [시험 자료](../../tests/fixtures/core/mode-cases.json)에 소스 커밋, 함수, 기대값과 C++ 시험 이름을 고정했습니다. 서버의 제한 시간은 클래식·잡아먹기 150초, 서바이벌 240초, 색채우기 90초입니다. 코어는 경기 설정의 `limitSeconds`를 따릅니다.

### 로컬에서 정한 기준과 차이

- 동일 틱에 여러 명이 성공하거나 같은 서바이벌 젤리를 획득할 때는 플레이어 ID 오름차순으로 처리합니다. 같은 피해자를 노리면 레벨·크기가 큰 공격자를 먼저 처리합니다. 색칠 거리는 3차원 거리로 비교합니다. 이름 비교는 ASCII 영문 대소문자를 구분하지 않습니다. 끝까지 동률이면 ID로 정합니다. 이 순서는 팀 합의 전의 로컬 기준입니다.
- 호스트는 경기 시드로 발판과 젤리를 결정합니다. C# 난수열이나 웹의 이동 경로와 틱별로 같은 결과를 보장하지 않습니다. 서바이벌은 Jolt 캐릭터와 바닥의 시작 겹침을 피하기 위해 시작 높이를 2, 복귀 높이를 `max(2, 크기)`로 잡았습니다. 기존 쿠키 메시를 발판 크기에 맞춰 표시합니다.
- 서바이벌 이외에는 원본 맵의 시작점 하나를 공유합니다. 이동 전에는 두 캐릭터가 겹쳐 보일 수 있습니다. 참가자끼리 밀어내는 충돌은 적용하지 않습니다.

## 3. Windows 재현 방법

Visual Studio 2022 x64 프리셋과 vcpkg, Jolt 의존성 및 내보낸 콘텐츠가 준비된 환경의 예시입니다. Windows 기본 PhysX 구성에서는 두 명의 호스트 경기를 실행할 수 없습니다. `--stage4-play`는 기존 Windows 실행 옵션입니다.

```powershell
$dep = (Resolve-Path '.\build\stage7').Path
$content = (Resolve-Path '.\build\stage6-20261203\release-package\content').Path
$fixtures = (Resolve-Path '.\tests\fixtures\core').Path
cmake --preset vs2022-x64 -B build/host-jolt -DJELLYGAME_USE_JOLT=ON -DJELLYGAME_BUILD_CLIENT=ON -DBUILD_TESTING=ON -DJELLYGAME_REQUIRE_REPLAY=ON "-DSTAGE7_DEPENDENCIES=$dep" "-DJELLYGAME_STAGE9_CONTENT=$content"
cmake --build build/host-jolt --config Release
ctest --test-dir build/host-jolt -C Release --output-on-failure
$bin = (Resolve-Path '.\build\host-jolt\Release').Path
& "$bin\JellyGameOpenGL.exe" --stage4-play $content --host-replay "$fixtures\host-replay.json"
```

[HostReplay](../../src/HostReplay.cpp)는 [기본 예제](../../tests/fixtures/core/host-replay.json)의 빨강 Lv.4, 150초 조건에서 시작합니다. `keyboard`는 WASD 또는 방향키와 Space를 사용하고, `recorded`는 저장된 틱에 움직이거나 점프합니다. F5는 처음부터 재시작, Enter는 결과 화면에서 재시작, Esc는 종료입니다. 경기 종료 시 결과 JSON을 표준 출력에 씁니다.

아래는 네 모드의 짧은 검증 경기를 녹화한 뒤 서바이벌을 표시하는 예입니다. `--snapshots`는 계산된 상태를 재생하므로 키보드로 경기 결과를 바꿀 수 없습니다.

```powershell
$out = (New-Item -ItemType Directory -Force -Path '.\build\mode-recordings').FullName
& "$bin\ModeRulesTest.exe" $content $fixtures $out
& "$bin\JellyGameOpenGL.exe" --stage4-play $content --snapshots "$out\survival.json"
```

## 4. 검증 결과

| 항목 | 확인한 범위 |
| --- | --- |
| [ClassicHostReplayTest](../../tests/ClassicHostReplayTest.cpp) | 원본 파일을 유지하고 메모리에서 저울 트리거를 시작점으로 옮겼습니다. 초기 판정 색과 목표를 빨강 Lv.1로 맞추고 제한 시간을 4초로 줄였습니다. 키보드 경로에 자동 입력을 넣어 34틱에 두 명이 성공했습니다. `keyboard` 1위, `recorded` 2위, 각각 별 2개이며 성공 이벤트는 각 1회입니다. 한 명만 먼저 성공한 경기에서는 `recorded`가 시간 종료 시 1위를 유지했습니다. 다음 경기에서 파랑 목표로 바꾸면 성공하지 않습니다. |
| [ModeRulesTest](../../tests/ModeRulesTest.cpp) | 크기 비율 1.12의 직전과 경계, 경쟁 처치, 부활·보호 종료, 발판 소멸 직전 점프와 충돌 해제·복원, 두 번째 획득과 성장, 낙하 복귀·탈락, 소유권 교환과 점수·퇴장을 검사했습니다. |
| 연속 경기 | 동일 코어에서 잡아먹기 → 서바이벌 → 색채우기 → 클래식 순으로 두 경기씩 실행했습니다. 조작이 없는 두 명으로 서바이벌 7초, 나머지 1초를 재생했습니다. 각 모드의 첫 경기를 10틱 간격으로 저장했습니다. |
| Windows x64 Release | MSVC와 Ninja로 별도 빌드했습니다. Jolt 앱 12/12, Jolt 코어 단독 9/9, 기본 PhysX 앱 5/5가 통과했습니다. 기존 전체 맵 재생 CSV의 SHA-256은 4단계와 같은 `0BE8E5B1A9C0AFE5A9A4514BD565A91CBD02A9582A30397ACE2F996A33B8450D`입니다. |
| 표시와 직렬화 | 네 모드의 Windows 캡처를 생성했습니다. 서바이벌의 초기 발판과 소멸 상태, 결과 화면의 2위를 확인했습니다. [WorldViewTest](../../tests/WorldViewTest.cpp)에서 색·점수·최종 결과를 읽고 다음 상태로 넘어갈 때 지우는 동작을 검사했습니다. [JSON 스키마](../../tests/fixtures/core/core.schema.json)는 기존 정상 9건과 새 입력·녹화 자료 7건을 수락하고 비정상 4건을 거절했습니다. |
| Android ARM64 | [이전 로컬 도구 설정](CPP_공통_게임_코어_1_3단계_구현_및_검증.md)을 사용해 `:app:assembleRelease`로 서명 전 APK를 빌드했습니다. 공통 표시 상태와 [Vulkan 렌더러](../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp)에 발판·색·생존 상태를 연결했습니다. |

**5단계 당시 검증 범위**　Windows의 키보드 호스트와 모드별 HUD는 로컬 검증용입니다. 실제 키보드로 원본 맵 완주, Android 실기기와 터치 호스트, Unity 원본과의 화면 대조는 확인하지 않았습니다. 웹·서버 저장소의 코드는 수정하거나 실행하지 않았습니다. LAN 직접 접속과 중계, 웹에서의 수신은 이 단계의 검증 범위에 포함하지 않습니다.

**후속 확인**　[6단계 S22 시험](CPP_공통_게임_코어_6단계_S22_실기기_검증.md)에서는 Android 터치로 호스트와 게스트 두 역할을 사용해 네 모드를 완주했습니다. [7단계](CPP_공통_게임_코어_7단계_전용_호스트_구현_및_검증.md)에서는 같은 빌드의 앱 호스트와 전용 호스트 결과를, [9단계](CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md)에서는 WASM 각 모드의 종료와 재진입을 확인했습니다.
