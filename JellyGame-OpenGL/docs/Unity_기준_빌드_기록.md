# Unity 기준 빌드 기록

2026년 12월 1일. [소스 이식 계획](소스_이식_계획.md)의 0단계 실행 기록입니다. **부분 완료**입니다. 실행과 캡처에서 본 동작, 기준 실행 코드에서 확인한 동작, 현재 Unity 소스에서만 읽은 값을 아래에 표시했습니다.

## 기준 파일과 캡처 환경

| 항목 | 기록 |
| --- | --- |
| 기준 압축본 | `JellyGameProject-main/Build.zip` |
| 압축본 SHA-256 | `b3fa63c3170104be8eed7d6b8bad178b9dde273419f7638b9514e2c69a51929c` |
| 추출 검증 | 압축본의 데이터와 추출된 파일 180개의 SHA-256이 일치합니다. [파일별 해시](../build/parity/stage-0/build-hashes.json) |
| 실행 환경 | Unity `6000.0.65f1`, Windows, Direct3D 11, NVIDIA GeForce RTX 3080. 기준 빌드 실행 로그의 물리 엔진은 PhysX SDK `4.1.2`입니다. |
| 화면 모드 | 첫 정상 실행은 별도 화면 인수 없이 2560×1440 전체 화면입니다. 후속 실행은 `-screen-fullscreen 0 -screen-width 1280 -screen-height 720`으로 고정했습니다. 창 모드 정지 캡처는 제목 표시줄을 포함한 1282×752, 영상은 게임 내부 1280×720입니다. |
| 배율·품질 | 창에서 측정한 DPI는 96, 모니터 배율은 100%입니다. Unity 소스의 Canvas 기준은 1920×1080, Standalone 기본 품질은 `PC`입니다. 기준 실행의 품질값은 화면과 로그에서 직접 읽을 수 없었습니다. |
| 오디오 조건 | 기본 믹서 상태에서 캡처했습니다. 게임 소리 패널의 배경음·효과음 손잡이는 둘 다 가운데였고, 설정값을 조작하지 않았습니다. 녹화는 영상 전용입니다. [소리 설정 캡처](../build/parity/stage-0/captures/08-game-audio-settings.jpeg) |

## 검증한 녹화

영상은 게임 화면 내부 1280×720, 초당 25프레임으로 녹화했습니다. 정지 캡처와 녹화 프레임을 대조해 장면과 시간 순서를 확인했습니다.

| 녹화 | 주요 입력이나 결과 시점 |
| --- | --- |
| [시작·로딩·호버·프롤로그·게임 진입](../build/parity/stage-0/captures/startup.mp4) | 약 3.6초 Space, 13.8초 Start 호버, 20.1초 Start 클릭, 22.6초 세 번째 Space와 씬 전환 |
| [설정·점프·크기 변화·다시 하기](../build/parity/stage-0/captures/gameplay.mp4) | 약 0.9초 Esc로 복귀, 1.3초 Space, 1.7초 숫자 3, 3.8초 Esc, 8.6초 ‘다시 하기’ |
| [시간 초과와 실패 패널](../build/parity/stage-0/captures/timeout.mp4) | 00:00 표시 후 실패 자세와 카메라 변화, 별 0개의 실패 패널 표시 |

## 실행에서 관찰한 경로

