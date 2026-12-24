# 10단계. 웹 싱글플레이 WASM 구현 및 검증

2026년 12월 24일 · JellyGame-OpenGL `13f194e` 작업 트리 · JellyPang `5004a76` 웹 사본 · Emscripten 4.0.15 · Node 22.16.0

**현재는 선택 실행 단계입니다.** 웹 담당자는 [적용 가이드](../../wasm/web/README.md)대로 ZIP을 적용한 뒤 `/?single=wasm`에서 시험할 수 있습니다. JellyPang 원격 저장소와 기본 배포 경로는 변경하지 않았습니다. 기존 9단계 멀티플레이 호스트 ZIP은 별도로 유지합니다.

## 1. 싱글플레이 실행 경로

1. [SingleClient](../../wasm/SingleClient.mjs)가 한 라운드에 모듈 워커 한 개를 만듭니다. [SingleWorker](../../wasm/SingleWorker.mjs)는 같은 경로의 모듈과 목록에 지정된 35개 파일을 로드합니다. HTTP에서만 파일명을 인코딩하고 코어에는 내보낸 경로를 그대로 넣습니다.
2. [JS 바인딩](../../wasm/JellyCore.mjs)의 `loadJellyCore() → create() → putAsset() → startSingle(seed)`를 사용합니다. 기존 9단계의 `initialize → start → submit → step`은 멀티플레이 경로입니다. 같은 핸들에서는 `reset()` 후에만 새 월드를 열 수 있습니다.
3. [SingleGame](../../wasm/SingleGame.cpp)은 앱의 `StageTwo::Game`에 시드와 실제 맵을 전달합니다. `startSingle`이 돌려준 `fixedSeconds`는 이 맵에서 0.019999992102384567초입니다. `stepSingle({x, y, jump, help}, ticks)`는 축을 -1~1로 받고 점프는 첫 틱에만 보냅니다. 도움말에서는 타이머를 멈춥니다. 일시정지에는 틱을 요청하지 않고 보내지 않은 입력을 버립니다.
4. 워커에 보낸 요청은 한 번에 한 건입니다. 응답 대기 중 짧은 점프 입력을 보관하고 한 번에 최대 5틱까지 처리합니다. 프레임 정지가 길면 초과 시간은 버립니다. 저사양 기기에서는 실제 시간보다 게임 시간이 느려질 수 있습니다. 응답마다 `readFrame()`으로 월드와 누적 이벤트를 함께 읽습니다. 브라우저 내부 전달이므로 입력·스냅숏을 서버로 보내지 않습니다.
5. [웹 패치](../../wasm/web/JellyPang-Single.patch)는 월드 좌표와 회전을 그대로 표시하고, 맵에 배치된 젤리는 원본 ID, 생성 젤리는 `visualTemplate`으로 그립니다. 이동·색·점수·목표·저울·실패는 C++이 결정합니다. 기존 TypeScript 렌더러와 카메라, HUD, 입력을 재사용합니다. 싱글 월드가 있을 때는 TypeScript의 물리·판정 갱신을 건너뜁니다.
6. `players[0].outcome`은 진행 0, 실패 애니메이션 1, 성공 2, 실패 확정 3입니다. 결과는 2 또는 3일 때 `stars`와 함께 표시합니다. `isEnded()`는 이 두 상태에서만 참입니다. 싱글플레이에는 멀티플레이 순위 메시지가 없습니다. 타이틀 복귀와 재시작 시 워커를 종료하고 입력과 콜백을 정리합니다. 로딩 중 취소와 이전 워커의 늦은 응답도 처리합니다.

## 2. 입력과 관측값

| 시험 | 입력 | Linux Release와 Node WASM 관측 |
| --- | --- | --- |
| [앱 시나리오](../../src/WorldReplay.cpp) | 이동·점프·접촉·흡수·성장·색·저울·시간 초과·재시작을 재현하는 시험용 배치와 명령 | CSV 헤더 포함 618줄 일치. 저울 성공은 400점, 경계 시각에 따라 별 3개와 2개. 실패 후 재시작도 일치 |
| [9단계 대조군](../../tests/fixtures/core/protocol.json) | 호스트 한 명, 시드 47, 1틱 직전 입력 0·0·1·0 | 0~7,500틱 플레이어와 경기 결과 일치. 7,500틱에 timeout |
| [10단계 싱글](../../tests/fixtures/core/single.json) | 시드 47, 60틱 점프, 100~300틱에 X=1, 나머지 중립 | 0~7,577틱 플레이어 전체 필드와 초콜릿 외 이벤트 순서 일치. 4,796틱에 79번, 5,922틱에 100번 흡수. 200점 |
| 시간 만료 | 동일 싱글 입력 | 7,502틱에 실패 애니메이션 시작. 7,577틱에 종료 콜백과 실패 결과 각 1회. 종료 뒤 추가 진행 거부 |
| Firefox 워커 | 중간 취소, 한 경기 완주, 두 번 재생성, 일시정지·도움말 | 첫 경기 점프 1·흡수 2·실패 결과 1. 같은 짧은 구간을 반복한 두 경기 모두 콜백 15회, 점프 1회. 종료 뒤 추가 콜백 0 |

