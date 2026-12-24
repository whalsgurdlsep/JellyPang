# `tools/unity-export/WorldMapExporter.cs`

전체 맵 탐색·상호작용·젤리 자세 수집입니다. [현재 소스](../../../../tools/unity-export/WorldMapExporter.cs)

1. `ExportMapBatch()`는 `-jelly-stage3-root`를 받고 `ExportPlay(true)`로 이어집니다. `CaptureWholeMap()`은 NavMesh 삼각화, 에이전트 치수·경사·영역 비용, 활성 링크와 장애물, 바닥 대조 표본을 읽습니다.
2. 우유는 충돌체와 재등장 시간·표시 숨김 대상, 초콜릿은 수면·부력·점성·흐름 및 트리거를 저장합니다. 푸딩은 트리거와 연결 렌더러·흔들림 자세를 묶습니다.
3. 소환기마다 위치·회전축·렌더러 ID, 소리 길이와 피치, 주기·회전 곡선·가중치 선택을 보존합니다. 동일 프리팹은 한 템플릿으로 재사용하며, 임시 프리팹 인스턴스로 초기 데이터를 얻고 정리합니다. [맵 수집](../../../../tools/unity-export/WorldMapExporter.cs#L26)
4. `CaptureAgent()`는 순찰·배회에 필요한 속도·우선순위·지점·자세 정보를 조립합니다. `CapturePatrolSegment()`는 Unity NavMesh에서 시작·끝을 샘플링한 뒤 경로 상태와 코너를 기록합니다. 런타임은 이 데이터를 Detour 도달 여부와 대조할 수 있습니다.
5. `CaptureMotion()`은 클립·메시·샘플 주파수를 키로 자세를 재사용합니다. 복제한 애니메이터에서 Cloth를 제거하고 종료 시점을 포함해 클립을 샘플링하며, 포즈 메시 배열을 `PoseRecord`에 연결한 뒤 복제본을 정리합니다. [경로와 모션](../../../../tools/unity-export/WorldMapExporter.cs#L213)
