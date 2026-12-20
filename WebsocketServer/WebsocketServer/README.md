# WebsocketServer — 젤리팡 통합 게임 · 채팅 · 매치 API 서버

ASP.NET Core (`.NET 7`) 네이티브 `System.Net.WebSockets` 기반 통합 서버입니다.  
전체 아키텍처, 게임 모드(클래식 / 잡아먹기), 투표·룰렛·`3·2·1` 플로우, REST API 규격은 상위 [README.md](../../README.md)를 참고해 주세요.

## 빠른 실행

```powershell
# 로컬 전용
dotnet run

# LAN / 와이파이 멀티플레이 허용
dotnet run --urls "http://0.0.0.0:5000"
```

- **젤리팡 게임**: `http://localhost:5000/`
- **통합 채팅창**: `http://localhost:5000/chat.html`
- **상태 API**: `GET http://localhost:5000/api/status`
- **방/모드/시간 API**: `/api/rooms`, `/api/modes`, `/api/time`