| 시나리오와 입력 | 관찰 결과 | 정지 기록 |
| --- | --- | --- |
| 창 모드로 실행한 뒤 Space | 첫 화면에 ‘아무키나 누르세요’가 표시됩니다. Space를 누르면 파란 로딩 연출을 거쳐 메인 메뉴가 표시됩니다. | [시작 화면](../build/parity/stage-0/captures/21-run3-entry.jpeg) · [로딩](../build/parity/stage-0/captures/22-initial-loading.jpeg) · [메뉴](../build/parity/stage-0/captures/24-run3-menu-settled.jpeg) |
| 메인 메뉴에서 Start 카드에 포인터를 올림 | 카드가 확대되고 이미지 색이 선명해집니다. 창 캡처에서 카드 중앙에 포인터를 옮겨 확인했습니다. | [호버](../build/parity/stage-0/captures/25-run3-start-hover.jpeg) |
| Start 클릭 후 전환 사이에 약 0.6초씩 두고 Space 3회 | 프롤로그 그림 세 장을 거쳐 게임으로 진입합니다. 초기에 HUD 타이머는 02:29, 플레이어는 흰색 Lv.1입니다. 카메라가 시작 위치를 잡으며 미니맵이 갱신됩니다. | [프롤로그 첫 장](../build/parity/stage-0/captures/26-run3-prologue-first.jpeg) · [게임 초기 프레임](../build/parity/stage-0/captures/05-game-loading.jpeg) · [시작 위치](../build/parity/stage-0/captures/30-run3-scenario-start.jpeg) |
| 게임에서 Esc, 소리 패널 열기·닫기, Esc | 설정이 열리고 게임 HUD가 숨습니다. 설정에 약 18초간 머물렀다가 복귀했을 때 타이머는 02:21이었으며, 게임에 진입한 시각을 기준으로 설정이 열린 동안 약 18초가 제외됐습니다. | [설정](../build/parity/stage-0/captures/07-game-settings.jpeg) · [복귀](../build/parity/stage-0/captures/09-resume.jpeg) |
| 접지 상태에서 Space | 캐릭터가 떠오르며 그림자와 분리됩니다. 로그에 `Idle → Jump → Idle`과 점프 재생 호출이 남았습니다. W·위 화살표 짧은 입력 반복으로는 걷기 전이와 장거리 이동을 확인할 수 없었습니다. | [점프](../build/parity/stage-0/captures/11-jump.jpeg) |
| 게임 진행 중 숫자 2, 이후 R | 숫자 2에서 HUD가 Lv.2로 바뀌고 모델과 카메라가 보간됩니다. R 이후 HUD는 Lv.1이고 카메라 구도는 첫 Lv.1 프레임과 달랐습니다. | [Lv.2](../build/parity/stage-0/captures/12-direct-growth.jpeg) · [R 이후](../build/parity/stage-0/captures/14-reset.jpeg) |
| 정지 위치 주변 젤리 접촉 | 원본 로그에 RGB 변화량 `(40, 40, -40)`과 색 조합 재생 호출이 기록됐습니다. 별도 캡처에 청록 젤리가 플레이어 주변에 접근한 상태가 남았습니다. 로그의 흡수 처리와 이 정지 프레임은 서로 다른 시점입니다. | [접근한 젤리](../build/parity/stage-0/captures/15-before-timeout.jpeg) · [첫 실행 로그](../build/parity/stage-0/player-run2.log) |
| 우측 물음표 클릭 후 X | WASD·Space와 색·크기·우유·저울 안내가 표시됩니다. 약 13초간 도움말을 연 구간은 복귀 후 표시된 남은 시간에서 제외됐고, 그 사이에도 소환 기계 활동이 로그에 기록됐습니다. | [도움말](../build/parity/stage-0/captures/16-in-game-help.jpeg) · [닫은 뒤 HUD](../build/parity/stage-0/captures/17-help-closed.jpeg) |
| 빨강 Lv.5 판에서 시작 후 조작 없이 제한 시간이 끝날 때까지 대기 | 실패 연출 뒤 `FAIL` 결과, 회색 별 3개, ‘다시 하기’와 ‘게임 종료’가 표시됐습니다. 결과 항목에 ‘120초 이내 클리어하기’가 있습니다. | [실패 결과](../build/parity/stage-0/captures/33-run3-timeout-result.jpeg) · [실행 로그](../build/parity/stage-0/player-run3.log) |
| 실패 화면 또는 설정에서 ‘다시 하기’ | 프롤로그를 거치지 않고 새 Game 세션이 열립니다. 첫 플레이어 색·레벨·타이머가 초기화되고, 다음 실행의 목표가 다시 정해집니다. | [실패 화면에서 재시작](../build/parity/stage-0/captures/35-run3-restart-spawn.jpeg) · [설정에서 재시작](../build/parity/stage-0/captures/44-dda-fail-run-start.jpeg) |
| 실패 화면의 ‘게임 종료’ | 창이 사라지고 로그에 정상적인 엔진 종료 과정이 남았습니다. 같은 프로세스에서 타이틀으로 돌아가는 조작 경로는 확인하지 못했습니다. | [종료 직전](../build/parity/stage-0/captures/46-dda-timeout-result.jpeg) · [종료 로그](../build/parity/stage-0/player-run3.log) |

