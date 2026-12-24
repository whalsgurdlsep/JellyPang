# C++ 공통 게임 코어 7단계 전용 호스트 구현 및 검증

2026년 12월 22일 · JellyGame-OpenGL `0b15eb8` 기반 작업 트리

**진행 상태**　7-1~7-4를 구현하고 Linux x86_64에서 검증했다. Windows x64는 MinGW로 교차 빌드하고 Wine에서 실행했다. 실제 서버의 운영체제와 CPU는 확인되지 않았다. JellyPang과 JellyGameWeb 저장소는 변경하지 않았다.

## 실행 파일과 콘텐츠

[진입점](../../hosts/headless/HeadlessMain.cpp)은 경기당 한 번 실행한다. [HeadlessMatch](../../hosts/headless/HeadlessMatch.cpp)는 파일 재생과 실시간 경기에서 같은 `GameCore`를 호출한다. 명단의 순서대로 참가자를 등록하고 전용 호스트는 명단과 순위에서 제외한다. 렌더러, 입력 장치, 사운드, 웹소켓 서버 없이 실행한다. 기존 `StageNineReplay`는 별도 타깃이다.

이 PC에서 만든 시험 패키지는 `build/headless-verify/JellyGameHeadless-Stage7.zip`이다. 빌드 폴더와 압축 파일은 버전 관리에서 제외한다. 압축을 풀고 최상위 폴더에서 다음과 같이 실행한다.

```sh
./linux-x86_64/JellyGameHeadless --replay content examples/headless-replay.json > result.jsonl
tail -1 result.jsonl
python3 examples/HeadlessProcessTest.py ./linux-x86_64/JellyGameHeadless content examples
```

Windows PowerShell에서 마지막 경기 결과만 확인하는 명령은 다음과 같다.

```powershell
.\windows-x64\JellyGameHeadless.exe --replay content examples\headless-replay.json | Select-Object -Last 1
```

- [필수 콘텐츠 목록](../../tests/fixtures/core/content-manifest.txt)에 있는 `play.json`과 형상 파일 34개를 `content/` 아래에 상대 경로 그대로 둔다. 9단계에서 생성기 전용 충돌 메시를 보충하고 35개 파일로 150초 재생을 확인했다. 현재 크기는 약 3MiB다.
- [두 명의 재생 입력](../../tests/fixtures/core/headless-replay.json)은 시드 47, 클래식, 1초 제한이다. `steps[].tick`은 1부터 증가하며 해당 틱을 진행하기 직전에 `inputIndices` 순서대로 입력한다. 중복 순번과 이전 순번은 공통 코어가 거부한다. 여러 명일 때는 `inputs[].senderId`를 지정한다. 기존 [한 명의 3단계 기록](../../tests/fixtures/core/protocol.json)도 읽는다.
- 재생 모드는 실제 시간 대기 없이 틱 0부터 매 틱의 상태, 발생한 이벤트, 종료 결과를 표준 출력에 UTF-8 JSON 한 줄씩 쓴다. 예제의 출력은 `examples/replay-output.jsonl`에 있다. 상태 51개, 이벤트 19개, 결과 1개다. 마지막 줄은 다음과 같다.

```json
{"matchId":"dedicated-1","reason":"timeout","standings":[{"playerId":"p1","rank":1,"score":0},{"playerId":"p2","rank":2,"score":0}],"tick":50,"type":"match_result","version":1,"winnerId":"p1"}
```

## 서버 담당자용 실시간 연동 초안

이 절은 7단계 패키지를 기준으로 한다. 예약 시작, 실시간 참가자 수, 준비 실패와 중단 응답은 [8단계 규격](CPP_공통_게임_코어_8단계_전용_호스트_IPC_연동_및_검증.md)에서 갱신했다.

JellyPang에서 실행 파일에 `--live <content 폴더>`를 전달하고 표준 입력·출력을 각각 **바이너리 파이프**에 연결한다. [파이프 처리](../../hosts/headless/ControlPipe.cpp)와 [부모 프로세스 시험](../../tests/HeadlessProcessTest.py)을 기준으로 한다. 바이트 순서와 크기, 대기 시간은 이 구현의 초안이며 8단계에서 서버 담당자와 확정한다.

