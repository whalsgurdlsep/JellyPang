# ContentSource.h — 공용 콘텐츠 자료형과 읽기 API

[현재 소스](../../../src/ContentSource.h)

## 자료형

- `StageAsset::Json`은 `nlohmann::json`의 별칭입니다. 매니페스트를 씬·물리·표시 코드의 해석 전에 전달하는 형식입니다. [별칭과 정점 선언](../../../src/ContentSource.h#L14)
- `Vertex`는 위치, UV, 법선, 접선을 저장합니다. 법선 기본값은 +Y이고, 접선 기본값은 방향 +X와 부호 +1입니다. `Geometry`는 CPU 측 정점, 색인, 서브메시의 벡터를 값으로 소유합니다. `Submesh::first`와 `count`는 색인 배열에서의 시작과 길이입니다. [자료형 선언](../../../src/ContentSource.h#L17)

## 진입점

`Vec2()`·`Vec3()`·`Color()`·`Rotation()`은 JSON 객체를 GLM 값으로 읽습니다. `ModelMatrix()`를 사용하면 Unity 행렬을 엔진 좌표로 바꾼 값을 받습니다. 자유 함수는 경로로 직접 읽는 표본·검증 흐름에서 쓰이고, `ContentSource`는 플랫폼에서 읽기 원천을 바꿀 수 있는 API입니다. `Open()`의 반환값은 호출자가 소유하는 `unique_ptr<istream>`입니다. [공개 함수](../../../src/ContentSource.h#L34) · [로더 구현](ContentSource.cpp.md)

## 호출자 계약

`ContentSource(root)`는 콘텐츠 상대 경로를 루트에 결합하고, `ContentSource(Opener)`는 전달된 콜백으로 엽니다. 콜백이 외부 저장소를 참조하는 경우 저장소 수명을 스트림 생성과 읽기 사용 범위까지 보장해야 합니다. 어댑터가 재사용하는 메시와 JSON 모두 같은 상대 경로를 전달합니다. [생성자와 소유 상태](../../../src/ContentSource.h#L42)