## 초기 상태와 실행별 편차

첫 정상 실행(전체 화면)에서 **초록 Lv.4**, 창 모드 첫 판에서 **빨강 Lv.5**, 실패 후 재시작에서 **노랑 Lv.5**, 설정에서 다시 시작한 판에서 **노랑 Lv.4**, 별도 창 모드 실행에서 **파랑 Lv.4**가 표시됐습니다. 같은 창 모드에서 게임 진입 약 3∼4초 후의 HUD는 02:26, 흰색 Lv.1, 시작 위치와 초기 미니맵 구도가 일치했습니다. 젤리 출현 위치와 색은 캡처 시점에 따라 달랐습니다. Unity 실행 로그에는 기계 파츠별 무작위 재질 적용과 소환 작업이 기록돼 있습니다.

이 다섯 판은 포팅 비교 시 초기 목표를 주입하는 표본으로 사용합니다. 전체 난수 분포, 개별 AI 목적지 및 소환별 선택 순서는 측정이 남아 있습니다. [비교 입력과 영상 목록](../build/parity/stage-0/observations.json) · [입력·캡처 시각 JSONL](../build/parity/stage-0/captures/events.jsonl)

## 사용자 직접 플레이 관전

기준 압축본에서 검증한 실행 파일을 1280×720 창으로 열었습니다. 사용자가 직접 플레이한 판의 목표는 파랑 Lv.5였습니다. 녹화는 초당 30프레임이며, 사용자 조작 중 게임 창만 녹화했습니다. [이동·흡수·첫 성장 영상](../build/parity/stage-0/manual-run-01/manual-movement-growth.mp4)

| 관찰 항목 | 검증 결과 |
| --- | --- |
| 연속 이동과 점프 | 캐릭터가 시작 위치를 벗어나 장애물 사이로 이동했고 추적 카메라와 미니맵도 함께 갱신됐습니다. 로그에서 `Idle → Move`, `Move → Jump`, `Jump → Idle`을 확인했습니다. [이동 장면](../build/parity/stage-0/manual-run-01/manual-movement.jpeg) |
| 젤리 흡수와 자연 성장 | 첫 크기 증가 호출 전에 흡수의 RGB 로그가 5회 기록됐고 HUD는 Lv.1에서 Lv.2로 바뀌었습니다. 크기 증가 호출이 기록된 시점의 누적 흡수 로그는 5, 10, 15, 20마리 등으로 5마리 간격이었습니다. [Lv.1](../build/parity/stage-0/manual-run-01/before-first-growth.png) · [Lv.2](../build/parity/stage-0/manual-run-01/after-first-growth.png) · [실행 로그](../build/parity/stage-0/manual-run-01/player.log) |
| 저울과 결과 | 저울이 눌린 로그가 기록됐고 해당 판은 이후 시간 초과로 별 0개를 표시했습니다. 목표 색과 크기를 각각 충족했을 때의 성공 결과는 이 판에서 확인하지 못했습니다. [결과 화면](../build/parity/stage-0/manual-run-01/manual-result-attempt1.jpeg) |

**이식 결정**　초기 포팅은 기준 빌드의 목표 색과 정확한 목표 레벨, 저울 판정, 150초 제한과 120초 별 판정을 재현합니다. 클리어 난이도와 조건 조정은 원본 동작을 이식한 뒤 별도 밸런스 작업으로 다룹니다. 이 결정은 사용자가 직접 플레이한 뒤 정했습니다.

## 기준 실행 코드와 현재 Unity 소스의 차이

