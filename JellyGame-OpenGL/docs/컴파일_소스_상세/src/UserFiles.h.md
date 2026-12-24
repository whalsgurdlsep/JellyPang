# UserFiles.h — 플랫폼과 독립적인 사용자 파일 계약

[현재 소스](../../../src/UserFiles.h)

## 상태와 API

`Volumes`는 두 `float`를 가진 배열입니다. 볼륨 의미와 인덱스는 오디오 소비 코드가 정합니다. `UserFiles`는 경로 하나를 값으로 보유합니다. 생성 시 기본 빈 경로를 넘길 수 있어 비교 캡처·검증에서 사용자 파일이 비활성화된 인스턴스를 구성할 수 있습니다. [사용자 파일 선언](../../../src/UserFiles.h#L6)

| API | 호출자가 받는 값 |
| --- | --- |
| `ReadVolumes()` | 디렉터리 경계에서 읽어 검증한 두 볼륨 또는 기본 볼륨입니다. |
| `WriteVolumes()` | 볼륨 저장 결과를 불리언으로 알립니다. |
| `RuntimeLog()` | 기록 가능한 경우의 실행 추적 경로입니다. 내용과 파일 스트림은 호출하는 클라이언트가 관리합니다. |

운영체제의 사용자 디렉터리 선택은 플랫폼 클라이언트에서 이 클래스에 전달합니다. [저장 구현](UserFiles.cpp.md) · [Windows 클라이언트](../../../src/WindowsGameClient.cpp) · [Android 클라이언트](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp)
