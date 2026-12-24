# `UnitySamplePreview.h`

1단계 Unity 표본 내보내기 데이터를 실행하는 Windows 진입 함수 `RunStageOneSample()`를 선언합니다. `wmain()`에서 `--stage1-sample`의 파싱을 마친 뒤 이 함수를 호출합니다. [현재 소스](../../../src/UnitySamplePreview.h#L3)

`root`는 표본 매니페스트와 참조 메시·텍스처가 있는 폴더입니다. `capturePath`가 있으면 숨겨진 창에서 정해진 시각의 프레임을 저장하고, `tracePath`가 있으면 시계의 단계를 CSV로 남깁니다. 경로가 비어 있을 때는 해당 출력을 생략합니다. 반환값은 실행 성공 시 0, 표본 구성이나 그래픽 실행에 예외가 발생하면 1입니다.

[표본 검증과 렌더 루프 구현](UnitySamplePreview.cpp.md) · [CLI 분기](main.cpp.md)
