# C++ 공통 게임 코어 6단계 앱 구현 및 검증

2026년 12월 22일 · JellyGame-OpenGL `0b15eb8` 기반 작업 트리

[6-1 역할별 세션](CPP_공통_게임_코어_6_1단계_구현_및_검증.md)에 6-2~6-6의 방 화면과 통신을 연결했다. [안정화 및 검증 기록](CPP_공통_게임_코어_6단계_안정화_및_검증.md)에 오류 재현, 성능 측정, Android 빌드와 Windows 교차 실행 결과를 정리했다. Windows·Android 기기 조합과 실제 JellyPang·웹 혼합 방은 통합 검증이 남았다. JellyPang `d9fe76d`과 JellyGameWeb `dcca41a`은 읽기 전용으로 확인했다. 아래 호스트 방 규격은 앱에서 구현한 제안이며 현재 JellyPang의 기존 방 기능만으로는 호스트 경기가 시작되지 않는다.

## 앱 실행 방법

1. Windows는 `JELLYGAME_USE_JOLT=ON`과 `JELLYGAME_BUILD_CLIENT=ON`으로 전체 맵을 빌드한다. Android는 기존 stage7 Jolt 구성을 사용한다. [공용 클라이언트 설정](../../src/ClientTarget.cmake)이 두 플랫폼에서 [IXWebSocket 13.0.0](../../src/NetworkTarget.cmake)을 같은 SHA-256으로 고정한다. 다운로드 없이 구성하려면 `FETCHCONTENT_SOURCE_DIR_IXWEBSOCKET`에 압축을 푼 소스 루트를 지정한다. PhysX와 코어 단독 빌드에는 소켓 의존성이 없다.
2. 일반 플레이의 메인 메뉴에서 `ONLINE`을 선택한다. `CLEAR`로 주소를 비우고 숫자 키패드로 JellyPang의 사설 IPv4와 포트를 입력한다. 예를 들어 `192.168.0.10:5000`으로 지정한다. 기본 `127.0.0.1:5000`은 같은 기기에서만 쓴다. 호스트 앱도 다른 기기와 접속할 때는 서버의 LAN 주소를 사용한다. `JELLY` 번호 버튼은 자동 닉네임을 바꾼다.
3. `ROOMS`로 입장 가능한 방을 조회한다. `NEXT`로 선택하고 `JOIN`으로 입장한다. `CREATE`는 새 방을 만들고 선택하며 `REFRESH`는 목록을 갱신한다. `READY`로 준비를 전환하고 투표가 시작되면 지원 모드 하나를 선택한다. `HELLO!`는 고정 인사말을 보낸다. 룰렛과 배정은 서버가 진행한다.
4. 호스트 또는 게스트 준비 화면을 거쳐 시작한다. 호스트는 한 월드에서 판정하고 게스트는 첫 전체 상태를 받은 뒤 조작한다. 화면에는 내 캐릭터 기준 카메라·점수와 경로 또는 개인 상태를 표시한다. 결과 화면의 `LOBBY`는 방 연결을 유지한다. `LEAVE`와 경기 중 뒤로 가기는 방에서 나간다. 주소 화면의 `BACK`으로 원래 메뉴에 돌아간다.

**적용 범위**　기존 글꼴 아틀라스에는 영문 대문자·숫자와 일부 기호가 있다. 대소문자는 화면에서만 통일하며 지원하지 않는 문자는 `?`로 표시한다. 임의의 닉네임·채팅 입력과 한글 글꼴 확장은 남아 있다. 녹화 재생·캡처와 PhysX에서는 온라인 메뉴를 노출하지 않는다.

## 구현과 검증 위치

