# AndroidContentSource.cpp — APK 에셋 읽기와 초기 그래픽 표본

[현재 소스](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.cpp)

## APK 파일을 공용 파서에 연결

`LoadProbeFile()`은 SDL IO로 지정 경로를 열고 전체 내용을 읽습니다. SDL 버퍼는 `SDL_free`를 삭제자로 사용하는 소유 포인터에 담겨 있으며 결과를 벡터로 복사한 뒤 해제됩니다. 빈 파일과 열기 실패는 경로와 SDL 오류를 포함한 예외로 보고합니다. `AndroidContent()`는 파일시스템 경로를 슬래시 구분 UTF-8 상대 경로로 바꾸고 바이트의 복사본을 바이너리 입력 스트림으로 반환합니다. 이 콜백을 공용 `ContentSource`에 주입하므로 APK와 Windows의 차이는 열기 함수에 머뭅니다. [읽기와 공용 콜백](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.cpp#L10)

## 초기 7단계 표본

`LoadProbeScene()`은 내비게이션의 정점·삼각형 수, 영역 수와 인덱스 범위를 검사한 다음 `play.json`의 `cookie_high.001` 항목을 찾습니다. `ProjectProbeMesh()`는 선택한 JGM1 메시를 고정 축 조합으로 투영하고 x/y 범위로 중앙 정렬과 균일 스케일을 적용합니다. z는 0.1~0.9로 매핑하며 UV의 V축을 뒤집습니다. 빈 메시, 비유한 값과 퇴화된 x/y 범위는 예외입니다. [투영](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.cpp#L33) · [내비게이션 검사](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.cpp#L72)

첫 재질의 PNG를 SDL로 디코딩해 RGBA32로 바꾸고, 이미지 크기·sRGB 정보·알파의 완전 투명/반투명/불투명 픽셀 수를 기록합니다. 현재 메인 앱은 이 `LoadProbeScene()`을 호출하지 않으며, 월드 렌더러와 공용 코드는 같은 파일의 `LoadProbeFile()`과 `AndroidContent()`를 사용합니다. [표본 메시와 이미지](../../../../../../../../android/stage7/app/src/main/cpp/AndroidContentSource.cpp#L90)
