# JellyGame-OpenGL

Unity로 제작한 JellyGame을 C++17로 이식하는 프로젝트입니다. Windows x64는 GLFW와 OpenGL 3.3 Core를 사용하고, Android는 SDL3와 Vulkan을 사용합니다. 두 앱은 게임 규칙·맵·UI·오디오 데이터와 C++ 런타임을 공유합니다. [소스 구조](docs/컴파일_소스_분석_보고서.md) · [파일별 상세 분석](docs/컴파일_소스_상세_분석.md) · [이식 계획](docs/소스_이식_계획.md)

## 현재 개발 상태

**2026년 12월 24일 · [웹·앱 멀티플레이 안정화 및 일치 검증 계획](docs/CPP_공통_게임_코어/웹_앱_멀티플레이_안정화_및_일치_검증_계획.md)**　실제 혼합 경기에서 잡아먹기 도중 두 앱의 동시 이탈, 서바이벌 캐릭터 높이 차이, 웹과 앱의 끊김을 확인했습니다. 먼저 이탈 사유를 기록하고 서버와 클라이언트의 좌표 규약을 맞춥니다. 진행 중인 경기로 복귀하는 기능과 네 플랫폼의 4인 검증까지 10단계로 정리했습니다.

방 입장, 준비, 투표, 룰렛, 시작·결과와 네 모드 판정은 [JellyPang 웹 확정 사양](docs/CPP_공통_게임_코어/웹_기준_멀티플레이_확정_사양.md)을 따릅니다. 앞선 [S22 실기기 검증](docs/CPP_공통_게임_코어/웹_기준_멀티플레이_S22_검증.md)은 서버 패치와 Node 시험 참가자를 사용했습니다. 이번 혼합 경기는 패치 전 서버와 로컬 웹 게스트로 진행했습니다.

기본 웹을 C++ 서버에 연결했고, Windows 앱과 Chrome이 한 방에서 잡아먹기와 클래식을 연달아 완주했습니다. 실기기 Android 앱과 웹의 혼합 방 검증이 남았습니다.

[서버 개발자 가이드와 기준 시험](docs/CPP_공통_게임_코어/JellyGameServer_AppHost_구현_가이드.md)에서 서버 `7408119`의 판정 흐름, 6~8단계 앱 호스트 연동, 9단계 웹 WASM 호스트 연동, 10단계 자동 선정 절차를 확인할 수 있습니다.

[C++ 서버 개발 가이드](docs/CPP_공통_게임_코어/JellyGameServer_서버_개발자_연동_가이드.md) · [통합 웹 개발 가이드](docs/CPP_공통_게임_코어/JellyPang_웹_개발자_연동_가이드.md) · [웹 전용 방 WASM 호스트 전환과 시험](docs/CPP_공통_게임_코어/웹_전용_방_WASM_호스트_전환_가이드.md)