| 구간 | 앱 동작 |
| --- | --- |
| 6-2 | [OnlineGame](../../src/OnlineGame.cpp)이 방과 경기 수명을 구분한다. [ScreenFlow](../../src/ScreenFlow.cpp), [GameUi](../../src/GameUi.cpp), [TouchGameUi](../../android/stage7/app/src/main/cpp/TouchGameUi.h)가 공용 버튼과 표시 상태를 사용한다. [AndroidManifest](../../android/stage7/app/src/main/AndroidManifest.xml)에 INTERNET을 추가했다. |
| 6-3 | [RoomTransport](../../src/RoomTransport.cpp)가 서버와 같은 사설 IPv4 서브넷의 유선·Wi-Fi 인터페이스 한 곳에만 수신 포트를 연다. 루프백 시험은 루프백만 허용한다. 주소·수신 대기 실패 시 중계로 진행할 수 있다. [ConnectionRouter](../../src/ConnectionRouter.cpp)가 참가권, 소켓, 경로 버전을 참가자별로 관리한다. |
| 6-4 | 수신 콜백에서 텍스트 크기·JSON 구조·메시지 종류를 확인해 최대 256건을 보관한다. [OnlineMatch](../../src/OnlineMatch.cpp)가 게임 스레드에서 경기·세대·경로·본문을 검사한 뒤 다음 물리 진행 전에 적용한다. 물리는 맵 고정 간격, 전체 상태는 경과 시간 기준 50ms 간격이다. 느린 프레임에 밀린 상태를 몰아서 보내지 않는다. |
| 6-5 | 직접 연결의 초기 대기는 4초, 진행 중 무응답은 3초를 시험값으로 사용한다. 대체 경로를 기다리는 동안 이전 소켓을 차단한다. 원격 이동은 수신 시점에서 300ms 뒤 해제한다. 대기열에서 유효 시간이 지난 입력도 폐기한다. 점프 재전송은 300ms 내에 한 번, 새 전체 상태의 `lastJumpId`가 미처리일 때 같은 번호로만 허용한다. |
| 6-6 | [Windows](../../src/WindowsGameClient.cpp)는 방에 있을 때 포커스 상실과 최소화 중에도 입력을 비우고 최대 10ms씩 기다리며 통신과 호스트 진행을 계속한다. [Android](../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp)는 `TakeJump()`를 한 번 소비하고 GPU 준비 후 준비 완료를 알린다. 포커스만 잃으면 입력 없이 방과 호스트 시계를 유지한다. 백그라운드에서는 서버에 통지를 시도하고 방을 종료한다. 현재 서버에 권한 복구 계약이 없어 재개 시 자동 복귀하지 않는다. |

## 서버 담당자 작업

JellyPang의 `WebsocketServer/WebsocketServer`에서 `Program.cs`, `Handlers/JellyWebSocketHandler.cs`, `Models/JellyMultiplayerModels.cs`, `Services/JellyMultiplayerService.cs`를 대상으로 한다. 기존 게임 방과 호스트 방을 구별한다. 호스트 방에서는 기존 C#의 포식·발판·점수·시간 종료와 `players_snapshot` 배포를 중단하고 방 관리·권한 확인·중계·결과 등록을 담당한다.

### 기존 방 API와 배정

- `GET /api/modes`의 `modes[].id`, `GET /api/rooms`의 `rooms[].id`·`joinable`, `POST /api/rooms`의 `room.id`를 사용한다. 앱의 생성 본문은 빈 객체다.
- `/ws/jelly`를 방 입장부터 퇴장까지 유지한다. `join`에는 기존 `room`, `nickname`, `clientType="game"`에 `hostProtocol=1`, `canHost=true`, `mapVersion="stage9"`를 추가한다. 서버가 실제 자격을 검증하고 `welcome.playerId`를 발급한다. `ready_vote.ready`, `vote_mode.modeId`, `chat.content`와 `phase_update`, `ready_update`, `vote_update`를 사용한다. 앱은 `classic`, `eat_battle`, `survival`, `color_paint`만 표시한다.
- 2초 간격 `ping.clientTimeMs`를 `pong.clientTimeMs`로 그대로 돌려주고 `serverTimeMs`를 함께 보낸다. 앱은 가장 최근 요청과 일치하는 응답으로만 연결을 갱신한다. 시작 시각과 참가권 유효 시간 계산에 왕복 시간의 절반과 로컬 수신 대기 시간을 반영한다. 접속 종료 또는 6초 동안 응답이 없으면 판정과 제출을 중단하고 방을 닫는다.
- 경기별로 `matchId`와 양의 정수 `hostGeneration`을 확정한다. `host_assigned`의 `roomId`는 `join.room`과 일치해야 한다. `config`는 [코어 v1 설정](../../tests/fixtures/core/protocol.json)의 형식이다. 규칙 버전은 현재 시험안에서 모드 ID 뒤에 `-1`을 붙인다. 예시는 다음과 같다.

