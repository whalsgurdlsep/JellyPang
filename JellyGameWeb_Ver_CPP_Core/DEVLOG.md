# JellyGameWeb 개발 및 트러블슈팅 로그 (DEVLOG)

Unity 3D 프로젝트(`D:\Git\JellyGameProject`)를 웹(Vite + TypeScript + Three.js)으로 모작하면서 발생한 문제, 원인 분석, 해결 내역을 기록합니다.

---

## [001] Unity 씬 추출 시 모델 스케일 100배 팽창 및 좌우 반전 불일치
- **날짜 / 관련 커밋**: 2026-12-02 / `9ab586b`
- **기대와 달랐던 점 (증상)**:
  - `Game.unity` 좌표를 그대로 Three.js에 배치하자 주 지형(`plate.fbx`)과 플레이어·저울·젤리 위치가 어긋나고, 모델 크기가 100배 이상 크게 로드됨.
- **원인**:
  - Three.js `FBXLoader`는 cm 단위로 로드(100배)되는 반면 Unity는 0.01 스케일로 임포트함.
  - Unity는 오른손 좌표계 FBX를 임포트할 때 X축을 반전(`-x`)해 왼손 좌표계로 변환하지만 Three.js는 오른손 좌표계를 유지함.
- **해결 및 변경 내용**:
  - [scripts/import-unity-assets.mjs](scripts/import-unity-assets.mjs), [src/game/AssetLoader.ts](src/game/AssetLoader.ts): 모든 FBX 스케일에 `0.01` 보정, Unity 월드 좌표 `(x, y, z)` → Three.js `(-x, y, z)` 및 쿼터니언 `(x, -y, -z, w)` 변환 적용.
- **배운 점 (AI 협업 회고)**:
  - 엔진 간 좌표계(왼손 vs 오른손)와 FBX 단위 차이는 씬 파싱 직후 지형 Raycast 검증으로 즉시 확인해야 시행착오를 줄일 수 있음.

---

## [002] 1차 성능 최적화: 지형 Raycast CPU 병목 및 프로파일러 구축
- **날짜 / 기준 백업**: 2026-12-03 / [docs/state_backup_before_gpu_opt.md](docs/state_backup_before_gpu_opt.md)
- **기대와 달랐던 점 (증상)**:
  - 3D 씬 진입 직후 심각한 프레임 드랍(렉) 발생.
- **원인**:
  - `plate.fbx`(300,960 tris) + 추가 타일 41개(118,080 tris) = 약 41.9만 삼각형 전체에 매 프레임 `Raycaster` 실행.
  - `MeshPhysicalMaterial` 다수 사용, `2048×2048` 그림자 패스 이중 렌더링, 초콜릿 강 `48×48` 버텍스 매 프레임 CPU 수정.
- **해결 및 변경 내용**:
  - [src/game/WorldPhysics.ts](src/game/WorldPhysics.ts): `16×16` 2D 공간 해시 그리드 및 평면 타일 O(1) 높이 조회(`flatFastHits`) 구현.
  - [src/game/JellyManager.ts](src/game/JellyManager.ts): 카메라 줌(`orthoSize`) 연동 동적 거리 컬링 적용.
  - [src/game/Profiler.ts](src/game/Profiler.ts): 180프레임 스택 타임라인, WebGL2 GPU 타이머, 컬링 감사, A/B 토글(`Frustum`, `DistCull`, `Shadow`) 탑재.
- **결과**:
  - CPU 작업 합계 **1.60ms**까지 단축, 전체 메시 `96%` 컬링(`20/500`) 달성 확인.

---

## [003] 2차 GPU 최적화: Intel UHD 내장 GPU 9 FPS → GPU 시간 83.7% 단축
- **날짜 / 상태**: 2026-12-03 / 코드 적용 및 실측 완료 (커밋 기준: `9ab586b` 이후 워킹트리)
- **Before 스냅샷 (Intel UHD 내장 GPU)**:
  - **GPU**: `ANGLE (Intel, Intel(R) UHD Graphics (0x00009A60) Direct3D11 vs_5_0 ps_5_0, D3D11)`
  - **FPS / Frame**: `9 FPS (114.50ms)` | **GPU Time**: `80.55ms`
  - **CPU Breakdown**: `World 0.00ms, Jelly 0.20ms, Player 0.10ms, Render 1.30ms, UI 0.00ms`
  - **Draw Calls / Tris**: `66 calls / 70,708 tris`
  - **Culling**: `20/500 meshes rendered (Frustum culled 421, Distance culled 59; Jelly 5/64)`
  - **Estimated VRAM**: `182.4MB (Tex 127.7MB, Geo 31.7MB, RT 23.0MB)`