각 워커 초기화 직후 선형 메모리는 모두 128 MiB였고 코어 할당량은 약 34.08 MB였습니다. 이 값은 워커별 메모리입니다. 브라우저 프로세스 전체의 장기 누수 여부는 별도 검증이 필요합니다. 시나리오에서만 쓰는 배치·레벨 변경 명령은 배포 워커에 노출하지 않았습니다.

## 3. 서로 다른 초콜릿 접촉

이벤트 순번이 밀리므로 같은 틱의 종류와 개체 번호를 대조했습니다. 4번은 맵의 다섯 번째 젤리이고 58·67번은 생성된 `spawn-58`, `spawn-67`입니다. 소비된 젤리를 뺀 스냅숏 배열의 인덱스로 추적하지 않습니다.

| 경로 | 첫 이탈 차이 | 해당 젤리의 첫 자세 차이 | 진입 / 이탈 횟수 |
| --- | --- | --- | --- |
| 9단계 대조군 | 67번, Linux 4,370틱, WASM 4,371틱 | 1,702틱 회전 | Linux 334 / 320, WASM 341 / 327 |
| 10단계 싱글 | 58번, Linux 4,182틱, WASM 4,184틱 | 199틱 회전 | Linux 245 / 230, WASM 254 / 240 |

두 경로 모두 해당 젤리의 첫 회전 차이에서 쿼터니언 Y가 Linux 0.621143639, WASM 0.621145844였습니다. 회전 장치는 8틱, 맵 4번 젤리 위치는 32틱부터 차이가 관측됐습니다. 추적 대상 세 개와 플레이어 외의 모든 물체가 동일하다는 의미는 아닙니다.

[ChocolateContacts](../../src/JoltWorld.cpp)에서 접촉 목록을 갱신하기 직전, 별도 계측 빌드로 이전 영역 번호와 경계 상자 검사, 현재 겹침 수, `ReadPose` 위치, `GetLinearVelocity` 선속도를 기록했습니다. 아래 두 틱 모두 이전 초콜릿 영역은 0이며 양쪽 모두 경계 상자 검사를 통과했습니다.

| 틱·대상 | 환경 | 위치 XYZ | 선속도 XYZ | 겹침 수 |
| --- | --- | --- | --- | --- |
| 4,370 · 67 | Linux | -83.333130, -41.787464, -41.258633 | -0.003149, 0.012933, -0.013291 | 0 |
| 4,370 · 67 | WASM | -83.333054, -41.787575, -41.258499 | -0.003142, 0.012887, -0.013230 | 1 |
| 4,182 · 58 | Linux | 23.827799, -42.038567, -57.829967 | 1.171991, -0.086141, -0.076003 | 0 |
| 4,182 · 58 | WASM | 23.839397, -42.036438, -57.815189 | 1.170320, -0.086251, -0.076595 | 1 |

젤리 자세가 이미 달라진 상태에서 Jolt 형상 겹침 결과가 갈렸습니다. 마지막 접촉이 사라진 쪽은 중력을 복구하고 이탈을 보고합니다. 두 환경에 동일한 자세를 강제한 시험은 하지 않았으므로 최초 수치 차이를 만든 연산은 아직 특정하지 못했습니다. 코어의 물리 설정과 허용 오차는 바꾸지 않았습니다. 이 계측용 로그 코드는 배포 모듈에 포함하지 않았습니다.

**기존 S22 기록 재분석**　[9단계 기기 시험](CPP_공통_게임_코어_9단계_S22_실기기_검증.md)의 네이티브와 Chrome 기록을 다시 읽었습니다. 양쪽 모두 58번이 432틱에 진입했습니다. 네이티브에서 385틱에 진입한 4번은 Chrome에서 해당 경기 동안 초콜릿 이벤트가 없었습니다. 이벤트 40번을 같은 개체의 47틱 지연으로 해석할 수 없습니다. 플레이어는 회전 외 필드와 결과가 같았고 이번 Node 대조군은 당시 Chrome의 플레이어·이벤트·결과와 같았습니다. 기기 기록에 젤리별 자세가 없어 같은 원인인지는 확인하지 못했습니다.

## 4. 웹 연결과 검증 범위

