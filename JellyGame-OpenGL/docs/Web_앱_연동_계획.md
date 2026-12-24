# JellyGame Web·Windows·Android 연동 계획

**첫 통합 목표**는 Web·Windows·Android 사용자가 같은 대기실에서 준비와 투표를 마치고, 클래식 경기에서 서로의 이동·점프와 클리어 순위를 확인한 뒤 대기실로 돌아오는 것입니다. 세 기기 모두 투표가 시작되기 전에 입장합니다. 나머지 세 모드의 판정과 화면은 별도로 검증합니다.

기준은 [JellyPang `ef9223c`](https://github.com/whalsgurdlsep/JellyPang/tree/ef9223c2e42d439fc206db676ed15f2f5c55540d)의 서버 코드와 함께 배포되는 웹 브릿지입니다. 이 문서는 코드에서 확인한 동작과 통합 시험 계획을 구분합니다. 앱 코드는 `1835dbe` 기준이며 실제 서버 접속과 세 플랫폼의 동시 플레이는 아직 검증하지 않았습니다. 앱 구현 순서는 [멀티플레이어 .io 클라이언트 개발 계획](멀티플레이어_io_클라이언트_개발_계획.md)에 정리합니다.

## 1. 연동 구조와 역할

각 기기는 **내 캐릭터를 로컬에서 이동시킨 뒤 결과를 전송**합니다. 서버는 참가자별 상태를 모아 방에 전송하고 경기 진행과 모드별 판정을 맡습니다. [기존 확장 계획](게임_시스템_확장_계획.md#전용-서버-후보와-가능성-검토)의 C++·Jolt 서버와 입력 재처리 방식은 별도 설계안입니다.

```mermaid
flowchart TB
    W["Windows · C++ · OpenGL"]
    A["Android · C++ · Vulkan"]
    B["Web · WebGL 2 · jelly-mp-bridge.js"]
    subgraph Server["JellyPang · ASP.NET Core"]
        H["REST /api/rooms · WebSocket /ws/jelly"]
        M["방 · 준비 · 투표 · 시간 · 순위"]
        G["플레이어 상태 취합 · 모드별 판정"]
        H <--> M
        M <--> G
    end
    W <--> H
    A <--> H
    B <--> H
```

| 담당 | 현재 구조와 연동 작업 |
| --- | --- |
| 서버 | C#과 `System.Net.WebSockets`를 사용합니다. 방 입장, 시간, 투표·추첨, 스냅샷, 모드별 판정과 순위를 관리합니다. [프로젝트 파일](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/WebsocketServer.csproj)의 대상은 `net7.0`입니다. |
| Web | 서버가 페이지에 [브릿지를 삽입](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Program.cs#L57-L83)합니다. 브릿지가 게임 상태를 읽어 전송하고 원격 캐릭터와 로비를 표시합니다. 통신 호환성은 [브릿지 구현](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js)과 대조합니다. |
| Windows·Android | 공용 C++에서 REST와 WebSocket, 경기 단계, 상태 변환을 처리합니다. 기기별 입력과 로컬 물리, 렌더러는 유지하고 원격 캐릭터와 모드별 서버 데이터를 추가합니다. |

### 기존 게임 데이터의 호환 범위

아래는 앱의 `Simulation.zip`과 JellyGameWeb `4e9955e`를 비교한 결과입니다. [서버에 포함된 play.json](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/JellyGameWeb-main/public/content/play.json)도 같은 웹 파일과 Git 객체 ID가 일치합니다. 맵 파일이 일치해도 실행 중의 물리·AI 상태까지 공유되지는 않습니다.

| 비교 항목 | 확인 결과 | 연동에 미치는 영향 |
| --- | --- | --- |
| 맵과 배치 | 앱의 `Simulation.zip`에서 추출한 `content/play.json`과 웹의 [play.json](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/public/content/play.json)을 파싱해 비교했습니다. 월드 오브젝트 425개, 충돌체 253개, 초기 젤리 55개가 대응하며 충돌체와 젤리 ID가 모두 일치합니다. | 원본 ID는 에셋 대조에 사용합니다. 일반 젤리의 네트워크 ID는 제공되지 않습니다. |
| 리소스 | 두 JSON에서 값이 다른 항목은 텍스처와 하늘 이미지 경로였습니다. 웹은 [가져오기](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/scripts/import-opengl-content.mjs)와 [웹용 변환](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/scripts/convert-web-assets.mjs)을 거칩니다. | 원본 JSON 전체의 바이트 비교로 호환 여부를 판단하면 웹용 이미지 경로 때문에 실패합니다. 외부 충돌 메시 파일의 일치 여부는 별도 검사합니다. |
| 좌표 | [C++ UnitySpace](../src/UnitySpace.h)와 [웹 UnitySpace](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/UnitySpace.ts#L55-L62)는 Unity 위치의 Z축을 반전합니다. | 변환된 런타임 월드 좌표를 전송합니다. 수신 측에서 Z축을 다시 반전하지 않습니다. |
| 이동·점프 | [C++ 이동축](../src/GameSimulation.cpp) 보정 속도는 초당 3이며 [웹 이동축](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/Game.ts#L44-L53)은 가속 14, 감속 20입니다. [웹 이동 처리](https://github.com/SeongwanChoi/JellyGameWeb/blob/4e9955e7d3a4c9cdce47b28b64d62c4a8b7385d2/src/engine/Rules.ts#L707-L758)는 입력 강도와 점프 유예 시간을 사용하며 [C++ 처리](../src/PlayerMotor.cpp)와 다릅니다. | 각 기기가 계산한 위치를 전송하므로 조작감과 이동 거리 차이는 별도로 측정합니다. |

## 2. 접속과 방 입장

개발 프로필의 기본 주소는 [`http://localhost:5000`](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Properties/launchSettings.json)입니다. 같은 PC의 앱은 `ws://localhost:5000/ws/jelly`에 접속합니다. Android 실기기에서는 서버가 외부 연결을 받도록 설정된 테스트 호스트의 주소를 사용합니다. 배포용 HTTPS·WSS 주소와 인증서 구성은 별도 확인 대상입니다.

| 용도 | 경로와 처리 |
| --- | --- |
| 서버 시간·모드 | `GET /api/time`, `GET /api/modes`로 `serverTimeMs`와 모드 목록을 읽습니다. |
| 방 목록·상세 | `GET /api/rooms`의 `rooms[]`에서 `id`, `label`, `gamePlayers`, `joinable`, `phase`를 표시합니다. 상세는 `GET /api/rooms/{roomId}`입니다. |
| 방 생성 | `POST /api/rooms`에 선택 필드 `roomId`, `label`, `waitSeconds`를 보내고 응답의 `room.id`를 입장에 사용합니다. 기본 방은 `server-1`부터 `server-3`까지입니다. |
| 준비·투표 | `/api/rooms/{roomId}` 아래에 `POST` 방식의 `/ready`, `/vote`, `/start`가 있습니다. 앱의 일반 준비·투표는 웹과 같이 연결된 소켓에서 보냅니다. 같은 조작을 REST로 중복 전송하지 않습니다. |
| 게임과 채팅 | 게임은 `/ws/jelly` 한 연결에서 채팅도 처리합니다. `/ws`는 채팅 기본 경로이며 `/ws/game`은 별도 2D 게임용입니다. |

근거는 [서버 라우팅](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Program.cs#L117-L206)과 [웹 접속 절차](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L2764-L2785)입니다. 소켓이 열리면 아래와 같이 UTF-8 JSON 텍스트 메시지를 보냅니다. 예시 값은 설명용입니다.

```json
{"type":"join","nickname":"Player01","room":"server-1","clientType":"game"}
```

- 성공하면 `welcome.playerId`를 내 ID로 저장합니다. `room`, `players`, `phase`, `modes`, `targetColor`, `targetScaleLevel`과 시간·준비 정보를 반영합니다. 방 목록의 `id`가 입장 요청의 `room`에 들어갑니다.
- [입장 판정](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L966-L980)은 신규 게임 참가자를 `waiting`에서만 받습니다. 목록을 본 뒤 투표가 시작되면 `join_rejected`와 `ROOM_ALREADY_STARTED`가 올 수 있습니다. 방 목록으로 돌아가 다시 조회합니다.
- 방 변경은 `change_room`으로 요청합니다. 연결이 종료되면 서버가 [플레이어를 제거](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L761-L807)합니다. 다시 연결하면 새 ID를 받으며 진행 중인 경기의 자리와 점수 복구는 지원하지 않습니다.

## 3. WebSocket 메시지와 시간

[수신 핸들러](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Handlers/JellyWebSocketHandler.cs#L115-L209)와 [JSON 모델](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs#L67-L158)에서 정의한 이름을 사용합니다. 아래는 웹이 전송하는 `state` 형식입니다.

```json
{
  "type": "state",
  "x": 12.5, "y": 2.0, "z": -8.3, "yaw": 1.57,
  "scale": 2.0, "scaleLevel": 1,
  "r": 255, "g": 120, "b": 50,
  "anim": "move", "score": 300, "cleared": false
}
```

| 구간 | 클라이언트 → 서버 | 서버 → 클라이언트 |
| --- | --- | --- |
| 입장·참가자 | `join`, `change_room`(별칭 `switch_server`) | `welcome`, `join_rejected`, `room_list`, `user_list`, `player_left` |
| 진행 | `ready_vote`의 `ready`, `vote_mode`의 `modeId`, 별도 투표 시작 요청 `force_start` | `ready_update`, `vote_update`, `phase_update` |
| 캐릭터 | `state` | `players_snapshot`의 `players[]`와 현재 단계, 모드별 `survival` 또는 `colorPaint` |
| 일반 젤리·클리어 | `jelly_eat`의 `x`, `y`, `z`와 `cleared`의 `stars`, `clearTime`(초), `restart` | `jelly_eaten`, `player_cleared`, `room_goal` |
| 모드별 이벤트 | `survival_fall`, `survival_eat_jelly`의 `jellyId` | `player_eaten`, `survival_respawn`, `survival_eliminated`, `survival_jelly_eaten`, `jelly_painted` |
| 시간·채팅 | `ping`의 `clientTimeMs`, `chat`의 `content` | `pong`, `chat`, `system`, `error` |

- **상태 전송**은 웹의 [기본 50ms 간격](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3371-L3397)을 앱의 초기 기준으로 삼습니다. 위치는 런타임 좌표, `yaw`는 Y축 각도(라디안), RGB는 0~255, `anim`은 `idle`, `move`, `jump`, `fail`입니다. [웹의 모드별 송신](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3124-L3164)과 [서버 반영 범위](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1381-L1462)를 함께 대조합니다.
- **상태 수신**은 [20Hz 스냅샷](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1891-L1915) 기준입니다. 서버가 전송 중이면 [한 회차를 생략](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L25-L42)할 수 있습니다. `players[].id`로 개체를 찾고 `name`을 표시합니다. [목록 순서](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2960-L3008)는 모드별 순위에 따라 달라집니다. 일반 맵의 전체 젤리·사탕·지형 상태는 포함되지 않습니다.
- **시간 동기화**에는 Unix 밀리초 단위의 `serverTimeMs`와 `ping`·`pong` 왕복 시간을 사용합니다. 웹의 기본 핑 간격은 4초입니다. 화면의 남은 시간은 보정한 서버 시각과 `phaseEndsAtMs`, `matchEndsAtMs`의 차이로 계산합니다. 서버 시각은 고유 이벤트 ID가 아닙니다.

## 4. 경기 진행과 모드별 판정

일반 시작 절차는 `waiting → voting → roulette → countdown → playing → ended → waiting`입니다. 앱과 웹은 서버가 보낸 단계와 종료 시각을 따릅니다.

| 단계 | 서버 처리 | 화면 동작 |
| --- | --- | --- |
| 대기 | 게임 참가자 2명 이상, 과반수 준비 시 기본 5초 후 투표합니다. 방별 대기 시간은 달라질 수 있습니다. | `readyCount`, `requiredMajority`, `readyPlayerIds`로 현재 준비 상황을 표시합니다. |
| 투표 | 기본 10초입니다. 전원 투표하면 남은 시간을 최대 1.5초로 줄입니다. | `vote_update.selectedModeId`는 해당 투표자의 선택입니다. 투표 집계와 최종 당첨을 구분합니다. |
| 룰렛·카운트다운 | 투표권 중 한 장을 추첨합니다. 무투표 시 각 모드에 한 장씩 배정합니다. 룰렛 4.5초, 카운트다운 3.4초입니다. | `rouletteTickets`, `winningTicketIndex`, 서버가 정한 `selectedModeId`로 연출합니다. 이탈로 `waiting`으로 돌아가면 연출을 취소합니다. |
| 경기·결과 | 모드별 종료 조건을 적용하고 `ended`에서 기본 5초 뒤 대기실로 돌아갑니다. | `matchStartedAtMs`, `matchEndsAtMs`, `winnerId`, `winnerName`을 사용합니다. |

[모드 등록과 시간 상수](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L231-L322) · [투표 처리](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1345-L1369) · [추첨과 경기 시작](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1964-L2024) · [이탈 시 대기실 복귀 조건](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2090-L2143)

| 모드 | 제한 시간 | 클라이언트 계산·보고 | 서버 판정·공유 상태 |
| --- | --- | --- | --- |
| `classic` 클래식 | 150초 | 로컬 이동·일반 젤리·성장·저울 판정 후 `cleared`를 한 번 보냅니다. | 방 목표 색·레벨을 전달하고 [클리어 접수 순위](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1559-L1618)를 정합니다. `state.cleared`만으로 순위가 등록되지 않습니다. |
| `eat_battle` 잡아먹기 | 150초 | 로컬 성장에 따라 [이동 속도](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L3317-L3332)를 낮추고 포식 시 조작을 잠급니다. | [플레이어 간 포식](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2172-L2245)으로 500점을 더하고 3초 후 부활, 부활 후 3.5초 보호를 적용합니다. 처치 수와 보호 종료 시각을 공유합니다. |
| `survival` 비스킷 서바이벌 | 최대 240초 | 별도 발판 경기장에서 이동하고 낙하·젤리 접촉을 보고합니다. | [발판과 젤리](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Models/JellyMultiplayerModels.cs#L387-L423)를 관리합니다. [젤리 두 개마다 성장](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2555-L2580)하고 Lv.1 낙하는 탈락, 그 이상은 한 단계 낮춰 안전 발판에 복귀합니다. |
| `color_paint` 색채우기 | 90초 | 내 이동을 전송하고 서버에서 받은 지정색과 젤리를 표시합니다. | [젤리 이동·색칠·소유권](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L2760-L2889)을 갱신합니다. 레벨 1, 크기 2로 고정하며 현재 소유 개수로 순위를 정합니다. |

## 5. 통합 시험과 미해결 항목

| 시험 | 성공 조건 |
| --- | --- |
| Web + Windows | 두 사용자가 같은 방에서 준비하고 모두 클래식에 투표합니다. 같은 모드와 시작 시각을 받고 상대의 이동·점프, 클리어 순위와 대기실 복귀를 확인합니다. |
| Web + Windows + Android | 세 기기가 대기실에서 합류합니다. 모드별로 전원이 같은 모드에 투표해 포식·보호막, 발판·탈락, 색칠·소유 개수와 우승자를 대조합니다. |
| 입장 거부·연결 단절 | 시작된 방에 새 연결을 시도하면 거절 사유가 표시됩니다. 대기실 재입장 시 새 ID가 적용되고 이전 참가자의 표시가 남지 않습니다. |

**공동 확인이 필요한 항목**은 다음과 같습니다.

1. **일반 젤리 공유 범위**. [서버](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/Services/JellyMultiplayerService.cs#L1526-L1557)는 `jelly_eat`를 보낸 사람을 제외한 참가자에게 위치를 전달하고 [웹](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L2947-L2951)은 그 위치에 효과를 그립니다. 클래식·잡아먹기에서 같은 젤리의 동시 획득을 막거나 다른 화면의 젤리를 삭제할 근거가 없습니다. 공유가 필요하면 서버·웹·앱이 개체 ID와 획득 판정 규격부터 합의합니다.
2. **클래식 목표**. 웹은 [방 목표를 표시](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/wwwroot/jelly-mp-bridge.js#L2084-L2087)하고 [로컬 목표로 성공을 판정](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/JellyGameWeb-main/src/engine/Rules.ts#L542-L551)합니다. 방 목표가 로컬 판정에 반영되는지는 미확인입니다. 같은 방의 첫 경기와 다음 경기에서 표시값, 실제 판정값, 클리어 결과를 비교합니다.
3. **향후 서버 확장**. 현재 메시지에 맵·프로토콜 버전 협상, 입력 순번 확인, 서버 틱 번호, 공통 이벤트 ID가 없습니다. [재접속 토큰은 서버 백로그](https://github.com/whalsgurdlsep/JellyPang/blob/ef9223c2e42d439fc206db676ed15f2f5c55540d/WebsocketServer/WebsocketServer/PROJECT_CONTEXT.md#L179-L185)에 있습니다. 이 기능들은 현행 연동의 통과 조건에서 제외합니다.

시험 기록에는 서버·브릿지·앱 커밋, 사용한 맵 파일 버전, 기기, 방, `matchStartedAtMs`, `serverTimeMs`, 참가자 ID, 메시지 종류와 관측 결과를 남깁니다. 빌드 성공과 실제 화면·판정 일치 여부는 별도로 기록합니다.
