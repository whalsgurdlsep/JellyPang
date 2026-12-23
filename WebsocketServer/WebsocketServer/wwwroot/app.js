(() => {
  const joinScreen = document.getElementById("join-screen");
  const chatScreen = document.getElementById("chat-screen");
  const joinForm = document.getElementById("join-form");
  const nicknameInput = document.getElementById("nickname-input");
  const roomInput = document.getElementById("room-input");
  const joinError = document.getElementById("join-error");

  const statusDot = document.getElementById("status-dot");
  const connectionStatus = document.getElementById("connection-status");
  const roomListEl = document.getElementById("room-list");
  const newRoomForm = document.getElementById("new-room-form");
  const newRoomInput = document.getElementById("new-room-input");
  const userListEl = document.getElementById("user-list");
  const userCountEl = document.getElementById("user-count");
  const meAvatarEl = document.getElementById("me-avatar");
  const meNicknameEl = document.getElementById("me-nickname");
  const meIdEl = document.getElementById("me-id");
  const disconnectBtn = document.getElementById("disconnect-btn");
  const reconnectBtn = document.getElementById("reconnect-btn");

  const currentRoomEl = document.getElementById("current-room");
  const wsUrlLabel = document.getElementById("ws-url-label");
  const messagesEl = document.getElementById("messages");
  const messageForm = document.getElementById("message-form");
  const messageInput = document.getElementById("message-input");
  const sendBtn = document.getElementById("send-btn");

  let socket = null;
  let pingTimer = null;
  let state = {
    clientId: "",
    nickname: "",
    room: "server-1",
    rooms: [],
    manualDisconnect: false
  };

  function getWebSocketUrl() {
    const protocol = location.protocol === "https:" ? "wss:" : "ws:";
    return `${protocol}//${location.host}/ws`;
  }

  function setStatus(status, label) {
    statusDot.className = "dot";
    if (status === "disconnected") statusDot.classList.add("disconnected");
    if (status === "connecting") statusDot.classList.add("connecting");
    connectionStatus.textContent = label;
    const isConnected = status === "connected";
    sendBtn.disabled = !isConnected;
    messageInput.disabled = !isConnected;
    reconnectBtn.hidden = isConnected;
  }

  function sendJson(payload) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(payload));
    return true;
  }

  function formatTime(isoString) {
    const date = isoString ? new Date(isoString) : new Date();
    return date.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" });
  }

  function scrollToBottom() {
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function appendSystemMessage(text) {
    const div = document.createElement("div");
    div.className = "msg-system";
    div.textContent = text;
    messagesEl.appendChild(div);
    scrollToBottom();
  }

  function appendErrorMessage(text) {
    const div = document.createElement("div");
    div.className = "msg-error";
    div.textContent = text;
    messagesEl.appendChild(div);
    scrollToBottom();
  }

  function appendChatMessage(msg) {
    const isOwn = msg.senderId === state.clientId;
    const row = document.createElement("div");
    row.className = `msg-row${isOwn ? " own" : ""}`;

    const meta = document.createElement("div");
    meta.className = "msg-meta";

    const senderSpan = document.createElement("span");
    senderSpan.className = "msg-sender";
    const rolePrefix = msg.clientType === "game" ? "🎮 " : "";
    senderSpan.textContent = isOwn ? `${rolePrefix}${msg.sender} (나)` : `${rolePrefix}${msg.sender}`;

    const timeSpan = document.createElement("span");
    timeSpan.textContent = formatTime(msg.timestamp);

    meta.appendChild(senderSpan);
    meta.appendChild(timeSpan);

    const bubble = document.createElement("div");
    bubble.className = "msg-bubble";
    bubble.textContent = msg.content || "";

    row.appendChild(meta);
    row.appendChild(bubble);
    messagesEl.appendChild(row);
    scrollToBottom();
  }

  function renderRooms(rooms) {
    state.rooms = rooms || [];
    roomListEl.innerHTML = "";

    for (const room of state.rooms) {
      const li = document.createElement("li");
      li.className = `room-item${room.name === state.room ? " active" : ""}`;

      const nameSpan = document.createElement("span");
      nameSpan.textContent = `# ${room.name}`;

      const countSpan = document.createElement("span");
      countSpan.className = "badge";
      countSpan.textContent = String(room.userCount);

      li.appendChild(nameSpan);
      li.appendChild(countSpan);

      li.addEventListener("click", () => {
        if (room.name !== state.room) {
          sendJson({ type: "change_room", room: room.name });
        }
      });

      roomListEl.appendChild(li);
    }
  }

  function renderUsers(users) {
    const list = users || [];
    userCountEl.textContent = String(list.length);
    userListEl.innerHTML = "";

    for (const user of list) {
      const li = document.createElement("li");
      li.className = "user-item";

      const dot = document.createElement("span");
      dot.className = "user-dot";

      const name = document.createElement("span");
      name.textContent = user.id === state.clientId ? `${user.nickname} (나)` : user.nickname;

      li.appendChild(dot);
      li.appendChild(name);
      userListEl.appendChild(li);
    }
  }

  function startHeartbeat() {
    stopHeartbeat();
    pingTimer = setInterval(() => {
      sendJson({ type: "ping" });
    }, 25000);
  }

  function stopHeartbeat() {
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function connect(nickname, room) {
    const wsUrl = getWebSocketUrl();
    wsUrlLabel.textContent = wsUrl;
    state.nickname = nickname;
    state.room = room || "server-1";
    state.manualDisconnect = false;
    joinError.hidden = true;

    setStatus("connecting", "연결 중...");
    socket = new WebSocket(wsUrl);

    socket.addEventListener("open", () => {
      setStatus("connected", "연결됨");
      startHeartbeat();
      sendJson({
        type: "join",
        nickname: state.nickname,
        room: state.room
      });
    });

    socket.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }

      switch (msg.type) {
        case "joined":
          state.clientId = msg.senderId || "";
          state.nickname = msg.sender || state.nickname;
          state.room = msg.room || state.room;

          meNicknameEl.textContent = state.nickname;
          meIdEl.textContent = `ID: ${state.clientId}`;
          meAvatarEl.textContent = state.nickname.charAt(0).toUpperCase();
          currentRoomEl.textContent = `#${state.room}`;

          joinScreen.hidden = true;
          chatScreen.hidden = false;
          messagesEl.innerHTML = "";

          renderUsers(msg.users);
          renderRooms(msg.rooms);
          messageInput.focus();
          break;

        case "room_changed":
          state.room = msg.room || state.room;
          currentRoomEl.textContent = `#${state.room}`;
          messagesEl.innerHTML = "";
          renderUsers(msg.users);
          renderRooms(msg.rooms);
          messageInput.focus();
          break;

        case "chat":
          appendChatMessage(msg);
          break;

        case "peer_joined":
        case "peer_left":
          if (msg.content) appendSystemMessage(msg.content);
          if (Array.isArray(msg.users)) renderUsers(msg.users);
          break;

        case "host_changed":
          if (Array.isArray(msg.users)) renderUsers(msg.users);
          break;

        case "relay":
          if (msg.payload && msg.payload.content) {
            appendSystemMessage(msg.payload.content);
          }
          break;

        case "system":
        case "player_left":
        case "player_cleared":
        case "phase_update":
        case "ready_update":
        case "vote_update":
        case "player_eaten":
          if (msg.content) appendSystemMessage(msg.content);
          break;

        case "user_list":
          renderUsers(msg.users);
          break;

        case "room_list":
          renderRooms(msg.rooms);
          break;

        case "error":
          appendErrorMessage(msg.content || "오류가 발생했습니다.");
          break;

        case "pong":
          break;
      }
    });

    socket.addEventListener("close", () => {
      stopHeartbeat();
      setStatus("disconnected", "연결 끊김");
      if (!state.manualDisconnect && !chatScreen.hidden) {
        appendSystemMessage("서버와의 연결이 끊어졌습니다. '다시 연결' 버튼을 눌러 재접속할 수 있습니다.");
      }
    });

    socket.addEventListener("error", () => {
      if (!chatScreen.hidden) {
        appendErrorMessage("WebSocket 연결 오류가 발생했습니다.");
      } else {
        joinError.textContent = "서버에 연결할 수 없습니다. 서버가 실행 중인지 확인하세요.";
        joinError.hidden = false;
      }
    });
  }

  joinForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const nickname = nicknameInput.value.trim();
    const room = roomInput.value.trim() || "server-1";
    if (!nickname) {
      joinError.textContent = "닉네임을 입력해 주세요.";
      joinError.hidden = false;
      return;
    }
    connect(nickname, room);
  });

  messageForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const content = messageInput.value.trim();
    if (!content) return;

    if (sendJson({ type: "chat", content })) {
      messageInput.value = "";
      messageInput.style.height = "auto";
    }
  });

  messageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      messageForm.requestSubmit();
    }
  });

  messageInput.addEventListener("input", () => {
    messageInput.style.height = "auto";
    messageInput.style.height = `${Math.min(messageInput.scrollHeight, 140)}px`;
  });

  newRoomForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const nextRoom = newRoomInput.value.trim();
    if (!nextRoom) return;
    sendJson({ type: "change_room", room: nextRoom });
    newRoomInput.value = "";
  });

  disconnectBtn.addEventListener("click", () => {
    state.manualDisconnect = true;
    stopHeartbeat();
    if (socket) {
      socket.close(1000, "User left");
      socket = null;
    }
    chatScreen.hidden = true;
    joinScreen.hidden = false;
    messagesEl.innerHTML = "";
  });

  reconnectBtn.addEventListener("click", () => {
    connect(state.nickname, state.room);
  });
})();
