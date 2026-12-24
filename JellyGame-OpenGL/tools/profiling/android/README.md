# Android 표시·발열 계측 도구

Node.js 18.18 이상과 ADB 하나를 사용합니다. 저장소 루트에서 실행합니다. [전체 비교 조건](../../../docs/모바일_비교_계측_계획.md)과 [기존 S22 기록](../../../docs/S22_기준_계측과_성장_검증_기록.md)을 참고합니다.

## 원본 재분석과 테스트

```powershell
$tool = 'tools/profiling/android'
$env:GROWTH_DIR = 'build/stage11/s22-growth-20261210'
node --test "$tool/test.cjs"
node "$tool/analyze.cjs" $env:GROWTH_DIR run +09:00
node "$tool/analyze.cjs" build/stage11/s22-baseline-20261208 run +09:00
```

실측 파일이 없는 PC에서는 GROWTH_DIR을 생략합니다. 내장 회귀 표본은 설정 전환·구간 길이·표면 교체·중복·역행·긴 프레임 등을 재현합니다. 과거 파일은 디렉터리와 접두사, 기기 시간대를 받습니다. 같은 접두사의 display.csv, app.log, operator.log, result.json과 가능한 경우 growth.jsonl을 읽습니다. 과거 결과를 덮어쓰지 않습니다.

## 멀티플레이 프레임과 수신 간격

계측용 APK에서 PERF를 켜고 멀티플레이를 진행한다. 경기 종료 후 앱을 재시작하기 전에 같은 실행의 `files/frame-profile.csv`, `files/online-profile.csv`, 상세 계측을 켠 빌드의 `files/profile-details.csv`를 한 폴더에 모은다. 다음 예시는 로컬 ADB에 기기 한 대가 연결된 경우다. 패키지 이름은 실제 설치본에 맞춘다.

```powershell
$package = 'com.jellygame.stage7.profile'
$out = "build/online-$(Get-Date -Format yyyyMMdd-HHmmss)"
New-Item -Type Directory -Path $out | Out-Null
foreach ($file in 'frame-profile.csv','online-profile.csv','profile-details.csv') {
    adb exec-out run-as $package cat "files/$file" | Set-Content -Encoding ascii "$out/$file"
    if ($LASTEXITCODE -ne 0) { throw "Failed to read $file" }
}
node tools/profiling/android/online.cjs $out
```

- `frame`으로 표를 연결한다. 계측 중단·재개, 경기, 역할, 수신 경로, 상세 기록의 렌더 비율이 바뀌면 구간을 분리한다. `loop`는 앱 루프 시작 간격이다. 실제 화면 표시 시각은 아래의 SurfaceFlinger 계측으로 별도 확인한다.
- `game_ms`에는 `online_update`가 포함된다. 두 값을 더하면 중복된다. `fixed_steps`는 호스트에서 진행한 틱 수이며 게스트에서는 0이다. `repeatedTickPairs`는 인접한 두 프레임의 월드 틱이 같은 횟수다. 정지 화면이나 유실 패킷 수를 뜻하지 않는다.
- 게스트의 `snapshots`는 적용한 완성 상태의 누계다. `arrival_ms`는 마지막 조각의 단조 시계 수신 시각이다. 같은 상태를 표시한 프레임은 한 번만 세며, 누계가 1 늘어난 경우에만 수신 간격을 구한다. 한 프레임에 여러 상태를 적용한 경우는 `batched`로 센다. `queue_ms`는 앱이 해당 이벤트를 꺼내기까지 걸린 시간이다. 네트워크 왕복 시간은 이 값으로 알 수 없다.
- `routeChange`는 같은 경기에서 연속된 게스트 프레임의 수신 경로가 바뀔 때 새 구간에 기록한다. `arrivalGapMs`는 직전 경로의 마지막 상태와 새 경로의 첫 상태 사이의 수신 간격이다. 이 간격은 각 경로의 `arrivalP95`에서 제외한다. 한 프레임에 여러 상태를 적용했거나 수신 시각이 역전되면 간격은 `null`이다. 처음부터 중계로 받은 경우나 계측이 끊긴 경우에는 전환을 추정하지 않는다.
- 시간 단위는 ms이며 `loop.seconds`는 초, `loop.actualFps`는 초당 루프 수다. 호스트는 수신 경로가 비어 있고 수신 통계가 `null`이다. 일반 Release 빌드는 CSV를 생성하지 않는다.

## 새 실행