- 메시지 한 개는 **본문 길이 4바이트(부호 없는 정수, 빅 엔디언) + UTF-8 JSON 본문**이다. 길이에서 헤더는 제외한다. 본문은 서버 → 호스트 1~65,536바이트, 호스트 → 서버 최대 1,048,576바이트다. 헤더와 본문 모두 분할 도착할 수 있다.
- `examples/live-input.jsonl`과 `examples/live-output.jsonl`은 읽기 쉽게 프레임을 풀어 쓴 예제다. 각 줄을 개별 메시지로 인코딩한다. 시작 전 `host_ready`를 기다리고 경기 종료까지 입력 파이프를 열어 둔다. 수신은 송신과 동시에 처리한다. 표준 오류에는 진단 로그만 쓴다.
- 모든 제어 메시지에 `version=1`, `matchId`, 양의 정수 `hostGeneration`을 넣는다. ID와 세대가 다른 패킷은 폐기한다. 서버는 방, 경기 ID, 세대와 프로세스를 함께 추적한다.

| 순서 | 방향 및 종류 | 처리 |
| --- | --- | --- |
| 1 | 서버 → 호스트 `match_init` | 재생 예제의 `config`와 `participants`를 보낸다. 안팎의 경기 ID가 같아야 한다. `mapVersion`은 `stage9`, `rulesVersion`은 모드 이름에 `-1`을 붙인다. `fixedSeconds`는 맵과 일치해야 한다. |
| 2 | 호스트 → 서버 `host_ready` | 맵을 열고 명단을 등록한 이후에 응답한다. 같은 초기화 메시지를 다시 받으면 월드를 유지하고 준비 응답만 반복한다. |
| 3 | 서버 → 호스트 `match_start` | 서버가 참가자 준비와 시각을 조율한 뒤 시작 시점에 보낸다. 현재 구현은 수신 즉시 시작하며 미래 시각을 예약하지 않는다. 시작 전 입력과 중복 시작은 무시한다. |
| 4 | 서버 → 호스트 `player_input` | 서버가 인증하고 확정한 `senderId`와 [코어 입력 본문](../../tests/fixtures/core/core.schema.json)을 사용한다. 입력 순번은 참가자별로 증가시킨다. |
| 5 | 호스트 → 서버 `world_snapshot`, `game_event` | 초기 상태와 마지막 상태를 포함한다. 서버가 연결된 참가자에게 배포한다. 이벤트는 경기별 `eventId`로 중복 처리를 막는다. |
| 6 | 호스트 → 서버 `match_result` | 최종 상태 안의 `result`는 화면 표시용이다. 최상위 `match_result` 한 건을 등록 대상으로 삼고 세대와 정상 종료를 확인한다. |
| 중단 | 서버 → 호스트 `match_abort` | 준비 대기 또는 경기 중 중단한다. 정상 순위를 등록하지 않는다. |

[실시간 루프](../../hosts/headless/LiveMatch.cpp)는 단조 시계로 맵의 고정 간격(약 20ms)을 진행한다. 상태는 50ms마다 도래하는 전송 기한 이후 첫 틱에 보낸다. 한 번에 메시지 최대 64개를 읽고 틱 시각을 다시 확인한다. 미처리 입력은 최대 256개이고 가득 차면 새 입력을 버린다. 수신한 입력이 300ms 이상 묵으면 버리고 마지막 유효 입력부터 300ms가 지나면 이동축을 해제한다.

정상 종료 시 표준 오류에 최대 입력 대기 건수 `peakQueue`, 폐기 건수 `discarded`, 이동 해제 횟수 `expired`, 한 틱 이상 늦은 최대 연속 횟수 `maxConsecutiveLate`, 최대 지연 마이크로초 `maxDelayUs`를 기록한다.

