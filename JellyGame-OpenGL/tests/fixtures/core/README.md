# 공통 코어 v1 재생 자료

[JSON 스키마](core.schema.json)는 메시지 한 개 또는 저장된 재생 파일 한 개에 적용합니다. [protocol.json](protocol.json)은 여러 시험 사례를 묶은 자료입니다. 파일 전체를 한 메시지로 전송하지 않습니다. 각 본문에는 `version` 1과 `type`, `matchId`가 들어갑니다. 발신자 인증, `hostGeneration`, `routeVersion`은 전송 계층에서 처리합니다.

| 시험 자료 | 기대 동작 |
| --- | --- |
| `config`, `participants` | `classic-1` 경기에서 시드 47로 한 명을 등록합니다. 시작 전에는 입력과 틱 진행을 거부합니다. |
| `steps[0]` | 첫 틱 전에 `inputs`를 인덱스 0, 0, 1, 0 순서로 넣습니다. 처음과 세 번째만 수락합니다. 최신 이동과 첫 점프를 함께 처리해 마지막 순번 2, 점프 번호 1을 반환합니다. |
| `invalid` | 축 범위 초과, 음수 순번, null 점프 번호, 이동축 누락을 모두 거부합니다. |
| `expected` | 첫 틱과 시작 이벤트, 수동 종료 및 제한 시간 종료의 실제 코어 검증값입니다. `event`와 `result`는 별개의 직렬화 예제입니다. |
| [playback.json](playback.json) | 표시 시험용으로 구성한 전체 상태입니다. 틱 0에 두 명과 젤리 두 개, 50에 참가자 순서 변경·색 변화·젤리 하나 제거, 100에 상대 퇴장을 표시합니다. 이 자료는 두 명의 물리 시뮬레이션 기록이 아닙니다. |
| [content-manifest.txt](content-manifest.txt) | 전체 맵과 생성기에서 선택 가능한 모든 충돌 형상의 상대 경로 35개입니다. `CoreReplayTest`의 표준 출력으로 다시 추출할 수 있습니다. |

[9단계 WASM 재생](../../../docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md)에서는 초기 배치에 없는 생성기용 메시도 초기화할 때 확인합니다. 파일명에 포함된 `#`는 HTTP 요청 경로에서 `%23`으로 인코딩하고, 코어에 전달할 때는 목록에 적힌 원래 이름을 사용합니다.

## 4단계 공유 월드

[실제 경기 녹화 절차](../../../docs/CPP_공통_게임_코어/CPP_공통_게임_코어_4단계_구현_및_검증.md)로 `MultiplayerWorldTest`에서 두 플레이어의 상태를 만들 수 있습니다. 기존 `playback.json`은 렌더러 회귀 검사용으로 유지합니다.

- 흡수 중인 젤리의 `targetPlayerId`는 해당 스냅샷의 플레이어를 가리킵니다. 기존 자료와 호환되도록 필드를 생략할 수 있습니다. 흡수 중이 아닌 젤리에 지정하거나 없는 플레이어를 가리키면 거절합니다.
- 이벤트의 `playerId`가 빈 문자열이면 소환기·AI 등 공유 월드에서 발생한 이벤트입니다. 개별 입력, 플레이어 상태와 결과 순위의 ID는 비어 있을 수 없습니다.
- 한 개의 `matchId` 안에서 맵 젤리는 원본 ID를 유지합니다. 소환 젤리는 `spawn-`과 월드에서 증가하는 인덱스를 조합합니다.

## 5단계 모드별 판정

- [host-replay.json](host-replay.json)은 Windows Jolt 앱의 `--host-replay`에 전달할 방 설정과 상대 입력입니다. `keyboard`는 현재 키보드 입력, `recorded`는 1·100·112·125틱의 저장 입력을 사용합니다. `--snapshots`로 여는 파일에는 이미 계산된 월드 상태가 들어갑니다.
- [mode-cases.json](mode-cases.json)은 C#·JavaScript·TypeScript의 기준 커밋과 함수, 경계값 및 검사 이름을 담은 테스트 자료입니다. [ClassicHostReplayTest](../../ClassicHostReplayTest.cpp)와 [ModeRulesTest](../../ModeRulesTest.cpp)가 읽습니다. [네 모드의 재생 방법과 차이](../../../docs/CPP_공통_게임_코어/CPP_공통_게임_코어_5단계_구현_및_검증.md)를 함께 확인합니다.
- `mode`는 `classic`, `eat_battle`, `survival`, `color_paint` 중 하나입니다. 방 목표의 `targetColor`는 Red·Green·Blue·Cyan·Magenta·Yellow 순서로 코어의 `targetType` 0~5에 대응합니다. `targetScaleLevel`은 `targetLevel` 1~5로 전달합니다.
- `clearRank` 0은 클래식 미성공을 의미합니다. 종료 시 `result.standings[].rank`는 미성공자를 포함해 1부터 부여합니다. 중단과 전원 탈락 시 JSON에서 `winnerId`를 생략하며 코어에서는 빈 문자열로 읽습니다.
- 잡아먹기는 `alive`, `kills`, `deaths`, `respawnAtMs`, `shieldUntilMs`를 전달합니다. 서바이벌은 `tiles`, `cycle`, `nextWaveMs`와 젤리의 `tileId`, `fallenAtMs`를 사용합니다. 색채우기는 젤리의 `ownerId`, `tint` 및 플레이어의 `paintCount`를 사용합니다.

