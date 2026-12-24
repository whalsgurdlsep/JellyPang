# `tools/unity-export/WorldVisualExporter.cs`

Unity 렌더 구성과 비교 화면 내보내기입니다. [현재 소스](../../../../tools/unity-export/WorldVisualExporter.cs)

## 진입점과 씬 값

`ExportVisualBatch()`는 `-jelly-stage4-root`를 받고 내장 텍스처의 디코딩을 켜 전체 맵·비주얼을 내보냅니다. `-jelly-stage4-reference`가 있으면 비교용 Unity 화면도 만듭니다. `CaptureVisuals()`가 렌더링용 레코드와 시나리오를 조립합니다. [비주얼 조립](../../../../tools/unity-export/WorldVisualExporter.cs#L15)

| 영역 | 추출하는 원본 정보 |
| --- | --- |
| 카메라·조명 | 카메라 투영·마스크, 하늘·환경광과 구면조화 계수, 주광원 및 URP 그림자 거리·분할 옵션을 저장합니다. |
| 효과 | 포스트 프로세싱 볼륨과 렌즈·Bloom·톤 매핑·비네트 정보를 읽고 비교용 물 표면을 별도로 구성합니다. |
| 캐릭터 | Animator 상태 사이의 전환과 Idle·Walk·Jump 포즈, Cloth 제약 길이·정점 대응 및 매개변수를 내보냅니다. 포즈 샘플은 30Hz를 사용합니다. |
| 미니맵 | 두 번째 카메라의 따라가기·마스크·투영, 출력 텍스처와 UI 화살표 입력을 보존합니다. |
| 기준 화면 | 고정 캐릭터 자세와 카메라 조건을 만드는 `MakeComparisonCases()`와 Unity RenderTexture 캡처가 활용됩니다. 임시 물 오브젝트·메시·재질은 사용 뒤 해제합니다. |

화면 비교에 쓰는 저장 정보와 각 OpenGL·Vulkan 렌더러의 구현은 별도입니다. Unity에서 캡처하지 않은 표본의 픽셀 일치 여부는 이 파일만으로 결정되지 않습니다. [Cloth](../../../../tools/unity-export/WorldVisualExporter.cs#L317) · [Unity 캡처](../../../../tools/unity-export/WorldVisualExporter.cs#L437)