1. 설치한 단일 APK와 해당 콘텐츠 경로를 지정합니다. [예시 설정](scenarios/spawn.json)을 복사해 실제 패키지·빌드·그래픽 API와 시간에 맞춥니다. 동일한 실행 ID를 재사용할 수 없습니다.
2. 밝기·회전·주사율과 시험 조건을 맞추고 앱을 실행합니다. C++ 기준 시험은 자동 조절 OFF, PERF 닫힘, Unity는 Profiler 연결 해제 상태입니다. 앱이 실행 중이고 게임의 SurfaceView와 시작 로그가 있어야 합니다. 메뉴에서 수집을 시작하고 직접 플레이에 진입하면 첫 게임 시각을 기록할 수 있습니다.
3. 아래 예시에서 환경 변수는 해당 PC의 실제 값으로 설정합니다. 기존 앱을 강제 종료하거나 기기 설정을 변경하지 않습니다. 밝기·자동 밝기·회전을 시작과 종료에 읽으므로 중단 시에도 복원이 필요 없습니다.

```powershell
$tool = 'tools/profiling/android'
$env:ADB = (Get-Command adb.exe).Source
& $env:ADB devices -l
$env:ANDROID_SERIAL = '<대상 기기 주소>'
$env:PROFILE_APK = '<설치한 APK 파일>'
$env:PROFILE_CONTENT = '<play.json 등이 있는 콘텐츠 디렉터리>'
node "$tool/capture.cjs" "$tool/scenarios/spawn.json" run-a
node "$tool/analyze.cjs" build/profiling/run-a
node "$tool/compare.cjs" build/profiling/run-a build/profiling/run-b
```

- `seconds`는 수집 시작부터의 경과 시간입니다. 첫 진입 준비 시간을 고려해 설정하고, 20분 시험에서는 순수 플레이 시간과 레벨별 체류 시간을 별도로 검토합니다. `unplugged: true`는 비충전이 확인되지 않으면 중단합니다. 냉각, 주변 환경과 반복 순서 확인은 운영자가 담당합니다. `config`에 실내 온도·케이스 등 추가 조건을 기록할 수 있습니다.
- C++ 자연 성장 시험은 예시의 `scenario`를 `growth`로 바꾸고 명령 끝에 명시적으로 `--drive`를 붙일 때만 스틱 입력을 보냅니다. [기존 웨이포인트](scenarios/growth.json)를 월드 좌표로 사용하고 현재 캔버스·안전 영역에서 터치 위치를 계산합니다. 시작 위치에서 실행하고 결과 패널에서는 게임 내 재시작을 직접 누릅니다. 입력은 세션마다 다시 시작합니다. 음소거 파일과 시드를 변경하지 않습니다. 실제 시드·흡수 순서·성장 성공 여부는 app.log와 inputs.jsonl에서 확인합니다.
- Unity에서 공용 수집기를 직접 실행할 때는 `engine`을 `unity`로 설정하고 JELLY_BENCH에 찍힌 실제 API를 지정합니다. 월드 타깃과 레벨을 별도로 확인한 경우에만 `target`과 `phase`를 채웁니다. 기본 씬 로그로 구분하기 어려운 결과·성장 구간은 한 장면씩 수집합니다. 공용 수집기의 `--drive` 자동 입력은 C++ 자연 성장용입니다.
- 프로세스가 바뀌면 수집을 중단하고 새 ID로 시작합니다. Ctrl+C로 중단한 실행은 비교에서 제외합니다. 연결 오류 등으로 중단되면 원본이 남으며 분석에 필요한 시간이 없는 불완전한 실행은 다시 수집합니다.

## 산출물과 판독

`build/profiling/<실행 ID>/`에 run.json(환경과 해시), app.log(게임 로그), display.jsonl(수집 묶음과 표면), thermal.jsonl, 선택적 inputs.jsonl, report.json을 저장합니다. 콘텐츠 해시는 지정한 파일 범위이며 저장소 상태는 계측 시점 기준입니다. APK SHA-256은 설치본과 대조합니다.

