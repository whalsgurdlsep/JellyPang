# `tools/unity-export/verify-play-skinning.py`

스킨 포즈의 좌표·장면 배율 회귀 검사입니다. [현재 소스](../../../../tools/unity-export/verify-play-skinning.py)

1. `export_root/play.json`에서 실제 드로를 읽고 `map-assets.json`을 원본 메시 ID로 색인합니다.
2. `mesh_size()`가 `<4sI` 헤더에서 `JGM1`과 양수 정점 수를 확인한 뒤, 첫 위치 배열을 `<3f`로 읽어 각 축의 최대값과 최소값 차를 계산합니다. 나머지 바이너리 채널은 이 테스트에서 읽지 않습니다.
3. `Sphere001` 다섯 개·`Cylinder001` 네 개의 포즈와 원본 메시를 짝지어 축 크기 벡터의 유클리드 길이 비를 비교합니다. 허용 범위는 0.85~1.15입니다. 범위를 벗어나면 오브젝트 이름과 ID를 보고합니다.

검증은 이 장면 표본의 스킨 결과에 장면 배율이 다시 적용되는 오류를 겨냥합니다. 파일 전체의 포맷·장면 모든 스킨 메시까지 확인하는 일반 파서는 별도입니다. [크기 대조](../../../../tools/unity-export/verify-play-skinning.py#L12)
