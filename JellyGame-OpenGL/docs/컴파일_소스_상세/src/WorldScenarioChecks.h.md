# WorldScenarioChecks.h — Windows 전체 맵 검사의 공개 연결점

[현재 소스](../../../src/WorldScenarioChecks.h)

## 함수 계약과 검증 범위

`StageThree::VerifyMap(root, source, report)`는 Windows 전체 맵 실행 모드에서 콘텐츠 루트, 원본 전체 맵 JSON, 실행 추적 콜백을 받습니다. 선언의 콜백에 기본값은 없지만 구현은 호출할 수 있는 콜백인지를 검사합니다. 시뮬레이션·탐색·환경의 기대값이 틀리면 예외를 전달하고 호출자가 종료 코드로 반영합니다. [공개 선언](../../../src/WorldScenarioChecks.h#L5)

Windows의 3~5단계 검증은 이 경로를 사용합니다. 렌더 화면과 UI·오디오는 호출자가 단계에 따라 별도 검사를 덧붙입니다. [Windows 연결](../../../src/WindowsGameClient.cpp#L703) · [검사 실행](WorldScenarioChecks.cpp.md)
