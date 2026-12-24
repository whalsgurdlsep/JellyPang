# StageOneSample.cpp — 공용 데이터 읽기와 1단계 검증 씬

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`UnitySamplePreview.cpp`](src/UnitySamplePreview.cpp.md) · [`ContentSource.cpp`](src/ContentSource.cpp.md)

[소스](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp) · [StageOneSample.h](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.h) · [StageAsset.h](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageAsset.h) · [목차](../컴파일_소스_상세_분석.md)

`StageAsset` 네임스페이스의 파서와 `--stage1-sample`의 실행 코드를 함께 정의합니다. 5단계에서는 `StageTwoRender`, `StageTwoPhysics`, `StageFourRender` 등이 여기에 정의된 공용 JSON·지오메트리 로더를 호출합니다.

## 데이터 구조

| 정의 | 구성과 의미 |
| --- | --- |
| [`StageAsset::Json`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageAsset.h#L12) | `nlohmann::json` 별칭입니다. 씬과 런타임 매니페스트를 공통 타입으로 읽습니다. |
| [`Vertex`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageAsset.h#L14) | `position`은 3차원 위치, `uv`는 기본 텍스처 좌표, `normal`은 법선, `tangent`는 접선 XYZ와 방향 부호 W입니다. 별도 표본이 없으면 법선과 접선의 헤더 기본값을 유지합니다. |
| [`Submesh`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageAsset.h#L21) | `first`와 `count`는 통합 인덱스 배열에서 한 서브메시가 차지하는 시작 인덱스와 개수입니다. 재질 슬롯별로 그릴 범위에 사용됩니다. |
| [`Geometry`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageAsset.h#L25) | `vertices`, `indices`, `submeshes`를 소유하는 CPU 측 메시입니다. GPU 업로드는 `StageRenderer.h`의 `MeshBuffer`가 맡고 PhysX도 CPU 메시에서 충돌 형상을 구성합니다. |

## 공용 파서

| 함수 | 입력·출력 및 처리 |
| --- | --- |
| [`Vec2()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L30) | JSON의 `x`·`y` 필드를 읽어 `glm::vec2`로 반환합니다. |
| [`Vec3()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L35) | `Vec2()`의 성분에 `z`를 더합니다. 좌표 반전이 필요한 호출부는 별도로 `UnitySpace::ConvertVector()`를 호출합니다. |
| [`Color()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L40) | JSON의 `r`·`g`·`b`·`a`를 실수 벡터로 읽습니다. |
| [`Rotation()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L46) | JSON의 `w`와 XYZ로 GLM 쿼터니언을 만듭니다. 원본 좌표계의 쿼터니언을 읽고, 변환은 필요한 호출부에서 적용합니다. |
| [`ModelMatrix()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L51) | 배열의 네 열에서 행렬을 만들고 `UnitySpace::ConvertMatrix()`를 적용합니다. |
| [`ReadJson()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L60) | 경로를 열어 파싱한 JSON을 반환합니다. 파일을 열지 못하거나 JSON 파싱에 실패하면 파일 경로를 포함한 예외를 던집니다. |
| [`ReadBinary<T>()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L74) | 스트림에서 `sizeof(T)`만큼 읽어 값으로 돌려주는 구현용 템플릿입니다. 스트림의 오류 상태 처리는 호출자가 설정한 예외 정책을 따릅니다. |
| [`ReadCount()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L81) | 32비트 개수를 읽어 호출부가 넘긴 상한과 비교하고, 초과 시 배열 크기 오류를 던집니다. |
| [`LoadGeometry()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L90) | `path`의 `JGM1` 포맷을 읽어 `Geometry`를 반환합니다. 실패 시 `path`와 에셋 `id`를 포함해 원래 오류를 전달합니다. |

`LoadGeometry()`는 헤더 서명 → 정점 위치 → 노멀 → 탄젠트 → 8개 UV 채널 → 정점 색 데이터 → 서브메시 순으로 읽습니다. 위치와 노멀의 Z 방향, 탄젠트 부호와 삼각형 정점 순서를 변환합니다. UV0의 XY만 보관하며 그 뒤 성분, 다른 UV 채널 및 정점 색 구간은 건너뜁니다. 정점 1,000만 개, 서브메시 1,024개, 서브메시당 인덱스 3,000만 개를 상한으로 두며, 삼각형 토폴로지·3개 단위 인덱스·정점 범위를 검사합니다.

## 샘플 전용 함수

| 함수 | 하는 일 |
| --- | --- |
| [`BoxHitDistance()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L163) | 광선의 원점과 방향을 콜라이더 로컬 공간으로 옮기고 반크기 박스의 축별 진입·이탈 구간을 겹칩니다. 양의 진입 거리를 반환하고 맞지 않으면 무한대를 반환합니다. |
| [`MeshHitDistance()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L186) | `assets.json`에서 `meshId`를 찾아 모델 변환 뒤 삼각형별 광선 교차를 계산합니다. 무게중심 좌표가 삼각형 안에 있고 거리가 양수인 교점 중 가장 가까운 값을 반환합니다. |
| [`VerifyFloorHit()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L223) | 원본 플레이어 위치에서 아래로 광선을 쏩니다. `BoxCollider`와 `MeshCollider`에 맞는 검사로 분기하고 Unity 표본 교점에서 0.001m를 넘게 벗어나거나 유효한 교점이 없으면 실패합니다. |
| [`GlyphGeometry()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L244) | TMP 글리프마다 위치·UV 모서리를 읽어 정점 4개와 삼각형 2개를 만들어 단일 서브메시로 합칩니다. |
| [`PhaseName()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L261) | `FramePhase` 열거값을 CSV에 쓸 `Input`~`UI` 문자열로 바꿉니다. |
| [`RenderSample()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L267) | `sample.json`과 `engine.json`으로 바닥 교점, 메시·재질·글리프를 준비한 뒤 샘플 창·캡처·프레임 로그를 처리합니다. |
| [`RunStageOneSample()`](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L433) | `StageOneSample.h`에 선언된 외부 진입점입니다. `wmain()`에서 받은 루트·캡처·CSV 경로를 전달하고 표준 예외를 표준 오류와 종료 코드 1로 바꿉니다. |

## 샘플 갱신과 리소스 수명

1. 먼저 바닥 교점과 입력 데이터를 검사하고 GLFW 창, GLAD, COM/WIC를 순서대로 초기화합니다. 캡처 모드는 숨겨진 창을 사용합니다.
2. `draws`는 모델 변환·메시·재질을, `textures`는 경로 기준으로 재사용하는 텍스처를 관리합니다. 폰트 아틀라스와 글리프 메시를 별도로 준비합니다.
3. `FrameClock`은 `P` 키의 누름 경계에서 정지 상태를 토글하며, 캡처 모드에서는 0.045초 실행과 0.1초 정지를 한 번씩 기록합니다. CSV에는 프레임·고정 스텝·갱신 단계·게임 시간·UI 시간이 포함됩니다.
4. 카메라 투영과 면 방향을 계산해 월드를 그리고, 깊이·컬링을 끈 후 텍스트를 합성합니다. UI 배율은 기준 해상도 대비 폭·높이 비율을 `matchWidthOrHeight`로 결합합니다. OpenGL 오류를 검사한 뒤 캡처를 저장하거나 버퍼를 교환합니다. [샘플 루프](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageOneSample.cpp#L335) · [공용 그래픽 리소스](StageRenderer.md)