- **원인 분석**:
  1. WebGL GPU 시간 `80.55ms`: `antialias: true`(MSAA 4x) + 고해상도 버퍼(`RT 23.0MB`) + `1024×1024 PCFShadowMap` 그림자 패스 + `ACESFilmicToneMapping` + `MeshStandardMaterial` & 2K NormalMap으로 내장 GPU 필레이트 포화.
  2. 사라진 약 `32.35ms`: [src/style.css](src/style.css)의 `.hud-card` / `.modal-overlay`에 걸린 `backdrop-filter: blur`가 WebGL 캔버스 위에서 매 프레임 블러 합성을 유발.
- **해결 및 변경 내용**:
  - [src/style.css](src/style.css): `backdrop-filter: blur` 제거, 반투명 불투명도 상향(`0.90` / `0.82`).
  - [src/game/GameEngine.ts](src/game/GameEngine.ts): `antialias: false`, `pixelRatio = 1` + 내부 렌더 해상도 최대 `1280×720` 캡핑, `NoToneMapping`, 기본 실시간 그림자 패스 OFF(프로파일러 `Shadow: ON`으로 비교 가능).
  - [src/game/Player.ts](src/game/Player.ts): 실시간 그림자 대신 절차적 64×64 그라데이션 **Blob Shadow** 적용(점프 높이에 따라 크기·투명도 연동).
  - [src/game/AssetLoader.ts](src/game/AssetLoader.ts), [src/game/WorldBuilder.ts](src/game/WorldBuilder.ts): 미사용 2K NormalMap 5종 로딩 제거, `MeshStandardMaterial` → 경량 `MeshLambertMaterial` 전환.
- **After 스냅샷 (http://localhost:5173/ 실측)**:
  - **GPU**: `ANGLE (Intel, Intel(R) UHD Graphics (0x00009A60) Direct3D11 vs_5_0 ps_5_0, D3D11)`
  - **FPS / Frame**: `16 FPS (평균 16 · 1%Low 9, Frame 63.1ms)` | **GPU Time**: `13.10ms (79% / 60fps)`
  - **CPU Breakdown**: `Work 2.70ms (World 0.10ms, Jelly 0.00ms, Player 0.60ms, Render 1.70ms)`
  - **Draw Calls / Tris**: `13 calls / 26,106 tris`
  - **Culling**: `13/502 meshes rendered (97% 컬링 — Frustum 432, 거리 57; Jelly 8/65)`
  - **Estimated VRAM**: `106.1MB (Tex 69.2MB, Geo 31.7MB, RT 5.2MB)` | **JS Heap**: `81MB`

| 지표 | Before | After | 변화 |
|---|---|---|---|
| **GPU Time** | `80.55ms` | `13.10ms` | **-83.7% (6.1배 단축)** |
| **Draw Calls** | `66 calls` | `13 calls` | **-80.3%** |
| **Rendered Tris** | `70,708 tris` | `26,106 tris` | **-63.1%** |
| **Estimated VRAM** | `182.4MB` (`Tex 127.7`, `RT 23.0`) | `106.1MB` (`Tex 69.2`, `RT 5.2`) | **-41.8% (-76.3MB)** |
| **Culling 비율** | `96%` (`20/500`) | `97%` (`13/502`) | 정상 동작 유지 |
| **Frame / FPS (테스트 환경)** | `114.50ms` (`9 FPS`) | `63.10ms` (`16 FPS`) | GPU는 60fps 예산 내(`13.1ms`) 진입, 브라우저/D3D11 합성 간격(`~47ms`) 잔존 |

- **비고 (추가 관찰)**:
  - WebGL GPU 렌더링 시간 자체는 `80.55ms → 13.10ms`로 **60fps 예산(16.67ms) 이내**로 들어왔으나, 테스트 브라우저 환경(Intel UHD + D3D11)에서 `Frame` 간격(`63.1ms`)과 `GPU Time + CPU Work`(~15.8ms) 사이에 약 `47ms`의 rAF/프레젠트 대기가 남아 있음(일반 포그라운드 탭에서의 체감 FPS 확인 필요).
