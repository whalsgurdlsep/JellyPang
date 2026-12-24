# AndroidContentSource.h — APK 콘텐츠 입출력 인터페이스

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.h)

## 인터페이스

`AndroidContent()`는 Android APK의 상대 경로를 공용 `StageAsset::ContentSource`로 제공하는 팩토리입니다. `LoadProbeFile()`은 raw 바이트 API입니다. 실제 게임에서 셰이더 SPIR-V와 큐브맵 바이트는 렌더러가 여기서 읽으며, 공용 장면 JSON과 메시 파서는 `ContentSource` 경로를 사용합니다. [선언](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.h#L24) · [렌더러의 셰이더 읽기](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L109)

## 비교 씬 데이터

`ProbeVertex`는 투영한 xyz와 uv 다섯 개 필드로 구성됩니다. `ProbeScene`은 메시 정점·32비트 인덱스, `SurfacePtr`가 소유하는 CPU 이미지, sRGB 여부를 함께 반환합니다. `SurfacePtr` 삭제자는 `SDL_DestroySurface`로 지정되며 실제 게임의 PNG 디코딩 버퍼에도 같은 RAII 별칭을 사용합니다. `LoadProbeScene()`은 비교용 표본 API로 선언되지만 현재 Android 앱에는 직접 호출 지점이 없습니다. [데이터와 소유권](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.h#L11) · [구현](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.cpp)