**2026년 12월 23일 · C++ 공통 코어**　[S22 실기기 시험](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9단계_S22_실기기_검증.md)에서 Chrome과 PC Node의 WASM 재생 결과가 일치했습니다. [9-4 S22 웹 호스트 시험](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9_4단계_S22_웹_호스트_검증.md)에서 입력 만료와 개별 퇴장을 확인하고 2인·4인 클래식 네 경기를 완주했습니다. [9-5 분리 읽기](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md#9-5-웹-호스트의-상태와-이벤트-분리-읽기)는 PC Node와 Firefox에서 4인 클래식 150초 기준 전체 상태 생성 횟수를 7,501회에서 3,001회로 줄였습니다. [S22의 같은 입력 재생](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9_5단계_S22_분리_읽기_검증.md)에서는 누적 읽기 시간이 59.5% 줄었습니다. [9-6 변경분 전송](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9_6단계_웹_변경분_전송_및_검증.md)으로 S22 4인 150초 경기의 상태 본문 업로드가 4.73 Mbps에서 1.47 Mbps로 줄었습니다. [9-7 선택 압축](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9_7단계_웹_상태_압축_및_검증.md)에서는 같은 경기의 압축 전후를 비교해 0.747 Mbps까지 49.19% 더 줄였습니다. 다음 작업은 10단계에서 플랫폼별 회전·접촉 이벤트 차이를 추적하고 웹 싱글플레이 전환을 검증하는 것입니다. 세 호스트 방식의 실제 C++ 방 서버·웹 연동은 구현과 검증이 남아 있습니다.

[앱·코어 구현 계획](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md) · [앱·웹·서버 통합 계획](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_기반_앱_웹_서버_통합_및_단계별_개발_계획.md) · [재생 예제와 JSON 스키마](tests/fixtures/core/README.md)

| 공통 코어 단계 | 구현 및 검증 결과 | 확인할 범위 |
| --- | --- | --- |
| [1~3 · 코어 분리](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_1_3단계_구현_및_검증.md) | 그래픽 없이 Jolt 전체 맵을 재생하고 Windows와 S22에서 저장된 상태를 표시했습니다. | 동일 조건의 Windows·Android 화면 대조 |
| [4 · 다중 플레이어](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_4단계_구현_및_검증.md) · [5 · 모드 판정](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_5단계_구현_및_검증.md) | 한 월드에서 두 명의 입력과 접촉을 처리합니다. 클래식·잡아먹기·서바이벌·색채우기의 순위와 종료를 시험했습니다. | 실제 참가자와 네 모드의 결과 대조 |
| [6 · 앱 호스트](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_6단계_앱_구현_및_검증.md) | [역할별 세션](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_6_1단계_구현_및_검증.md)과 ONLINE 메뉴를 연결했습니다. [120경기 반복 시험](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_6단계_안정화_및_검증.md)에서 양쪽 결과가 일치했습니다. [S22 한 대의 모의 방](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_6단계_S22_실기기_검증.md)에서 직접 연결·중계 전환을 검증했습니다. | 별도 기기 간 LAN과 웹 혼합 방 |
| [7 · 전용 호스트](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_7단계_전용_호스트_구현_및_검증.md) · [8 · IPC](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_8단계_전용_호스트_IPC_연동_및_검증.md) | Linux와 Windows 교차 빌드에서 [두 명 입력](tests/fixtures/core/headless-replay.json)을 재생했습니다. Firefox 시험 페이지 4개와 모의 서버로 두 방의 재시작·장애 격리를 확인했습니다. | 실제 서버에서 호스트 배정·회수와 웹 두 명의 완주 |
| [9 · WASM](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md) | Node·Firefox·S22 Chrome에서 월드 재생성을 확인했습니다. Chrome과 Node의 플레이어 레코드 7,501개와 이벤트 1,357건이 일치했습니다. | S22 네이티브의 32틱 회전·385틱 접촉 차이, Linux와 WASM의 4,370~4,371틱 이탈 차이 |

전용 호스트와 WASM 시험에는 [판정용 콘텐츠 35개](tests/fixtures/core/content-manifest.txt)가 필요합니다. 9단계에서 경기 도중 생성기가 사용하는 충돌 메시를 추가했습니다. 이전 목록으로 구성한 시험 폴더도 갱신해야 합니다. Windows Jolt 빌드의 `--host-replay`로 키보드 한 명과 저장 입력 한 명을 함께 실행할 수 있습니다.

### Unity 소스 이식과 Android 성능

Windows와 Android에서 기본 싱글플레이의 타이틀, 전체 맵, 성공·실패와 재시작이 연결되어 있습니다. 소스 이식 계획의 11단계 구현을 Windows Release와 Android 10·17 에뮬레이터에서 검증했고, 갤럭시 S22 ARM64 계측 빌드에서도 화면·조작과 결과·재시작을 확인했습니다. S22의 전체 맵 재생에서는 Windows와 다른 흡수 이벤트와 점수가 재현됐습니다. 저사양 ARM64 실기기 성능 검증과 12단계 배포 검증이 남아 있습니다. 무한 시간·무한 스테이지·멀티플레이어 .io 모드는 확장 계획에 있습니다. [이식 진행 상황](docs/소스_이식_계획.md#현재-진행-상황) · [S22 실기기 검증](docs/11단계_재개_기록.md#2026-12-07-갤럭시-s22-실기기-검증) · [확장 계획](docs/게임_시스템_확장_계획.md)

Android Vulkan에 월드 컬러 포맷, 그림자 해상도, 미니맵과 Bloom 최적화를 반영했습니다. S22 20분 교차 검증에서 통합판의 종료 배터리 온도는 기존판보다 4.0°C·4.6°C 낮았고, 후반의 같은 Lv.2 구간은 양쪽 모두 약 59.7 FPS였습니다. 흰 구형 사탕의 모델이 강체 회전을 따라가도록 Windows와 Android를 수정하고 S22에서 직접 굴려 확인했습니다. 이후 수동 플레이에서 관측한 그림자 깜빡임의 원인은 조사 중입니다. [렌더링 교차 검증](docs/S22_기준_계측과_성장_검증_기록.md#12월-20일-s22-lv2-렌더링-통합-20분-교차-검증) · [사탕 굴림과 그림자 깜빡임](docs/S22_기준_계측과_성장_검증_기록.md#12월-21일-s22-흰-사탕-굴림과-그림자-깜빡임)

## 새 PC에서 GitHub 저장소로 빌드하고 실행하기

기존 PC의 `build` 폴더와 Unity 원본 프로젝트는 필요하지 않습니다. 저장소의 `Simulation.zip`에서 게임 데이터를 한 번 꺼낸 뒤, 원하는 플랫폼의 빌드 절차를 따릅니다. 처음 빌드할 때는 외부 라이브러리를 내려받을 인터넷 연결이 필요합니다.

### 공통 준비

Windows PowerShell에서 Git과 `tar.exe`를 사용합니다. 일부 맵 파일의 경로가 길어지면 Windows에서 파일을 읽지 못할 수 있으므로 `C:\dev`처럼 짧은 영문 경로에서 저장소를 받습니다. 이미 저장소를 받았다면 저장소 루트에서 압축 해제 명령부터 실행합니다.

```powershell
git clone https://github.com/hun1hun1/JellyGame-OpenGL.git
Set-Location .\JellyGame-OpenGL
```

`Simulation.zip`에는 5단계 당시의 실행 파일과 DLL도 들어 있습니다. 아래 명령은 현재 소스로 빌드한 앱에서 사용할 `content` 폴더만 추출합니다.

```powershell
$package = '.\build\stage6-20261203\release-package'
New-Item -ItemType Directory -Force -Path $package | Out-Null
tar.exe -xf .\Simulation.zip -C $package content/
Get-ChildItem "$package\content" -Name
```

`content` 바로 아래에 `play.json`, `presentation.json`, `map-assets.json`과 `data`, `play`, `source`, `ui`, `visual` 폴더가 보이면 준비가 끝납니다. 이후 명령은 모두 저장소 루트에서 실행합니다.

### Windows x64 빌드 및 실행

Visual Studio 2022의 **C++를 사용한 데스크톱 개발**, CMake 3.21 이상, vcpkg를 설치합니다. `cmake`를 실행할 수 있는 PowerShell에서 `VCPKG_ROOT`를 `vcpkg.exe`가 있는 폴더로 지정합니다. 아래 예시 경로는 PC에 맞게 바꿉니다.

```powershell
$env:VCPKG_ROOT = 'C:\dev\vcpkg'
cmake --preset vs2022-x64
cmake --build --preset vs2022-x64-release
& .\build\vs2022-x64\Release\JellyGameOpenGL.exe --stage5-play '.\build\stage6-20261203\release-package\content'
```

타이틀이 표시되면 아무 키를 누르고 메인 메뉴에서 **Start**를 선택합니다. 실행 파일을 더블클릭해 바로 시작하려면 추출한 `content` 폴더를 `build\vs2022-x64\Release\content`로 복사합니다.

게임 창을 열지 않고 맵, UI, 오디오와 게임 진행을 검증하려면 위 실행 명령의 `--stage5-play`를 `--stage5-verify`로 바꿉니다. 검증에 성공하면 종료 코드가 `0`입니다.

### 게임 서버 빌드 및 실행

`JellyGameServer`는 방, 투표, 룰렛을 관리하고 C++ 공통 코어로 네 모드를 판정합니다. 접속 주소는 `ws://<서버 주소>:5000/ws/jelly`입니다. 앱은 **ONLINE**에서, JellyPang 웹은 아래 방법으로 접속하며 같은 방에서 함께 경기합니다. `STAGE7_DEPENDENCIES`에는 `JoltPhysics-5.7.0`의 상위 폴더를 지정합니다.

```powershell
cmake --preset vs2022-x64 -B build/server-only -DJELLYGAME_USE_JOLT=ON -DJELLYGAME_BUILD_CLIENT=OFF -DBUILD_TESTING=OFF "-DSTAGE7_DEPENDENCIES=$PWD/build/stage7"
cmake --build build/server-only --config Release --target JellyGameServer
& .\build\server-only\hosts\server\Release\JellyGameServer.exe
```

판정에 필요한 데이터 35개는 [hosts/server/content](hosts/server/content)에 있고 빌드할 때 실행 파일 옆으로 복사됩니다. 맵을 바꾸면 [목록](tests/fixtures/core/content-manifest.txt)에 있는 파일을 함께 갱신합니다. 옵션은 `--host`, `--port`, `--content`, `--log`, `--host-policy`와 시험용 `--match-seconds`입니다.

`--host-policy`는 경기를 판정할 곳을 정합니다. 기본값 `internal`은 서버, `app`은 먼저 입장한 Windows·Android 앱, `web`은 전원이 웹인 방에서 WASM으로 판정할 수 있는 먼저 입장한 브라우저입니다. `app`과 `web`은 판정할 참가자가 없으면 경기를 시작하지 않고 대기실로 돌아갑니다. 서버가 비정상 종료되면 다시 켜 주는 `RunServer.ps1`에서는 `-HostPolicy auto`처럼 지정합니다.

`auto`는 경기마다 참가자 구성을 보고 다시 정합니다. 앱이 한 대라도 있으면 `app`처럼 앱이, 전원이 웹이면 `web`처럼 브라우저가 판정합니다. 플랫폼을 밝히지 않은 참가자가 있으면 시작하지 않습니다. `auto-fallback`은 여기에 더해, 판정할 참가자가 없고 전원이 서버 판정을 지원한다고 알린 경우 서버가 판정합니다. 두 정책에서 월드를 불러오지 못한 판정자는 방에 다시 들어올 때까지 다른 후보보다 뒤로 밀립니다.

`web`에서 지정된 브라우저는 [판정 워커](../JellyGameWeb-main/public/mp/jelly-judge-worker.mjs)로 C++ 코어를 실행합니다. 그 브라우저가 탭을 숨기거나 나가면 경기가 취소됩니다. 웹이 사용하는 WASM과 맵 데이터는 `JellyGameWeb-main/public/mp/wasm`에 있습니다. 코어나 맵을 바꾸면 [WASM을 다시 빌드](docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md)하고 `node JellyGameWeb-main/scripts/copy-judge-files.mjs`로 갱신합니다.

이 서버는 웹 파일을 제공하지 않으므로 웹은 Vite 개발 서버로 엽니다. `VITE_SERVER_URL`을 생략하면 `http://localhost:5000`에 연결합니다. 기존 중계 서버도 5000번 포트를 사용하므로 둘 중 하나만 실행하거나 `--port`를 바꿉니다.

```powershell
Set-Location ..\JellyGameWeb-main
$env:VITE_SERVER_URL = 'http://<서버 주소>:5000'
npm.cmd install
npm.cmd run dev
```

웹은 서버의 첫 응답으로 서버 종류를 구분합니다. `welcome`이면 입력만 보내고 서버가 판정한 상태를 그리며, `relay_welcome`이면 기존 중계 방식으로 동작합니다.

- **방 이름**: `POST /api/rooms`에 `{"name": "이름"}`을 보냅니다. 24자까지 쓸 수 있고, 같은 이름의 방이 있으면 그 방을 돌려줍니다. 만든 뒤 아무도 들어오지 않은 방은 60초 뒤 사라집니다.
- **재접속**: `join`에 `sessionToken`(영문, 숫자, `_`, `-` 8~64자)을 넣은 참가자는 경기 중 연결이 끊겨도 60초 안에 같은 값으로 돌아올 수 있습니다. 직접 나간 참가자(`leave`)는 돌아올 수 없습니다. 웹은 새로고침해도 돌아오고, 앱은 연결이 끊기거나 백그라운드에 다녀와도 자동으로 돌아옵니다. 앱을 완전히 종료하면 돌아올 수 없습니다.
- **이모티콘**: 웹에서 보내고 볼 수 있습니다. 앱에는 이모티콘 화면이 없습니다.

### VS Code에서 구성 및 빌드

VS Code에서 프로젝트 폴더를 열고 CMake Tools 명령 **CMake: Select Configure Preset**에서 **Visual Studio 2022 x64**를, **CMake: Select Build Preset**에서 **Visual Studio 2022 x64 Release**를 선택합니다. VS Code를 시작하기 전에 `VCPKG_ROOT`를 설정하거나 Git에서 제외하는 `CMakeUserPresets.json`에 PC별 경로를 지정합니다.

프리셋의 출력 폴더는 `build/vs2022-x64`입니다. `build` 아래에는 Unity 실행용 데이터와 비교 이미지도 들어 있으므로, VS Code에서 전체 `build` 폴더를 지우는 메뉴를 실행하기 전에 대상 경로를 확인합니다.

Windows 기본 구성은 PhysX를 사용합니다. Windows에서도 Jolt를 사용하려면 `JELLYGAME_USE_JOLT=ON`을 설정하고 `STAGE7_DEPENDENCIES`에 `JoltPhysics-5.7.0`의 상위 폴더를 지정합니다. Android 빌드 스크립트가 이 소스를 내려받은 경우 상위 폴더는 `build/stage7`입니다. 전체 맵 재생 테스트를 등록하려면 `JELLYGAME_STAGE9_CONTENT`에 위에서 추출한 `content` 경로를 지정합니다. [Jolt 구성과 검증](docs/9단계_검증_기록.md#다시-실행하는-방법)

### Android APK 빌드 및 실행

[공통 준비](#공통-준비)만 마치면 Windows 빌드를 건너뛸 수 있습니다. JDK 17과 Android SDK의 Platform 36, Build Tools 36.0.0, Platform Tools, NDK `30.0.16248370`, CMake `4.1.2` 및 Ninja를 준비합니다. `JAVA_HOME`과 `ANDROID_HOME`은 실제 설치 경로로 지정합니다.

```powershell
$env:JAVA_HOME = 'C:\Program Files\Java\jdk-17'
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
& .\android\stage7\Build.ps1
```

`Build.ps1`은 기본 경로에서 추출한 `content`를 읽고 Gradle과 SDL3, Jolt 등 의존성을 `build/stage7`에 내려받습니다. 다른 위치에 추출했다면 `-Content`에 `play.json`이 있는 폴더를 지정합니다.

빌드가 끝나면 Android 10(API 29) 이상과 Vulkan 1.1을 지원하는 기기 또는 에뮬레이터 한 대를 연결해 Debug APK를 설치하고 실행합니다. 실기기에서는 USB 디버깅을 허용합니다.

```powershell
$adb = "$env:ANDROID_HOME\platform-tools\adb.exe"
& $adb install -r .\build\stage10\JellyGameAndroidStage10-debug.apk
& $adb shell am start -n com.jellygame.stage7/.JellyGameActivity
```

## Android 앱 빌드와 검증

Android 앱은 API 29 이상과 Vulkan 1.1을 요구하며, 게임 실행용 ARM64와 에뮬레이터용 x86_64를 빌드할 수 있습니다. APK에는 공용 맵·UI·오디오와 Android용 SPIR-V 셰이더가 함께 들어갑니다. [SDK 준비 및 APK 빌드](android/stage7/README.md) · [Android 10·17 에뮬레이터 검증](docs/11단계_재개_기록.md#android-가상-기기-검증)

[모바일 발열 해소 계획](docs/모바일_발열_해소_계획.md)에 수동 30 FPS와 선택형 자동 성능 조절을 반영했습니다.

- 12월 15~16일 S22에서 Unity와 C++ Vulkan을 빌드별 20분씩 Lv.1 시작 위치 2회, 자연 성장 3회 비교했습니다. [12월 17일 로그 재분석](docs/S22_기준_계측과_성장_검증_기록.md#12월-17일-자연-성장-로그-재분석)에서 C++ 자연 성장 2·3회차 후반의 표시율 하락은 Lv.2에서 두드러졌습니다. [지속 발열과 표시 지연의 원인 후보](docs/모바일_발열_해소_계획.md#s22-vulkan-발열-및-표시-지연-원인-후보)는 아직 검증 중입니다.
- 12월 18~19일 S22 C++ Vulkan에서 동일 Lv.2 체크포인트로 병목을 계측하고 Cloth 제약, Jolt 접촉, 동적 메시 전송, 프레임 제한기, 젤리 AI 이웃 검사를 개선했습니다. 최적화 전후 20분씩 비교한 한 쌍에서 전체 Lv.2 표시 간격 P99는 33.47→16.75ms였습니다. 두 실행의 공통 `SEVERE` 구간에서는 실제 표시율이 59.18→58.31 FPS, P99가 16.75→33.50ms였습니다. 최적화 후 지연은 마지막 재생에 집중됐으며 원인과 반복 재현 여부는 미확인입니다. [S22 최적화 및 장시간 결과](docs/S22_기준_계측과_성장_검증_기록.md#12월-19일-s22-lv2-최적화-전후-검증)
- S8에서는 API 28·Vulkan 1.0 시험 APK로 게임 진입·재시작과 수동 30·60 FPS 단기 성능을 확인했습니다.

[S22 Lv.1 2회차](docs/S22_기준_계측과_성장_검증_기록.md#12월-16일-s22-lv1-시작-위치-20분-비교-2회차) · [자연 성장 3회 종합](docs/S22_기준_계측과_성장_검증_기록.md#s22-lv2-자연-성장-13회차-종합) · [S8 단기 계측](docs/S8_실기기_호환성_조사.md#12월-14일과-15일-s8-vulkan-단기-계측) · [기기별 비교 계측 계획](docs/모바일_비교_계측_계획.md)

11단계 Android 시험 APK와 검증 로그는 시험 환경의 로컬 `build/` 산출물입니다. [11단계 검증 기록과 시험 APK](docs/11단계_재개_기록.md#android-빌드)

## 5단계 타이틀과 게임 실행

[공통 준비](#공통-준비)에서 추출한 데이터로 실행합니다. Unity에서 직접 내보낸 경우 `$data`를 `.\build\unity-export\Stage 4 화면`으로 바꿉니다.

```powershell
$exe = '.\build\vs2022-x64\Release\JellyGameOpenGL.exe'
$data = '.\build\stage6-20261203\release-package\content'
& $exe --stage5-play $data
```

아무 키로 로딩을 시작하고, 메인 메뉴에서 **Start**를 클릭합니다. 프롤로그 그림 세 장이 각각 멈춘 뒤 키를 한 번씩 누르면 게임이 시작됩니다. 게임에서 `Esc`로 설정을 열고 닫거나 우측의 물음표로 도움말을 열 수 있습니다. 설정과 결과에서 **다시 하기**를 누르면 새 판이 시작됩니다. 게임이나 결과에서 `Tab`을 누르면 **타이틀로**와 **게임 종료** 메뉴가 열립니다.

실행 파일 옆에 5단계까지 추출한 데이터를 `content` 폴더로 두면 실행 인수 없이 타이틀로 들어갑니다. 개발 폴더에서도 기존 추출 위치를 자동으로 찾습니다. [5단계 에셋 생성 및 검증](tools/unity-export/README.md#5단계-화면과-오디오)

## 4단계 게임 화면 실행

저장소 루트의 PowerShell에서 실행합니다.

```powershell
$exe = '.\build\vs2022-x64\Release\JellyGameOpenGL.exe'
$data = '.\build\unity-export\Stage 4 화면'
& $exe --stage4-play $data
```

2단계의 조작 키에 더해 `F6`으로 직교·원근 투영을 전환하고, `F8`으로 렌즈 왜곡을 미리 볼 수 있습니다. 고정 카메라 비교 화면은 `--view idle --capture <PNG 경로>`로 저장하며, 같은 폴더에 `*.minimap.png`를 함께 생성합니다. [원본 Unity 데이터 추출과 화면 비교](tools/unity-export/README.md#4단계-게임-화면)

## 3단계 전체 맵 실행

저장소 루트에서 다음 명령을 실행합니다.

```powershell
$exe = '.\build\vs2022-x64\Release\JellyGameOpenGL.exe'
$data = '.\build\unity-export\Stage 3 전체 맵'
& $exe --stage3-play $data
```

아래 2단계와 같은 키로 조작합니다. 전체 맵에서는 젤리가 순찰·배회하고, 네 소환기가 주기적으로 젤리를 생성합니다. `--trace <CSV 경로>`를 주면 순찰·배회, 소환, 환경 접촉과 흡수 이벤트를 기록합니다. 전체 맵 데이터 생성 및 자동 검증은 [Unity 에셋 내보내기](tools/unity-export/README.md#3단계-전체-맵)에 있습니다.

## 2단계 플레이 실행

저장소 루트에서 다음 명령을 실행합니다.

```powershell
$exe = '.\build\vs2022-x64\Release\JellyGameOpenGL.exe'
$data = '.\build\unity-export\Stage 2 플레이'
& $exe --stage2-play $data
```

| 입력 | 동작 |
| --- | --- |
| `WASD` 또는 방향키 | 카메라 기준으로 이동합니다. |
| `Space` | 점프합니다. 젤리와 부딪히면 흡수를 시작합니다. |
| `P` | 일시정지 또는 재개합니다. |
| `R`, 숫자 `1`∼`5` | 원본의 색·레벨 리셋과 레벨 지정 경로를 실행합니다. |
| `O` | 테스트 입력입니다. 저울이 읽는 색과 레벨을 목표값으로 설정합니다. |
| `Enter`, `F5`, `Esc` | 결과에서 재시작, 즉시 재시작, 창 닫기에 사용합니다. |

저울을 직접 시험하려면 `& $exe --stage2-play $data --checkpoint scale`로 실행한 뒤 저울 위에서 `O`를 누릅니다. `--trace <CSV 경로>`로 이벤트를 기록할 수 있습니다.

## 저울 클리어 판정

저울판이 끝까지 눌리고 플레이어가 접촉을 유지하는 동안, 판정 색과 현재 레벨이 목표 색 및 목표 레벨과 동시에 일치하면 성공합니다. 목표에 도달한 뒤 색이나 레벨이 바뀌면 저울은 갱신된 값을 사용합니다. 성공 판정 시점의 경과 시간이 120초 이하면 별 3개, 초과하면 별 2개입니다.

일반적인 색 변화에서는 약 0.5초의 보간이 끝난 다음 업데이트에 판정 색이 갱신됩니다. 그전에는 HUD나 모델에 보이는 색과 저울이 읽는 색이 다를 수 있습니다. 흰 젤리를 흡수하면 판정 색이 즉시 흰색으로 초기화됩니다.

`O`는 저울 밖에서도 판정 색과 현재 레벨을 목표값으로 설정합니다. 이 입력으로 바뀐 값은 다음 색·레벨 갱신이나 세션 초기화 전까지 판정에 쓰일 수 있습니다. `O`를 눌러도 모델의 색과 크기는 직접 바뀌지 않습니다. [Unity 기준 빌드 기록](docs/Unity_기준_빌드_기록.md)

## 1단계 테스트 씬 실행

Unity 샘플 데이터를 내보내고 Windows x64 Release를 빌드한 뒤 저장소 루트에서 실행합니다.

```powershell
& '.\build\vs2022-x64\Release\JellyGameOpenGL.exe' --stage1-sample '.\build\unity-export\Stage 1 데이터'
```

테스트 씬에서 `P`는 게임 시계를 일시정지하거나 재개하고, `Esc`는 창을 닫습니다. 추출·빌드·검증 명령은 [Unity 에셋 내보내기](tools/unity-export/README.md)에 있습니다.