| 종료 코드 | 의미 | 서버 처리 |
| ---: | --- | --- |
| 0 | 정상 종료 | 전달된 최상위 결과 한 건을 확인한다. |
| 2 | 실행 인자 오류 | 실행 경로와 인자를 확인한다. |
| 3 | 잘못된 요청·명단·제어 프레임·재생 파일 | 요청 형식을 확인한다. 개별 이동·점프 값 오류는 해당 입력만 폐기한다. |
| 4 | 맵·형상 로드 실패 또는 고정 간격 불일치 | 콘텐츠와 설정을 대조한다. |
| 5 | 프로토콜·맵·규칙 버전 불일치 | 적용 중인 버전을 확인한다. |
| 6 | 제어 채널 단절 또는 출력 버퍼 한도 초과 | 해당 방을 중단하고 프로세스를 회수한다. 출력 대기 한도는 4MiB다. |
| 7 | 서버 중단 | 정상 경기 결과를 등록하지 않는다. |
| 8 | 초기화 수신 또는 시작 승인 대기 각각 30초 초과, 출력 정체 또는 최종 출력 대기 2초 초과 | 파이프 소비 상태와 준비 절차를 확인한다. |
| 9 | 기타 실행 오류 | 표준 오류를 보관하고 해당 방을 중단한다. |

비정상 종료, 결과 누락 또는 호스트 세대 불일치는 실패로 처리한다. 서버가 종료된 자식 프로세스와 파이프를 회수한다. 다음 경기는 새 프로세스로 시작한다.

## 빌드 및 검증 방법

[코어 단독 CMake 설정](../../CMakeLists.txt)에서 `JELLYGAME_USE_JOLT=ON`을 사용한다. `CMAKE_PREFIX_PATH`에 GLM, nlohmann-json, RecastNavigation이 설치된 접두 경로를 지정하고 `STAGE7_DEPENDENCIES`에 `JoltPhysics-5.7.0`을 포함하는 폴더를 지정한다. `CONTENT`는 전체 맵 또는 위 35개 파일이 준비된 폴더다.

```sh
cmake -S . -B build/headless -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DCMAKE_PREFIX_PATH="$PREFIX" -DSTAGE7_DEPENDENCIES="$DEPS" \
  -DJELLYGAME_USE_JOLT=ON -DJELLYGAME_BUILD_CLIENT=OFF \
  -DJELLYGAME_STAGE9_CONTENT="$CONTENT" -DJELLYGAME_REQUIRE_REPLAY=ON
cmake --build build/headless --target JellyGameHeadless HeadlessReplayTest
ctest --test-dir build/headless -R '^Headless' --output-on-failure
build/headless/hosts/headless/JellyGameHeadless --replay "$CONTENT" \
  tests/fixtures/core/headless-replay.json > result.jsonl
```

[HeadlessReplayTest](../../tests/HeadlessReplayTest.cpp)는 클라이언트 빌드에서 실제 앱의 `HostSession`을 연결한다. 코어 전용 빌드에서도 비교용 시험에 한해 같은 세션 소스를 사용한다. [HeadlessProcessTest](../../tests/HeadlessProcessTest.py)는 네이티브 구성에서 Python 3.7 이상을 찾으면 CTest에 등록된다. 전용 호스트 실행 자체에는 Python이 필요 없다.

## 검증 결과

| 환경 | 결과 |
| --- | --- |
| Linux x86_64 Release, GCC 13.3 | Jolt 코어 단독 11/11, 클라이언트 포함 20/20 통과 |
| Clang 18 AddressSanitizer·UndefinedBehaviorSanitizer | 전용 호스트 시험 2/2 통과. 누수 검사 포함 |
| Clang 18 ThreadSanitizer | 전용 호스트 시험 2/2 통과 |
| Windows x64 Release, MinGW-w64 GCC 13, Wine | 두 명의 네 모드 재생과 클래식 재실행 통과. Windows 부모 프로세스가 `CreatePipe`로 헤더를 나누어 쓰고 일부 헤더를 미완성으로 남겨도 50틱에 정상 종료 |

