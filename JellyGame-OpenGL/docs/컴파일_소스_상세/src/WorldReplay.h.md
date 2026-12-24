# WorldReplay.h — 플랫폼 공용 전체 맵 재생 요청

[현재 소스](../../../src/WorldReplay.h)

## 공개 경계

`StageNine::RunReplay(content, scene, trace)`는 이미 읽은 전체 맵 JSON, 참조 에셋을 열 수 있는 공용 `ContentSource`, 호출자가 연 `std::ostream`을 받습니다. 재생 CSV를 해당 스트림에 쓰고 검사 오류는 호출자에게 예외로 전달합니다. 이 경계에는 GLFW나 Android 파일 API가 들어가지 않습니다. [공개 선언](../../../src/WorldReplay.h#L5)

## 소비 경로

Windows Jolt 검증 도구는 출력을 `std::cout`에 전달하고, Android 클라이언트는 앱 전용 파일 스트림을 전달합니다. 양쪽이 같은 씬, 시드, 검증 코드를 조합할 수 있습니다. [Windows CLI](WorldReplayMain.cpp.md) · [Android 파일 연결](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L112) · [시나리오와 기록](WorldReplay.cpp.md)
