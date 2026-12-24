# `tools/unity-export/SampleSceneExporter.cs`

1단계 실행용 샘플 메시·카메라·글리프 생성입니다. [현재 소스](../../../../tools/unity-export/SampleSceneExporter.cs)

`CaptureSample()`은 추적 카메라·플레이어와 시작점 아래 바닥의 실제 충돌을 확인합니다. 캡슐 바닥과 충돌 위치의 차이를 `previewOffsetY`로 저장하고 원본 카메라 설정 및 미리보기 위치를 구분합니다. 플레이어의 활성 스킨 렌더러, 밟는 바닥과 주변 쿠키 지형의 드로 목록, 바닥 레이캐스트 자료와 타이머 폰트를 `sample.json`에 기록합니다. [샘플 조립](../../../../tools/unity-export/SampleSceneExporter.cs#L14)

| 함수 | 데이터 형식 또는 리소스 수명 |
| --- | --- |
| `CaptureDraw()` | Unity의 렌더러 ID, 메시·재질 연결, 행렬 열과 렌더러 역할을 런타임 드로 레코드로 수집합니다. |
| `WritePose()` | 임시 메시에 스킨 자세를 구워 JGM으로 씁니다. 포즈와 장면 변환의 배율은 내보내기/재생에서 한 번만 반영하도록 작성됐으며, 검증 도구가 비교 표본 크기를 확인합니다. |
| `CaptureSampleMaterial()` | 샘플용 기본 색과 텍스처·변환을 원본 재질에서 읽습니다. |
| `CaptureGlyphs()`, `WriteAtlas()` | 타이머 문자와 글리프 쿼드·전진량, 폰트·아틀라스 참조를 보존합니다. GPU 임시 자원으로 읽을 수 없는 아틀라스를 복사해 PNG를 생성하고 정리합니다. |

[드로와 포즈](../../../../tools/unity-export/SampleSceneExporter.cs#L89) · [스킨 배율 검사](verify-play-skinning.py.md) · [샘플 실행기](../../src/UnitySamplePreview.cpp.md)
