# C++ 공통 게임 코어 1~3단계 구현 및 검증

[앱 및 코어 구현 계획](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md)에 따라 `30cd169`의 싱글플레이를 기준으로 작업했습니다. **1~3단계 당시의 코어는 한 명의 classic 모드를 지원했습니다.** 이후 변경 사항은 [4단계 기록](CPP_공통_게임_코어_4단계_구현_및_검증.md)에서 확인합니다. 두 명이 보이는 예제는 참가자 표시 경로를 시험합니다. 한 월드의 다중 플레이어 판정, LAN 연결, 전용 호스트, WASM은 이번 범위에 포함하지 않았습니다.

## 1단계. 시뮬레이션과 앱 책임 분리

- [Game::Advance](../../src/GameSimulation.cpp#L101)가 물리 준비·진행·접촉, 이동과 맵 갱신, 후처리 순서를 유지합니다. 이동에 필요한 기준 회전은 월드에 남기고, 카메라 추적·재배치 처리는 [GameClientSession](../../src/GameClientSession.cpp)에서 담당합니다. 도움말에서는 제한 시간만 멈추며, 일시정지 화면의 UI 시간과 실패 콜백 시각은 기존 런타임 규칙을 따릅니다.
- [RuntimeSession](../../src/RuntimeSession.cpp)은 실패 콜백 이름과 시각을 읽습니다. 판정을 위해 실패 애니메이션 프레임을 로드할 필요가 없습니다. [GameCore](../../src/GameCore.cpp)가 씬을 소유하고 월드가 먼저 해제됩니다. Jolt 월드는 콘텐츠 제공자를 값으로 보관합니다. 사용자 정의 열기 함수에서 참조하는 외부 자원은 호출자가 유지해야 합니다.
- [필수 콘텐츠 목록](../../tests/fixtures/core/content-manifest.txt)은 `play.json`과 메시 34개입니다. [9단계 장시간 재생](CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md)에서 생성기가 사용하는 메시 한 개를 추가했습니다. 맵과 내비게이션에 사용하는 자료도 이 내보내기 결과에서 읽습니다. [CoreReplayTest](../../tests/CoreReplayTest.cpp)가 플레이어 접촉 메시를 누락시켜 오류에 ID·경로가 들어가는지, 같은 인스턴스에서 재초기화되는지 검사합니다. 이 목록은 다른 맵의 전체 의존성을 보장하지 않습니다.

## 2단계. 공용 빌드

| 타깃 | 책임 |
| --- | --- |
| [JellyGameRuntime](../../src/RuntimeTarget.cmake) · [JellyGameWorld](../../src/WorldTarget.cmake) | 입력·규칙·시계·콘텐츠 읽기와 월드·내비게이션·물리 |
| [JellyGameCore](../../src/CoreTarget.cmake) | 월드와 런타임을 연결하고 경기 API와 메시지 변환을 제공 |
| [JellyGameClient](../../src/ClientTarget.cmake) | 카메라·화면별 갱신·사용자 파일·공통 표시 상태 |
| [Windows](../../CMakeLists.txt) · [Android](../../android/stage7/app/src/main/cpp/CMakeLists.txt) | 같은 코어와 클라이언트를 연결하고 플랫폼별 입력·화면·오디오를 담당 |

Windows 기본 앱은 PhysX를 유지합니다. 코어 단독 구성에는 Jolt가 필요합니다. `JELLYGAME_BUILD_CLIENT=OFF`에서는 앱 및 화면 시험을 만들지 않으며 [vcpkg](../../vcpkg.json)의 기본 `client` 기능을 비활성화합니다. 이번 빌드는 기존 설치 패키지와 로컬 Jolt 소스를 사용했습니다. 새 PC에서 vcpkg 전체를 다시 설치하는 절차는 검증하지 않았습니다.

## 3단계. 경기 및 표시 API

[공개 헤더](../../src/GameCore.h)와 [값 정의](../../src/CoreProtocol.h)를 기준으로 호출합니다. [공통 자료 설명](../../tests/fixtures/core/README.md)에 상태 형식과 적용 순서가 있습니다.

1. `Initialize`로 시드·목표·맵 설정을 읽습니다. 잘못된 데이터나 중복 초기화는 예외입니다. `AddPlayer`와 `RemovePlayer`로 준비 중인 한 자리를 관리합니다. `StartMatch`가 성공하기 전에는 입력과 틱을 받지 않습니다.
2. 인증된 ID와 `PlayerInput`을 `SubmitInput`으로 전달합니다. 다른 경기·참가자와 이미 수신한 순번은 거부합니다. 한 틱 사이의 이동은 최신값을 쓰고, 점프는 한 번의 누름으로 합칩니다. `FixedUpdate` 한 번은 씬의 고정 간격만큼 기존 갱신을 호출합니다.
3. `GetSnapshot`으로 전체 상태를 얻고 `ConsumeEvents`는 한 번 읽어 배포합니다. `EndMatch` 재호출 시 같은 결과를 반환합니다. 경기 중 이탈은 중단으로 끝나며 순위를 생성하지 않습니다. 시작 전 상태·종료 결과 요청은 예외입니다.
4. [WorldView](../../src/WorldView.cpp)는 로컬 월드를 프레임 동안 참조하거나 재생 상태를 독립적으로 구성합니다. 재생 중에는 로컬 시뮬레이션을 생성하지 않습니다. 화면은 해당 시각까지 도착한 최신 전체 상태를 유지합니다. 틱 사이의 예측이나 보간은 적용하지 않습니다.

## 재현 방법

코어 빌드는 [계획의 빌드 명령](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#빌드-및-작업-완료-기록)을 따릅니다. 아래 명령은 Visual Studio Release 빌드와 기존 내보내기 콘텐츠가 있는 경우입니다.

```powershell
$content = (Resolve-Path '.\build\stage6-20261203\release-package\content').Path
$fixtures = (Resolve-Path '.\tests\fixtures\core').Path
& .\build\core-jolt\Release\StageNineReplay.exe $content > .\build\replay.csv
& .\build\core-jolt\Release\CoreReplayTest.exe $content $fixtures
& .\build\vs2022-x64\Release\JellyGameOpenGL.exe --stage4-play $content --snapshots "$fixtures\playback.json"
```

Windows에서는 F5로 재생을 다시 시작합니다. `--capture`에 PNG 경로를 지정하면 첫 상태를 저장합니다. Android는 [SDL_GetPrefPath](../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L192)가 반환한 앱 전용 디렉터리에서 `core-playback.json`을 읽습니다. 앱 시작 전에 위 예제를 이 이름으로 배치한 뒤 게임에 진입하면 재생됩니다. 이 파일이 없으면 기존 싱글플레이를 실행합니다.

## 검증 결과

| 구분 | 확인 결과 |
| --- | --- |
| Windows x64 Release, MSVC · Ninja | 기본 PhysX 변경 전 4/4, 변경 후 5/5 통과. Jolt 앱 변경 전 6/6, 변경 후 9/9 통과. Jolt 코어 단독 6/6 통과 |
| 필수 시험 | `JELLYGAME_REQUIRE_REPLAY=ON`에서 콘텐츠 누락 시 구성 실패, 경로 복구 시 전체 맵 시험 등록 확인 |
| 전체 맵 재생 | 기존 CSV 571행 일치. 각 입력 구간 이후 누적 고정 스텝을 기록하는 `timing` 47행을 별도로 추가. 점프·착지·접촉·흡수·저울·실패·재시작 포함 |
| Windows 앱 | PhysX 첫 화면과 미니맵 캡처가 변경 전후 각각 동일. `--stage5-verify`에서 UI 79개 레이어, 설정·도움말·시간 초과·재시도·저울 성공 확인. 저장된 두 플레이어의 첫 화면도 별도 캡처 |
| 표시 상태 | [WorldViewTest](../../tests/WorldViewTest.cpp)에서 ID에 따른 순서 변경, 색·카메라·젤리 제거와 복구, 동적 물체 행렬·회전·숨김·푸딩 시간, 중복 틱 거절 확인 |
| JSON | [CoreProtocolTest](../../tests/CoreProtocolTest.cpp) 왕복 및 중복·역순 처리 통과. 스키마로 정상 9개 수락, 비정상 4개 거절. C# System.Text.Json과 Node.js로 두 예제 파일을 다시 직렬화해 값 일치 확인 |
| Android ARM64 | 네이티브 Release 및 Gradle `assembleRelease` 성공. 서명 전 APK에 `classes.dex`, `libmain.so`, `libSDL3.so`, `assets/play.json` 포함 확인 |

이번 검증의 `play.json` SHA-256은 `89D414DA16D844670EB539D929FF898F7B88A16B4FF8598CC08D98CA9FFDAE9E`입니다. 변경 전 전체 맵 CSV SHA-256은 `D01161B8ED4E09101B2D36534E7213AC0DE413F6A6F075C47F5B07EE59962FB3`입니다.

Android는 로컬 Unity 설치에 포함된 SDK 36, NDK 27.2.12479018, CMake 3.22.1을 사용했습니다. 축약된 컴파일러 경로에서 C++ 런타임 링크가 누락되어 로컬 CMake 캐시에 `CMAKE_SHARED_LINKER_FLAGS=--driver-mode=g++`를 적용했습니다. 저장소의 기본 Gradle 버전 설정은 유지했습니다.

**1~3단계 당시 미검증 범위**　ADB 연결 기기가 없어 이번 Android 빌드의 설치, 화면·조작·재진입과 동일 맵 재생을 확인하지 못했습니다. 저울·사탕의 변환 전달 시험과 실제 기기 화면의 일치는 별개입니다. Unity 원본 빌드와의 재대조, 실제 웹 TypeScript 클라이언트 및 JellyPang 서버와의 통신도 실행하지 않았습니다.

**후속 확인**　[6단계 S22 실기기 시험](CPP_공통_게임_코어_6단계_S22_실기기_검증.md)에서 싱글플레이 진입·재시도·내장 리플레이와 모의 방을 확인했습니다. [9단계 S22 시험](CPP_공통_게임_코어_9단계_S22_실기기_검증.md)에서는 저장된 상태의 첫 진입과 재진입을 확인했습니다. 변경 전 Windows와 같은 장면의 Android 기록과 동일 조건의 화면 대조는 남아 있습니다.
