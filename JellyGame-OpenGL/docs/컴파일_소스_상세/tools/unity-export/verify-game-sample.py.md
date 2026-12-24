# `tools/unity-export/verify-game-sample.py`

초기 Game 씬 표본과 Unity 원본의 참조 대조입니다. [현재 소스](../../../../tools/unity-export/verify-game-sample.py)

`verify(content, unity_project)`가 표본 노드·자산 JSON 두 개와 Unity 복사본의 씬 `.meta`를 읽습니다. 스키마 버전 1과 일치하는 씬 GUID, ID 중복, 서로 다른 플레이어·바닥·카메라 ID를 확인합니다.

- 플레이어의 프리팹 경로·기준 위치·스케일, MainCamera 태그와 직교 크기·클리핑·컬링 마스크, 쿠키 바닥을 고정 기준과 대조합니다.
- 표본의 부모 참조와 계층 활성 상태를 검증합니다. 모든 메시·재질·스킨 본 연결이 표본에 있고 대상 유형에 맞는지도 확인합니다.
- GUID와 하위 ID 문자열 형식, 결합 ID, 셰이더·텍스처 연결을 검사합니다. `Assets/`에서 나온 파일은 Unity 원본을 읽어 SHA-256과 `.meta` GUID를 대조합니다.

CLI는 저장소의 `content`와 Unity 프로젝트 경로를 인수로 받습니다. 검사는 Python `assert`를 사용하므로 최적화 옵션으로 실행하면 검증이 빠질 수 있습니다. [검사 구현](../../../../tools/unity-export/verify-game-sample.py#L9) · [표본 내보내기](GameSampleExporter.cs.md)
