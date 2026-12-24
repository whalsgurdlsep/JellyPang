# `src/JoltTarget.cmake`

재현성을 우선하는 공용 Jolt 빌드 옵션입니다. [현재 소스](../../../src/JoltTarget.cmake)

1. `Jolt::Jolt`가 이미 있으면 설정을 다시 적용하지 않습니다. 새로 구성할 때는 `STAGE7_DEPENDENCIES/JoltPhysics-5.7.0/Build/CMakeLists.txt`가 필요하며 경로가 없으면 구성 단계에서 실패합니다.
2. 위치 독립 코드를 생성하고 Jolt의 자체 컴파일 플래그 덮어쓰기·IPO 및 설치 타깃을 끕니다. `CROSS_PLATFORM_DETERMINISTIC`을 켜고 SSE4·AVX·FMA 등 특정 CPU 명령 사용을 제한합니다.
3. Jolt의 디버그 렌더러, 프로파일러, 오브젝트 스트림과 DX12·Vulkan·CPU 연산 백엔드를 끕니다. MSVC에서 정적 CRT 강제를 해제합니다. 여기에 쓰인 다수의 `CACHE ... FORCE` 설정은 기존 캐시값보다 우선합니다.
4. Jolt 소스 디렉터리를 빌드 트리의 `jolt` 하위에 추가합니다. 전체 맵 월드 타깃이 제공된 Jolt 라이브러리를 연결합니다.

이 설정은 부동소수점 편차를 줄이는 빌드 구성입니다. 실제 이식 일치 여부는 같은 콘텐츠와 시드를 넣은 재생 결과로 확인합니다. [공용 월드](WorldTarget.cmake.md) · [재생 검증](WorldReplay.cpp.md)
