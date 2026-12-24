# `tools/unity-export/JellyContentExporter.cs`

1단계 전체 씬·에셋 내보내기의 진입점입니다. [현재 소스](../../../../tools/unity-export/JellyContentExporter.cs)

## 호출 경로와 소유 데이터

`StageOneExporter.ExportBatch()`는 `-jelly-stage1-root`의 출력 폴더를 읽으며 Editor의 `Tools/JellyGame/Export Stage One` 메뉴에서도 실행할 수 있습니다. 인스턴스가 출력 루트, GUID·하위 ID 카탈로그, 파일 해시, 생성 메시, 프리팹 ID, 복사 목록과 미해결 참조를 보유합니다. 여러 C# 파일의 `partial class StageOneExporter`가 이 상태를 공유합니다.

`Export()`는 `Main`과 `Game`을 각각 조사하고 `Assets/Resources/`까지 순회합니다. 물리·시간·탐색·태그 등의 프로젝트 설정을 복사하고 `engine.json`에 엔진 버전, 시간값, 중력과 기본 PlayerLoop를 기록합니다. `assets.json`에 ID 순으로 정렬된 카탈로그와 미해결 참조를 씁니다. [배치와 실행](../../../../tools/unity-export/JellyContentExporter.cs#L42)

## 씬과 참조 수집

- `CaptureScene()`는 필요할 때 추가 모드로 씬을 열고, 씬의 변경 여부를 검사한 뒤 비활성 오브젝트까지 읽습니다. 의존 파일의 여러 하위 에셋을 개별로 등록합니다. (finally)에서 이전 활성 씬과 이 호출이 연 씬의 수명을 정리합니다.
- `CaptureNode()`, `CaptureComponent()`, `CaptureProperties()`는 계층과 활성·태그·레이어, 프리팹 원본과 오버라이드, 직렬화 필드 및 참조 ID를 기록합니다. `Reference()`는 영구 에셋과 씬 객체의 식별 방식을 구분하고, 자산별 직렬화는 `CaptureAsset()`으로 보냅니다.
- `CaptureNavigation()`은 NavMesh 삼각화와 씬 탐색 소스를 기록합니다. `Game` 처리 중에는 `CaptureSample()`로 별도 렌더 표본도 만듭니다. [씬 수집](../../../../tools/unity-export/JellyContentExporter.cs#L98) · [자산 내부 형식](AssetCatalogExporter.cs.md) · [렌더 표본](SampleSceneExporter.cs.md)