- **같은 빌드에서의 판정**　두 명이 같은 입력을 사용하는 클래식·먹기 대전·생존·색채우기·클래식 순서로 비교했다. 앱 호스트와 전용 호스트의 상태 255개, 이벤트 83개, 최종 결과 5개가 모두 일치했다. 기존 3단계 단일 참가자 입력은 7,500틱에 시간 종료로 끝났다.
- **플랫폼 간 차이**　두 명 예제의 모드와 규칙 버전을 바꾸고 제한 시간을 10초로 늘렸다. Linux와 Windows 교차 빌드본의 모드별 500틱에서 이벤트 128개와 4개 결과의 점수·순위·승자·종료 사유가 일치했다. 모든 모드에서 2틱부터 플레이어 회전 값이 달랐다. 젤리 위치·회전과 일부 회전 장치 행렬에서도 차이가 났다. 관측한 성분별 최대 절댓값 차이는 약 0.00000763이었다. 플랫폼 간 완전한 수치 일치는 확인되지 않았다.
- **오류와 복구**　명단 중복, 버전 불일치, 맵과 충돌 형상 누락, 틀린 길이, 프레임 도중 EOF, 경기 중 중단과 연결 종료를 시험했다. 잘못된 입력값, 중복 순번, 이전 경기와 이전 세대 입력은 적용되지 않았다. 초기화 반복으로 새 월드가 생기지 않았고 시작 승인 전 입력도 적용되지 않았다. 처음에 Linux 파이프를 Wine 프로그램에 직접 넘겼을 때 종료 코드 6이 발생했다. Windows 파이프 시험은 Wine 내부에서 별도 Windows 부모 프로세스로 확인했다.

### 반복 실행과 부하

Linux에서 모드별로 두 명, 10초 제한의 재생을 서로 독립된 프로세스에서 10회씩 실행했다. 40경기 총 20,000틱이며 모드별 출력 파일의 SHA-256은 각 10회 모두 같았다. CPU 시간은 프로세스 시작과 맵 로드 및 매 틱 JSON 쓰기를 포함한다.

| 모드 | 경기당 평균 CPU 시간 | 최대 RSS |
| --- | ---: | ---: |
| 클래식 | 0.569초 | 54,224KiB |
| 먹기 대전 | 0.568초 | 54,244KiB |
| 생존 | 0.071초 | 16,096KiB |
| 색채우기 | 0.551초 | 54,344KiB |

- 실시간 시험은 모드별 프로세스 4개를 동시에 실행했다. 참가자 두 명이 약 50Hz로 입력했다. 각 경기 3초, 150틱, 상태 61개, 결과 1개였다. 준비까지 0.032~0.500초, 최대 틱 지연 1.138ms를 관측했다. 이 짧은 표본으로 운영 동시 방 수를 정할 수 없다.
- 별도 동시 시험에서는 클래식을 중단했고, 먹기 대전에 입력 2,048개를 한꺼번에 넣었다. 최대 256개를 대기시키고 1,792개를 버린 뒤 100틱에 정상 종료했다. 출력을 읽지 않은 생존 프로세스는 시간 초과로 종료했다.
- `build/headless-verify/logs/`에 CTest, 반복 실행, 플랫폼 간 대조와 동시 실행 기록을 남겼다. 예제 입출력은 [공통 스키마](../../tests/fixtures/core/core.schema.json)로 검사했다.

## 후속 작업

[8단계](CPP_공통_게임_코어_8단계_전용_호스트_IPC_연동_및_검증.md)에서 예약 시작과 중단 응답을 추가하고 모의 서버와 Firefox로 두 방의 장애 격리를 확인했다. 현재 실시간 연동은 [8단계 IPC 스키마](../../tests/fixtures/core/headless-ipc.schema.json)를 따른다. [9단계 검증](CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md#9-2-콘텐츠와-실패-복구)에서 이 패키지의 실행 파일을 유지하고 생성기용 형상을 보충했다.

1. 실제 서버 운영체제·CPU·런타임을 확인하고 대상 환경에서 빌드 및 장시간 부하 시험을 진행한다. Windows 네이티브 Visual Studio 실행, Unity 기준 빌드와의 대조는 이번 범위에 포함되지 않았다.
2. [6단계 기기별 검증](CPP_공통_게임_코어_6단계_안정화_및_검증.md#다음-통합-검증)과 [8단계 실제 서비스 연동](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#8단계-jellypang과-전용-호스트의-연동-검증)을 진행한다. JellyPang에서 웹 전용 방 감지, 실행·감시·회수, 인증된 입력 전달과 단일 결과 등록을 구현한다. 웹은 서버를 통해 상태와 이벤트를 받고 같은 경기의 자체 판정을 끈다.
3. 웹 사용자 두 명의 완주와 재시작, 두 방 중 한 방의 강제 종료를 실제 JellyPang에서 확인한다. 이번 모의 부모 프로세스 시험은 실제 서비스 연동과 구분한다.
