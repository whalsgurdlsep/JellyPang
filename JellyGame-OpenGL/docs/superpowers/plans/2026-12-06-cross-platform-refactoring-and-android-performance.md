# Windows·Android 공용 코드 리팩토링 및 Android 최적화 계획

2026년 12월 6일 `417310e` 위의 전체 화면·터치 UI·그래픽 옵션·계측 변경을 기준으로 세운 계획입니다. 아래 작업 순서와 체크리스트는 착수 당시의 범위와 합격 기준입니다. 완료된 구현과 실행 검증은 11단계 기록에 정리합니다. [소스 이식 계획](../../소스_이식_계획.md) · [현재 소스 구조](../../컴파일_소스_분석_보고서.md) · [11단계 실행 결과](../../11단계_재개_기록.md#2026-12-06-재개-결과)

> **2026년 12월 14일 변경**　아래 5·6절은 착수 당시의 설계입니다. 이후 자동 성능 조절은 기본 OFF인 사용자 옵션으로 계획을 변경했습니다. S22 Vulkan·OpenGL ES 대조, S8의 조건부 호환 시험, 수동 60·30 FPS 시험과 자동 조절 ON 검증에는 [모바일 발열 해소 계획](../../모바일_발열_해소_계획.md)과 [비교 계측 절차](../../모바일_비교_계측_계획.md)를 적용합니다.

## 구현 기록

- Windows와 Android가 같은 CMake 타깃으로 런타임, 월드, 표시 코드를 링크합니다. 기존 CLI와 Android 앱 ID를 유지하면서 파일을 역할별 이름으로 변경했습니다. `GameClientSession`에서 재시작·입력 허용·결과·발소리 판정을 공용 처리하고, `ScreenFlow`와 `PlayerVisualMotion`이 화면 전환과 캐릭터 포즈를 각각 담당합니다. [공용 세션](../../../src/GameClientSession.cpp) · [화면 흐름](../../../src/ScreenFlow.cpp) · [플레이어 시각 처리](../../../src/PlayerVisualMotion.cpp)
- Android에서 첫 게임 로딩 중 물리 월드, 3D 파이프라인과 텍스처를 준비합니다. 재시작할 때 Jolt 충돌 메시와 생성된 내비메시를 재사용하며, 물리 객체·접촉·타이머·Detour 질의 상태는 새 판에 맞게 초기화합니다. [Android 실행](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp) · [Jolt 재시작](../../../src/JoltWorld.cpp)
- Android 저화질에서 그림자 텍스처를 최대 512px로 제한하고 미니맵 배경 렌더링 간격을 약 50ms로 늘립니다. UI와 방향 표시는 화면 프레임마다 갱신합니다. 성능 정책이 저장된 설정을 기준으로 실행 중 적용값을 변경하며, `SEVERE` 이상에서 저화질·30 FPS로 전환합니다. 지속 부하 판단은 2초 단위로 하고, 복구는 낮은 열 상태에서 12초 동안 프레임이 안정된 뒤 시작합니다. 수치는 실기기에서 검증할 초기값입니다. [SDL GPU 렌더러](../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp) · [Android 성능 정책](../../../src/AndroidPerformancePolicy.h)
- Android 10·17 에뮬레이터에서 화면·터치·복귀를 검증했고, 가상 열 상태로 30 FPS 전환과 60 FPS 복구를 확인했습니다. Android 10 에뮬레이터에서 첫 진입·재시작 시간, 프레임과 메모리를 단기 계측했습니다. 기존 S22 계측은 최적화 전 기준값이며, 최신 ARM64 실기기의 표시 간격·발열·장시간 성능과 메모리 추이는 미검증입니다. [가상 기기 결과](../../11단계_재개_기록.md#android-가상-기기-검증) · [Android 10 단기 계측](../../11단계_재개_기록.md#2026-12-07-android-10-재검증)
- Android 표시·열 상태와 오디오 포커스의 JNI 진입점은 `AndroidGameClient.cpp`에, 계측 JNI 진입점은 `AndroidProfiler.cpp`에 있습니다. [Android 실행](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp) · [Android 프로파일러](../../../android/stage7/app/src/main/cpp/AndroidProfiler.cpp)

## 1. 목표와 범위

- **공용 리팩토링**은 Windows Release와 Android 빌드 모두에 적용합니다. 소스 파일명은 플레이 흐름, 경기 규칙, 내비게이션, 렌더링 등 현재의 책임으로 바꿉니다. 같은 결정을 두 플랫폼이나 두 물리 구현이 각각 하는 곳은 소유자를 하나로 정합니다.
- **성능 최적화**는 Android 실기기를 중심으로 진행합니다. 지원 범위의 저사양 기기에서 장시간 플레이할 때 60 FPS 유지를 목표로 하고, 부하나 발열로 60 FPS가 어려울 때는 30 FPS를 유지하는 것을 최소 합격 기준으로 삼습니다. Windows는 같은 구조 변경의 빌드와 동작 회귀를 검증합니다.
- Windows의 GLFW/OpenGL과 기본 PhysX·선택 Jolt, Android의 SDL3/Vulkan과 Jolt 구성을 유지합니다. 기존 콘텐츠 형식, 사용자 설정과 조작 방식, CLI 및 배포 호환성도 이번 변경의 검증 대상에 포함합니다.

## 2. 착수 당시 코드와 목표 책임 배치

| 책임 | 착수 당시 구조 | 계획한 소유자 |
| --- | --- | --- |
| 앱 입력·출력 | Windows는 `GlfwPlayPlatform`과 `StageTwoRender`, Android는 `Main`·`MobilePresentation`·`JellyGameActivity`에서 OS 입력, 화면, 복귀를 처리합니다. | 각 플랫폼 클라이언트가 창·서피스·입력·포커스·생명주기와 오디오 출력 장치를 소유합니다. 플랫폼 입력은 공용 명령으로 바꿔 전달합니다. [Windows 입력](../../../src/GlfwPlayPlatform.cpp) · [Android 진입점](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp) |
| 한 판의 진행과 화면 전환 | Windows `StageTwoRender.cpp`와 Android `Main.cpp`에서 시작·재시작, 도움말과 일시정지, 결과 전환, 발소리 등 상태 변경에 따른 처리를 각각 실행합니다. 기존 `RuntimeSession`과 `StageFiveFlow`에도 시간·전환 규칙이 있습니다. | `GameClientSession`이 시뮬레이션·화면 상태·오디오에 전달할 정보를 결정합니다. `GameSimulation`이 월드·플레이어 운동을 소유하고, 기존 `RuntimeSession`과 경기 상태가 시간·점수·저울·결과를 담당합니다. `ScreenFlow`는 타이틀·프롤로그·플레이·결과 등의 전환을 정의합니다. [Windows 실행 루프](../../../src/WindowsGameClient.cpp) · [Android 실행 루프](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp) · [RuntimeSession](../../../src/RuntimeSession.cpp) · [ScreenFlow](../../../src/ScreenFlow.cpp) |
| 월드 규칙·물리 | PhysX와 Jolt 구현에 씬 설정 해석, 우유·푸딩·초콜릿·소환기, 젤리 갱신이 반복됩니다. 내비게이션과 일부 환경 규칙은 이미 공용입니다. | 공용 월드 정의가 배치·설정·초기값을 읽고, 공용 환경 규칙이 접촉을 입력으로 받아 소환·환경 상태를 갱신합니다. `PhysicsWorld`의 PhysX·Jolt 구현은 충돌·쿼리·엔진 객체와 접촉 전달을 소유합니다. [PhysX](../../../src/PhysXWorld.cpp) · [Jolt](../../../src/JoltWorld.cpp) · [공용 월드 타깃](../../../src/WorldTarget.cmake) |
| 렌더링 입력·화면 배치 | Windows와 Android 렌더러 양쪽에서 플레이어 포즈·천 움직임과 씬 인스턴스 데이터를 준비합니다. `StageFiveFlow`는 화면 전환과 UI 배치·그리기 데이터 생성도 가집니다. | 공용 `PlayerVisualMotion`과 월드 렌더 데이터가 포즈·변형·변환을 계산하고, `GameUi`가 HUD·팝업의 그리기 및 클릭 영역을 같은 배치에서 계산합니다. OpenGL 렌더러와 SDL GPU 렌더러가 각자의 렌더 패스·셰이더·텍스처·표면 수명을 소유합니다. [공용 시각 처리](../../../src/PlayerVisualMotion.cpp) · [Android 시각 처리](../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp) · [Windows 월드 렌더러](../../../src/OpenGlWorldRenderer.cpp) |
| 콘텐츠·오디오·빌드 | `ContentSource`의 JSON·메시 로드, `UserFiles`, `FrameClock`과 오디오 믹서가 이미 공용입니다. CMake의 공용 타깃과 Windows·Android의 개별 목록에 월드 및 표시 소스가 분산돼 있습니다. | 기존 공용 모듈을 재사용합니다. 공용 소스는 해당 CMake 타깃에서 한 번 등록하고 각 실행 타깃은 플랫폼 코드와 사용할 백엔드를 연결합니다. 오디오 이벤트 의미와 볼륨은 공용으로, 앱 포커스와 장치 복귀는 플랫폼에서 처리합니다. [Runtime 타깃](../../../src/RuntimeTarget.cmake) · [Windows CMake](../../../CMakeLists.txt) · [Android CMake](../../../android/stage7/app/src/main/cpp/CMakeLists.txt) · [StageAsset](../../../src/ContentSource.cpp) · [StageFiveAudio](../../../src/GameAudio.cpp) |
| Android 설정·프레임 제한 | `GraphicsOptions`가 60·120 FPS와 화질을 저장하고, Activity가 서피스에 주사율을 요청하며, 네이티브 루프가 별도로 대기 시간을 계산합니다. 60·80·100% 배율은 메인 3D 타깃에 적용됩니다. | Android 성능 정책이 저장된 설정과 부하에 따라 적용할 화질·프레임 제한을 결정합니다. 네이티브 프레임 대기와 Activity의 서피스 주사율 요청은 동일한 적용값을 사용합니다. `ScreenLayout`은 서피스와 안전 영역을 기준으로 UI와 터치 좌표를 계산합니다. [GraphicsOptions](../../../android/stage7/app/src/main/java/com/jellygame/stage7/GraphicsOptions.java) · [Activity](../../../android/stage7/app/src/main/java/com/jellygame/stage7/JellyGameActivity.java) · [MobileGraphics](../../../src/MobileGraphics.h) |

## 3. 소스 파일 이름 변경안

첫 작업에서는 새 이름에 맞는 역할을 확인하고 기존 파일을 이동합니다. 아래에서 목표 파일이 여러 개인 경우, 이동 후 호출 관계가 검증된 시점에 책임 단위로 나눕니다. 헤더, 소스, CMake·스크립트·현재 문서 참조를 같은 변경으로 갱신합니다.

| 착수 당시 파일 | 목표 이름 | 포함하는 책임 |
| --- | --- | --- |
| `StageAsset.*` | `ContentSource.*` | 콘텐츠 경로, JSON 및 메시 읽기. 이미 있는 `ContentSource` 이름을 파일에도 사용합니다. |
| `StageTwoGame.*` | `GameSimulation.*` | 한 판의 월드와 플레이어, 갱신 순서와 재시작. 검증 루틴은 `GameScenarioChecks.*`로 이동합니다. |
| `StageTwoRules.*` | `MatchRules.*`, `PlayerMotor.*`, `JellyAbsorption.*` | 점수·시간·저울과 결과, 이동·점프, 색상별 흡수·성장 계산을 분리합니다. |
| `StageTwoPhysics.h`, `StageTwoPhysics.cpp`, `StageTwoJoltPhysics.cpp` | `PhysicsWorld.h`, `PhysXWorld.cpp`, `JoltWorld.cpp` | 공용 월드 연산 계약과 엔진별 구현. 공용 씬 설정 로드는 `WorldDefinition.*`로 옮깁니다. |
| `StageThreeRules.*`, `StageThreeAgent.*`, `StageThreeNavigation.*` | `MapEnvironmentRules.*`, `JellyAgent.*`, `NavMesh.*` | 소환기·우유·액체 규칙, NPC 상태·순찰, 내비메시 생성·경로 질의. 순찰 상태는 `JellyAgent`가 소유합니다. |
| `StageTwoRender.*` | `WindowsGameClient.*` | Windows 게임 실행과 플랫폼 이벤트 연결. 양쪽 실행 루프에 중복된 화면 전환과 플레이 명령 처리는 `GameClientSession.*`으로 옮깁니다. |
| `StageRenderer.h`, `StageFourRender.*`, `StageFourShaders.h` | `OpenGlResources.*`, `OpenGlWorldRenderer.*`, `OpenGlWorldShaders.h` | OpenGL 리소스, 월드 렌더 패스와 셰이더. WIC 이미지와 캡처, GLFW·COM 수명은 각 사용 경계로 이동합니다. |
| `StageFourMotion.*` | `ClothSimulation.*` | 천의 운동 계산. Windows와 Android의 공통 캐릭터 포즈 준비는 `PlayerVisualMotion.*`에 둡니다. |
| `StageFive.*`, `StageFiveFlow.*`, `StageFiveAudio.*` | `OpenGlUiRenderer.*`, `ScreenFlow.*`·`GameUi.*`, `GameAudio.*` | OpenGL UI 그리기, 화면 전환 및 UI 구성·히트 영역, 오디오 이벤트와 믹싱. UI 검증 코드는 실제 UI 구현에서 분리합니다. |
| `StageTenDraw.h`, `StageTenLayout.h`, `StageTenTouch.h` | `UiDrawData.h`, `ScreenLayout.h`, `TouchControls.h` | UI 스프라이트·도형 데이터, 해상도·안전 영역·앵커 배치, 멀티터치 입력 추적. |
| Android `Main.cpp`, `MobilePresentation.*` | `AndroidGameClient.cpp`, `TouchGameUi.*` | SDL 진입점과 Android 복귀 처리, 터치·뒤로 가기의 UI 명령 변환. JNI와 표시·열 이벤트 전달은 `AndroidPlatformBridge.*`로 이동합니다. |
| Android `ProbeRenderer.*`, `ProbeAssets.*` | `SdlGpuWorldRenderer.*`, `AndroidContentSource.*` | SDL GPU 렌더 패스와 리소스, Android 패키지 콘텐츠 열기. `LoadProbeScene`은 진단 실행 경로에서 사용되는지 확인한 뒤 필요한 경우 별도 진단 코드로 둡니다. |
| `StageOneSample.*`, `StageThreeVerify.*`, `StageNineReplay*` | `UnitySamplePreview.*`, `WorldScenarioChecks.*`, `WorldReplay.*`·`WorldReplayMain.cpp` | 원본 씬 샘플, 월드 시나리오 검증, 재생 및 CSV 생성. CLI 옵션과 출력 형식은 보존합니다. |
| `StageOneRuntimeTest.cpp`, `StageTwoRulesTest.cpp`, `StageThreeRulesTest.cpp`, `StageFourMotionTest.cpp` | `RuntimeSessionTest.cpp`, `MatchRulesTest.cpp`, `MapEnvironmentRulesTest.cpp`, `ClothSimulationTest.cpp` | 제품 코드에 맞춰 검증 책임을 표시합니다. 기존 레이아웃·화질·운동 검증은 각 소유 코드와 연결합니다. CTest 호출 이름은 도구 호환을 확인한 뒤 바꿉니다. |

`FrameClock`, `RuntimeSession`, `UserFiles`, `GameRandom`, `UnitySpace`, `GlfwPlayPlatform`, `FrameProfiler`, `ProfileScope`, `AndroidProfiler`, `GraphicsOptions`는 현재 명칭을 사용합니다. Windows `src/main.cpp`도 그대로 사용합니다.

Unity 내보내기 도구는 공용 런타임과 빌드 검증이 끝난 뒤 변경합니다. `StageOneExporter.cs`와 부분 클래스 파일(Assets, Sample, StageTwo~Five)은 `JellyContentExporter.cs`, `AssetCatalogExporter.cs`, `SampleSceneExporter.cs`, `GameplaySceneExporter.cs`, `WorldMapExporter.cs`, `WorldVisualExporter.cs`, `PresentationExporter.cs` 순으로 책임에 맞춥니다. 기존 `-executeMethod StageOneExporter.*` 호출은 호환 진입점으로 유지하고, 내보낸 JSON·메시·GUID 연결이 같은지 검증합니다. [Unity 내보내기 코드](../../../tools/unity-export)

## 4. 공용 리팩토링 실행 순서

- [ ] **기준 저장.** 현재 작업 트리와 콘텐츠 버전, SDK·컴파일 플래그·물리 백엔드를 방금 생성한 기준 산출물에 기록합니다. Windows Release PhysX·Jolt 각각의 CTest, `--stage5-verify`, 성공·실패·재시작 재생 결과를 저장합니다. Android Jolt는 S22의 타이틀부터 결과까지, 프롤로그, 조작, 화면 비율, 옵션 중앙 정렬, 그래픽 옵션 저장·복귀와 열·프레임 계측 조건을 저장합니다. 공용 재생의 이벤트·저울 판정·결과는 정확히 비교하고 좌표·속도의 허용 오차는 각 기준에 기록합니다. [9단계 재생 검증](../../9단계_검증_기록.md)
- [ ] **역할 이름과 빌드 타깃 정리.** 공용 순수 모듈, Windows 렌더·진단, Android 플랫폼 순으로 이동합니다. PhysX·Jolt 선택에 따라 월드 타깃의 구현만 바꾸고, Jolt의 `JELLYGAME_PORTABLE_MAP_RANDOM` 적용 범위를 유지합니다. 두 플랫폼에서 Release/최적화 구성을 빌드하고 이전 CLI, Android 앱 ID 및 JNI·`libmain.so` 연결, 저장된 볼륨·화질·프레임 설정이 유지되는지 확인합니다.
- [ ] **공용 실행 흐름 연결.** 양쪽 루프에서 시작·도움말·재시작·성공·실패 명령부터 `GameClientSession`으로 옮기고, 점수·결과·오디오 이벤트의 생성과 소비를 연결합니다. 도움말의 타이머 처리, Windows의 재시작 첫 틱, Android 뒤로 가기와 잠금·복귀, 입력 해제와 오디오 복귀를 실제 경로에서 비교합니다. 16:9와 19.5:9·20:9, 안전 영역이 있는 가로 화면에서 UI 표시 영역과 터치 영역이 일치하는지 확인합니다.
- [ ] **월드 정의와 환경 규칙 통합.** 양쪽 로더가 쓰는 값과 적용 순서를 먼저 비교하고 공용 정의를 읽도록 변경합니다. 소환·우유·액체·젤리 접촉은 한 종류씩 공용 규칙에 연결합니다. 물리 핸들과 콜백은 각 엔진이 관리합니다. 재시작마다 시드·동적 상태·접촉·타이머를 초기화하고, 백엔드별 기준 및 Windows Jolt와 Android Jolt의 동일 입력을 대조합니다.
- [ ] **공용 렌더 데이터 준비.** 플레이어 포즈와 천 변형, 월드 배치 순서로 CPU 계산을 옮깁니다. 실제 화면은 백엔드별 동일 카메라·시간·UI 상태로 캡처해 비교합니다. Android 화면 비율과 투명 액체·그림자·미니맵을 확인합니다. 렌더 자원은 생성·사용·해제 스레드와 플랫폼 수명에 맞춰 관리합니다.

각 작업은 이름 이동과 동작 변경을 별도 변경으로 검증합니다. Windows는 기본 PhysX와 선택 Jolt를 각각 빌드합니다. Android는 ARM64 최적화 APK에서 첫 진입·재진입·앱 복귀를 확인하고, 비교에 영향을 준 변경을 해당 작업에서 찾을 수 있도록 빌드·백엔드·입력 조건을 함께 기록합니다.

## 5. Android 최적화 실행 순서

### 계측에서 확인된 출발점

| S22 기존 결과 | 계획에 반영할 내용 |
| --- | --- |
| 네이티브 시작부터 타이틀까지 2.87초, 첫 플레이 진입 0.69초, 재시작 0.73초. 각각 3회 중앙값입니다. | 초기 렌더러 약 1.84초부터 개선합니다. 여기서 텍스처 읽기·디코딩 약 0.74초, 파이프라인 생성 약 0.64초가 관측됐습니다. 재시작 시 월드 생성의 주요 하위 구간은 내비메시 약 0.28초와 충돌 메시 가공 약 0.18초였습니다. |
| 내부 해상도 80% 플레이에서 CPU 렌더 평균 11.53ms, 게임 갱신 평균 0.91ms였습니다. | 렌더링을 우선 측정합니다. 렌더 제출 구간에는 드라이버와 대기 시간이 포함될 수 있으므로 GPU 패스 시간은 별도로 확인합니다. |
| 저화질의 약 4초 계측에서 60 FPS 설정은 평균 59.54 FPS·P95 16.86ms, 120 FPS 설정은 평균 117.61 FPS·P95 8.50ms였습니다. | S22의 프레임 제한이 단시간 동작했다는 기준으로 씁니다. 저사양 실기기 장시간 합격 판정은 6절 시험에서 합니다. |

로컬 계측 원본은 `build/android-fullscreen/detailed-s22/`의 `loading-summary.csv`, `loading-details-summary.csv`, `s22-active-frames.csv`와 `build/android-fullscreen/graphics-options-s22/`의 `fps-60.csv`, `fps-120.csv`입니다.

### 구현 항목

- [ ] **실제 표시와 열 상태 계측 추가.** 최적화 APK에서 CPU 갱신·렌더 준비·제출·대기, GPU 패스 및 실제 게임 서피스의 표시 간격을 측정합니다. 각 프레임에 적용된 해상도, 프레임 제한과 변경 원인, 첫 타이틀·첫 게임·재시작 시점을 기록합니다. 상세 계측은 병목 확인에 사용하고 성능·발열 합격 판정은 상세 계측 부하를 끈 최적화 빌드로 합니다. [Android 표시 프레임 계측](https://developer.android.com/games/optimize/vitals/slow-session) · [Android CPU/GPU 프레임 분석](https://developer.android.com/android-performance-analyzer/analyze/frame-times)
- [ ] **60 FPS에서 GPU 비용 절감.** 같은 장면에서 100·80·60% 메인 3D 배율을 먼저 비교합니다. 그다음 현재 배율과 별개로 매 프레임 수행되는 미니맵과 그림자를 조정합니다. 미니맵 텍스처 재사용과 갱신 간격 조정은 방향 표시의 반응성을 확인하고, 그림자는 해상도부터 비교합니다. 화면과 UI는 서피스 해상도로 유지합니다. 이후 계측에서 비용이 큰 항목에 한해 씬 순회·동적 업로드, 투명·후처리 패스 순으로 검토합니다. 각 변경에서 실제 표시 간격·열 상태·화면을 전후 비교합니다. [Android 렌더 패스](../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L648)
- [ ] **발열·부하에 따라 적용 프레임 조정.** 60 FPS를 기본으로 하고 지원 기기의 120 FPS 사용자 선택을 보존합니다. GPU가 병목이면 우선 화질을 낮춰 60 FPS를 유지할 수 있는지 확인합니다. 최저 화질에서도 긴 프레임이 계속되거나 열 상태가 악화되면 30 FPS를 적용합니다. CPU 병목은 화질 변경 효과부터 확인해 프레임 단계를 판단합니다. 상태가 충분히 안정된 뒤 한 단계씩 복구하고 전환 전후를 로그로 남깁니다. 저장된 사용자 선택과 적용값을 따로 유지하며, 대기 루프와 화면 주사율 요청이 같은 적용값을 받게 합니다. 전환·복구 구간은 저사양 실기기 재생에서 정합니다. Android 열 상태를 사용하고 지원 기기에서는 열 여유도도 참고합니다. 미지원 값은 제외하며, 열 여유도 샘플 간격은 10초 이상으로 둡니다. [Android Thermal API](https://developer.android.com/games/optimize/adpf/thermal) · [Android Frame Pacing](https://developer.android.com/games/sdk/frame-pacing)
- [ ] **30 FPS에서 같은 조작·게임 판정 보장.** 현재 고정 물리 스텝과 함께 이동·점프, NPC·환경 일부, 세션 타이머·카메라에 루프 델타를 쓰는 경로가 있습니다. 60과 30에서 같은 시간의 입력으로 이동·점프, 흡수·성장, 점수·저울, 시간 경계와 결과를 먼저 비교합니다. 차이가 발생한 게임 갱신은 입력 시간과 시뮬레이션의 기준으로 옮기고, 화면 표시·전환 타이밍은 화면 갱신에서 처리합니다. 기존 20ms 물리 스텝과 일시정지 중 UI 시간 기준을 보존합니다. [Game 갱신](../../../src/GameSimulation.cpp#L96) · [FrameClock](../../../src/FrameClock.h) · [RuntimeSession](../../../src/RuntimeSession.cpp#L97)
- [ ] **첫 표시와 재시작 로딩 단축.** 타이틀에 필요한 UI·파이프라인부터 준비하고 월드용 텍스처·파이프라인 생성은 플레이 진입 경로와 나눕니다. 가능한 CPU 읽기·디코딩을 앞당기되 GPU 생성·업로드는 렌더러 자원 수명에 맞춥니다. 월드 구조 정리 후 불변 충돌 메시와 내비메시의 재사용을 검증합니다. 캐시는 콘텐츠 버전·맵·변환/스케일·백엔드에 연결하고 재시작마다 동적 액터·접촉·난수·타이머를 새로 설정합니다. 첫 타이틀, 첫 게임, 세션 중 복귀, 연속 재시작과 메모리 최고치를 함께 기록합니다. [Android 초기화](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L213) · [렌더러 초기화](../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L533) · [Jolt 월드](../../../src/JoltWorld.cpp)

계측은 구조 변경 전부터 병행할 수 있습니다. 미니맵·그림자 변경은 Android 렌더 데이터 경계가 안정된 뒤 적용하고, 충돌·내비메시 재사용은 월드 데이터와 매 판 상태가 분리된 뒤 적용합니다.

## 6. 저사양 Android 실기기 시험과 합격 기준

현재 판정은 [장시간 시험과 판정](../../모바일_비교_계측_계획.md#장시간-시험과-판정)을 따릅니다. 아래는 12월 6일 제안 기준입니다.

대상은 현재 APK의 지원 조건인 API 29 이상·Vulkan 1.1을 충족하는 저사양 ARM64 기기와 비교용 S22입니다. 저사양 대표 기기 모델은 아직 정해지지 않았습니다. 모델·SoC·RAM·OS·GPU 드라이버·주사율을 결과에 적습니다. [Android 빌드 구성](../../../android/stage7/app/build.gradle) · [Vulkan 요구 사항](../../../android/stage7/app/src/main/AndroidManifest.xml)

- 같은 입력·시드로 평상시와 젤리·소환·액체 효과가 많은 구간을 반복합니다. 일반 플레이는 **20~30분 연속 3회**를 제안합니다. 타이틀·결과·재시작 전환 시점을 기록하고 정상 플레이 지표와 로딩 지표를 각각 산출합니다. 테스트 간 주변 온도·밝기·충전 상태·케이스·시작 열 상태를 맞춥니다. 콜드 로딩은 3회 시간을 보고하고, 반복 재시작은 메모리와 물리 객체 수가 누적되는지 봅니다.
- FPS는 대상 주사율 모드의 실제 표시와 최근 10초씩의 FPS, 표시 간격의 P95·P99, 연속 지연 프레임을 기록합니다. `SurfaceFlinger` 통계에서 실제 게임 서피스를 식별하고, 구간별 분석은 해당 기기에서 유효한 서피스 표시 타임스탬프나 트레이스를 사용합니다. 앱 프레임 루프의 시간과 실제 표시 간격을 함께 보고합니다. [Android SurfaceFlinger 계측](https://developer.android.com/games/optimize/vitals/slow-session)

| 기준 | 제안 판정 |
| --- | --- |
| 60 FPS 목표 | 열이 안정된 정상 플레이 구간에서 실제 표시율이 약 60 FPS를 유지하고 프레임 작업 P95가 16.67ms 이내인지 확인합니다. 59.94Hz 같은 차이는 대상 표시 모드의 실제 주기를 기준으로 판정합니다. |
| 30 FPS 최소 | 전환 구간을 따로 기록하고 30 FPS 적용 중 정상 플레이의 각 10초 구간에서 실제 표시율이 약 30 FPS를 유지해야 합니다. 프레임 작업 P95 33.33ms 이내와 함께 반복되는 끊김 구간을 확인합니다. 해당 기기에서 미달하면 30 FPS 조건은 미달로 기록합니다. |
| 발열 | 열이 오른 뒤에도 프레임 기준을 충족하고 Android의 `SEVERE` 이상 상태가 지속되지 않는 것을 제안 기준으로 삼습니다. 지원 시 열 여유도 또는 온도 추이를 함께 남기고, 같은 조건에서 기존 빌드와 비교합니다. |
| 게임과 조작 | 화질·프레임 전환 중 전체 화면과 터치 조작·점프 반응을 재생합니다. 성공·실패, 성장 및 점수·저울, 시간 경계, 옵션 저장과 실제 복귀, 오디오 재개를 비교합니다. |
| 로딩과 메모리 | 타이틀과 첫 게임, 재시작 가운데 어떤 구간이 줄었는지 각각 보고합니다. 지연 로딩으로 첫 플레이 정지 시간이 늘어나는지 확인하고, 반복 재시작에서 메모리 최고치와 물리 객체 수가 계속 증가하지 않는지 확인합니다. |

결과는 기기별로 **60 FPS 목표 충족**, **30 FPS 최소 충족**, **최소 기준 미달**을 기록합니다. Windows는 PhysX·Jolt의 빌드·검증과 화면/입력 회귀 결과를 따로 남깁니다.
