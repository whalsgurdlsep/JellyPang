# Unity 에셋 내보내기

현재 Editor 스크립트와 검증 도구별 입력·출력 및 호출 관계는 상세 분석에 있습니다. [내보내기 도구 파일별 분석](../../docs/컴파일_소스_상세_분석.md#unity-editor-내보내기-도구와-초기-씬-표본)

## 공통 준비

저장소 루트에서 `build/unity-export/project`에 준비한 Unity 편집기용 복사본을 사용합니다. 기존 복사본을 재사용할 때는 `Assets/Editor/`에 남은 이전 버전의 스크립트와 해당 `.meta`를 표에 맞춰 함께 이름을 바꿉니다. 새 이름의 파일을 이미 복사했다면, 중복된 이전 스크립트와 그 `.meta`를 `Assets` 밖으로 옮긴 뒤 진행합니다.

| 이전 파일명 | 현재 파일명 |
| --- | --- |
| `StageOneAssets.cs` | `AssetCatalogExporter.cs` |
| `StageTwoExporter.cs` | `GameplaySceneExporter.cs` |
| `StageOneExporter.cs` | `JellyContentExporter.cs` |
| `StageFiveExporter.cs` | `PresentationExporter.cs` |
| `StageOneSample.cs` | `SampleSceneExporter.cs` |
| `StageThreeExporter.cs` | `WorldMapExporter.cs` |
| `StageFourExporter.cs` | `WorldVisualExporter.cs` |

편집기를 열기 전에 현재 스크립트를 복사합니다. `GameSampleExporter.cs`와 `StageOneExporter` 클래스의 배치 진입점 이름은 그대로 사용합니다.

```powershell
$editorScripts = New-Item -ItemType Directory -Path 'build/unity-export/project/Assets/Editor' -Force
Copy-Item 'tools/unity-export/*.cs' $editorScripts.FullName
```

## 5단계 화면과 오디오

4단계와 동일한 출력 폴더에 추가로 내보냅니다. Unity 편집기용 복사본에서 실행하고, 원본 에셋과 씬 파일을 보존합니다.

```powershell
$data = Join-Path (Get-Location) 'build\unity-export\Stage 4 화면'
unity run '.\build\unity-export\project' --editor-version 6000.0.85f2 --timeout 300 -- -force-d3d11 -executeMethod StageOneExporter.ExportPresentationBatch -jelly-stage5-root "$data"
$exe = '.\build\vs2022-x64\Release\JellyGameOpenGL.exe'
& $exe --stage5-verify $data --trace 'build\stage-five-verify.csv'
& $exe --stage5-play $data --view game --capture 'build\stage-five-hud.png'
```

`presentation.json`에는 1280×720 기준의 UI 레이어와 입력 영역, 원본 오브젝트·스프라이트·폰트 식별자, 전환 시간과 효과 커브가 들어갑니다. `ui/`에는 Unity에서 합성한 투명 PNG, `presentation-assets.json`에는 원본 오디오 GUID와 파일 경로가 들어갑니다. 오디오는 `source/`에 그대로 복사하며 miniaudio로 재생합니다. `--view`로 `title`, `first-loading`, `menu`, `prologue`, `prologue-2`, `prologue-3`, `game`, `settings`, `audio`, `help`, `fail`, `clear2`, `clear` 등의 정지 표본을 저장할 수 있습니다.

다른 PC에 실행본을 전달할 때는 Release 실행 파일과 같은 폴더에 생성된 DLL을 함께 복사합니다. 4·5단계 추출 폴더를 `content`로 넣어 `content/play.json`과 `content/presentation.json`이 모두 존재하도록 구성합니다. 이 데이터로 실행할 때 원본 Unity 편집기는 필요하지 않습니다.

## 4단계 게임 화면

`-jelly-stage4-reference`를 사용하면 D3D11로 원본 비교 PNG를 생성합니다.

```powershell
$data = Join-Path (Get-Location) 'build\unity-export\Stage 4 화면'
$out = New-Item -ItemType Directory -Path 'build\parity\stage-4' -Force
unity run '.\build\unity-export\project' --editor-version 6000.0.85f2 --timeout 300 -- -force-d3d11 -executeMethod StageOneExporter.ExportVisualBatch -jelly-stage4-root "$data" -jelly-stage4-reference
cmake --build build/vs2022-x64 --config Release
ctest --test-dir build/vs2022-x64 -C Release --output-on-failure
$exe = '.\build\vs2022-x64\Release\JellyGameOpenGL.exe'
& $exe --stage4-verify $data
python tools/unity-export/verify-play-skinning.py $data
foreach ($viewName in 'idle','start','jump','growth','chocolate','water','lens','perspective','map-turn') {
    & $exe --stage4-play $data --view $viewName --capture (Join-Path $out.FullName "opengl-$viewName.png")
    if ($LASTEXITCODE -ne 0) { throw "Stage 4 capture failed for $viewName." }
}
```

`$data\reference`의 `unity-*.png`와 OpenGL 출력의 이름을 맞춰 대조합니다. 미니맵 방향은 `unity-minimap.png`와 `opengl-idle.minimap.png`, `unity-minimap-turn.png`와 `opengl-map-turn.minimap.png`를 비교합니다. `start`는 게임 시작 후의 흰 재질 색을 적용한 사례입니다. `water`와 `lens`는 게임 씬에서 활성이 아닌 물 재질과 렌즈 효과를 비교 화면에서 켭니다.

## 3단계 전체 맵

공통 준비를 마친 뒤 저장소 루트에서 다음 명령으로 전체 맵을 내보냅니다.

```powershell
$map = Join-Path (Get-Location) 'build\unity-export\Stage 3 전체 맵'
unity run '.\build\unity-export\project' --editor-version 6000.0.85f2 --timeout 300 -- -nographics -executeMethod StageOneExporter.ExportMapBatch -jelly-stage3-root "$map"
cmake --build build/vs2022-x64 --config Release
ctest --test-dir build/vs2022-x64 -C Release --output-on-failure
& '.\build\vs2022-x64\Release\JellyGameOpenGL.exe' --stage3-verify "$map" --trace "$map\3단계 검증.csv"
python tools/unity-export/verify-play-skinning.py "$map"
```

`play.json`은 활성 월드 배치와 충돌체, 레이어, 원본 탐색 삼각형·영역 비용·에이전트 설정, Unity 순찰 경로와 바닥 충돌 표본을 담습니다. `map.navigation.sources`는 씬의 `NavMeshSurface` ID와 베이크된 `NavMeshData`의 GUID·로컬 파일 ID를 기록합니다. `map-assets.json`은 해당 ID를 원본 파일·해시 및 변환 파일에 연결합니다. Unity가 추출한 탐색 표면에서 Recast/Detour 메시를 만들며, 원본 베이크에서 이미 적용된 에이전트 반경을 다시 깎지 않습니다.

소환 간격은 `machineAudio.length / machineSpeed`와 `spawnCoolTime`으로 계산합니다. 푸딩과 젤리의 움직임은 원본 애니메이션에서 뽑은 포즈를 사용합니다. Unity 씬의 전체 계층과 비활성 인스턴스는 1단계 `Game.scene.json`에 있습니다.

## 2단계 플레이 씬

위의 내보내기 스크립트를 사용해 저장소 루트에서 다음 명령으로 원본 `Game`의 2단계 플레이 구간을 내보냅니다.

```powershell
$play = Join-Path (Get-Location) 'build\unity-export\Stage 2 플레이'
unity run '.\build\unity-export\project' --editor-version 6000.0.85f2 --timeout 300 -- -nographics -executeMethod StageOneExporter.ExportPlayBatch -jelly-stage2-root "$play"
```

`play.json`과 연결 에셋에는 맵 구간, 충돌체, 플레이어, 젤리와 저울, 플레이 규칙, TMP 글리프, `HeartBear_Fail.anim`에서 샘플링한 실패 자세와 완료 이벤트가 들어갑니다. `CMake` 구성에서 vcpkg로 PhysX 5.5 CPU 런타임을 연결합니다.

```powershell
cmake --build build/vs2022-x64 --config Release
ctest --test-dir build/vs2022-x64 -C Release --output-on-failure
& '.\build\vs2022-x64\Release\JellyGameOpenGL.exe' --stage2-verify "$play" --trace "$play\2단계 검증.csv"
```

`--stage2-verify`는 비교 씬의 캐릭터 컨트롤러와 원본 맵 구간의 이동, 점프, 흡수, 성장, 저울, 시간 초과 및 재시작을 자동으로 실행합니다. 일부 젤리와 저울은 자동 검증에서 근처로 이동해 접촉을 재현합니다.

## 1단계 전체 씬과 실행 표본

공통 준비를 마친 뒤 Unity에서 **Tools → JellyGame → Export Stage One**을 선택하거나 저장소 루트에서 다음 명령을 실행합니다. CLI에 OpenGL 저장소 기준으로 만든 출력 절대 경로를 넘깁니다.

```powershell
$export = Join-Path (Get-Location) 'build\unity-export\Stage 1 데이터'
unity run '.\build\unity-export\project' --editor-version 6000.0.85f2 --timeout 300 -- -nographics -executeMethod StageOneExporter.ExportBatch -jelly-stage1-root "$export"
```

- `Main.scene.json`과 `Game.scene.json`에 비활성 자식까지 포함한 계층, 실제 인스턴스의 컴포넌트와 직렬화 필드, 프리팹 출처와 오버라이드, 실행 순서, 씬별 탐색 메시가 들어갑니다.
- `assets.json`은 에셋 GUID와 로컬 ID를 연결합니다. `source/`에는 원본 파일과 `.meta`가 들어갑니다. `data/`에는 원본 에디터에서 임포트된 메시, 스프라이트 정보, 클립 커브·이벤트, Animator 상태, 재질 및 Mixer 연결이 들어갑니다. ProBuilder가 씬을 열 때 생성한 메시 10개에는 해당 컴포넌트 ID와 필드 경로로 만든 안정적인 ID를 사용합니다.
- `engine.json`은 Unity 기본 PlayerLoop 순서와 시간 설정을 담습니다. `ProjectSettings/`에는 물리, 시간, 태그·레이어, NavMesh 영역, 스크립트 실행 순서의 원본 설정이 들어갑니다.
- `sample.json`은 원본 시작 좌표, 카메라 설정, 바닥 충돌 위치, TMP 글리프 배치를 담습니다. 테스트 씬에서는 플레이어 캡슐 하단을 바닥에 맞춘 표본 위치를 사용하여 착지 후 화면을 비교합니다.

메시 파일의 `JGM1` 형식은 리틀 엔디언입니다. 매직 뒤에 정점, 노멀, 탄젠트, UV 8채널, 색상, 토폴로지와 인덱스가 있는 서브메시, 바인드 행렬, 정점별 스킨 영향 개수와 인덱스·가중치, 블렌드셰이프가 순서대로 들어갑니다. 배열은 32비트 길이로 시작하고 벡터와 행렬은 32비트 실수를 사용합니다. 바인드 행렬은 열 순서로 저장하며 영향 개수는 정점당 1바이트입니다. 좌표 변환은 C++ 로더에서 적용합니다.

## Windows Release 및 검증

```powershell
cmake --build build/vs2022-x64 --config Release
ctest --test-dir build/vs2022-x64 -C Release --output-on-failure
& '.\build\vs2022-x64\Release\JellyGameOpenGL.exe' --stage1-sample "$export" --capture "$export\OpenGL 표본.ppm" --trace "$export\OpenGL 프레임.csv"
python tools/unity-export/verify-stage-one.py "$export" --trace "$export\OpenGL 프레임.csv"
```

`--capture`는 1280×720 프레임을 저장하고 종료합니다. `--trace`는 입력, 고정 업데이트, 물리 단계와 이벤트, Update, LateUpdate, UI 시계를 기록합니다. 캡처 모드의 기록은 정상 프레임 한 번과 일시정지한 프레임 한 번을 비교하는 고정 입력을 사용합니다. Unity에서 두 번째 폴더에 내보낸 뒤 검증 명령에 `--repeat <두 번째 경로>`를 주면 파일 해시를 대조합니다.

## 기존 Game 씬 표본

`GameSampleExporter.cs`를 Unity 프로젝트 복사본의 `Assets/Editor/`에 넣습니다. Unity에서 **Tools → JellyGame → Export Game Sample**을 선택하고 OpenGL 프로젝트의 `content/` 디렉터리를 지정합니다.

Unity CLI에서도 같은 추출을 실행할 수 있습니다. 아래 명령의 두 경로는 Unity 복사본과 출력 폴더의 실제 경로로 바꿉니다.

```powershell
unity run "C:/path/to/Unity-project-copy" -- -nographics -executeMethod GameSampleExporter.ExportBatch -jelly-export-root "C:/path/to/JellyGame-OpenGL/content"
```

- `scenes/game-sample.scene.json`에는 메인 카메라의 추적 대상인 플레이어와 전체 자식 계층, 시작 위치 아래에서 충돌체로 확인한 쿠키 바닥, 메인 카메라 및 필요한 부모가 들어갑니다. 위치·회전·크기는 씬의 인스턴스에서 읽은 Unity 로컬 값입니다.
- `assets/game-sample.assets.json`은 메시, 재질, 셰이더 및 재질에 연결된 텍스처의 원본 참조입니다. GUID와 하위 에셋 ID를 합쳐 식별하고, Unity 프로젝트 폴더에서 원본 파일을 읽을 수 있는 에셋에는 SHA-256을 기록합니다. 파일 경로를 직접 읽을 수 없는 패키지 내부 에셋이나 내장 에셋의 SHA-256은 빈 문자열입니다.

OpenGL 저장소 루트에서 아래와 같이 참조 무결성과 원본 파일 해시, 플레이어의 씬 위치 및 카메라 투영 설정을 검증할 수 있습니다.

```powershell
python tools/unity-export/verify-game-sample.py content "C:/path/to/JellyGameProject-main"
```
