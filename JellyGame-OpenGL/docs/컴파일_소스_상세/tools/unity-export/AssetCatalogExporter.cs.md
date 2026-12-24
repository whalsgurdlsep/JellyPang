# `tools/unity-export/AssetCatalogExporter.cs`

Unity 에셋의 원본 보존과 변환 형식입니다. [현재 소스](../../../../tools/unity-export/AssetCatalogExporter.cs)

## 자산별 변환

`CaptureAsset()`는 ID 기반 파일명을 만들고, 필요한 원본과 `.meta`를 `source/`에 한 번씩 보존합니다. 메시에는 JGM을 지정하고, 스프라이트에는 텍스처 ID·정점·UV·삼각형과 피벗을 기록합니다. 텍스처 메타데이터는 필터·랩·색 공간·알파·밉맵을 보존하며, 옵션이 켜진 경우 경로가 없는 Unity 내장 텍스처는 PNG로 읽어옵니다.

`CaptureClip()`은 플로트 곡선, 객체 참조 키, 애니메이션 이벤트와 인수, 재생 길이·반복 정보를 담습니다. `CaptureMaterial()`은 셰이더 속성별 값과 텍스처 참조를 저장합니다. 애니메이터와 믹서 그룹·스냅샷·TMP 폰트는 필요한 참조 및 직렬화 필드를 JSON으로 남깁니다. [자산 변환 분기](../../../../tools/unity-export/AssetCatalogExporter.cs#L16) · [클립](../../../../tools/unity-export/AssetCatalogExporter.cs#L160)

## JGM1 직렬화 계약

`WriteMesh()`는 리틀 엔디언 매직 뒤에 정점·노멀·탄젠트와 8개 UV 채널, 정점 색, 서브메시 토폴로지 및 인덱스를 씁니다. 이어 열 단위 바인드 행렬, 정점별 바이트 단위 본 영향 개수, 본 ID·가중치, 블렌드셰이프 프레임과 델타를 기록합니다. 배열은 길이 접두사가 있으며, Unity 로컬 값과 런타임 좌표의 변환 경계는 C++ 파서가 담당합니다. [바이너리 기록](../../../../tools/unity-export/AssetCatalogExporter.cs#L245) · [JGM 파서](../../src/ContentSource.cpp.md)
