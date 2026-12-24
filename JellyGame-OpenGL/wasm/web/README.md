# JellyPang 웹 싱글플레이 WASM 시험판

JellyPang `5004a7679d6263f6e76260d82e916770a05bc1f7`의 웹 화면에 앱과 같은 C++ 싱글플레이 판정을 연결합니다. 기본 주소의 멀티플레이 진입 동작을 유지합니다. `/?single=wasm`에서만 싱글플레이로 시작하고 모드 전환 버튼을 표시합니다.

## S22 검증 후 변경 사항

2026년 12월 24일 수정본입니다. 이전 ZIP의 SHA-256 앞 12자리는 `5129a7627482`입니다. 기존 시험판을 이미 적용했다면 이전 패치의 원본을 보관하고 아래 되돌리기 절차로 패치만 해제한 뒤 새 패치를 적용합니다. `public/wasm-single/` 런타임과 콘텐츠는 동일합니다.

첫 스냅숏이 오기 전까지 **싱글플레이 준비 중…**을 표시하고 게임 입력을 막습니다. 이때 `window.__jellyDebug.isRestarting()`은 참이고 `getStatus()` 및 `getPlayerPos()`는 `null`입니다. 새 월드가 준비되면 0점과 초깃값을 사용합니다. 통합 코드에서 디버그 상태를 읽을 때 준비 중에는 직전 경기의 상태를 재사용하지 마세요.

## 적용

ZIP과 같은 이름의 `.sha256`을 같은 폴더에 놓고 ZIP을 먼저 확인합니다. 압축을 푼 폴더를 JellyPang 저장소와 나란히 `single-kit`으로 둡니다. 코어 저장소와 Emscripten은 필요 없습니다.

```sh
sha256sum -c JellyGame-Web-Single-WASM-Stage10.zip.sha256
unzip JellyGame-Web-Single-WASM-Stage10.zip -d single-kit
(cd single-kit && sha256sum -c SHA256SUMS)
cd JellyPang
git apply --check ../single-kit/JellyPang-Single.patch
git apply ../single-kit/JellyPang-Single.patch
cp -R ../single-kit/public/wasm-single JellyGameWeb-main/public/
cd JellyGameWeb-main
npm ci
npm run build
```

Windows에서는 PowerShell의 `Get-FileHash .\JellyGame-Web-Single-WASM-Stage10.zip -Algorithm SHA256`으로 해시를 비교하고 압축을 풉니다. 저장소 루트에서 위의 두 `git apply` 명령을 실행한 뒤 복사할 때는 `Copy-Item -Recurse ..\single-kit\public\wasm-single .\JellyGameWeb-main\public\`을 사용합니다. 기존 `wasm-single` 폴더가 있으면 이전 버전 파일이 섞이지 않게 별도로 보관합니다. 패치 검사가 실패하면 현재 웹 소스와 기준 커밋의 변경점을 먼저 확인합니다.

## 실행과 확인

1. 웹 폴더에서 `npm run preview -- --host 127.0.0.1`으로 정적 서버를 띄우고 표시된 주소에 `/?single=wasm`을 붙입니다. 파일을 직접 여는 방식은 모듈 워커를 지원하지 않습니다. 싱글플레이에는 방 서버가 필요 없습니다.
2. START를 눌러 프롤로그를 지나면 워커 한 개가 월드를 만듭니다. 개발자 도구에서 `/wasm-single/` 아래 모듈과 콘텐츠가 모두 200인지 확인합니다. `.mjs`는 JavaScript, `.wasm`은 `application/wasm`, `.jgm`은 바이너리로 제공해야 합니다. 파일명의 `#`는 HTTP 요청에서만 `%23`으로 바뀝니다.
3. 방향키 또는 WASD로 이동하고 지면에서 Space를 한 번 누릅니다. `window.__jellyDebug.getSingle()`의 `jumps`가 1 증가합니다. `absorbed`는 흡수 이벤트 수입니다. 점수는 `window.__jellyDebug.getStatus().score`로 봅니다. Esc 설정에서 정지, 재시작 후 초기 위치·점수·입력, 도움말에서 남은 시간 유지, 시간 만료 후 실패 화면을 확인합니다.
4. 2인 전환 시험은 빌드한 웹을 서비스하는 JellyPang의 기존 .NET 서버에서 진행합니다. 저장소 루트에서 `dotnet run --project WebsocketServer/WebsocketServer --no-launch-profile --urls http://127.0.0.1:5000`으로 시작합니다. 첫 창은 `http://127.0.0.1:5000/?single=wasm`, 두 번째 창은 기본 주소로 엽니다.
5. 첫 창에서 Tab 메뉴로 타이틀에 돌아와 **멀티플레이로 전환**을 누릅니다. 두 창의 닉네임을 다르게 설정하고 같은 방을 선택합니다. 두 창 모두 START, 준비, 클래식 투표를 거쳐 경기로 들어갑니다. 양쪽에서 `getSingle()`이 `null`인지 확인합니다. 타이틀로 나와 **싱글플레이로 전환**을 누르고 새로 시작합니다. 새 워커에 이전 입력·점수·젤리가 남지 않아야 합니다.

## 범위와 제한

- 웹 화면, 카메라, 입력과 효과는 TypeScript가 담당합니다. 오프라인에서는 `Game.advance()`를 호출하지 않습니다. 초기화나 실행이 실패하면 오류를 표시하고 새로고침을 안내합니다. 진행 중인 게임을 다른 판정기로 넘기지 않습니다.
- 이 패치는 기존 JellyPang 멀티플레이를 유지합니다. 웹 호스트용 WASM, 전용 서버, 앱 호스트의 배정 및 중계 코드는 별도 작업입니다. 9단계 호스트 실험용 파일과 섞지 마세요.
- 시드 47의 7,578개 기록에서 Linux와 Node WASM의 플레이어 상태와 점수는 같았습니다. 초콜릿 접촉과 일부 물체의 자세에는 차이가 있습니다. S22 Chrome에서 이동과 점프, 실패 화면, 재시작, PC와의 2인 클래식 전환을 확인했습니다. 저울 성공은 별도 시험 모듈에서 확인했습니다. 실제 게임의 성공 화면과 다른 기기 검증이 남아 있어 기본 경로 전환은 보류합니다.
- 기본 주소로 접속하면 기존 멀티플레이를 사용합니다. 소스 적용을 되돌릴 때는 로컬 수정 여부를 확인하고 저장소 루트에서 `git apply -R --check ../single-kit/JellyPang-Single.patch`가 통과한 후 `git apply -R ../single-kit/JellyPang-Single.patch`를 실행합니다. 추가한 `public/wasm-single`만 배포 대상에서 빼고 웹을 다시 빌드합니다.
