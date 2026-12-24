# `src/WorldTarget.cmake`

공용 월드와 물리 엔진 연결입니다. [현재 소스](../../../src/WorldTarget.cmake)

`GameClientSession`, `GameSimulation`, `WorldDefinition`, 환경 규칙, NavMesh·젤리 AI를 `JellyGameWorld` 정적 라이브러리에 넣습니다. 공개 요구 사항인 `JellyGameRuntime`을 통해 C++17과 공용 헤더가 전파되며, Recast·Detour는 이 타깃에서 사용합니다.

| 구성 조건 | 컴파일·링크 대상 |
| --- | --- |
| `Jolt::Jolt` 타깃 존재 | `JoltWorld.cpp`와 Jolt를 연결하고, 같은 시드의 맵 난수 추출을 플랫폼 간 재현하는 `JELLYGAME_PORTABLE_MAP_RANDOM`을 월드 타깃에 적용합니다. |
| 그 외 | `PhysXWorld.cpp`와 사전에 찾은 `unofficial::omniverse-physx-sdk::sdk`를 연결합니다. |

같은 `PhysicsWorld` 인터페이스 구현을 두 개 연결하면 심벌이 겹치므로 구성마다 한 소스만 추가합니다. Android는 Jolt 타깃을 항상 먼저 불러오고 Windows는 상위 구성의 옵션에 따릅니다. Android 공유 라이브러리와 연결할 수 있도록 위치 독립 코드를 생성합니다. [Jolt 설정](JoltTarget.cmake.md)
