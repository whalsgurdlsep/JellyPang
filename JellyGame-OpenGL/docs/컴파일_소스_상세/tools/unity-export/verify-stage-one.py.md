# `tools/unity-export/verify-stage-one.py`

1단계 에셋·씬·시간 추출 무결성 검사입니다. [현재 소스](../../../../tools/unity-export/verify-stage-one.py)

| 경로 | 검사 |
| --- | --- |
| `verify(root)` | 에셋 ID 중복, 복사본·변환·메타데이터 파일 존재와 원본 SHA-256, 알려진 미해결 애니메이터 참조만 허용하는 목록을 확인합니다. |
| Main·Game 씬 | 캔버스·오디오·비활성 노드, Game의 물리·스킨·Cloth·TMP·탐색과 프리팹 오버라이드가 있는지 검사합니다. 부모·원본·직렬화 참조는 씬 ID 또는 등록된 자산 ID에 연결돼야 합니다. |
| 실행 표본 | 플레이어·바닥 메시, 글리프 순서·전진량·아틀라스, 원본 AudioMixer의 Master·BGM·SFX 연결, 애니메이션 곡선·이벤트를 확인합니다. |
| `verify_repeat(root, repeated)` | 두 번째 내보내기 폴더에 있는 파일 각각을 첫 폴더와 SHA-256으로 대조합니다. 두 번째 폴더가 빈 경우 실패합니다. |
| `verify_trace(root, trace)` | Unity PlayerLoop 순서와 0.02초 고정 간격을 확인하고, OpenGL 정상 프레임의 두 물리 단계 및 정지 프레임의 게임·UI 시간 분리를 검사합니다. |

CLI는 내보내기 폴더와 선택적 `--repeat`, `--trace`를 사용합니다. 해시를 계산할 때 파일을 블록 단위로 읽고 검사 실패 시 비정상 종료합니다. [표본 검사](../../../../tools/unity-export/verify-stage-one.py#L29) · [선택 검사](../../../../tools/unity-export/verify-stage-one.py#L102)
