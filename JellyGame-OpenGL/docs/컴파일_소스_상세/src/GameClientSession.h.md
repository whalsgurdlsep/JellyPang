# GameClientSession.h — 클라이언트에서 사용하는 공용 세션 계약

[현재 소스](../../../src/GameClientSession.h)

## 타입과 수명

`StageFive::GameClientSession`은 플랫폼 클라이언트가 소유한 `StageTwo::Game`을 참조합니다. 내부에 보유한 값은 시드뿐이며, 게임 객체는 세션보다 오래 유지되어야 합니다. `Seed()`로 현재 시드를 확인할 수 있습니다. [세션 선언](../../../src/GameClientSession.h#L15)

## 공개 계약

`Advance()`는 화면, 게임 조작 허용, 월드 갱신 여부, 초 단위 델타와 공용 입력을 받습니다. 마지막 인수는 기본적으로 꺼져 있으며 모바일의 낮은 렌더링 프레임 옵션에서 같은 시간의 게임 갱신을 둘로 나누는 데 사용합니다. `Restart()`는 같은 게임 객체의 상태를 리셋하며, `ReadFrame()`은 현재 화면에 필요한 값만 읽습니다. [공개 메서드](../../../src/GameClientSession.h#L17) · [단계 구현](GameClientSession.cpp.md)

`GameClientFrame`의 `resultStars`는 아직 표시할 결과가 없으면 비어 있습니다. 값 0은 실패 결과의 실제 별 개수입니다. `footsteps`와 `steppingMilk`는 독립적인 불리언 값입니다. [프레임 자료형](../../../src/GameClientSession.h#L9)