기준 압축본에 들어 있는 `Assembly-CSharp.dll`의 SHA-256은 `c3fd6e49da62bf994903018babd24f1d369bb646fb050f265a01ddcee47cfdb4`입니다. 압축을 푼 DLL에서 IL을 읽어 아래 동작을 확인했습니다.

| 검증 항목 | 기준 빌드 근거와 이식 기준 |
| --- | --- |
| 제한 시간 | 기준 화면이 02:29부터 감소하고 종료에서 실패합니다. 현재 `Game.unity`의 150초 설정과 일치합니다. |
| 120초와 결과 별 | 기준 실패 화면에 120초 조건이 표시됩니다. 기준 `ClearJudge.JudgeClear`는 판정 시점의 `DataManager.currentColor`를 분류하고 `DataManager.playerCurrentScaleLevel`을 목표 레벨과 비교합니다. 두 값이 모두 목표와 일치하면 경과 시간이 기준 이하일 때 별 3개, 초과일 때 별 2개를 설정하고 결과를 즉시 엽니다. 현재 소스는 에필로그 클릭과 페이드 이후에 별을 계산합니다. 성공 화면의 실제 플레이 캡처와 120초 전후 실측은 남아 있습니다. |
| 흡수 한 번과 점수 | 기준 `JellyColliderAbsorb.OnAbsorbed`가 `PlayerColorAbsorb.AbsorbColor`를 호출합니다. 그 함수의 IL은 점수에 100을 더합니다. 현재 소스처럼 `PlayerAbsorber`, `PlayerAbsorbingManager`, `PlayerColorVisual`, `PlayerScaleController`로 나뉘어 있지 않습니다. |
| 흡수와 색 갱신 | 기준에도 고정 갱신과 트리거 유지에서 흡수 타이머를 누적하는 코드가 있습니다. 시스템 색, 보간 이후 표시 색, 저울이 읽는 현재 색을 별도 상태로 비교합니다. 연속 흡수와 보간 중 저울 진입의 세부 시간 측정은 남아 있습니다. |
| 자연 성장 | 기준 실행 코드는 누적 수를 `scaleLevelUpExp`와 비교합니다. 현재 씬 데이터는 5이며, 사용자 직접 플레이에서도 첫 흡수 5회 뒤 Lv.1에서 Lv.2로 바뀐 것을 확인했습니다. |
| R·숫자 1∼5·O | 기준 실행 코드에서 모든 키 분기를 확인했습니다. R과 숫자 2·3은 화면에서 확인했습니다. O는 저울 밖에서도 목표 색과 레벨을 내부 데이터에 대입합니다. 저울이 끝까지 눌리면 그 시점의 값을 판정합니다. 저울 밖에서 O를 눌렀을 때 즉시 성공 결과가 표시되지 않는 것을 실행에서 확인했습니다. |
| 이동 상태 | 기준 빌드의 `PlayerController`는 `BaseFSM`에 연결되며, 로그에도 상태 전이가 남습니다. 현재 Unity 소스에는 별도 State 클래스들이 있습니다. 기본 입력과 이동 상태는 기준 실행이 사용하는 순서로 비교합니다. |
| NavMesh | 기준 빌드는 Game 진입 시 일부 에이전트에 `Failed to create agent because there is no valid NavMesh`를 기록합니다. 경고가 나온 사례와 이후 화면에서 관찰되는 소환·이동을 구분해야 합니다. |

## 완료 범위

- 압축본 검증, 캡처 환경, 주요 화면과 입력 기록, 초기 목표 표본, 연속 이동, 흡수와 자연 성장을 확보했습니다.
- 저울 성공, 별 2·3개가 갈리는 시간 경계, 타이틀 복귀와 전체 난수 분포는 실행에서 추가 확인할 항목입니다. 초기 이식에서 성공 조건을 구현할 때는 기준 실행 코드에서 확인한 판정과 결과 전환을 사용합니다.
- 로컬 증거는 Git에서 제외되는 `build/parity/stage-0/`에 보관했습니다. 이식 코드에는 변경을 적용하지 않았습니다.
