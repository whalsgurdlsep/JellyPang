# C++ 공통 게임 코어 8단계 전용 호스트 IPC 연동 및 검증

2026년 12월 22일 · JellyGame-OpenGL `0b15eb8` 기반 작업 트리 · JellyPang `d9fe76d` · JellyGameWeb `dcca41a`

**판정**　C++ 호스트와 모의 서버의 연동을 확인했다. Firefox의 시험 페이지 4개가 두 방으로 나뉘어 실제 `JellyGameHeadless`와 통신했다. 네 모드의 정상 결과는 각 1건이었다. 한 방의 호스트를 강제 종료하자 해당 방만 중단됐고 같은 웹 연결에서 새 경기로 복귀했다.

실제 JellyPang과 JellyGameWeb은 소스만 확인했고 수정하지 않았다. 두 저장소의 연동 구현, 운영 환경에서의 실행과 실제 웹 게임 화면 검증은 남았다. [전체 계획의 8단계](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#8단계-jellypang과-전용-호스트의-연동-검증)는 실제 서비스에서 재시작과 장애 격리를 확인한 뒤 완료한다.

## 패키지 실행

서버 담당자는 [JellyPang 서버 개발자 연동 가이드](JellyPang_서버_개발자_연동_가이드.md)부터 읽는다. 전달용 `JellyPang-Server-Kit-v1.zip`에는 아래 8단계 배포본의 실행 파일·콘텐츠와 함께 .NET 7 예제, 서버 수정 순서와 인수 시험 절차가 들어 있다.

**2026년 12월 23일 갱신**　[9단계 장시간 재생](CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md#9-2-콘텐츠와-실패-복구)에서 확인한 생성기용 충돌 메시를 추가했다. 이전 배포본을 사용 중이면 [35개 파일 목록](../../tests/fixtures/core/content-manifest.txt)과 대조한다. 기존 8단계 실행 파일은 유지했다. 생성기 메시까지 시작 전에 검사하려면 변경된 공통 코어 소스로 다시 빌드한다.

`build/headless-integration/JellyGameHeadless-Stage8.zip`에 Linux x86_64와 Windows x64용 실행 파일, 필수 콘텐츠 35개, 입출력 예제, 테스트, JSON 스키마와 라이선스가 있다. 버전 관리에서 제외한 로컬 산출물이다. 압축을 풀고 최상위 폴더에서 실행한다. Linux에서 먼저 다음 명령으로 확인한다.

```sh
sha256sum --check SHA256SUMS
python3 -B examples/HeadlessProcessTest.py ./linux-x86_64/JellyGameHeadless content examples
python3 -B examples/HeadlessIpcTest.py ./linux-x86_64/JellyGameHeadless content examples
node examples/HeadlessWebRoomTest.cjs ./linux-x86_64/JellyGameHeadless content examples
```

Windows PowerShell에서는 같은 부모 프로세스 시험을 다음과 같이 실행한다.

```powershell
python -B .\examples\HeadlessIpcTest.py .\windows-x64\JellyGameHeadless.exe .\content .\examples
node .\examples\HeadlessWebRoomTest.cjs .\windows-x64\JellyGameHeadless.exe .\content .\examples
```

- 실행 파일은 `--live <content 폴더>`로 자식 프로세스 한 개를 시작한다. 파일 재생 및 빌드 방법은 [7단계 기록](CPP_공통_게임_코어_7단계_전용_호스트_구현_및_검증.md#빌드-및-검증-방법)을 따른다. CTest에서는 `ctest --test-dir build/headless -R '^Headless' --output-on-failure`로 재검사한다.
- Python 3.7 이상에서 표준 라이브러리로 IPC를 시험한다. 웹 시험은 Node.js 18과 `ws` 8을 사용했다. 기본 실행은 Node 웹소켓 클라이언트 4개를 띄운다. 환경 변수 `JELLYGAME_TEST_FIREFOX`에 Firefox 실행 경로를 지정하면 임시 프로필에서 웹 페이지 4개를 열어 같은 시험을 진행한다. 시험 서버는 127.0.0.1의 임시 포트에만 연결한다.
- CMake는 해당 인터프리터가 있을 때 시험을 등록한다. Node에서 `ws`를 찾지 못하면 웹 시험은 코드 77로 건너뛴다. CTest 결과에 `HeadlessReplay`, `HeadlessProcess`, `HeadlessIpc`, `HeadlessWebRoom` 네 항목 모두 통과했는지 확인한다.

## JellyPang과 교환할 메시지

[실시간 처리](../../hosts/headless/LiveMatch.cpp)와 [파이프 구현](../../hosts/headless/ControlPipe.cpp)에 맞춘 규격이다. [IPC 스키마](../../tests/fixtures/core/headless-ipc.schema.json)는 같은 폴더의 [코어 스키마](../../tests/fixtures/core/core.schema.json)를 참조한다. 두 파일을 함께 두고 JSON Schema 2020-12로 검사한다. 서버 담당자와 버전·메시지 한도·시간 제한을 최종 합의해야 한다.

1. **전송**　자식 프로세스의 표준 입력과 표준 출력을 바이너리 파이프로 연결한다. 길이는 본문의 UTF-8 바이트 수를 부호 없는 32비트 빅 엔디언 정수로 쓴다. 4바이트 길이 뒤에 본문을 잇는다. 입력은 1~65,536바이트, 출력은 1~1,048,576바이트다. 한 번의 읽기에서 일부만 오거나 여러 메시지가 올 수 있다. 헤더와 본문의 남은 길이를 각각 추적한다. 표준 오류는 별도 작업에서 계속 읽는다.
2. **초기화**　`version=1`, 비어 있지 않은 `matchId`, 1~9,007,199,254,740,991 범위의 정수 `hostGeneration`을 모든 메시지에 넣는다. `match_init`에는 [두 명 예제](../../tests/fixtures/core/headless-replay.json)의 `config`, `participants`를 추가한다. 경기 ID가 안팎에서 같아야 하고 실시간 명단의 ID는 고유하며 최소 두 명이다. `mapVersion=stage9`, `rulesVersion=<mode>-1`과 맵의 고정 간격을 맞춘다. 파일 재생은 기존 한 명 기록도 지원한다.
3. **준비**　맵과 명단 검증을 마치면 `host_ready`가 온다. 동일한 초기화 재전송은 같은 월드에서 준비 응답만 반복한다. 같은 경기·세대에 다른 설정을 덮어쓰지 않는다. 유효한 식별자를 읽은 뒤 준비에 실패하면 `host_failed`와 종료 코드가 온다. 메시지 프레임이나 식별자 자체가 잘못되면 응답 없이 종료할 수 있다.
4. **예약 시작**　모든 참가자와 호스트가 준비된 뒤 `match_start`에 서버가 송신 직전에 읽은 `serverTimeMs`와 시작 시각 `startAtMs`를 함께 보낸다. 두 필드 모두 동일한 서버 시계의 정수 밀리초다. 호스트는 메시지 수신 시점의 단조 시계에 `max(0, startAtMs - serverTimeMs)`를 더한다. 로컬 파이프 전송 지연은 별도로 보정하지 않는다. 최대 60초 앞까지 예약한다. 두 시각이 모두 없으면 즉시 시작한다. 하나만 있으면 오류이며 첫 승인 이후 중복 승인은 예약 시각을 바꾸지 않는다.
5. **입력**　시작 시각 전에 수신을 마친 입력은 버린다. 서버는 연결에서 확인한 참가자 ID를 `player_input.senderId`에 넣는다. 이전 경기·세대, 명단에 없는 ID, 중복·역순 `sequence`는 적용하지 않는다. 새 이동 입력이 기존 `jumpId`를 반복해도 점프는 한 번만 소비한다. 입력 대기는 최대 256개이고 300ms가 지나면 이동축을 해제한다. 300ms는 완성된 입력 메시지를 호스트가 읽은 시각부터 계산한다.
6. **상태와 종료**　호스트가 `world_snapshot`과 `game_event`를 한 번씩 전송하면 서버가 참가자에게 배포한다. 상태는 틱 0, 이후 50ms 전송 기한마다 첫 물리 틱, 마지막 틱에 나온다. 마지막 상태 안의 `result`는 표시용이다. 최상위 `match_result` 한 건과 정상 종료 코드 0을 모두 확인한 후 결과를 등록한다. 등록 키에 방·경기·세대를 사용한다. 먼저 표준 출력을 끝까지 소비하고 프로세스를 회수한다.
7. **중단**　`match_abort`를 받으면 `host_stopped`에 `reason=aborted`와 완료한 틱을 담고 코드 7로 종료한다. 강제 종료나 파이프 단절 시 응답이 없을 수 있다. 결과를 등록하지 않고 해당 방만 중단한다. 다음 경기에서는 새 ID·세대와 새 프로세스를 사용한다.

| 종료 코드 | 의미 | 서버 처리 |
| ---: | --- | --- |
| 0 | 정상 경기 종료 | 현재 세대의 결과가 정확히 한 건인지 확인하고 저장 |
| 2 | 실행 인자 오류 | 실행 파일과 인자, 콘텐츠 경로 검사 |
| 3 | 잘못된 설정·명단·제어 메시지·프레임 | 준비 실패 사유는 `invalid_request`. 정상 결과 처리 금지 |
| 4 | 필수 맵 또는 형상 누락, 고정 간격 불일치 | `map_error` 확인 후 콘텐츠 교체 |
| 5 | 프로토콜·맵·규칙 버전 불일치 | `version_mismatch` 확인 후 버전 조정 |
| 6 | 제어 파이프 단절 또는 출력 대기 4MiB 초과 | 해당 방만 중단하고 프로세스 회수 |
| 7 | 서버의 중단 요청 | `host_stopped` 기록 후 대기실 복귀 |
| 8 | 초기화 또는 승인 대기 각각 30초, 출력 정체 또는 마지막 출력 대기 2초 초과 | 준비 및 송수신 작업 점검 |
| 9 | 기타 실행 오류 | 표준 오류와 경기 식별자를 함께 보관 |

압축 파일의 `examples/live-input.jsonl`, `live-output.jsonl`은 정상 경기, `abort-*.jsonl`은 시작 전 중단, `rejected-*.jsonl`은 규칙 버전 불일치 사례다. 각 줄은 길이 헤더를 제거한 메시지 한 개다. 프로그램에서 순서와 시점을 제어하며 각 메시지에 헤더를 다시 붙인다. 초기화 후에는 준비 응답을 기다리고, 예약 후에는 시작 시각에 맞춰 입력을 전송한다.

## 서버 저장소에서 할 일

확인한 JellyPang의 경로는 `WebsocketServer/WebsocketServer/` 기준이다. 다음은 서버 담당자의 구현 항목이다.

| 위치 | 변경할 내용 |
| --- | --- |
| `Models/JellyMultiplayerModels.cs` | `JellyClientPayload`와 `JellyServerMessage`에 참여 기능, 공통 코어 버전, 입력과 준비 응답을 추가한다. 현재 `ClientType == "game"`에는 웹과 앱이 모두 들어갈 수 있으므로 접속 환경과 호스트 지원 여부를 따로 구분한다. |
| `Services/JellyMultiplayerService.cs` | `JellyRoomState`에 판정 주체와 경기 ID·세대를 연결한다. `ExecuteAsync`에서 모드를 정한 후 `TransitionToCountdownLocked`에 들어가기 전에 웹 전용 방을 식별한다. 앱 호스트 방과 구분하고 채팅 참가자는 명단에서 제외한다. |
| 새 프로세스 관리 서비스와 `Program.cs` | 방별로 프로세스 한 개와 입력·출력·표준 오류 처리 작업을 소유한다. 실행 경로와 콘텐츠 폴더는 서버 설정으로 고정한다. `ProcessStartInfo`에서 `UseShellExecute=false`와 세 스트림 리디렉션을 사용한다. `BaseStream`을 바이트 단위로 처리한다. 전역 `_lock` 안에서 프로세스 시작이나 파이프 입출력을 기다리지 않는다. |
| `Handlers/JellyWebSocketHandler.cs` | `ProcessPayloadAsync`에서 준비 응답과 `player_input`을 받는다. 웹이 보낸 발신자 ID를 그대로 쓰지 않고 접속자·방·경기·세대를 확인한다. 전용 호스트 방에서는 `state`, `jelly_eat`, `survival_fall`, `survival_eat_jelly`, `cleared`를 판정에 사용하지 않는다. |
| 판정과 배포 | 해당 방에서는 기존 C# 모드별 판정, 독립 시간 종료와 `players_snapshot` 배포를 중지한다. `host_ready`와 웹 참가자들의 준비가 모두 끝난 뒤 시작을 승인한다. IPC의 최대 출력과 브라우저 전송 한도를 별도로 확인한다. |
| 결과·퇴장·재시작 | 결과 저장은 중복 요청에도 한 번만 처리한다. `HandleRestartAsync`, `RemoveConnectionAsync`, `ResetRoomToWaitingLocked`에서 기존 세대의 읽기 작업과 자식 프로세스를 회수한다. 퇴장 처리 규격이 확정되기 전에는 경기 무효화가 필요한 경우 해당 방에 `match_abort`를 보낸다. |

## 웹 저장소에서 할 일

- JellyGameWeb `src/main.ts`의 `frameLoop`에서 전용 호스트 방은 로컬 `game.advance`를 중단하고 수신 상태를 그린다. `welcome.playerId`로 로컬 카메라와 HUD를 선택한다. 싱글플레이로 돌아갈 때 기존 동작을 복원한다.
- JellyPang에 포함된 `JellyGameWeb-main/public/mp/jelly-mp-bridge.js`의 `welcome`, `phase_update`, `players_snapshot` 분기와 `sendCurrentStateNow`를 함께 검토한다. 전용 호스트 방에서는 위치·점수 보고 대신 약 20ms 간격의 이동축과 점프 입력을 보낸다. 점프 번호는 누를 때 한 번만 증가시킨다.
- 맵·자산 준비가 끝난 뒤 준비 응답을 보낸다. 상태는 증가하는 틱 순으로 적용하고 이벤트는 경기·세대별 `eventId`로 중복을 제거한다. 정상 결과와 경기 중단을 구분한다. 재시작 때 이전 방의 화면, 이벤트와 입력 순번을 정리한다.
- 모의 방에서 쓴 `connected`, `report`는 시험용 메시지다. 웹의 실제 렌더링, 인증, 방 입장과 투표를 검증하려면 실제 JellyPang과 웹 앱이 필요하다.

## 실행 기록

| 시험 | 결과 |
| --- | --- |
| Linux x86_64 Release | 코어 단독 13/13, 클라이언트 포함 22/22 통과 |
| Clang 검사 | AddressSanitizer·UndefinedBehaviorSanitizer와 누수 검사 4/4, ThreadSanitizer 4/4 통과 |
| [프로세스 시험](../../tests/HeadlessProcessTest.py)과 [IPC 시험](../../tests/HeadlessIpcTest.py) | 분할 헤더, 한글 UTF-8 중간 분할, 여러 메시지 연속 수신, 잘못된 길이·본문, 도중 종료, 준비 실패, 재초기화, 예약·즉시 시작, 잘못된 시계, 만료와 중복 입력, 중복 중단 확인 |
| Windows x64 MinGW 교차 빌드 및 Wine | Windows 부모 프로세스가 `CreatePipe`로 4바이트 헤더를 나누어 쓰고 최대 713바이트씩 읽었다. 예약·즉시 시작, 중단, 버전 오류와 잘못된 길이 5건의 응답과 종료 코드를 확인했다. |
| [웹소켓 모의 방](../../tests/HeadlessWebRoomTest.cjs) | Node.js 18.19 및 Firefox 162에서 각각 4개 연결을 유지했다. 각 방에서 두 클라이언트가 받은 모든 상태 틱과 이벤트 ID, 마지막 처리 입력·점프 번호, 최종 순위·점수를 모의 서버 기록과 대조했다. |

**시작 시각과 입력**　350ms 뒤로 예약한 경기에서 조기 입력과 중복 승인으로 경기 진행이 앞당겨지지 않았다. 맵 진입 직후 공중에 있는 두 참가자에게 점프 번호 1을 보냈다. 착지하고 이동이 만료된 65틱 이후에 한 명에게 다시 1을, 다른 한 명에게 2를 보냈다. 두 명 모두 새 이동 순번을 처리했고 새 번호를 보낸 참가자에게만 점프 이벤트가 발생했다.

**두 방 동시 실행**　모의 서버가 A와 B에 별도의 프로세스를 배정했다. 아래는 Firefox 실행 기록이다. 호스트를 종료하는 시점은 실행마다 달라질 수 있다.

| 방과 경기 | 모드 | 관측 결과 |
| --- | --- | --- |
| A 1차 → 2차 | 클래식 → 먹기 대전 | 웹 연결을 유지하고 각각 50틱에 종료했다. 두 경기 모두 입력과 결과가 섞이지 않았다. |
| A 3차 | 색채우기 | B 호스트가 종료된 시점에 A는 6틱이었다. 50틱까지 진행해 결과 1건을 확정했다. |
| B 1차 | 생존 | 6틱에 모의 서버가 해당 호스트만 강제 종료했다. 두 참가자가 중단 메시지를 받았고 등록된 결과는 없었다. |
| B 2차 | 생존 | 같은 연결로 새 세대의 호스트를 배정받고 50틱에 끝났다. |

정상 경기마다 중복 등록을 시도해 두 번째 등록을 거부했다. 모의 서버의 결과 저장소는 메모리 안에서만 동작한다. 실제 데이터베이스의 유일성 제약과 장애 후 복원은 미검증이다.

**남은 확인**　실서비스에서 앱과 WASM 없이 웹 두 명이 입장·준비·투표·완주·재시작하는 전 과정을 확인한다. 두 방 동시 진행, 강제 종료한 방만 중단, 다른 방의 틱 유지와 단일 결과 등록을 대조한다. Windows 네이티브 실행과 서버 배포 환경 검증, [6단계 실제 기기 조합](CPP_공통_게임_코어_6단계_안정화_및_검증.md#다음-통합-검증)도 별도 과제다.