```json
{
  "type": "host_assigned", "roomId": "test", "matchId": "classic-1",
  "hostId": "h", "hostGeneration": 1,
  "players": [{"id":"h","name":"HOST"},{"id":"g","name":"GUEST"},{"id":"w","name":"WEB"}],
  "config": {
    "version": 1, "type": "match_config", "matchId": "classic-1",
    "mapVersion": "stage9", "rulesVersion": "classic-1", "mode": "classic",
    "seed": 47, "targetType": 0, "targetLevel": 4,
    "limitSeconds": 150, "fixedSeconds": 0.019999992102384567
  }
}
```

### 경로 확정과 시작

아래 경기 메시지에는 모두 `matchId`와 `hostGeneration`이 필요하다. 참가자별 경로 버전은 양의 정수이며 첫 확정 전 요청의 버전은 0이다.

| 순서 | 서버 처리 |
| --- | --- |
| 1 | 호스트의 `host_endpoint`에서 `available`과 성공 시 `address`를 받는다. 앱은 `IPv4:포트`를 보내고 직접 경로는 `ws://주소/jelly-direct`를 사용한다. 실패하면 모든 게스트에 중계를 확정한다. |
| 2 | 서버가 방·경기·세대·참가자에 묶인 일회용 참가권을 발급한다. 호스트에 `direct_ticket`을 먼저 보내고 참가 앱에 `direct_offer`를 보낸다. 두 메시지에 `playerId`, `ticket`, `serverTimeMs`, `expiresAtMs`를 넣고 제안에는 `address`도 넣는다. 참가권을 로그에 남기지 않는다. 웹에는 직접 연결 정보를 주지 않는다. |
| 3 | 앱끼리 `direct_hello`의 `playerId`·`ticket`과 `direct_ack`의 `playerId`를 확인한다. 서버가 양쪽 `direct_ready.playerId`를 각각 받은 후 두 소켓에 `route_commit`을 보낸다. `playerId`, `route`(`Direct` 또는 `Relay`), `routeVersion`을 포함한다. 웹은 처음부터 `Relay`로 확정한다. |
| 4 | `world_ready`에서 `mapVersion`, `rulesVersion`, `assetsReady`, `routesReady`를 확인한다. `world_failed`가 오면 취소한다. 모두 준비되면 `match_start`의 `serverTimeMs`와 `startAtMs`를 밀리초 단위로 보낸다. 시작까지 최대 60초를 허용한다. |

### 중계와 복구

