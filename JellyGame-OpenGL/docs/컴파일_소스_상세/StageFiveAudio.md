# StageFiveAudio.cpp — 배경음, 효과음과 발소리 재생

> 이 문서는 Windows 5단계 구현 당시의 소스 구조를 보관합니다. 본문 코드 링크는 이 시점의 커밋을 가리킵니다.
> 현재 분석은 다음 문서에서 확인할 수 있습니다. [`GameAudio.cpp`](src/GameAudio.cpp.md)

`StageFive::Audio`는 Unity에서 내보낸 원본 클립을 논리 이름으로 찾아 재생합니다. 배경음과 효과음을 별도 miniaudio 그룹으로 묶고, 배경음 한 개와 발소리 한 개를 각각 관리하며, 짧은 효과음은 여러 개를 겹쳐 재생합니다. `Presentation`이 UI 입력과 게임 이벤트를 재생 요청으로 바꾸고 `Audio`가 파일, 디코딩, 믹서와 재생 객체 수명을 관리합니다. 이 번역 단위는 `MINIAUDIO_IMPLEMENTATION`으로 miniaudio 구현을 컴파일하고 `MA_NO_ENCODING`, `MA_NO_GENERATION`으로 인코딩과 신호 생성 기능을 제외합니다. [헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.h#L8) · [miniaudio 구현 설정](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L1) · [이벤트 호출부](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L607)

## 입력과 출력

| 항목 | 역할 |
| --- | --- |
| `root`, `clips` | `Presentation`이 `presentation.json`의 `clips` 배열과 내보낸 데이터의 루트 경로를 전달합니다. 배열의 `name`으로 재생 대상을 찾고, `file`은 루트 기준 상대 경로로 읽습니다. 내보내기에 기록된 원본 에셋 `id`는 출처 추적용이며 재생 키는 `name`입니다. [생성 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L232) · [클립 등록](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L113) · [Unity 내보내기](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L323) |
| `silent` | 캡처와 자동 검증이 전달하는 플래그입니다. 엔진의 `noDevice`를 설정해 출력 장치 없이도 클립과 내부 믹서를 사용할 수 있게 합니다. [캡처 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L463) · [엔진 설정](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L51) · [검증 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L180) |
| 재생·믹싱 | 장치가 연결된 실행에서는 miniaudio 엔진이 소리를 출력합니다. 검증에서는 48 kHz 스테레오 믹스의 PCM 프레임을 직접 읽습니다. 배경음 그룹에는 `bgm`을, 효과음 그룹에는 짧은 효과음과 `walk`·`milk`를 연결합니다. [엔진과 그룹 설정](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L51) · [재생 객체 생성](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L83) · [PCM 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L194) |

## 구조체와 클래스

| 타입 | 멤버와 책임 |
| --- | --- |
| `Clip` | 내부 클립 메타데이터입니다. `path`는 로컬 파일 경로, `seconds`는 검증에서 사용하는 기대 길이, `gain`은 클립 단위 선형 볼륨, `pitch`는 재생 피치 배율, `loop`는 반복 플래그입니다. [정의](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L24) |
| `Voice` | miniaudio 재생 객체 `sound`와 초기화 성공 여부인 `loaded`를 보유합니다. 암시적 기본 생성으로 `sound`가 값 초기화되고 `loaded`는 `false`에서 시작합니다. `~Voice()`는 성공적으로 로드된 `sound`에만 `ma_sound_uninit()`을 호출합니다. [정의와 소멸자](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L36) |
| `Audio::State` | `engine`과 `musicGroup`·`effectsGroup`을 소유합니다. `ready`·`musicReady`·`effectsReady`는 각각의 초기화 성공을 기록하고, `onMilk`는 마지막 발소리 선택에 사용한 지면 플래그를 저장합니다. `clips`는 이름별 `Clip` 조회 표입니다. `music`과 `footsteps`는 각각 한 재생 객체를 소유하고 `voices`는 중첩 효과음을 담는 목록입니다. [필드](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L105) |
| `Audio` | 비공개 `State`를 `std::unique_ptr<State> state`로 소유하고 호출자에게 재생, 발소리 전환, 볼륨과 검증용 인터페이스를 제공합니다. [공개 헤더](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.h#L9) |

## 내부 함수와 자원 수명

| 함수 | 역할 |
| --- | --- |
| `Gain(slider)` | 슬라이더가 `0.001` 이하면 `-80 dB`, 그 외에는 `-40 + 40 × slider dB`를 사용하고 `10^(dB/20)`으로 변환합니다. 따라서 `0`은 `0.0001`, `0.5`는 `0.1`, `1`은 `1`입니다. 슬라이더의 `[0, 1]` 범위 제한은 UI 드래그에서 수행합니다. [변환](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L18) · [UI 범위 제한](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L559) |
| `ReadClip(root, source)` | UTF-8 `file`을 파일시스템 경로로 변환해 `root`와 결합하고, `seconds`·`gain`·`pitch`·`loop`를 `Clip`에 담습니다. 필수 키는 `source.at()`으로 읽습니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L30) |
| `Audio::State::State(silent)` | 리스너 1개, 채널 2개, 48,000 Hz로 엔진을 초기화합니다. 엔진 초기화 실패 시 표준 오류에 메시지를 남기고 반환합니다. 엔진이 준비되면 두 그룹을 각각 초기화해 성공 플래그를 남깁니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L51) |
| `Audio::State::~State()` | `music`과 `footsteps`를 해제하고 `voices`를 비운 뒤 성공적으로 생성된 효과음 그룹, 배경음 그룹, 엔진 순으로 정리합니다. 음원이 참조하는 그룹과 엔진은 음원 해제까지 유효합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L67) |
| `Audio::State::Start(name, bgm)` | 이름이 없거나 대상 그룹이 준비되지 않았으면 빈 포인터를 반환합니다. 배경음은 스트리밍, 효과음과 발소리는 디코딩 플래그로 파일을 열고 모든 음원에서 공간화를 끕니다. Windows 와이드 경로를 받는 `ma_sound_init_from_file_w()`가 실패하면 클립 이름을 표준 오류에 출력합니다. 초기화 성공 시 `loaded`를 설정하고 루프, 클립 게인, 피치를 적용한 뒤 `ma_sound_start()`를 호출하고 `Voice` 소유권을 반환합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L83) |

