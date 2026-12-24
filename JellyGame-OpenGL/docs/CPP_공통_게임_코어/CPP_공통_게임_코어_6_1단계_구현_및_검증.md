# C++ 공통 게임 코어 6-1단계 역할별 세션 구현 및 검증

2026년 12월 22일 · 앱 기준 커밋 `0b15eb8`에서 작업

[앱·코어 계획의 6-1](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md#6단계-windowsandroid-호스트와-참가자-연결)까지 구현했다. 앱 기본 동작은 싱글플레이다. 호스트·게스트는 같은 프로세스의 두 제어기로 검증했다. 서버 연결과 방 화면은 6-2부터 다룬다.

## 세션의 소유권과 호출 순서

[ClientSessionController](../../src/ClientSessionController.cpp)는 플랫폼이 보유한 `play.json`을 참조하므로 씬이 제어기보다 오래 살아야 한다. 새 역할을 시작하면 기존 월드, 표시 상태, 입력과 이벤트를 정리한다. `StopSession()` 직후에는 역할이 `Offline`이고 `GetOffline()`이 비어 있다. 다음 `StartOffline()`에서 월드를 만든다.

| 역할 | 시작과 진행 | 화면과 종료 |
| --- | --- | --- |
| Offline | `StartOffline`이 `Game`과 이를 참조하는 `GameClientSession`을 함께 소유한다. 기존 `Advance`·`AdvanceWorld`·`Restart` 순서를 유지한다. | `RefreshOfflineView`가 로컬 월드와 카메라를 반영한다. [Windows](../../src/WindowsGameClient.cpp)와 [Android](../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp)는 이 경로를 사용한다. 녹화 재생은 기존 경로를 유지한다. |
| Host | Jolt 구성에서 `StartHost`로 호스트 본인을 등록하고 `AddPlayer`로 참가자를 추가한 뒤 `StartMatch`를 부른다. `ReceiveInput`에는 송신자를 확인한 ID를 전달한다. 호스트 자신의 ID로 온 원격 입력은 거절한다. | `Advance`는 단조 시계로 공유 월드 한 개를 진행한다. `Snapshot`과 `ConsumeEvents`로 결과를 읽는다. 정상 판정 외에 `EndMatch`로 같은 틱에서 중단할 수 있다. |
| Guest | `StartGuest` 후 자신의 ID가 있는 첫 상태를 받아야 `BuildInput`이 값을 반환한다. `SampleInput`은 누르고 있는 상태를, `SampleFrame`은 이미 감지한 점프 누름을 받는다. | `ReceiveSnapshot`이 씬 참조와 로컬 플레이어를 확인한 뒤에만 수신 기록과 `WorldView`를 갱신한다. 게스트는 물리를 진행하지 않는다. 개인 성공·탈락·부활 대기와 경기 종료 중에는 입력을 만들지 않는다. |

연결 경로는 세션의 수명과 분리한다. 같은 경기에서 Direct와 Relay 사이를 옮길 때는 위의 시작·종료 함수를 호출하지 않고 기존 제어기에 메시지 본문을 전달한다. `ConsumeEvents`는 큐를 비우므로 한 번 꺼낸 결과를 표시와 전송에 함께 사용한다. 경로의 자격·버전 확인과 재전송은 후속 통신 계층의 책임이다.

## 검증

[ClientSessionControllerTest](../../tests/ClientSessionControllerTest.cpp)는 전체 맵과 [공통 설정](../../tests/fixtures/core/protocol.json)을 읽고 종료 경계 시험에 한해 제한 시간을 0.12초로 설정한다.

1. 오프라인 첫 진입, 분할 프레임 진행, 도움말 중 타이머 정지와 월드 진행, 재시작을 검사한다.
2. 호스트와 게스트를 등록한다. 잘못된 로컬 ID 또는 씬 참조가 있는 상태를 거절한 뒤 같은 틱의 정상 상태를 받는다. 두 제어기의 카메라 대상이 각각 자기 캐릭터인지 확인한다.
3. 첫 입력과 상태는 메모리에서 직접 전달한다. 두 번째는 공통 JSON 직렬화와 역직렬화를 거친다. 기존 입력·이벤트·과거 상태의 중복을 거절하고 다음 틱, 입력 순번과 점프 번호를 유지하는지 검사한다. 소켓이나 실제 경로 전환을 시험한 것은 아니다.
4. 첫 판은 같은 틱에 중단하고 두 번째 판에서는 두 제어기의 역할을 바꾼다. 시간 만료 시 양쪽 결과·순위가 일치하고 오프라인 재진입 시 이전 결과가 사라지는지 확인한다.

| Linux x86_64 Release 구성 | 결과 |
| --- | --- |
| Jolt와 클라이언트 테스트, 전체 맵 | 15/15 통과 |
| Jolt 코어 단독, 전체 맵 | 9/9 통과. 클라이언트에 의존하는 `SessionInputTest`를 [CMake](../../CMakeLists.txt)에서 클라이언트 구성에만 등록했다. |
| PhysX와 클라이언트 테스트 | 6/6 통과 |

GCC 13.3과 Ninja를 사용했다. Jolt 클라이언트 구성에서 `BUILD_TESTING=ON`, `JELLYGAME_USE_JOLT=ON`, `JELLYGAME_BUILD_CLIENT=ON`을 설정하고 `STAGE7_DEPENDENCIES`에 Jolt 소스의 상위 디렉터리, `JELLYGAME_STAGE9_CONTENT`에 전체 맵 디렉터리를 지정하면 새 테스트가 등록된다.

```sh
cmake --build build/jolt-client --config Release --target ClientSessionControllerTest
ctest --test-dir build/jolt-client -C Release -R '^ClientSessionController$' --output-on-failure
```

이번 Linux 검증은 공용 C++ 및 테스트 실행 파일을 대상으로 했다. Windows x64 앱과 Android APK의 빌드·실행, 기기 사이 통신, Unity 기준 빌드와의 화면·오디오 대조는 수행하지 않았다.

## 서버·웹 담당자에게 전달할 사항

클론한 JellyPang `d9fe76d`과 JellyGameWeb `dcca41a`을 읽기 전용으로 확인했다. 다음 항목은 연동에 필요한 후속 작업이다. [메시지 본문과 예제](../../tests/fixtures/core/README.md), [호스트 방 통신 제안](../Windows_Android_호스트_기반_Web_앱_통합_개발_계획.md#통신-규격-제안)을 함께 참고한다.

**JellyPang 서버**

- `Handlers/JellyWebSocketHandler.cs`와 `Models/JellyMultiplayerModels.cs`에서 기존 입장·준비·투표와 호스트 방 메시지를 구분한다. `Services/JellyMultiplayerService.cs`에서 방별로 경기 ID, 호스트 ID와 세대, 참가자별 경로 버전을 확정한다. 호스트 방에서는 기존 서버 판정과 호스트 판정이 동시에 결과를 내지 않도록 한다.
- `welcome.playerId`와 연동할 명단, 호스트 배정, 경기 설정, 자산 준비 완료와 시작 시각을 앱에 제공한다. 참가권은 경기·세대·참가자에 묶고 양쪽의 직접 연결 확인 후 경로를 확정한다. 중계로 옮길 때는 해당 참가자의 경로 버전만 변경한다.
- 중계 입력의 발신자는 서버 연결로 확인한다. 지정된 호스트의 상태와 이벤트만 중계 대상에 전달하고 최종 결과를 경기당 한 번 반영한다. 경로 변경 중 같은 입력을 두 번 받거나 이전 세대의 결과를 받는 사례를 검증한다.

**웹과 서버에 포함된 웹 브리지**

- JellyGameWeb의 `src/main.ts`에서 키보드·터치 입력을 이동축과 점프 누름으로 변환한다. 호스트 방에서는 로컬 `game.advance`로 별도 판정을 진행하지 않는다. JellyPang의 `JellyGameWeb-main/public/mp/jelly-mp-bridge.js`에서 기존 `sendCurrentStateNow`와 원격 표시가 새 경로와 겹치지 않게 한다.
- 웹은 서버 중계만 사용한다. 본인 ID로 카메라와 HUD를 연결하고 전체 상태에서 빠진 개체를 제거한다. `eventId`는 한 번만 재생하고 점수와 순위는 호스트가 확정한 상태에서 읽는다. 같은 틱에 뒤늦게 온 최종 결과는 한 번 수락한다.
- [표시 예제](../../tests/fixtures/core/playback.json)에서 참가자 순서 변경과 퇴장을 확인한다. 이후 앱과 같은 경기의 틱·마지막 입력 번호·점프 번호·최종 순위를 대조하고, 다음 경기에서 이전 입력과 결과가 남지 않는지 확인한다.
