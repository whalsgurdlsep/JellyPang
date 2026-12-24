# `content/assets/game-sample.assets.json`

초기 Game 씬 표본의 에셋 참조 데이터입니다. [현재 소스](../../../../content/assets/game-sample.assets.json)

- `schemaVersion=1`과 `sceneGuid`가 대응하는 씬 표본과 일치해야 합니다. 항목 키는 `guid:localFileId`입니다. 같은 FBX의 여러 하위 메시도 이 키로 구분합니다.
- 각 항목에 이름·유형·Unity 원본 상대 경로와 선택적 SHA-256을 저장합니다. 재질의 `shaderId`와 텍스처 바인딩은 다른 항목을 가리킵니다. 바인딩에는 셰이더 속성명, 참조 ID, UV 배율과 오프셋이 있습니다.
- Unity 프로젝트에서 실제로 읽을 수 있는 `Assets/` 원본은 파일 해시와 `.meta` GUID를 비교합니다. 카탈로그에 참조만 담긴 내장·패키지 항목은 경로가 제공되는 방식에 따라 해시가 비어 있을 수 있습니다.
- `GameSampleExporter`가 생성하고 Python 표본 검증기가 읽습니다. 실제 게임 배포 매니페스트는 이 파일과 이름·스키마가 다릅니다. [생성 코드](../../tools/unity-export/GameSampleExporter.cs.md) · [검증 코드](../../tools/unity-export/verify-game-sample.py.md)
