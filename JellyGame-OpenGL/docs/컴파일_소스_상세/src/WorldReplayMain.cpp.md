# WorldReplayMain.cpp — StageNineReplay CLI 진입과 종료 코드

[현재 소스](../../../src/WorldReplayMain.cpp)

## 실행 계약

빌드 환경에 따라 Windows는 넓은 문자 인수의 `wmain()`, 그 외는 `main()`이 진입점입니다. 인수 하나로 `play.json`을 포함한 콘텐츠 폴더를 받습니다. 인수 개수가 틀리면 표준 오류에 사용법을 출력하고 종료 코드 2를 반환합니다. [인수 처리](../../../src/WorldReplayMain.cpp#L6)

## 출력과 오류

콘텐츠 루트로 `ContentSource`를 생성하고 `play.json`을 읽은 뒤 `StageNine::RunReplay()`에 표준 출력을 전달합니다. 정상이면 0, 내부 예외가 있으면 표준 오류에 진단을 쓰고 1을 반환합니다. 현재 Windows CMake에서 Jolt가 활성화될 때 별도 대상 `StageNineReplay`를 만듭니다. [재생 호출](../../../src/WorldReplayMain.cpp#L16) · [Windows 빌드 조건](../../../CMakeLists.txt#L31) · [출력 스키마](WorldReplay.cpp.md)
