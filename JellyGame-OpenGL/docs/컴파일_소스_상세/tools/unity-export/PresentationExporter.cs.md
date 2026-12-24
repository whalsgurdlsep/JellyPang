# `tools/unity-export/PresentationExporter.cs`

Unity UI 레이어·입력 영역·원본 오디오 묶음 생성입니다. [현재 소스](../../../../tools/unity-export/PresentationExporter.cs)

## 씬과 레이어 수집

`ExportPresentationBatch()`는 `-jelly-stage5-root`의 4단계 콘텐츠 폴더를 이용합니다. `ExportPresentation()`이 Main과 Game을 순서대로 열고 타이틀·로딩·메뉴·프롤로그·HUD·도움말·설정·결과와 공유 효과의 레이어를 기록합니다. UI 원본과 타이밍, 버튼 바운드, 효과 풀·스케일·알파 자료가 `presentation.json`에, 참조 자산은 `presentation-assets.json`에 들어갑니다. [진입과 수집](../../../../tools/unity-export/PresentationExporter.cs#L24)

## 캡처·합성과 오디오

- `ExportUiScene()`은 1280×720 임시 RenderTexture와 별도 카메라로 루트 Canvas를 고립시킵니다. 끝나면 임시 렌더 타깃·카메라를 해제합니다. 실행 시 씬이 단일 모드로 바뀌므로 프로젝트 복사본에서 사용합니다.
- `CaptureUi()`는 해당 화면의 자식만 보이게 하고 버튼 사각형을 뷰포트 좌표로 변환합니다. 흑백 배경으로 각각 렌더해 알파를 계산하고, 유효 픽셀 바운드를 잘라 PNG를 생성하며 투영 영역과 원본 참조를 기록합니다.
- `AddUiClip()`은 Unity 오디오 클립을 식별해 원본 파일과 ID, 재생 이득·피치·반복 설정을 보존합니다. `CaptureUiEffect()`는 젤리 흡수·성장·우유 UI 효과를 런타임에서 재생할 수 있도록 원본 곡선과 풀 정보를 수집합니다.
- `GameUi`와 `GameAudio`가 공용 데이터를 해석하고 Windows·Android가 각 플랫폼에서 합성하고 출력합니다. [출력 구조](../../../../tools/unity-export/PresentationExporter.cs#L251) · [RGBA 캡처](../../../../tools/unity-export/PresentationExporter.cs#L351)