- [코어 메시지](../../tests/fixtures/core/README.md) 최상위에 `hostGeneration`과 경로별 `routeVersion`을 붙인다. `player_input`의 발신자는 서버 연결로 판별하고 `senderId`를 서버에서 덮어써 호스트에 보낸다. 직접 입력은 참가권을 검증한 소켓으로 식별한다. `game_event.playerId`는 이벤트 대상이다.
- 호스트는 `world_snapshot`과 `game_event`를 직접 참가자별로 보내고 중계 대상이 있으면 공통 본문을 서버에 한 번만 보낸다. 공통 본문에 `routeVersion`은 없다. 서버에서 중계 수신자별로 현재 버전을 붙인다. 확정 전 상태와 이전 경로의 대기 메시지를 새 버전으로 다시 찍어 보내지 않는다.
- 한 WebSocket 텍스트 메시지의 상한은 65,536바이트다. 앱은 버전 추가 여유 128바이트를 남긴다. 큰 상태는 코어 본문의 UTF-8을 문자 경계에서 최대 28,000바이트씩 나눈다. `snapshot_chunk`마다 `matchId`, `hostGeneration`, `tick`, 0부터 시작하는 `index`, `count`(최대 96), JSON 문자열 `data`를 보낸다. 수신자별 경로 버전도 동일하게 붙인다. 같은 경기·세대·버전·틱의 조각을 순서대로 합친 뒤 JSON을 한 번 파싱한다.
- `route_request`에는 `playerId`, 기존 `routeVersion`, `route="Relay"`, `reason`이 있다. 서버는 양쪽의 동시 요청을 한 번만 반영하고 해당 참가자의 버전만 올린다. 중계 요청을 늦은 직접 성공 보고보다 우선한다. 전환 도중 더 높은 버전의 직접 확정이 도착하면 앱은 그 버전에 대해 중계를 한 번 더 요청한다. `route_query`에는 현재 확정값을 재전송하고 `snapshot_request`는 호스트에 전달한다. 게스트는 12초 동안 온전한 상태가 없으면 `guest_timeout`을 알리고 퇴장한다.
- `player_left.playerId`로 퇴장을 알린다. 호스트 권한 회수·자격 거절·경기 중단에는 각각 `host_revoked`, `route_denied`, `match_aborted`를 사용한다. 호스트의 `app_background` 또는 소켓 종료 시 나머지 참가자에게 중단을 통지한다. 일반 게스트 이탈은 해당 캐릭터만 정리한다.
- 정상 종료 시 호스트가 보낸 `match_result`를 현재 연결·경기·세대별로 한 번 저장한다. 검증한 결과를 `/ws/jelly`로 직접 연결 참가자에게도 전달한다. 중단된 경기는 정상 결과로 기록하지 않는다.
- 대기실로 전환하는 `phase_update`에는 종료 대상의 `matchId`와 `hostGeneration`을 넣는다. 이 메시지가 최종 전체 상태보다 먼저 도착하면 앱 게스트는 입력을 멈추고 최대 3초간 1초 간격으로 `snapshot_request`를 보낸다. 서버는 이때 이전 경기의 최종 전체 상태 또는 검증한 `match_result`를 재전송할 수 있게 보관한다. 호스트가 이미 대기실에 돌아간 경우도 처리한다. 스냅샷과 서버 결과의 순위·점수는 같아야 한다. 정상 종료와 명시적 중단·권한 회수를 구분한다.

## 웹 담당자 작업

1. JellyGameWeb `src/main.ts`와 JellyPang에 포함된 `JellyGameWeb-main/public/mp/jelly-mp-bridge.js`에서 호스트 방 진입 시 기존 `game.advance` 판정과 `sendCurrentStateNow` 등 위치·점수 송신을 끈다. 방에서 나올 때 입력 리스너와 임시 상태를 정리한다.
2. `/ws/jelly` 하나로 입장·준비·투표를 처리하고 `Relay` 확정과 표시 자산 준비 후 `world_ready`를 보낸다. `match_start` 이후 키보드·터치 축을 `moveX`, `moveY`로 보내고 점프 누름에만 `jumpId`를 증가시킨다. 입력마다 `sequence`를 증가시키고 포커스 상실 시 이동을 해제한다.
3. `welcome.playerId`로 카메라와 HUD를 선택한다. 전체 상태에서 사라진 캐릭터·젤리를 제거하고 `eventId`별 효과를 한 번 재생한다. 일반 상태는 증가한 틱만 받고 같은 틱에 늦게 온 최종 결과는 한 번 허용한다. [표시 예제](../../tests/fixtures/core/playback.json)와 앱의 최종 틱·점수·순위·마지막 처리 번호를 대조한다.
4. 로비 전환과 결과의 도착 순서가 바뀌거나 최종 상태가 유실돼도 같은 경기·세대의 확정 결과를 한 번 표시한다. 이전 경기의 응답으로 현재 순위나 HUD를 덮어쓰지 않는다.
5. 혼합 방에서 앱 한 대만 중계로 바뀌는 동안 웹의 ID, 경로 버전과 입력 순번이 유지되는지 확인한다. 지원하지 않는 버전이나 모드는 시작 전에 거절한다.

## 시험 결과와 남은 검증

