# SdlGpuWorldRenderer.h — Android Vulkan 렌더러 계약

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.h)

## 소유권과 초기화

공개 렌더러는 불완전 타입 `State`를 `unique_ptr`로 소유해 SDL GPU 상세 의존성을 구현으로 보냅니다. 복사와 대입을 금지합니다. `Initialize()`는 외부 SDL 창, 공용 콘텐츠 로더와 플레이 매니페스트를 받습니다. 구현이 참조하는 창과 장면 데이터는 렌더러 수명 동안 유지해야 합니다. `PrepareWorld()`는 첫 게임 화면 진입 전에 대용량 월드 리소스 준비를 지연 실행하는 진입점입니다. [초기화와 소유권](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.h#L12)

## 렌더와 표면

`ViewProjection()`은 플레이어 위치와 화면 비율로 월드 이펙트를 투영하는 행렬을 반환합니다. `Render()`는 선택적 월드, 스프라이트, 안전 영역 레이아웃과 미니맵 상태를 받습니다. 월드 포인터가 없으면 타이틀 등 UI만 처리합니다. `swapWaitMs`는 선택적 대기 계측 출력이며 `worldScalePercent`는 3D 렌더 타깃에 적용합니다. 표면이 없는 경우 빈 프레임을 제출하고 거짓을 반환할 수 있습니다. `ReleasePresentationSurface()`가 스왑체인 연결을 해제하며 성공적으로 재개한 다음 호출에서 다시 연결합니다. `RequestCapture()`는 다음 출력의 PNG 저장 경로를 설정합니다. [프레임 계약](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.h#L19) · [실제 렌더](../../../../../../../../android/stage7/app/src/main/cpp/SdlGpuWorldRenderer.cpp#L502)
