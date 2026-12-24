# MobileGraphics.h — 그래픽 설정 값과 프레임 간격

[현재 소스](../../../src/MobileGraphics.h)

## 설정 값

기본값은 해상도 80%와 60 FPS입니다. `GraphicsSettings::FromValues()`는 60%와 100%를 명시적으로 받아들이고 나머지 값은 80%로 정규화합니다. 설정 입력의 FPS는 30·60·120을 지원하고 그 외에는 60을 사용합니다. `Packed()`는 해상도에 1000을 곱하고 FPS를 더해 하나의 정수로 만들며, `Packed(true)`는 자동 조절 비트(1 << 17)를 추가합니다. `FromPacked()`가 이 비트를 제외한 몫·나머지를 나눠 같은 검증 경로를 거칩니다. 네이티브 메인 루프는 이 정수를 JNI 상태 전달과 적용 설정 비교에 사용합니다. [설정 정규화 및 패킹](../../../src/MobileGraphics.h#L6)

## 페이싱

`FrameLimiter::BeginFrame()`은 현재 나노초와 `ceil(10억 / frameLimit)`을 더해 다음 마감 시각을 기록합니다. `Remaining()`은 마감 전에 남은 시간만 반환하고, 이미 늦었거나 초기 상태면 0을 반환합니다. `Reset()`은 누적 기한을 지워 백그라운드 또는 품질 전환 뒤 오래된 대기를 적용하는 일이 없게 합니다. 발열 정책에서 내부 적용값으로 구성한 30 FPS도 이 객체에 직접 전달됩니다. [마감 시각 계산](../../../src/MobileGraphics.h#L23) · [Android 적용부](../../../android/stage7/app/src/main/cpp/AndroidGameClient.cpp#L407)
