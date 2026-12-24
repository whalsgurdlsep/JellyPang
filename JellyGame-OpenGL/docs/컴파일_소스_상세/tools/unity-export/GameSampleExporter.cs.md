# `tools/unity-export/GameSampleExporter.cs`

플레이어·쿠키 바닥·카메라의 초기 씬 표본입니다. [현재 소스](../../../../tools/unity-export/GameSampleExporter.cs)

- 메뉴 `Tools/JellyGame/Export Game Sample`와 `ExportBatch()`의 `-jelly-export-root`를 지원합니다. `Game.unity`를 필요할 때 추가로 열고 저장되지 않은 변경을 거부합니다.
- 활성 `MainCamera`의 추적 대상에서 플레이어를 식별합니다. `FindFloor()`가 시작 위치 아래의 쿠키 충돌체를 레이캐스트로 선택합니다. 플레이어 자식과 필요한 부모, 카메라, 바닥, 스킨 본의 부모를 모아 표본 노드 집합을 만듭니다.
- `CaptureNode()`는 Unity의 로컬 좌표·활성 상태·프리팹·렌더러 참조를 남깁니다. `AssetCatalog.Register()`는 원본 GUID와 하위 ID로 메시·재질·셰이더·텍스처 참조를 연결하고, 디스크의 원본이 있으면 SHA-256을 기록합니다.
- `scenes/game-sample.scene.json`과 `assets/game-sample.assets.json`을 생성합니다. 이 두 표본은 원본 씬·에셋 연결을 검증하는 도구의 입력이며, 실행기용 `sample.json`은 다른 부분 클래스가 생성합니다. [표본 생성](../../../../tools/unity-export/GameSampleExporter.cs#L41) · [표본 검증](verify-game-sample.py.md)