## 7단계 전용 호스트

[headless-replay.json](headless-replay.json)은 참가자 2명과 1초 분량의 입력을 담는다. `steps`는 1부터 증가하는 틱을 지정하고 `inputIndices`는 해당 틱 직전에 적용할 `inputs`의 0 기반 인덱스다. 참가자가 여러 명이면 입력마다 `senderId`가 필요하다. 단일 참가자인 [protocol.json](protocol.json)도 같은 실행 파일에서 읽을 수 있다. [실행 방법과 통신 규격](../../../docs/CPP_공통_게임_코어/CPP_공통_게임_코어_7단계_전용_호스트_구현_및_검증.md)을 참고한다.

## 8단계 실시간 IPC

[headless-ipc.schema.json](headless-ipc.schema.json)은 [core.schema.json](core.schema.json)을 참조한다. 길이 헤더를 분리한 메시지 한 개에 적용한다. 초기화의 경기 ID 일치, 명단 중복, 승인 시각과 입력 순번은 호스트가 추가로 확인한다. [연동 규격과 실행 방법](../../../docs/CPP_공통_게임_코어/CPP_공통_게임_코어_8단계_전용_호스트_IPC_연동_및_검증.md)을 따른다.

## 9단계 WASM과 네이티브 비교

- [WASM 수명 시험](../../wasm/Lifecycle.mjs)은 `protocol.json`의 시드 47로 7,500틱을 재생합니다. 월드를 새로 만든 뒤 0틱부터 25틱 간격의 301개 상태와 그 사이의 모든 이벤트를 비교합니다. `headless-replay.json`은 두 명으로 네 모드를 각 50틱 재생할 때 사용합니다.
- [네이티브 대조](../../../docs/CPP_공통_게임_코어/CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md#10단계에서-재현할-이벤트-차이)에서는 별도로 매 틱을 읽었습니다. 플레이어 상태 7,501개와 최종 결과가 같았고, 521번째 이벤트인 `ChocolateExit`가 Linux 4,370틱과 Node WASM 4,371틱에 기록됐습니다. 두 환경의 전체 이벤트 수를 동일한 기대값으로 고정하지 않습니다.

## 값과 수신 순서

- 기본 시간 단위는 초입니다. 이름이 `Ms`로 끝나는 시각은 경기 시작 후 밀리초이며 `elapsedMs`와 비교합니다. 틱과 순번은 정수입니다. TypeScript의 안전 정수 한도인 9,007,199,254,740,991까지 허용합니다. C#에서 카운터는 `ulong`, 시드는 `uint`, 시간은 `double`로 읽습니다. Unity 개체 ID는 문자열로 유지합니다.
- 이동축은 각각 −1~1입니다. 위치는 런타임 월드 좌표, 회전은 `[x,y,z,w]` 단위 쿼터니언, 행렬은 열 우선 16개 값, 색은 0~255의 RGB입니다. 좌표와 회전은 C++에서 단정밀도로 저장합니다.
- `visualTemplate`이 −1인 젤리는 맵 ID로 연결합니다. 0 이상이면 맵의 생성 템플릿 인덱스입니다. 전체 상태에서 빠진 개체는 화면에서도 제거합니다. 로컬 플레이어는 `localPlayerId`로 찾습니다.
- 스키마 검사 후 수신기가 경기 일치, 틱 증가, 같은 배열 안의 개체 ID 중복, 쿼터니언 길이와 맵 참조를 검사합니다. 동일 경기에서 같은 이벤트 ID는 한 번만 처리합니다. 중단된 경기의 `standings`는 비어 있어야 합니다.

실제 검사 코드는 [직렬화](../../CoreProtocolTest.cpp), [단일 경기 재생](../../CoreReplayTest.cpp), [화면 상태 재생](../../WorldViewTest.cpp)에 있습니다.