## 공개 함수

| 함수 | 역할 |
| --- | --- |
| `Audio::Audio(root, clips, silent)` | `State`를 만들고 `name`으로 `Clip`을 등록합니다. `SetVolume()`으로 배경음·효과음 그룹의 초기 슬라이더 값 `0.5`를 적용합니다. 실제 배경음 시작은 호출자의 `RestartMusic()`에서 일어납니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L113) · [첫 재생 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L272) |
| `Audio::~Audio()` | 기본 정의된 소멸자입니다. `state`의 소멸을 통해 내부 자원을 정리합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L123) |
| `Audio::RestartMusic()` | 기존 배경음 `Voice`를 해제하고 배경음 그룹에서 `bgm`을 새로 시작합니다. 그룹을 재생성하지 않으므로 슬라이더로 바꾼 그룹 볼륨이 이어집니다. 첫 타이틀 진입과 `Restart`·`Title` 명령에서 호출됩니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L125) · [화면 전환 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L582) |
| `Audio::Play(name)` | 목록에서 끝까지 재생된 효과음을 먼저 제거합니다. 새 음원 시작에 성공했을 때 목록에 이미 48개가 있으면 가장 오래된 것을 빼고 새 음원을 뒤에 넣습니다. 개수 한도는 `voices`에 적용되며 배경음과 발소리는 별도 소유 포인터를 사용합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L131) |
| `Audio::SetFootsteps(moving, milk)` | 이동을 멈추면 발소리를 해제합니다. 이동 중 동일한 지면의 발소리가 이미 있으면 이어서 재생하고, 새로 이동하거나 지면이 달라지면 기존 발소리를 해제하고 `milk` 또는 `walk`를 시작합니다. 두 클립의 반복 재생은 내보낸 `loop` 값으로 설정됩니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L143) · [클립 설정](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L120) |
| `Audio::SetVolume(music, slider)` | `music`으로 대상 그룹을 선택하고 준비됐을 때 `Gain()` 결과를 그룹 볼륨에 적용합니다. 같은 그룹에 연결된 재생 중 음원과 이후 생성 음원이 이 값을 공유합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L157) |
| `Audio::Verify(root, clips)` | 파일 디코더와 장치 없는 엔진을 사용해 클립과 믹싱 경로를 검사합니다. 검증 불일치 시 `std::runtime_error`를 던지고 성공하면 클립 개수와 확인 항목을 표준 출력에 기록합니다. [구현](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L164) |

