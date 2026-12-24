# `tools/CompareStageNineReplay.ps1`

전체 맵 입력·상태·좌표 CSV 대조입니다. [현재 소스](../../../tools/CompareStageNineReplay.ps1)

## 입력과 일치 규칙

`-Reference`와 `-Candidate`에 재생 CSV 경로를 받습니다. `Import-Csv`로 읽은 두 배열이 비어 있거나 행 수가 다르면 즉시 실패합니다. 행마다 `kind`, `scenario`, `frame`, `time_us`, `key`, `value`를 대소문자를 구분해 비교합니다. 일반 행은 `x/y/z`도 텍스트로 비교하므로 좌표 필드를 다른 데이터로 사용하는 입력행의 의미가 보존됩니다.

`sample` 행은 `InvariantCulture`로 세 성분을 실수로 읽어 3차원 거리 차를 계산합니다. 비유한 성분 차를 거부하고 최댓값과 그 표본의 시나리오·키를 기억합니다. 후보에 `check/passed=1`이 필요하므로 중간에 끊긴 실행이 우연히 같은 내용을 남겨도 완료로 간주하지 않습니다.

## 출력과 한계

`Rows`, `Samples`, `MaximumSampleDifference`, `MaximumDifferenceSample`을 PowerShell 객체로 반환합니다. 좌표 오차의 합격 허용값은 스크립트 안에서 정하지 않습니다. Windows·Android 결과의 줄바꿈 방식은 `Import-Csv`를 거치면서 의미상 일치 판정에 영향을 주지 않습니다. [행 대조](../../../tools/CompareStageNineReplay.ps1#L16) · [CSV 생성](../src/WorldReplay.cpp.md)
