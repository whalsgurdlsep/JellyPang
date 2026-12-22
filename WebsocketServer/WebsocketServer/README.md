# WebsocketServer — 젤리팡 통합 게임 · 채팅 · 매치 API 서버

ASP.NET Core (`.NET 7`) 네이티브 `System.Net.WebSockets` 기반 통합 서버입니다.  
전체 아키텍처, 게임 모드 4종(`classic`, `eat_battle`, `survival`, `color_paint`), 클라이언트 분리 개발 방법, REST API 규격은 상위 [README.md](../../README.md)를 참고해 주세요.

## 실행 방법

```powershell
# 로컬 전용
dotnet run

# LAN / 와이파이 멀티플레이 허용
dotnet run --urls "http://0.0.0.0:5000"
```

- 클라이언트는 상위 `JellyGameWeb-main/dist` 빌드 결과를 자동 탐색해 정적 서빙합니다(`npm.cmd run build` 필요).
- 클라이언트 개발 중에는 `JellyGameWeb-main`에서 `npm.cmd run dev`로 실행하면 `/api`, `/ws`가 이 서버(`localhost:5000`)로 자동 프록시됩니다.

## 주요 엔드포인트

- **젤리팡 게임**: `http://localhost:5000/` (`WS /ws/jelly`)
- **통합 채팅창**: `http://localhost:5000/chat.html` (`WS /ws`)
- **상태 API**: `GET http://localhost:5000/api/status`
- **방/모드/시간 API**: `/api/rooms`, `/api/modes`, `/api/time`