- 표시 시각은 정수 나노초 차로 계산합니다. 수집 묶음의 마지막 표시와 수신 시각 차이 중 최솟값으로 시간축을 추정합니다. 이전 묶음의 마지막 시각이 다음 링에 없으면 사이를 연결하지 않습니다. 과거 CSV는 126개 이상 새 행이 모인 경계에서 덮어쓰기 가능성을 표시합니다.
- 전환 전후 50ms는 여유 구간이며 실제 동기 오차의 상한을 보장하지 않습니다. 새 측정은 시작·끝 기기 시계와 호스트 경과 시간 차이가 250ms 이상이면 불완전으로 처리합니다. 기존 성장 로그는 직전 관측부터 완료 확인까지를 불확실한 구간으로 분리합니다.
- `windows`는 10초 이상이 된 첫 프레임에서 닫습니다. `tails`는 나머지, `excluded`는 제외 구간과 사유입니다. `longest`는 목표 주기의 1.5배를 넘긴 연속 간격 수입니다. 실제 긴 지연은 보존합니다. `coverage`의 total은 설정별 게임 시간, observed는 연결된 정상 표본 시간, valid는 완전한 창 시간입니다. missingFraction에는 미수집·전환 제외 시간도 포함됩니다.
- 비교는 시나리오·레벨·화질·FPS·월드 크기가 일치하는 완전한 표본만 묶습니다. 표시율은 총 간격 수를 총 시간으로 나누며 P95·P99는 창별 값의 범위와 중앙값입니다. 기기·API·콘텐츠·충전 조건·시간 비율이 실험 목적에 맞는지는 결과 해석 전에 확인합니다. 유효 표본이 없는 조건은 비교하지 않습니다.

## S22 자연 성장 구간 재집계

[12월 17일 재분석](../../../docs/S22_기준_계측과_성장_검증_기록.md#12월-17일-자연-성장-로그-재분석)은 12월 15~16일 C++ 자연 성장 세 회차의 로컬 원본을 사용했습니다. 기존 비교 JSON의 `cpp.runId`로 각 실행 디렉터리를 찾습니다. [로컬 비교 스크립트](../../../build/profiling/s22-growth-paired-analysis-20261215.cjs)의 C++ 처리와 동일한 조건으로 유효 구간을 복원합니다.

1. `app.log`에서 첫 `STAGE10 frame screen=8`을 시간 원점으로 정합니다. 이 시각에서 `run.json`의 `origin`을 뺀 값을 `display.jsonl`의 `poll`과 `thermal.jsonl`의 `seconds`에서 각각 빼서 정렬합니다.
2. [timeline](analyze.cjs)으로 게임 상태를 구성합니다. 각 `GrowthFinished` 직후부터 0.5초를 `growth-uncertain`으로 표시하고 이후 해당 레벨로 복귀시킵니다. [unpack](capture.cjs)으로 복원한 표시 기록을 `analyze(rows, events, 1200)`에 전달합니다.
3. `windows`에서 `fps === 60`, `scale === 80`을 선택하고 `phase`별로 분리합니다. 유효 시간 안에서 첫 `status >= 3` 열 표본 시각을 `t`로 두고 `start + seconds < t`와 `start >= t`를 각각 전후 집합으로 사용합니다. 경계를 가로지른 구간과 `tails`는 제외합니다.
4. 집합별 FPS는 `sum(intervals) / sum(seconds)`입니다. 구간별 `p95 > 25`인 개수를 전체 구간 수와 함께 기록합니다. 기존 비교 JSON의 `cpp.lv2BeforeSevere`와 `cpp.lv2AfterSevere`에서 구간 수와 표시율이 일치하는지 확인합니다.

## 12월 15일 실기기 결과 재분석

- **S22 Unity·C++ 20분 비교**　두 실행은 첫 플레이부터 1200초를 기준으로 잘랐습니다. Unity는 로컬 실행 스크립트가 UI 상태 로그로 게임과 결과 화면을 구분했고, C++은 기존 게임 이벤트를 사용했습니다. 두 앱 모두 게임 안에서 재시작했습니다. `compare.cjs`의 동일 월드 타깃 비교 규칙을 유지하고, Unity 타깃 픽셀 수가 미확인인 이 실측 쌍은 아래 로컬 분석으로 집계합니다. [S22 시험 조건과 결과](../../../docs/S22_기준_계측과_성장_검증_기록.md#12월-15일-s22-unity와-c-vulkan-20분-비교)
- **S8 30·60 FPS 단기 비교**　같은 밝기로 완료한 두 회차의 Lv.2 구간에서 실제 표시율을 계산했습니다. P50·P95·P99는 유효한 10초 구간의 표시 간격을 합산해 구했습니다. S22의 구간별 중앙값은 집계 방식이 다릅니다. [S8 단기 계측 결과](../../../docs/S8_실기기_호환성_조사.md#12월-14일과-15일-s8-vulkan-단기-계측) · [S8 비교 JSON](../../../build/profiling/s8-vulkan-lv2-comparison-20261215.json)

아래 명령은 해당 시험 PC에 보관된 로컬 스크립트와 원본으로 S22의 비교 JSON을 다시 생성합니다. 기존 실행 원본은 `build/profiling/`의 실행 ID별 폴더에 있습니다.

```powershell
node build/profiling/s22-cpp-unity-comparison-20261215.cjs
```

[S22 비교 JSON](../../../build/profiling/s22-cpp-unity-20min-comparison-20261215.json)
