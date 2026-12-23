# WebsocketServer — 범용 방 기반 WebSocket 에코/릴레이 서버

ASP.NET Core (`.NET 7`) 네이티브 `System.Net.WebSockets` 기반 **게임 무관(Game-Agnostic) 순수 방 에코/릴레이 서버**입니다.  
게임 규칙·모드·물리·좌표 판정은 모두 클라이언트(방장 권한)가 수행하며, 서버는 방 관리·방장 자동 선출/승계·메시지 릴레이·채팅 중계만 담당합니다.

자세한 아키텍처와 프로토콜 규격은 상위 [README.md](../../README.md)를 참고하세요.

## 실행 방법

```powershell
# 로컬 전용
dotnet run

# LAN / 와이파이 멀티플레이 허용
dotnet run --urls "http://0.0.0.0:5000"
```

- 클라이언트는 상위 `JellyGameWeb-main/dist` 빌드 결과를 자동 탐색해 정적 서빙합니다(`npm.cmd run build` 필요).
- 개발 중에는 `JellyGameWeb-main`에서 `npm.cmd run dev`로 실행하면 `/api`, `/ws`가 `localhost:5000`으로 자동 프록시됩니다.

## 주요 엔드포인트

- **게임 클라이언트**: `http://localhost:5000/`
- **범용 릴레이 WebSocket**: `WS /ws/relay` (별칭: `WS /ws/jelly`)
- **통합 채팅창**: `http://localhost:5000/chat.html` (`WS /ws`)
- **REST API**: `GET /api/status`, `GET/POST /api/rooms`, `GET /api/time`