| Linux x86_64 Release, GCC 13.3, Ninja | 결과 |
| --- | --- |
| Jolt 클라이언트와 전체 맵 | 18/18 통과. 신규 [ConnectionRouterTest](../../tests/ConnectionRouterTest.cpp)와 [OnlineGameTest](../../tests/OnlineGameTest.cpp)는 최종 구성에서 각각 8회 연속 통과 |
| Jolt 코어 단독 | 9/9 통과 |
| PhysX 클라이언트 회귀 | 6/6 통과 |
| HTTPS·WSS 방 연결 | OpenSSL 구성의 신규 시험 2/2 통과. 루프백 IP를 포함하는 임시 시험 인증서를 해당 시험 프로세스에서만 신뢰했다. 신뢰 설정을 제외하면 방 조회가 거절됐다. 직접 소켓은 이 구성에서도 WS다. |
| Android | arm64-v8a·x86_64 Debug와 Release APK 빌드 및 패키지 검사 통과. Release Lint 오류 0건, 경고 6건 |
| [Galaxy S22 실기기 검증](CPP_공통_게임_코어_6단계_S22_실기기_검증.md) | Android 16에서 싱글플레이와 네 모드를 실행했다. 기기 내부 모의 방에서 중계 전환 후 5경기를 완주하고 호스트의 홈 전환에 따른 중단 통지를 확인했다. |

기본 빌드는 로컬 시험용 HTTP·WS를 사용한다. 평문 직접 연결에서는 참가권과 게임 데이터가 노출될 수 있어 신뢰하는 시험 LAN으로 범위를 제한한다. 서버 구간 TLS는 `USE_TLS=ON`과 플랫폼 TLS 백엔드가 필요하다. 검증한 Linux 구성은 `USE_OPEN_SSL=ON`, `JELLYGAME_TEST_CERT`와 `JELLYGAME_TEST_KEY`에 시험 서버 파일 경로를 지정하고 `SSL_CERT_FILE`을 해당 시험에만 설정했다. TLS 구성에서 인증서와 키를 지정하지 않으면 모의 방 시험은 등록되지 않는다.

네 모드에서 모의 서버는 실제 HTTP·WebSocket을 루프백에서 연다. 온라인 화면과 싱글플레이 재진입, 방 조회·생성·입장·준비·투표, 두 앱의 참가권 확인, 자산 대기와 시작 시각, 직접 입력과 중계 전환, 결과 한 번 등록을 시험한다. 두 번째 경기는 직접 제안 거절 후 중계로 시작하고 모드별로 권한 회수, 백그라운드 통지, 동시 이탈, 결과 유실과 서버 연결 종료를 확인한다. 웹 참가자는 모의 서버 안의 별도 C++ 게스트로 구현했다. 앱이 중계로 전환하는 동안 웹의 경로 버전을 1로 유지하고 입력 순번 증가, 점프 한 번, 세 참여자의 최종 순위 일치를 확인한다. 실제 브라우저 코드는 실행하지 않았다. 수신 거절·조각 순서·중복·UTF-8 경계·점프 만료는 별도 라우터 시험에서 확인한다.

이 PC의 추출본은 한글 오디오 파일명이 깨져 클릭음 열기에 실패했다. 원본 폴더는 변경하지 않고 임시 디렉터리에서 매니페스트에 적힌 이름으로 기존 파일을 연결했다. 16개 경로가 유효하고 UI 시험에서 클릭음 열기 오류가 사라졌다. 실제 음향 재생은 확인하지 않았다.

전체 맵 디렉터리를 `JELLYGAME_STAGE9_CONTENT`에 지정하고 Jolt·클라이언트·CTest를 켠 구성에서 다음 명령으로 새 시험을 실행한다.

```sh
cmake --build build/jolt-client --config Release --target ConnectionRouterTest OnlineGameTest SessionSoakTest
ctest --test-dir build/jolt-client -C Release -R '^(ConnectionRouter|OnlineGame|SessionSoak)$' --output-on-failure
```

**통합 완료 전 확인할 항목**　이 Linux PC에서는 MinGW로 Windows x64 Release를 교차 빌드하고 Wine으로 실행했다. Windows의 Visual Studio 빌드·실행, 실제 기기 간 LAN 통신, 기기별 화면·오디오와 Unity 기준 빌드 대조는 남았다. JellyPang과 웹이 위 규격을 구현한 후 Windows 두 대, Windows·Android 역할 교대, Android 두 대, 직접 앱·중계 앱·웹 혼합 방 순으로 시험한다. 각 조합에서 최초 거절, 경기 중 단절, 포커스·최소화·백그라운드와 호스트 이탈을 재현하고 ID·틱·입력·점프·점수·결과를 함께 기록한다.