- JellyPang 사본의 .NET 7 서버와 Firefox 두 창에서 첫 창의 싱글 → 타이틀 → 2인 클래식 투표 및 경기 진입 → 타이틀 → 싱글 재진입을 확인했습니다. 두 번째 창은 기본 주소를 사용했습니다. 멀티 중 두 창의 `getSingle()`은 모두 `null`입니다. 기존 멀티플레이 경로를 그대로 사용했고 웹 WASM 호스트로 전환하는 시험은 별도입니다.
- 첫 싱글에서 방 API 요청은 0건이었습니다. 전환 전후 모두 지면에서 Space 한 번에 점프가 한 번 발생했습니다. Esc 설정에서 틱이 멈추고 재시작 후 점수와 점프 수가 0으로 돌아왔습니다. 1,280×720 WebGL 화면에서 캐릭터·맵·타이머·목표 표시를 확인했습니다.
- 별도 일반 플레이에서 방 API 요청 없이 7,577틱에 실패 화면(화면 번호 12)이 표시됐습니다. 브라우저가 발급한 새 시드에서 흡수 2회와 200점을 확인했습니다. 결과 화면의 **다시 하기**를 눌러 새 월드 12틱에서 점수 0, 점프 0, 흡수 0, 남은 시간 약 149.76초를 확인했습니다. 타이틀 복귀 후 워커도 해제됐습니다.
- ZIP과 내부 43개 파일의 SHA-256을 검증했습니다. 기준 커밋 사본에 ZIP의 패치를 적용하고 같은 의존성으로 TypeScript와 Vite 빌드를 실행했습니다. 적용된 소스·정적 파일·배포 폴더 모두 시험 사본과 일치했고 역방향 패치 검사도 통과했습니다.
- Linux Release CTest 23개, Emscripten CTest 10개가 통과했습니다. Windows x64 MinGW Release 클라이언트를 교차 빌드하고 Wine으로 `SingleReplayTest`, `StageNineReplay`, `CoreReplayTest`, `ModeRulesTest`를 실행했습니다. MSVC 및 실제 Windows 실행과 Unity 기준 빌드의 화면·음향 대조는 진행하지 않았습니다.
- [S22 실기기 검증](CPP_공통_게임_코어_10단계_S22_싱글플레이_실기기_검증.md)에서 Chrome의 7,577틱 입력 재생, 저울 성공을 포함한 618줄 시나리오, 실제 싱글 → PC와 2인 클래식 → 싱글 전환을 확인했습니다. 워커 초기화 중 이전 경기 HUD가 노출되는 현상을 웹 패치에서 수정하고 전달 ZIP을 갱신했습니다.

## 5. 재현

[9단계 의존성 및 전체 WASM 빌드](CPP_공통_게임_코어_9단계_WASM_빌드_및_검증.md)를 사용합니다. 같은 맵으로 구성한 Jolt 네이티브 Release 빌드에서 `BUILD_TESTING=ON`, `JELLYGAME_USE_JOLT=ON`, `JELLYGAME_STAGE9_CONTENT`가 필요합니다. 아래의 `NATIVE`와 `WEB`은 각 빌드 디렉터리입니다. 현재 PC에서 시험에 사용한 경로를 예로 들었습니다.

```sh
NATIVE=build/mp-hud-release
WEB=build/wasm-single/wasm
CONTENT=build/wasm-verify/content
OUT=build/wasm-single
cmake --build "$NATIVE" --target StageNineReplay SingleReplayTest
cmake --build "$WEB"
ctest --test-dir "$NATIVE" -R '^(StageNineFullMap|SingleReplay)$' --output-on-failure
ctest --test-dir "$WEB" --output-on-failure
"$NATIVE/StageNineReplay" "$CONTENT" > "$OUT/native.csv"
node "$WEB/WasmOfflineReplay.js" /content > "$OUT/wasm.csv"
cmp "$OUT/native.csv" "$OUT/wasm.csv"
"$NATIVE/SingleReplayTest" "$CONTENT" tests/fixtures/core "$OUT/native.jsonl"
node "$WEB/trial/SingleReplay.mjs" "$OUT/wasm.jsonl"
python3 tests/wasm/CompareSingle.py "$OUT/native.jsonl" "$OUT/wasm.jsonl" > "$OUT/report.json"
python3 wasm/PackSingle.py "$WEB/trial" build/web-handoff
```

[비교 도구](../../tests/wasm/CompareSingle.py)는 틱 누락, 플레이어·시간·결과·초콜릿 외 이벤트 차이에서 실패합니다. 접촉 차이는 별도 집계합니다. JSON의 `MeanVelocity`는 직전 틱과의 위치 차이를 고정 간격으로 나눈 값입니다. 위 표의 Jolt 선속도와 측정 방식이 다릅니다. 출력과 ZIP은 로컬 `build/`에만 둡니다.
