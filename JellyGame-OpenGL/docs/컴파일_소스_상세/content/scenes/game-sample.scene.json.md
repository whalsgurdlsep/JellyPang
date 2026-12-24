# `content/scenes/game-sample.scene.json`

플레이어·쿠키 바닥·메인 카메라의 초기 씬 표본 데이터입니다. [현재 소스](../../../../content/scenes/game-sample.scene.json)

- `sceneGuid`와 개체 `GlobalObjectId`가 원본 Game 씬과 표본 안의 플레이어·바닥·메인 카메라를 연결합니다. 상단의 `coordinateSystem`은 Unity이며, 노드 변환은 Unity 로컬 값입니다.
- `camera`는 직교 여부·크기, 시야각, 클리핑 평면, 컬링 마스크, 뷰포트와 배경을 기록합니다. 표본의 직교 크기는 9이고 컬링 마스크는 503입니다.
- `nodes`의 부모·태그·활성 상태와 렌더러의 메시·재질·본 참조를 통해 스킨 캐릭터와 주변 최소 지형을 재구성할 수 있습니다. 에셋 ID의 실제 참조 목록은 대응 자산 표본에 있습니다.
- 이 자료는 원본 씬과 참조 검증에 쓰는 저장소 표본입니다. Windows 샘플 실행기는 새로 내보낸 `sample.json`, 실제 Windows·Android 게임은 `play.json`과 `presentation.json`을 읽습니다. [대응 자산](../assets/game-sample.assets.json.md) · [검증 코드](../../tools/unity-export/verify-game-sample.py.md)
