(() => {
  const canvas = document.getElementById("game-canvas");
  const ctx = canvas.getContext("2d");
  const minimapCanvas = document.getElementById("minimap-canvas");
  const minimapCtx = minimapCanvas.getContext("2d");

  const joinOverlay = document.getElementById("join-overlay");
  const joinForm = document.getElementById("join-form");
  const nicknameInput = document.getElementById("nickname-input");
  const colorPickerEl = document.getElementById("color-picker");
  const joinError = document.getElementById("join-error");

  const gameoverOverlay = document.getElementById("gameover-overlay");
  const gameoverKiller = document.getElementById("gameover-killer");
  const statMass = document.getElementById("stat-mass");
  const statKills = document.getElementById("stat-kills");
  const respawnBtn = document.getElementById("respawn-btn");

  const hud = document.getElementById("hud");
  const wsDot = document.getElementById("ws-dot");
  const hudName = document.getElementById("hud-name");
  const hudPlayers = document.getElementById("hud-players");
  const hudMass = document.getElementById("hud-mass");
  const hudKills = document.getElementById("hud-kills");
  const leaderboardList = document.getElementById("leaderboard-list");
  const killFeed = document.getElementById("kill-feed");
  const chatLog = document.getElementById("chat-log");
  const chatForm = document.getElementById("chat-form");
  const chatInput = document.getElementById("chat-input");

  const COLORS = [
    "#5b7cfa", "#34d399", "#f472b6", "#fbbf24", "#38bdf8",
    "#a78bfa", "#fb7185", "#2dd4bf", "#fb923c", "#4ade80"
  ];

  let selectedColor = COLORS[Math.floor(Math.random() * COLORS.length)];
  let socket = null;
  let pingTimer = null;
  let inputTimer = null;

  let myId = null;
  let myNickname = "";
  let isAlive = false;
  let worldWidth = 2400;
  let worldHeight = 2400;

  // 보간용 엔티티 맵
  const renderPlayers = new Map();
  const renderSquares = new Map();
  const particles = [];

  // 카메라 상태
  const camera = {
    x: worldWidth / 2,
    y: worldHeight / 2,
    zoom: 1
  };

  // 입력 상태 (마우스 + 키보드)
  const mouse = {
    x: window.innerWidth / 2,
    y: window.innerHeight / 2,
    active: false
  };
  const keys = new Set();

  // 색상 선택기 렌더링
  function initColorPicker() {
    colorPickerEl.innerHTML = "";
    for (const color of COLORS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `color-swatch${color === selectedColor ? " selected" : ""}`;
      btn.style.background = color;
      btn.title = color;
      btn.addEventListener("click", () => {
        selectedColor = color;
        for (const el of colorPickerEl.children) {
          el.classList.remove("selected");
        }
        btn.classList.add("selected");
      });
      colorPickerEl.appendChild(btn);
    }
  }

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.floor(window.innerWidth * dpr);
    canvas.height = Math.floor(window.innerHeight * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function getWsUrl() {
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    return `${proto}//${location.host}/ws/game`;
  }

  function sendJson(obj) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify(obj));
  }

  function spawnBurst(x, y, color, count = 8) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 140;
      particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 2.5 + Math.random() * 4,
        color,
        life: 0.45 + Math.random() * 0.25,
        maxLife: 0.7
      });
    }
  }

  function appendChatLine(sender, color, content, isSystem = false) {
    const div = document.createElement("div");
    div.className = `chat-line${isSystem ? " system" : ""}`;

    if (isSystem) {
      div.textContent = content;
    } else {
      const nameSpan = document.createElement("span");
      nameSpan.className = "chat-sender";
      nameSpan.style.color = color || "#93c5fd";
      nameSpan.textContent = `${sender}:`;

      const textSpan = document.createElement("span");
      textSpan.textContent = content;

      div.appendChild(nameSpan);
      div.appendChild(textSpan);
    }

    chatLog.appendChild(div);
    while (chatLog.children.length > 40) {
      chatLog.removeChild(chatLog.firstChild);
    }
    chatLog.scrollTop = chatLog.scrollHeight;
  }

  function showKillToast(text) {
    const toast = document.createElement("div");
    toast.className = "kill-toast";
    toast.textContent = text;
    killFeed.appendChild(toast);
    setTimeout(() => {
      toast.remove();
    }, 3600);
  }

  function renderLeaderboard(entries) {
    leaderboardList.innerHTML = "";
    entries.forEach((entry, idx) => {
      const li = document.createElement("li");
      li.className = `lb-item${entry.id === myId ? " me" : ""}`;

      const rank = document.createElement("span");
      rank.className = "lb-rank";
      rank.textContent = `${idx + 1}.`;

      const dot = document.createElement("span");
      dot.className = "lb-dot";
      dot.style.background = entry.color;

      const name = document.createElement("span");
      name.className = "lb-name";
      name.textContent = entry.name;

      const score = document.createElement("span");
      score.className = "lb-score";
      score.textContent = String(entry.mass);

      li.append(rank, dot, name, score);
      leaderboardList.appendChild(li);
    });
  }

  function applyStateSnapshot(msg) {
    const serverPlayers = msg.players || [];
    const serverSquares = msg.squares || [];
    const seenPlayers = new Set();
    const seenSquares = new Set();

    hudPlayers.textContent = `${serverPlayers.length}명`;

    for (const p of serverPlayers) {
      seenPlayers.add(p.id);
      const existing = renderPlayers.get(p.id);
      if (existing) {
        existing.tx = p.x;
        existing.ty = p.y;
        existing.tr = p.r;
        existing.mass = p.mass;
        existing.kills = p.kills;
        existing.shield = p.shield;
        existing.name = p.name;
        existing.color = p.color;
      } else {
        renderPlayers.set(p.id, {
          id: p.id,
          name: p.name,
          color: p.color,
          x: p.x,
          y: p.y,
          r: p.r,
          tx: p.x,
          ty: p.y,
          tr: p.r,
          mass: p.mass,
          kills: p.kills,
          shield: p.shield
        });
      }

      if (p.id === myId) {
        hudMass.textContent = String(p.mass);
        hudKills.textContent = String(p.kills);
      }
    }

    // 사라진 플레이어(먹히거나 퇴장)에 파티클 효과
    for (const [id, p] of renderPlayers.entries()) {
      if (!seenPlayers.has(id)) {
        spawnBurst(p.x, p.y, p.color, 18);
        renderPlayers.delete(id);
      }
    }

    for (const s of serverSquares) {
      seenSquares.add(s.id);
      const existing = renderSquares.get(s.id);
      if (existing) {
        existing.tx = s.x;
        existing.ty = s.y;
        existing.ta = s.a;
        existing.s = s.s;
        existing.color = s.color;
      } else {
        renderSquares.set(s.id, {
          id: s.id,
          x: s.x,
          y: s.y,
          tx: s.x,
          ty: s.y,
          a: s.a,
          ta: s.a,
          s: s.s,
          color: s.color
        });
      }
    }

    // 먹힌 네모에 파티클 팝 효과
    for (const [id, sq] of renderSquares.entries()) {
      if (!seenSquares.has(id)) {
        spawnBurst(sq.x, sq.y, sq.color, 6);
        renderSquares.delete(id);
      }
    }

    if (msg.leaderboard) {
      renderLeaderboard(msg.leaderboard);
    }
  }

  function computeInputVector() {
    // 채팅 입력 중에는 이동 정지
    if (document.activeElement === chatInput || !isAlive) {
      return { dx: 0, dy: 0 };
    }

    let kx = 0;
    let ky = 0;
    if (keys.has("KeyW") || keys.has("ArrowUp")) ky -= 1;
    if (keys.has("KeyS") || keys.has("ArrowDown")) ky += 1;
    if (keys.has("KeyA") || keys.has("ArrowLeft")) kx -= 1;
    if (keys.has("KeyD") || keys.has("ArrowRight")) kx += 1;

    if (kx !== 0 || ky !== 0) {
      const len = Math.hypot(kx, ky);
      return { dx: kx / len, dy: ky / len };
    }

    if (!mouse.active) {
      return { dx: 0, dy: 0 };
    }

    const cx = window.innerWidth / 2;
    const cy = window.innerHeight / 2;
    const vx = mouse.x - cx;
    const vy = mouse.y - cy;
    const dist = Math.hypot(vx, vy);
    const deadzone = 14;
    if (dist < deadzone) {
      return { dx: 0, dy: 0 };
    }

    // 커서가 가까우면 천천히, 멀면 최대 속도로 이동
    const maxControlDist = 140;
    const strength = Math.min(1, (dist - deadzone) / maxControlDist);
    return {
      dx: (vx / dist) * strength,
      dy: (vy / dist) * strength
    };
  }

  function connectAndJoin(nickname) {
    myNickname = nickname;
    joinError.hidden = true;

    if (socket && socket.readyState === WebSocket.OPEN) {
      sendJson({ type: "join", nickname: myNickname, color: selectedColor });
      return;
    }

    socket = new WebSocket(getWsUrl());

    socket.addEventListener("open", () => {
      wsDot.classList.remove("offline");
      sendJson({ type: "join", nickname: myNickname, color: selectedColor });

      clearInterval(pingTimer);
      pingTimer = setInterval(() => sendJson({ type: "ping" }), 20000);

      clearInterval(inputTimer);
      inputTimer = setInterval(() => {
        if (!isAlive) return;
        const vec = computeInputVector();
        sendJson({
          type: "input",
          dx: Number(vec.dx.toFixed(3)),
          dy: Number(vec.dy.toFixed(3))
        });
      }, 33);
    });

    socket.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case "welcome":
          myId = msg.playerId;
          myNickname = msg.sender || myNickname;
          worldWidth = msg.worldWidth || 2400;
          worldHeight = msg.worldHeight || 2400;
          isAlive = true;

          hudName.textContent = myNickname;
          joinOverlay.hidden = true;
          gameoverOverlay.hidden = true;
          hud.hidden = false;
          break;

        case "state":
          applyStateSnapshot(msg);
          break;

        case "eliminated":
          isAlive = false;
          gameoverKiller.textContent = `${msg.killer || "다른 플레이어"} 님에게 먹혔습니다.`;
          statMass.textContent = String(msg.finalMass ?? 0);
          statKills.textContent = String(msg.kills ?? 0);
          gameoverOverlay.hidden = false;
          break;

        case "kill_feed":
          showKillToast(msg.content || "");
          appendChatLine("", "", msg.content || "", true);
          break;

        case "chat":
          appendChatLine(msg.sender || "?", msg.color, msg.content || "", false);
          break;

        case "system":
          appendChatLine("", "", msg.content || "", true);
          break;
      }
    });

    socket.addEventListener("close", () => {
      wsDot.classList.add("offline");
      clearInterval(pingTimer);
      clearInterval(inputTimer);
      if (isAlive) {
        appendChatLine("", "", "서버와의 연결이 끊어졌습니다.", true);
      }
    });

    socket.addEventListener("error", () => {
      if (!joinOverlay.hidden) {
        joinError.textContent = "게임 서버에 연결할 수 없습니다. 서버 실행 상태를 확인하세요.";
        joinError.hidden = false;
      }
    });
  }

  // 렌더링 루프 (60fps+)
  let lastFrameTime = performance.now();

  function drawGrid(w, h) {
    const gridSize = 80;
    const halfW = w / 2 / camera.zoom;
    const halfH = h / 2 / camera.zoom;

    const startX = Math.max(0, Math.floor((camera.x - halfW) / gridSize) * gridSize);
    const endX = Math.min(worldWidth, Math.ceil((camera.x + halfW) / gridSize) * gridSize);
    const startY = Math.max(0, Math.floor((camera.y - halfH) / gridSize) * gridSize);
    const endY = Math.min(worldHeight, Math.ceil((camera.y + halfH) / gridSize) * gridSize);

    ctx.strokeStyle = "rgba(99, 122, 184, 0.12)";
    ctx.lineWidth = 1;
    ctx.beginPath();

    for (let x = startX; x <= endX; x += gridSize) {
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
    }
    for (let y = startY; y <= endY; y += gridSize) {
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    // 아레나 경계선
    ctx.strokeStyle = "rgba(244, 63, 94, 0.7)";
    ctx.lineWidth = 5;
    ctx.strokeRect(0, 0, worldWidth, worldHeight);
  }

  function drawSquares() {
    for (const sq of renderSquares.values()) {
      ctx.save();
      ctx.translate(sq.x, sq.y);
      ctx.rotate(sq.a);

      const half = sq.s / 2;
      ctx.fillStyle = sq.color;
      ctx.shadowColor = sq.color;
      ctx.shadowBlur = 10;
      ctx.fillRect(-half, -half, sq.s, sq.s);

      ctx.shadowBlur = 0;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
      ctx.lineWidth = 1.2;
      ctx.strokeRect(-half, -half, sq.s, sq.s);
      ctx.restore();
    }
  }

  function drawPlayers(nowSec) {
    // 작은 원부터 먼저 그려 큰 원이 자연스럽게 덮어쓰도록 표시
    const sorted = Array.from(renderPlayers.values()).sort((a, b) => a.r - b.r);
    const me = myId ? renderPlayers.get(myId) : null;

    for (const p of sorted) {
      ctx.save();

      // 스폰 보호막(2.5초) 링
      if (p.shield) {
        const pulse = 0.5 + 0.5 * Math.sin(nowSec * 10);
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r + 7 + pulse * 3, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(103, 232, 249, ${0.45 + pulse * 0.4})`;
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 내가 먹을 수 있는 상대 / 나를 먹을 수 있는 상대 미묘한 외곽 힌트
      if (me && p.id !== me.id && !p.shield) {
        if (me.mass >= p.mass * 1.15) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r + 4, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(52, 211, 153, 0.55)";
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (p.mass >= me.mass * 1.15) {
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r + 4, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(244, 63, 94, 0.55)";
          ctx.lineWidth = 2;
          ctx.stroke();
        }
      }

      // 플레이어 원 본체
      const grad = ctx.createRadialGradient(
        p.x - p.r * 0.28,
        p.y - p.r * 0.28,
        p.r * 0.1,
        p.x,
        p.y,
        p.r
      );
      grad.addColorStop(0, "#ffffff55");
      grad.addColorStop(0.22, p.color);
      grad.addColorStop(1, p.color);

      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.fillStyle = grad;
      ctx.shadowColor = p.color;
      ctx.shadowBlur = p.id === myId ? 18 : 10;
      ctx.fill();

      ctx.shadowBlur = 0;
      ctx.lineWidth = Math.max(2.5, p.r * 0.06);
      ctx.strokeStyle = p.id === myId ? "#ffffff" : "rgba(255, 255, 255, 0.55)";
      ctx.stroke();

      // 닉네임 및 크기 텍스트
      const nameFontSize = Math.max(12, Math.min(28, p.r * 0.42));
      ctx.font = `700 ${nameFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.lineWidth = 3;
      ctx.strokeStyle = "rgba(10, 13, 24, 0.85)";
      ctx.strokeText(p.name, p.x, p.y - nameFontSize * 0.2);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(p.name, p.x, p.y - nameFontSize * 0.2);

      const massFontSize = Math.max(10, Math.min(18, p.r * 0.28));
      ctx.font = `600 ${massFontSize}px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif`;
      ctx.fillStyle = "rgba(255, 255, 255, 0.85)";
      ctx.fillText(String(p.mass), p.x, p.y + nameFontSize * 0.65);

      ctx.restore();
    }
  }

  function updateAndDrawParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const pt = particles[i];
      pt.life -= dt;
      if (pt.life <= 0) {
        particles.splice(i, 1);
        continue;
      }

      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.vx *= 0.94;
      pt.vy *= 0.94;

      const alpha = Math.max(0, pt.life / pt.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = pt.color;
      ctx.fillRect(pt.x - pt.size / 2, pt.y - pt.size / 2, pt.size, pt.size);
      ctx.restore();
    }
  }

  function drawMinimap() {
    const mw = minimapCanvas.width;
    const mh = minimapCanvas.height;
    minimapCtx.clearRect(0, 0, mw, mh);

    // 테두리
    minimapCtx.strokeStyle = "rgba(148, 163, 184, 0.25)";
    minimapCtx.strokeRect(0.5, 0.5, mw - 1, mh - 1);

    // 플레이어 점
    for (const p of renderPlayers.values()) {
      const mx = (p.x / worldWidth) * mw;
      const my = (p.y / worldHeight) * mh;
      const mr = Math.max(2.5, Math.min(7, (p.r / worldWidth) * mw * 2.2));

      minimapCtx.beginPath();
      minimapCtx.arc(mx, my, mr, 0, Math.PI * 2);
      minimapCtx.fillStyle = p.id === myId ? "#ffffff" : p.color;
      minimapCtx.fill();
    }
  }

  function frame(now) {
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    const lerpFactor = Math.min(1, dt * 16);

    for (const p of renderPlayers.values()) {
      p.x += (p.tx - p.x) * lerpFactor;
      p.y += (p.ty - p.y) * lerpFactor;
      p.r += (p.tr - p.r) * lerpFactor;
    }

    for (const sq of renderSquares.values()) {
      sq.x += (sq.tx - sq.x) * lerpFactor;
      sq.y += (sq.ty - sq.y) * lerpFactor;
      sq.a += (sq.ta - sq.a) * lerpFactor;
    }

    // 카메라 추적 및 크기에 따른 자연스러운 줌아웃
    const me = myId ? renderPlayers.get(myId) : null;
    if (me) {
      camera.x += (me.x - camera.x) * Math.min(1, dt * 10);
      camera.y += (me.y - camera.y) * Math.min(1, dt * 10);
      const targetZoom = Math.max(0.42, Math.min(1.05, 1.18 - Math.pow(me.r / 28, 0.45) * 0.24));
      camera.zoom += (targetZoom - camera.zoom) * Math.min(1, dt * 4);
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    ctx.fillStyle = "#0b0e17";
    ctx.fillRect(0, 0, w, h);

    ctx.save();
    ctx.translate(w / 2, h / 2);
    ctx.scale(camera.zoom, camera.zoom);
    ctx.translate(-camera.x, -camera.y);

    drawGrid(w, h);
    drawSquares();
    updateAndDrawParticles(dt);
    drawPlayers(now / 1000);

    ctx.restore();

    if (!hud.hidden) {
      drawMinimap();
    }

    requestAnimationFrame(frame);
  }

  // 이벤트 바인딩
  window.addEventListener("resize", resizeCanvas);

  window.addEventListener("mousemove", (e) => {
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.active = true;
  });

  window.addEventListener("touchmove", (e) => {
    if (e.touches.length > 0) {
      mouse.x = e.touches[0].clientX;
      mouse.y = e.touches[0].clientY;
      mouse.active = true;
    }
  }, { passive: true });

  window.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !hud.hidden && gameoverOverlay.hidden && document.activeElement !== chatInput) {
      e.preventDefault();
      chatInput.focus();
      return;
    }
    if (e.key === "Escape" && document.activeElement === chatInput) {
      chatInput.blur();
      return;
    }
    if (document.activeElement === chatInput || document.activeElement === nicknameInput) {
      return;
    }
    keys.add(e.code);
  });

  window.addEventListener("keyup", (e) => {
    keys.delete(e.code);
  });

  joinForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const nickname = nicknameInput.value.trim();
    if (!nickname) {
      joinError.textContent = "닉네임을 입력해 주세요.";
      joinError.hidden = false;
      return;
    }
    connectAndJoin(nickname);
  });

  respawnBtn.addEventListener("click", () => {
    sendJson({ type: "respawn", nickname: myNickname, color: selectedColor });
  });

  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = chatInput.value.trim();
    if (text) {
      sendJson({ type: "chat", content: text });
    }
    chatInput.value = "";
    chatInput.blur();
  });

  initColorPicker();
  resizeCanvas();
  requestAnimationFrame(frame);
})();
