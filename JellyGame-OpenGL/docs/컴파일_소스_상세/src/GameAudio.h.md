# `GameAudio.h`

Windows와 Android가 공유하는 `StageFive::Audio` 인터페이스입니다. 공개 헤더는 콘텐츠·JSON 타입만 노출하고 miniaudio 장치·음성과 VFS 구현은 `State`에 감춥니다. [현재 소스](../../../src/GameAudio.h#L8)

| 메서드 | 호출 계약 |
| --- | --- |
| 생성자 | 파일 시스템 기반 루트 또는 `ContentSource`, 클립 배열을 받습니다. `silent`는 디바이스 없는 검증·캡처에 쓰이고 `muteOutput`은 물리 출력 장치를 시작하되 로컬 볼륨을 0으로 둡니다. |
| `RestartMusic()` | 현재 BGM을 재시작합니다. 화면 상태에서 재시작이나 타이틀 복귀를 처리할 때 호출됩니다. |
| `Play(name)`, `SetFootsteps(moving, milk)` | 이름 있는 효과음과 별도로 유지되는 이동 루프를 제어합니다. |
| `SetVolume(music, slider)` | BGM 또는 SFX 그룹의 0–1 슬라이더 값을 적용합니다. |
| `SetSuspended(suspended)` | 앱 또는 창 포커스 정책에 따라 장치를 중지·재개할 때 쓰입니다. |
| `Verify(...)` | 파일 시스템 또는 추상 콘텐츠 소스에서 클립과 믹서를 검사합니다. |

`Audio`는 내부 상태를 고유 소유합니다. `Ui`는 `Audio`를 참조하므로 화면 객체가 먼저 해제되어야 합니다. [엔진·음성·검증 구현](GameAudio.cpp.md) · [공용 UI 계약](GameUi.h.md)
