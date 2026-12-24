# 공통 코어 9단계 WASM 빌드 및 검증

2026-12-23에 Linux x86_64에서 [공통 코어 계획](CPP_공통_게임_코어_기반_Windows_Android_앱_및_코어_구현_계획.md)의 9-1~9-3을 확인했다. Node와 Firefox의 모듈 워커에서 실제 맵을 읽고 150초 경기를 두 번 재생했다. 각 환경에서 월드를 해제하고 다시 만든 뒤 수집한 301개 프레임의 스냅샷과 모든 이벤트가 첫 재생과 일치했다. Linux 네이티브와 비교하면 초콜릿 진입·이탈 이벤트에 차이가 있다. 실제 웹의 싱글플레이 전환은 10단계에 남아 있다.

## 시험 패키지 실행

이 PC의 `build/wasm-verify/JellyGameWasm-Stage9.zip`은 로컬 빌드 산출물이다. 압축을 풀고 최상위 폴더에서 실행한다. 따로 Emscripten을 설치할 필요는 없다.

```sh
sha256sum --check SHA256SUMS
node Bindings.mjs
node RunNode.mjs
python3 -m http.server 8080 --bind 127.0.0.1
```

[로컬 시험 페이지](http://127.0.0.1:8080/)를 열면 재생을 시작한다. 원격 PC에서 서버를 띄웠다면 노트북에서 SSH의 `-L 8080:127.0.0.1:8080` 옵션으로 연결해 같은 주소를 연다. 워커와 ES 모듈을 사용하므로 HTTP로 제공한다. 브라우저 자동 시험은 `python3 -B BrowserTest.py firefox`로 실행한다. 마지막 인자에 Firefox 실행 파일의 경로를 줄 수 있다. 자동 시험은 별도의 루프백 포트와 임시 프로필을 사용하며 성공하면 측정값을 JSON으로 출력한다.

## 9-1. 소스에서 빌드

[WASM 전용 CMake](../../wasm/CMakeLists.txt)는 Emscripten 전용 빌드 디렉터리를 사용한다. 이 PC의 SDK는 `build/wasm-verify/emsdk-4.0.15`에 있다. Emscripten 4.0.15를 활성화하고 CMake 3.21 이상, Ninja를 준비한다. `STAGE7_DEPENDENCIES` 아래에 `glm-1.0.3/`, `json.hpp`(3.12.0), `JoltPhysics-5.7.0/`, `recastnavigation-1.6.0/`을 둔다. [Android 준비 스크립트](../../android/stage7/Build.ps1)의 버전, 다운로드 주소와 SHA-256을 공유한다.

저장소 루트에서 다음 명령을 실행한다. `CONTENT`는 추출한 맵 또는 보완한 7·8·9단계 압축 파일의 `content` 폴더다. Firefox 자동 시험을 생략할 경우 `JELLYGAME_FIREFOX`를 비워 둔다.

```sh
source build/wasm-verify/emsdk-4.0.15/emsdk_env.sh
DEPS="$PWD/build/stage7"
CONTENT="$PWD/build/wasm-verify/content"
FIREFOX="$(command -v firefox)"

emcmake cmake -S wasm -B build/wasm-min -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DSTAGE7_DEPENDENCIES="$DEPS" -DJELLYGAME_WASM_MINIMAL=ON
cmake --build build/wasm-min -j 8
ctest --test-dir build/wasm-min --output-on-failure

emcmake cmake -S wasm -B build/wasm -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DSTAGE7_DEPENDENCIES="$DEPS" -DJELLYGAME_STAGE9_CONTENT="$CONTENT" \
  -DJELLYGAME_FIREFOX="$FIREFOX"
cmake --build build/wasm -j 8
ctest --test-dir build/wasm --output-on-failure
```

- 최소 구성은 GLM과 JSON만 준비해도 된다. `WasmRules`와 `WasmProtocol`에서 입력, 경기 규칙, 메시지 읽기와 직렬화를 시험한다. 프로토콜 시험 실행 파일만 예제 JSON을 내장한다.
- 전체 구성은 공통 Runtime·World·Core와 Jolt, Recast, Detour를 링크한다. wasm32, Jolt 단일 스레드, WASM SIMD 끔, 스택 1 MiB, 선형 메모리 초기 128 MiB와 상한 512 MiB를 사용한다. 코어 모듈의 가상 파일 시스템을 끄고 C++ 예외 처리를 켰다. GLFW, GLAD, SDL3, Android 추적, 네이티브 소켓과 클라이언트 렌더링은 링크하지 않는다.
- 전체 빌드는 콘텐츠 없이도 `WasmBindings`까지 시험한다. 콘텐츠를 지정하면 `trial/`에 브라우저 시험 페이지와 입력, 맵을 모으고 `WasmLifecycle`을 추가한다. Firefox 실행 파일과 Python 3이 있으면 `WasmBrowser`까지 실행한다. 실제 웹에 전달할 런타임 파일은 `JellyCore.mjs`, `JellyGameWasm.mjs`, `JellyGameWasm.wasm`이다. 세 파일을 같은 경로에 두고 각각 JavaScript와 `application/wasm` MIME 형식으로 제공한다.

## 9-2. 콘텐츠와 실패 복구

[필수 콘텐츠 목록](../../tests/fixtures/core/content-manifest.txt)은 `play.json`과 충돌 형상 34개로 구성된다. [브라우저 워커](../../tests/wasm/BrowserWorker.mjs)는 각 경로 조각에 `encodeURIComponent`를 적용한다. 예를 들어 파일명에 있는 `#`가 HTTP 요청에서 잘리면 안 된다. 코어에는 `content/`를 제외한 원래 상대 경로와 파일 바이트를 넘긴다. 인스턴스가 별도 사본을 소유하며 `ContentSource::Opener`가 이 사본에서 바이너리 스트림을 만든다.

1초 재생에서 추출했던 34개 파일만 넣으면 150초 재생 도중 생성기가 템플릿 인덱스 6을 선택할 때 `data/b91fb1c79de6f6745baaebe8641cec88_973877516759717424.jgm` 로드가 실패했다. [Jolt 월드](../../src/JoltWorld.cpp)는 이제 맵을 초기화할 때 생성기가 선택할 수 있는 각 템플릿의 충돌 형상을 미리 준비하고 기존 캐시를 재사용한다. 이 과정에서 젤리를 생성하거나 난수를 소비하지 않는다. 누락·손상된 파일을 고쳐 같은 핸들에서 초기화를 다시 시도할 수 있다.

로컬 7·8단계 ZIP은 해당 메시, 목록, 설명과 체크섬을 보완했다. 각 버전의 Linux와 Windows 실행 파일을 보존했다. 두 ZIP을 각각 새 폴더에 풀어 체크섬을 확인하고 Linux에서 150초 재생을 마쳤다. 초기화 시점에 생성기 메시까지 검사하려면 변경된 소스로 빌드한다.

## 9-3. 호출 규약 v1

[JavaScript 모듈](../../wasm/JellyCore.mjs)을 워커에서 한 번 불러온다. 아래는 제공한 [한 명 재생 자료](../../tests/fixtures/core/protocol.json)의 첫 틱을 실행하는 예다. `files`는 상대 경로를 키로, `Uint8Array` 또는 `ArrayBuffer`를 값으로 갖는 맵이다. 입력과 결과는 [공통 프로토콜](../../tests/fixtures/core/core.schema.json)을 따른다.

```js
import { loadJellyCore } from './JellyCore.mjs';

const core = await loadJellyCore();
const game = core.create();
try {
    for (const [path, bytes] of files) game.putAsset(path, bytes);
    game.initialize({ config: sample.config, participants: sample.participants });
    game.start();
    const initial = game.readFrame();
    for (const index of sample.steps[0].inputIndices) {
        game.submit(sample.participants[0].id, sample.inputs[index]);
    }
    game.step();
    const { snapshot, events } = game.readFrame();
    console.log(initial.snapshot.tick, snapshot.tick, events);
} finally {
    game.dispose();
}
```

- `initialize`와 `start` 사이에는 아직 입력을 받지 않는다. `mapVersion`은 `stage9`, `rulesVersion`은 모드 이름 뒤에 `-1`을 붙인 값이다. 시작 후 첫 `readFrame()`은 0틱과 시작 이벤트를 반환한다.
- `submit(senderId, input)`은 수락하면 `true`, 중복 등 코어가 거절하면 `false`다. 형식 오류는 예외다. `step(ticks = 1)`은 고정 틱 1~50개를 요청하고 실제 진행 수를 반환한다. 새 입력이 필요한 틱의 직전에 묶음을 끊는다. 종료한 다음에는 추가 갱신을 거부한다.
- `readFrame()`은 최신 `snapshot`과 지난 읽기 이후의 `events`를 반환한다. 이벤트는 한 번만 소비한다. 종료 결과는 `snapshot.result`에 있다. JS로 읽은 객체는 이후 호출과 무관하게 유지된다.
- `reset()`은 월드와 경기 상태를 버리고 파일을 유지한다. 파일 교체는 초기화 전이나 리셋 후에만 허용한다. `dispose()`는 파일과 핸들까지 해제하며 여러 번 호출해도 안전하다. 워커 종료 전에도 직접 호출한다. 한 모듈의 인스턴스는 같은 JS 스레드에서 순차적으로 호출한다.

### C ABI와 버퍼 수명

[WasmBindings.cpp](../../wasm/WasmBindings.cpp)의 내보낸 함수는 Emscripten JS 모듈에서 이름 앞에 `_`를 붙여 호출한다. 모든 길이는 바이트 단위다. C++ 객체와 Jolt 포인터는 모듈 내부에만 둔다.

| 함수 | 반환과 소유권 |
| --- | --- |
| `JellyApiVersion()`, `JellyCreate()` | 버전 1, 모듈 안에서 재사용하지 않는 양의 정수 핸들 `h` |
| `JellyReserve(h, n)` | 1~67,108,864바이트 입력 버퍼의 오프셋. 새로 할당한 뒤 최신 `HEAPU8`에 정확히 n바이트를 쓰고 즉시 소비한다. |
| `JellyPutAsset(h, pathBytes)` | 입력 앞부분의 UTF-8 경로와 뒤쪽의 바이너리를 복사한다. 경로와 본문은 모두 비어 있지 않아야 하며 경로 끝에 NUL을 넣지 않는다. |
| `JellyInitialize(h)`, `JellySubmit(h)` | 각각 설정과 참가자, `senderId`를 포함한 입력 하나를 UTF-8 JSON으로 받는다. 입력 수락은 1, 거절은 0이다. |
| `JellyExpireMovement(h)` | 입력 버퍼의 UTF-8 JSON `{"playerId":"p2"}`를 읽어 이동축을 비운다. 없는 참가자도 변화 없이 0을 반환한다. |
| `JellyRemovePlayer(h)` | 같은 형식으로 지정한 참가자를 제거하면 1, 없는 참가자이면 0을 반환한다. |
| `JellyStart(h)`, `JellyStep(h, ticks)` | 경기를 시작하고 고정 갱신을 실행한다. 갱신의 반환값은 진행한 틱 수다. |
| `JellyReadFrame(h)`, `JellyOutput(h)`, `JellyOutputSize(h)` | 읽기 성공 시 프레임 JSON, 실패 시 오류 문자열을 출력 버퍼에 둔다. 마지막 두 함수로 오프셋과 길이를 얻어 즉시 복사한다. 잘못된 핸들이면 둘 다 0이다. |
| `JellyReadSnapshot(h)`, `JellyReadEvents(h)` | 성공 시 0을 반환하고 각각 상태 객체와 이벤트 배열을 출력 버퍼에 JSON으로 쓴다. |
| `JellyIsEnded(h)` | 진행 중 0, 종료 시 1을 반환한다. 별도의 JSON 출력은 없다. |
| `JellyReset(h)`, `JellyDestroy(h)` | 리셋 또는 해제한다. 해제한 핸들에 대한 C 호출은 실패한다. |
| `JellyAllocatedBytes()` | 모듈 전체의 `mallinfo().uordblks` 값이다. `core.memory()`는 이 값과 현재 선형 메모리 크기를 각각 반환한다. |

입력은 다음 예약·리셋·해제 전에 소비한다. 출력은 `JellyOutput`과 `JellyOutputSize`로 즉시 복사한다. 같은 핸들의 다음 작업은 `JellyIsEnded`를 포함해 출력 버퍼를 비운다. **다른 핸들에서 메모리를 확장해도 기존 JS 배열 뷰가 무효화될 수 있다.** WASM 호출 후 항상 새 `HEAPU8`를 얻는다. 버퍼는 모듈 소유이며 JS에서 직접 해제하지 않는다.

별도 반환값이 없는 작업은 성공 시 0이다. 음수 오류는 JS에서 `Error.code`로 전달한다. `-1`은 유효하지 않은 핸들, `-2`는 호출 순서, `-3`은 요청 형식·버전·참가자 오류, `-4`는 월드 초기화 실패, `-5`는 기타 실행 오류다. JS에서 먼저 검사하는 값은 `TypeError`나 `RangeError`가 될 수 있다. `-4`에서는 경로와 설정을 고친 뒤 다시 초기화하고, 경기 도중 `-5`가 발생하면 월드를 리셋하거나 해제한다.

## 9-4. 웹 호스트의 입력 만료와 퇴장

9-4는 기존 ABI v1과 재생용 `core.create()`를 유지한다. 확장 모듈 세 파일을 함께 배포한다. 지정된 웹 호스트만 `const core = await loadJellyCore()` 뒤 `core.supportsHostControls === true`를 확인하고 `const game = core.createHost()`로 월드를 만든다. `putAsset`, `initialize`, `start` 순서는 재생과 같다.

- **시간 기준**　실시간 월드는 호스트의 `performance.now()`를 사용한다. `submit(senderId, input, receivedAtMs)`에서 마지막 인자를 생략하면 호출 시각을 사용한다. 대기 시간이 300ms 이상인 입력을 거절하고 수락한 입력에만 만료 시각을 설정한다. 다른 창에서 받은 시각은 창의 `performance.timeOrigin + performance.now()`에서 워커의 `performance.timeOrigin`을 빼서 워커 기준으로 변환한다. 원격 참가자가 보낸 시각은 쓰지 않는다.
- **갱신**　`step()` 호출 직전에 만료를 검사하므로 워커는 한 번에 한 틱씩 진행한다. `expireMovement(playerId)`는 해당 이동축을 비우고 순번·점프 번호·대기 점프를 보존한다. 실제 감속에는 기존 물리 규칙을 적용한다. 직접 중립 입력을 만들어 순번을 올리지 않는다.
- **퇴장**　서버의 `player_left`와 경기·세대를 확인한 뒤 게스트에 대해 `removePlayer(playerId)`를 호출한다. `true`이면 즉시 9-5의 분리 읽기를 실행한다. 9-4에서 `readFrame()`을 사용하는 경우 한 번만 호출한다. 서바이벌은 같은 틱에 종료될 수 있다. 결과가 있으면 마지막 상태와 결과를 전송하고 `step()`을 멈춘다. 경기 중 중복 퇴장은 `false`다. 호스트 이탈은 서버에서 경기 중단으로 처리한다.
- **오류와 수명**　두 제어 함수는 경기 진행 중에만 허용한다. 시작 전과 종료 후는 `-2`, 비어 있거나 문자열이 아닌 ID는 `-3`, 해제한 핸들은 `-1`이다. `reset()`과 `dispose()`는 만료 정보를 비운다.

**확인 결과**　Emscripten 4.0.15 Release 전체 CTest 5개를 통과했다. Node와 Firefox 워커에서 299ms와 300ms 경계의 이동을 직접 보낸 중립 입력과 대조했다. 지연·중복 입력, 점프, 퇴장 후 입력 거절, 마지막 참가자 퇴장, 재경기와 서바이벌의 즉시 종료를 확인했다. 초기 v1과 확장판의 JS·WASM을 교차 조합해 기존 50틱 재생도 확인했다. 구버전 모듈에서는 호스트 생성을 거절한다.

별도 [웹 호스트 모의 중계](웹_전용_방_WASM_호스트_전환_가이드.md)에서는 2인·4인이 각각 워커 하나로 150틱을 마쳤다. `node Relay.cjs 4 controls`에서는 한 명의 입력이 중단되고 다른 한 명의 퇴장이 두 번 통지돼도 남은 3명의 결과가 일치했다. [9-4 S22 실기기 시험](CPP_공통_게임_코어_9_4단계_S22_웹_호스트_검증.md)에서는 150초 경기 네 판의 처리 시간과 발열, 화면 전환 중 호스트 동작을 측정했다. 실제 C++ 방 서버와 WebGL 통합 검증은 남았다.

## 9-5. 웹 호스트의 상태와 이벤트 분리 읽기

[모의 중계 워커](../../tests/wasm/HostWorker.mjs)는 물리와 이벤트 처리를 약 50Hz로 유지하면서 전송할 때만 전체 상태를 만든다. `JellyCore.mjs`, `JellyGameWasm.mjs`, `JellyGameWasm.wasm`을 함께 갱신한다. `core.supportsHostControls`와 `core.supportsSplitRead`를 확인한 뒤 `createHost()`를 호출한다. ABI는 v1을 유지한다. 기존 `readFrame()` 호출은 그대로 동작한다.

| JS 호출 | 동작 |
| --- | --- |
| `game.readSnapshot()` | 최신 상태를 반환한다. 반복 호출하거나 `snapshot_request`에 응답해도 이벤트는 보존된다. |
| `game.readEvents()` | 지난 소비 이후 쌓인 이벤트를 순서대로 반환하고 큐를 비운다. 빈 큐는 `[]`다. `readFrame()`과 같은 큐를 사용한다. |
| `game.isEnded()` | 스냅샷 생성이나 이벤트 소비 없이 종료 여부를 반환한다. |

`start()` 직후 틱 0, `step(1)`이 성공한 매 틱, `removePlayer()`가 성공한 직후에 아래 처리를 한 번 수행한다. `tick`은 성공한 고정 갱신 횟수다. `nextPublishMs`는 경기마다 0에서 시작한다.

```js
const elapsedMs = Math.round(tick * config.fixedSeconds * 1000);
const due = elapsedMs >= nextPublishMs;
const snapshot = due || game.isEnded() ? game.readSnapshot() : null;
const events = game.readEvents();
if (snapshot || events.length) postMessage({ type: 'frame', snapshot, events });
if (snapshot) nextPublishMs = elapsedMs + 50 - elapsedMs % 50;
if (snapshot?.result) closeGame();
```

전송 시각은 시작 기준 50ms의 배수로 유지한다. 약 20ms 간격의 물리에서는 0, 3, 5, 8, 10틱 순서다. 이벤트만 오면 직전 상태를 유지한다. 서바이벌 퇴장으로 전송 시각 전에 경기가 끝나면 별도 종료 이벤트가 없어도 즉시 마지막 상태와 결과를 전달한다. 종료 후 `step()`은 호출하지 않는다. 세 읽기 함수는 시작 전·리셋 후에 `-2`, 핸들 해제 후에 `-1`을 반환하는 C 함수를 사용하며, JS에서는 해당 코드로 예외가 발생한다.

### 4인 재생 비교

기본 CTest에서 네 모드를 각각 1초씩 비교한다. 150초 클래식은 시험 패키지에서 `node RunNode.mjs --host-reads` 또는 `python3 -B BrowserTest.py firefox --host-reads`로 재현한다. 브라우저에서는 `/?host-reads`로 연다. 결과의 `splitRead`와 동봉한 `reports/host-reads.json`에서 두 방식을 비교할 수 있다.

시드 47의 두 월드에 4명 모두 매 틱 같은 입력을 제출했다. 첫 틱에 점프하고 p1은 오른쪽, 나머지는 왼쪽으로 계속 이동했다. 매 틱 이벤트 배열과 전송 대상 틱의 상태를 JSON으로 대조했다. 두 환경 모두 7,500틱 동안 틱 0을 포함한 전체 상태 3,001개, 이벤트 1,639건의 내용과 순서, 최종 결과가 각 환경의 기존 읽기 방식과 일치했다.

| Linux PC, 1회 측정 | 매 틱 전체 읽기 7,501회 | 분리 읽기, 전체 상태 3,001회 | 누적 읽기 시간 감소 |
| --- | ---: | ---: | ---: |
| Node 18.19.1 | 9,145 ms | 3,571 ms | 61.0% |
| Firefox 162.0 워커 | 10,827 ms | 4,271 ms | 60.6% |

WASM 호출과 JSON 변환을 포함한 누적 읽기 시간이다. 물리 갱신, 비교용 직렬화, 화면 표시, 소켓 처리 시간은 제외했다. 서버로 전송하는 상태는 양쪽 모두 3,001개이며 메시지 규격도 같다. 같은 입력을 사용한 [S22 실기기 검증](CPP_공통_게임_코어_9_5단계_S22_분리_읽기_검증.md)에서 누적 읽기 시간은 15,038.4 ms에서 6,083.3 ms로 59.5% 줄었다. 별도 4인 실시간 경기에서 전체 상태 본문 전송량은 약 4.73 Mbps였다. Firefox 모의 중계에서도 2인·4인·4인 입력 중단 및 퇴장 시험이 모두 150틱, 전체 상태 61개로 끝났다.

## 9-6. 웹 전용 방의 변경분 전송

[9-6 구현과 S22 검증](CPP_공통_게임_코어_9_6단계_웹_변경분_전송_및_검증.md)에서 전송할 상태 3,001개를 전체 상태 174개와 변경분 2,827개로 보냈다. 웹 클라이언트와 중계기에서 합의하는 선택 기능이며 코어 ABI v1은 유지한다. 9-6 당시 전체 시험은 `WasmWorldDelta`를 포함한 6개였다. `JellyGameWasm-Stage9.zip`은 9-5 코어 시험용이며 최신 변경분 예제는 `JellyGame-Web-WASM-Host-Lab.zip`에 담았다.

## 9-7. 웹 전용 방의 선택 압축

[9-7 구현과 S22 검증](CPP_공통_게임_코어_9_7단계_웹_상태_압축_및_검증.md)에서 전원이 지원하는 웹 전용 방에 메시지별 압축을 추가했다. S22 4인 클래식 150초에서 상태 본문이 같은 경기의 1.470 Mbps에서 0.747 Mbps로 49.19% 줄었다. 압축 미지원 방은 변경분을 유지하며 변경분도 지원하지 않으면 전체 상태를 보낸다. 현재 소스의 전체 시험은 `WasmWorldCompression`을 포함한 7개다. `JellyGameWasm-Stage9.zip`은 9-5 코어 배포본으로 유지한다. 압축 예제와 계측 결과는 `JellyGame-Web-WASM-Host-Lab.zip` 또는 개발자 ZIP의 `wasm-host-lab/`에 있다.

## 측정과 검증 범위

**패키지 독립 실행**　최종 ZIP을 저장소 외부의 빈 폴더에 풀어 `SHA256SUMS`에 있는 63개 파일을 검사했다. 시스템 Node 18.19.1에서 `Bindings.mjs`와 `RunNode.mjs`를, Firefox 162.0에서 `BrowserTest.py`를 실행했다. 두 환경 모두 한 명의 클래식 2회와 두 명의 네 모드 각 1회에서 모드·틱 수·프레임 수·이벤트 수·최종 결과가 ZIP의 `reports/` 기록과 일치했다. 브라우저 진단은 표준 오류에, 자동 시험 결과 JSON은 표준 출력에 기록한다.

아래 빌드 시험과 시간 측정의 Node 버전은 Emscripten SDK에 포함된 22.16.0이다.

| 환경 | 결과 |
| --- | --- |
| Emscripten 4.0.15 Release | 최소 구성 CTest 2/2, 전체 구성 5/5. 기존 코어 WASM은 1,803,681바이트, 9-4 빌드는 1,808,028바이트, 9-5 빌드는 1,809,648바이트다. |
| Node 22.16.0 | C ABI의 버퍼·오류·해제 검사와 [수명 시험](../../tests/wasm/Lifecycle.mjs)을 통과했다. |
| Firefox 162.0, Linux 헤드리스 | 실제 HTTP 요청과 모듈 워커에서 같은 수명 시험을 통과했다. 그래픽 초기화 경고가 있었으며 브라우저 화면 렌더링이나 GPU 성능은 검증하지 않았다. |
| Linux 네이티브 Jolt | 코어 단독 13/13, 클라이언트 22/22, AddressSanitizer와 UndefinedBehaviorSanitizer를 켠 전용 호스트 시험 4/4를 통과했다. |
| Windows x64 | MinGW Release로 앱과 호스트를 교차 빌드했다. Wine에서 네 모드와 클래식 재진입, 7,500틱 종료를 확인했다. Windows 실기 및 Visual Studio 빌드는 이번 검증 범위에서 제외했다. |
| Android | 미서명 ARM64 Release APK 빌드와 ZIP 검사를 통과했다. 이후 별도 서명한 계측 APK와 Chrome의 [S22 실기기 검증](CPP_공통_게임_코어_9단계_S22_실기기_검증.md)을 진행했다. |

두 JS 환경에서 한 명의 클래식을 두 번씩 실행해 0틱부터 25틱 간격으로 301개 프레임과 매 경기 1,357개 이벤트를 비교했다. [두 명 입력](../../tests/fixtures/core/headless-replay.json)은 클래식·먹기 대전·서바이벌·색채우기 각각 50틱을 매 틱 읽었다. 각 경기에서 결과가 한 번 확정되고 소비한 이벤트가 다시 나오지 않는지 검사했다. 맵 누락, 플레이어 및 생성기 메시 손상, 등록 실패, 중복 입력, 시작 전 취소, 도중 리셋, 재진입과 해제 후 접근도 검사했다.

| 첫 150초 재생 | 모듈 준비 | 자료 읽기 | 파일 주입 | 초기화와 시작 | 고정 갱신 총합 | 틱당 갱신 | 301회 프레임 읽기 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Node | 11.6 ms | 5.7 ms | 2.9 ms | 487 ms | 1,738 ms | 0.232 ms | 332 ms |
| Firefox | 32 ms | 183 ms | 3 ms | 729 ms | 1,968 ms | 0.262 ms | 466 ms |

한 번의 로컬 측정이며 갱신 시간에는 입력, 스냅샷 읽기, 비교와 렌더링이 포함되지 않는다. 브라우저에서 시작 직후 모듈 힙 할당량은 약 32.48 MiB였다. 월드 4개를 동시에 만들면서 선형 메모리가 128 MiB에서 184.375 MiB로 확장됐다. 첫 월드의 입력과 갱신이 통과했고 다른 세 월드는 0틱을 유지했다. 모두 해제한 뒤 할당량은 Firefox 3,088바이트, Node 3,152바이트였다. 선형 메모리는 확장된 크기를 유지했다. JS 힙, 워커와 브라우저 프로세스 전체의 메모리는 이 측정에 포함되지 않는다.

### 10단계에서 재현할 이벤트 차이

Linux에서 `JellyGameHeadless --replay content protocol.json`을 실행하고, Node에서도 같은 파일과 시드 47로 `classic-1`을 시작했다. 1틱 직전에 입력 인덱스 0, 0, 1, 0을 차례로 제출하고, 비교용 실행에서는 매 틱 `readFrame()`을 호출했다. 비교 대상은 플레이어 레코드, 이벤트, 최종 결과다.

| 비교 항목 | Linux 네이티브 | Node WASM |
| --- | ---: | ---: |
| 0~7,500틱 플레이어 상태 | 7,501개 | 7,501개 모두 일치 |
| 종료 | 7,500틱, timeout, 1위, 0점 | 동일 |
| 첫 이벤트 차이 | 521번 `ChocolateExit`, 값 67, 4,370틱 | 같은 이벤트, 4,371틱 |
| `ChocolateEnter` / `ChocolateExit` | 334 / 320 | 341 / 327 |
| 전체 이벤트 | 1,343 | 1,357 |

두 종류의 이벤트와 연속 번호 `eventId`를 제외한 나머지 이벤트의 순서와 내용은 같았다. 전체 월드의 모든 물체가 일치하는지는 미확인이다. 10단계에서는 해당 물체의 위치와 속도, 초콜릿 접촉 경계 전후를 추적해 최초 차이가 생긴 틱부터 확인한다. 이번 단계에서 판정 규칙과 허용 오차를 변경하지 않았다.

### 웹·서버 담당 작업

- 웹 담당자는 기존 싱글플레이와 분리된 워커에 세 런타임 파일과 35개 콘텐츠를 배치하고 위 시험을 먼저 실행한다. 이후 입력을 고정 틱에 맞추고 스냅샷을 `WorldView`에 연결한다. 같은 경기에서 기존 TypeScript 판정과 WASM 판정을 동시에 실행하지 않는다. 싱글 → 멀티 → 싱글 전환 시 워커, 입력, 콜백과 월드 수명을 확인한다.
- 서버 담당자는 [8단계 전용 호스트 IPC](CPP_공통_게임_코어_8단계_전용_호스트_IPC_연동_및_검증.md)를 유지하고 호스트 콘텐츠를 35개로 갱신한다. 실제 C++ 방 서버 연동과 두 방의 장애 격리 검증은 남아 있다. 지정 웹 호스트는 워커 출력으로 표시하고 게스트는 중계된 상태를 사용한다.
- 9-4에서 웹과 서버의 실행 코드는 변경하지 않았다. [S22 Chrome에서의 추가 비교](CPP_공통_게임_코어_9단계_S22_실기기_검증.md#매-틱-대조)에서 Node와 플레이어 상태 및 이벤트가 일치했다. ARM64 네이티브의 첫 이벤트 차이는 385틱에서 관측됐다. Safari, 실제 웹 화면 전환과 Unity 기준 빌드 대조는 남았다.
