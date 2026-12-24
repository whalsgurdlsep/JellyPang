# `tools/unity-export/GameplaySceneExporter.cs`

2~4단계 플레이 매니페스트 `play.json` 조립입니다. [현재 소스](../../../../tools/unity-export/GameplaySceneExporter.cs)

## 단계별 실행

`ExportPlayBatch()`는 `-jelly-stage2-root`를 받아 `ExportPlay(false)`를 호출합니다. 3단계와 4단계 진입점도 같은 조립 함수에 각각 전체 맵과 비주얼 옵션을 전달합니다. 카메라 마스크·렌더러와 충돌체의 활성 상태·플레이어와 젤리의 소속을 확인합니다. 2단계는 지정된 월드 바운드와 교차하는 배치만 고릅니다. 전체 맵에는 환경 요소와 스킨 렌더러, 전체 지형이 들어가며 4단계에서 미니맵 카메라 레이어와 비주얼 데이터도 포함됩니다. [실행 옵션과 선택](../../../../tools/unity-export/GameplaySceneExporter.cs#L16)

## 데이터 조립과 소비처

- `PlayCollider`는 충돌 유형, `localToWorld`, 크기·바운드와 강체 그룹을 포함합니다. 저울에 속하는 충돌체는 별도 플래그로 구분하며, 플레이어 캡슐과 플레이어 메시 트리거는 장면 충돌체 목록과 따로 기록합니다.
- `PlayJelly`는 종류·렌더 데이터·흡수·물리 속성과 선택적 AI 상태를 갖습니다. `PlayMeshFile()`은 변환 메시가 장면 오브젝트 ID와 연결되도록 이름을 부여합니다.
- `PlayRecord`는 이동·점프·성장·색·점수·시간과 카메라 값을 조립합니다. 실패 클립의 자세를 샘플링하고 완료 콜백 시각을 읽으며, 게임 글리프와 아틀라스 데이터도 기록합니다.
- 전체 맵이면 `map-assets.json`을 함께 씁니다. Unity가 미사용 `visual`을 빈 필드의 객체로 직렬화할 수 있으므로 Windows는 비주얼 레코드의 버전 필드도 확인합니다. [기록 저장](../../../../tools/unity-export/GameplaySceneExporter.cs#L149) · [실패 자세](../../../../tools/unity-export/GameplaySceneExporter.cs#L237) · [Windows 읽기](../../src/WindowsGameClient.cpp.md)
