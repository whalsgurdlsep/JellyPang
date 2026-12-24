# ContentSource.cpp — JSON과 JGM1 메시 읽기

[현재 소스](../../../src/ContentSource.cpp)

## 역할과 입출력

Windows 디렉터리와 Android 번들에서 같은 JSON·메시 형식을 읽습니다. 자유 함수 `ReadJson()`과 `LoadGeometry()`는 직접 파일을 열고, `ContentSource`의 메서드는 루트 디렉터리 또는 외부 `Opener`가 제공하는 스트림을 이용합니다. 입력 스트림을 읽는 동안만 열어 두며 결과로 JSON 또는 CPU 측 `Geometry`를 반환합니다. [파일·스트림 연결](../../../src/ContentSource.cpp#L135)

## 파싱 순서

| 경로 | 처리 |
| --- | --- |
| 구조화 값 | `Vec2()`·`Vec3()`는 x·y·z, `Color()`는 r·g·b·a를 읽습니다. `Rotation()`은 GLM 생성 순서인 w·xyz로 조립합니다. `ModelMatrix()`는 JSON 배열의 네 열을 읽고 Unity 좌표 반사를 적용합니다. [값 변환](../../../src/ContentSource.cpp#L13) |
| JGM1 헤더와 정점 | 매직과 배열 상한을 검사합니다. 위치·법선의 z축을 반사하고 접선의 방향과 w 부호를 변환합니다. UV0의 xy를 사용하고 다른 UV 채널과 정점 색은 형식에 맞춰 건너뜁니다. [정점 파서](../../../src/ContentSource.cpp#L69) |
| 서브메시와 색인 | 삼각형 토폴로지와 3의 배수인 색인 개수, 정점 버퍼 범위를 검사합니다. 반사 좌표의 면 방향을 복구하기 위해 삼각형의 두 번째·세 번째 색인을 바꿉니다. 서브메시별 시작 위치와 개수를 한 색인 벡터에 기록합니다. [색인 파서](../../../src/ContentSource.cpp#L111) |

## 오류와 수명

`Open()`은 빈 경로나 루트가 있는 경로, 부모 디렉터리 성분 `..`가 들어간 경로를 거부합니다. JSON 파싱 오류에는 경로를, 메시 파싱 오류에는 경로와 에셋 ID를 붙입니다. 메시 파서는 `seekg()`를 사용하므로 사용자 정의 `Opener`는 탐색 가능한 입력 스트림을 제공해야 합니다. [경로 계약](../../../src/ContentSource.cpp#L153) · [메시 오류 처리](../../../src/ContentSource.cpp#L128)
