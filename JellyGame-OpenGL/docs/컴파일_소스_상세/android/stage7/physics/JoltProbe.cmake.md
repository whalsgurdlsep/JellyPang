# JoltProbe.cmake — 비교 씬의 Jolt 빌드 옵션

[현재 소스](../../../../../android/stage7/physics/JoltProbe.cmake)

## 의존성과 비교 조건

`STAGE7_DEPENDENCIES` 아래의 정확한 Jolt 5.7.0 소스 경로를 검사합니다. 경로가 없으면 CMake 구성 중 명시적 오류로 멈춥니다. 위치 독립 코드를 사용하고 Jolt 쪽 컴파일 플래그 재정의, LTO, 설치, 오브젝트 스트림, 디버그 렌더러와 프로파일러를 끕니다. 동일한 수치 비교를 위해 `CROSS_PLATFORM_DETERMINISTIC`을 켜고 SSE4.x, AVX, 일부 비트 명령, F16C 및 FMA 옵션을 끕니다. Jolt의 DX12·Vulkan·컴퓨트 선택도 비활성화합니다. [의존성·옵션](../../../../../android/stage7/physics/JoltProbe.cmake#L1)

## 출력 라이브러리

Jolt 소스를 서브디렉터리로 구성한 뒤 `ProbePhysics.cpp`를 C++17 `Stage7Physics` 정적 라이브러리에 넣고 `Jolt::Jolt`와 연결합니다. 비교 씬 호출 헤더를 다른 타깃이 찾을 수 있도록 소스 디렉터리를 공개 include 경로로 둡니다. [타깃 조립](../../../../../android/stage7/physics/JoltProbe.cmake#L27)
