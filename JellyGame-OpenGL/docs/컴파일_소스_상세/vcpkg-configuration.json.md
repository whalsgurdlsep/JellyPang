# `vcpkg-configuration.json`

vcpkg 기본 레지스트리와 기준 리비전입니다. [현재 소스](../../vcpkg-configuration.json)

- `default-registry.kind`는 `git`이고 저장소로 Microsoft vcpkg를 지정합니다. `baseline`은 `28e5bf83bbb7b48c379731f2d5b379b11f87dcc4`입니다.
- vcpkg가 매니페스트에 직접 버전이 없는 포트의 기준 버전을 결정할 때 이 값을 사용합니다. 실제 빌드 아키텍처와 라이브러리 패키징 방식은 `CMakePresets.json`의 `x64-windows` 트리플릿 설정에서 정해집니다.
- 레지스트리 기준을 바꾸면 선언된 의존성뿐 아니라 전이 의존성의 해석 결과도 달라질 수 있습니다. 이 파일에는 Android에서 받는 SDL3·Jolt 압축본 버전이나 Android SDK 버전이 들어 있지 않습니다. [매니페스트](vcpkg.json.md) · [빌드 프리셋](CMakePresets.json.md)