런타임에서 배경음은 화면 흐름의 시작과 재진입에 맞춰 재생하고, 버튼 입력·젤리 흡수·성장·점프·성공·시간 초과 애니메이션 시작은 `Play()`로 넘깁니다. `ShrinkStarted`는 화면 효과만 생성하며, 우유 발소리는 물리 접지 상태 `IsSteppingMilk()`와 화면·결과·이동 상태를 조합한 프레임 호출로 전환합니다. `button3`·`crash`·`zoom-in`·`zoom-out`·`machine`도 내보내며, 이 모듈은 이름으로 재생할 수 있습니다. 현재 `Presentation`의 직접 재생 호출은 이 이름들을 사용하지 않습니다. [화면 전환의 소리](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L574) · [게임 이벤트](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L607) · [발소리 프레임 호출](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageTwoRender.cpp#L588) · [내보내는 클립](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/tools/unity-export/StageFiveExporter.cs#L105)

## 코드에 포함된 검증과 범위

1. 모든 `clips`에서 파일 디코더를 열고 PCM 프레임 수를 샘플레이트로 나눠 길이를 계산합니다. 디코딩하거나 프레임 수를 얻지 못한 경우, 길이가 0프레임인 경우, 메타데이터와 `0.12초`를 초과해 차이 나는 경우 실패합니다. [파일별 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L164)
2. 장치 없는 엔진에서 `bgm`, `button`, `jump`, `walk`를 시작하고 배경음과 발소리 존재 여부, 짧은 효과음 두 개의 동시 보유, 배경음 반복 플래그와 슬라이더 변환값을 검사합니다. `milk`로 변경한 뒤 음원 존재, `onMilk`, 반복 플래그를 검사합니다. [재생·전환 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L180)
3. 스테레오 PCM 4,096프레임에서 절댓값이 `0.00001`을 넘는 샘플을 검사합니다. 이어서 우유 발소리의 끝 256프레임 앞에 커서를 옮기고 믹스를 진행한 뒤, 커서가 앞쪽으로 돌아왔고 재생이 이어지는지 확인합니다. [신호·루프 경계 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L194)
4. 배경음·효과음 슬라이더를 각각 `0.25`와 `0.75`로 변경하고 `RestartMusic()` 뒤에도 각 그룹 게인이 유지되는지 비교합니다. 이 검사는 같은 `Audio` 객체의 재생 재시작에 대한 검증입니다. [게인 유지 검사](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFiveAudio.cpp#L208)

위 항목은 현재 코드의 자동 검증 범위입니다. 이 문서는 소스에서 검사 내용을 확인했으며, 실장치 청취, Unity 기준 빌드와의 음량·재생 타이밍 대조, 앱 종료 후 볼륨 복원은 확인 범위에 포함되지 않습니다. 런타임의 슬라이더 값은 `Presentation::State::volumes`에 저장됩니다. [볼륨 상태](https://github.com/hun1hun1/JellyGame-OpenGL/blob/fe3ab92dce4c053684bef62ede1f8d41fa8c537a/src/StageFive.cpp#L478) · [UI와 게임의 호출 흐름](StageFive.md)
