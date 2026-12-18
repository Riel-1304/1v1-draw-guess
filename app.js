(() => {
  "use strict";

  const COLORS = ["#111827", "#ef4444", "#f97316", "#eab308", "#10b981", "#3b82f6", "#8b5cf6", "#ec4899"];
  const ONLINE_ROUND_SECONDS = 90; // 1 minute 30 seconds
  const LOCAL_DRAW_SECONDS = 90;   // 1 minute 30 seconds
  const LOCAL_GUESS_SECONDS = 45;
  const ONLINE_MAX_ROUNDS = 6;     // 3 drawing turns each

  const $ = (id) => document.getElementById(id);

  // Screens
  const lobbyScreen = $("lobbyScreen");
  const waitingScreen = $("waitingScreen");
  const onlineGameScreen = $("onlineGameScreen");
  const localGameScreen = $("localGameScreen");
  const homeBtn = $("homeBtn");
  const resultModal = $("resultModal");

  function showScreen(screenEl) {
    [lobbyScreen, waitingScreen, onlineGameScreen, localGameScreen].forEach((s) => s.classList.add("hidden"));
    screenEl.classList.remove("hidden");
    homeBtn.classList.toggle("hidden", screenEl === lobbyScreen);
  }

  function formatTime(seconds) {
    const s = Math.max(0, seconds);
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function makeBlanks(word) {
    return (word || "").split("").map((c) => (c === " " ? "   " : "_")).join(" ");
  }

  function randomWord(exclude = new Set()) {
    const pool = window.WORD_BANK.filter((w) => !exclude.has(w));
    const list = pool.length ? pool : window.WORD_BANK;
    return list[Math.floor(Math.random() * list.length)];
  }

  function normalizeGuess(text) {
    return (text || "").trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ");
  }

  function generateCode() {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let code = "";
    for (let i = 0; i < 4; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  function fillWhite(canvas) {
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  function drawStrokeSegment(canvas, seg) {
    const ctx = canvas.getContext("2d");
    ctx.save();
    ctx.strokeStyle = seg.color;
    ctx.lineWidth = seg.size;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(seg.x0 * canvas.width, seg.y0 * canvas.height);
    ctx.lineTo(seg.x1 * canvas.width, seg.y1 * canvas.height);
    ctx.stroke();
    ctx.restore();
  }

  function createSwatchBar(container, onPick) {
    container.innerHTML = "";
    COLORS.forEach((hex, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "swatch" + (idx === 0 ? " active" : "");
      btn.style.background = hex;
      btn.setAttribute("aria-label", `Color ${hex}`);
      btn.addEventListener("click", () => {
        container.querySelectorAll(".swatch").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        onPick(hex);
      });
      container.appendChild(btn);
    });
  }

  function bindDrawingCanvas(canvas, getBrush, onSegment) {
    let drawing = false;
    let last = null;

    function getNormPos(e) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
      };
    }

    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 && e.pointerType === "mouse") return;
      canvas.setPointerCapture(e.pointerId);
      drawing = true;
      last = getNormPos(e);
      const b = getBrush();
      const seg = { x0: last.x, y0: last.y, x1: last.x + 0.0005, y1: last.y, color: b.color, size: b.size };
      drawStrokeSegment(canvas, seg);
      if (onSegment) onSegment(seg);
    });

    canvas.addEventListener("pointermove", (e) => {
      if (!drawing || !last) return;
      const cur = getNormPos(e);
      const b = getBrush();
      const seg = { x0: last.x, y0: last.y, x1: cur.x, y1: cur.y, color: b.color, size: b.size };
      drawStrokeSegment(canvas, seg);
      if (onSegment) onSegment(seg);
      last = cur;
    });

    const end = () => { drawing = false; last = null; };
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", end);
  }

  // Modal helper
  let modalHandler = null;
  function showModal(title, body, wordsHtml, buttonText, onAction) {
    $("modalTitle").textContent = title;
    $("modalBody").textContent = body;
    $("modalWords").innerHTML = wordsHtml;
    $("modalActionBtn").textContent = buttonText;
    $("modalActionBtn").disabled = false;
    modalHandler = onAction;
    resultModal.classList.remove("hidden");
  }
  $("modalActionBtn").addEventListener("click", () => {
    resultModal.classList.add("hidden");
    const fn = modalHandler;
    modalHandler = null;
    if (fn) fn();
  });

  // =========================================================
  // ONLINE 1v1 DUEL (Turn-based, PeerJS WebRTC)
  // =========================================================
  const PEER_PREFIX = "drawduel-1v1-vercel-";
  const PEER_CONFIG = {
    config: {
      iceServers: [
        { urls: "stun:stun.l.google.com:19302" },
        { urls: "stun:stun1.l.google.com:19302" },
        { urls: "stun:global.stun.twilio.com:3478" }
      ]
    }
  };

  const onlineState = {
    peer: null,
    conn: null,
    isHost: false,
    roomCode: "",
    myName: "Player",
    oppName: "Opponent",
    myScore: 0,
    oppScore: 0,
    round: 0,
    drawerRole: "host", // "host" | "guest"
    currentWord: "",    // Known by host (authoritative) and by whoever is drawing
    wordBlanks: "",
    timeLeft: ONLINE_ROUND_SECONDS,
    timerId: null,
    usedWords: new Set(),
    roundActive: false,
    matchStarted: false,
    connectTimerId: null,
    brushColor: COLORS[0],
    brushSize: 4,
    eraser: false,
  };

  const myCanvas = $("myCanvas");
  const oppCanvas = $("oppCanvas");
  fillWhite(myCanvas);
  fillWhite(oppCanvas);

  createSwatchBar($("onlineColors"), (hex) => {
    onlineState.brushColor = hex;
    onlineState.eraser = false;
    $("onlineEraserBtn").classList.remove("active");
  });

  onlineGameScreen.querySelectorAll(".brush-sizes .size-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      onlineGameScreen.querySelectorAll(".brush-sizes .size-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      onlineState.brushSize = Number(btn.dataset.size);
    });
  });

  $("onlineEraserBtn").addEventListener("click", () => {
    onlineState.eraser = !onlineState.eraser;
    $("onlineEraserBtn").classList.toggle("active", onlineState.eraser);
  });

  function isMyTurnToDraw() {
    return (onlineState.isHost && onlineState.drawerRole === "host") ||
           (!onlineState.isHost && onlineState.drawerRole === "guest");
  }

  bindDrawingCanvas(
    myCanvas,
    () => ({
      color: onlineState.eraser ? "#ffffff" : onlineState.brushColor,
      size: onlineState.eraser ? onlineState.brushSize * 2.2 : onlineState.brushSize,
    }),
    (seg) => {
      if (onlineState.conn && onlineState.conn.open && onlineState.roundActive && isMyTurnToDraw()) {
        onlineState.conn.send({ type: "stroke", seg });
      }
    }
  );

  $("clearMyCanvasBtn").addEventListener("click", () => {
    if (!isMyTurnToDraw()) return;
    fillWhite(myCanvas);
    if (onlineState.conn && onlineState.conn.open) {
      onlineState.conn.send({ type: "clear" });
    }
  });

  function stopOnlineTimer() {
    if (onlineState.timerId) {
      clearInterval(onlineState.timerId);
      onlineState.timerId = null;
    }
  }

  function stopConnectTimer() {
    if (onlineState.connectTimerId) {
      clearTimeout(onlineState.connectTimerId);
      onlineState.connectTimerId = null;
    }
  }

  function cleanupOnline() {
    stopOnlineTimer();
    stopConnectTimer();
    onlineState.roundActive = false;
    onlineState.matchStarted = false;
    if (onlineState.conn) {
      try { onlineState.conn.close(); } catch (_) {}
      onlineState.conn = null;
    }
    if (onlineState.peer) {
      try { onlineState.peer.destroy(); } catch (_) {}
      onlineState.peer = null;
    }
  }

  function updateOnlineHUD() {
    $("meNameLabel").textContent = onlineState.myName;
    $("oppNameLabel").textContent = onlineState.oppName;
    $("meScoreLabel").textContent = String(onlineState.myScore);
    $("oppScoreLabel").textContent = String(onlineState.oppScore);
    $("onlineRoundNum").textContent = String(onlineState.round);
    $("onlineMaxRounds").textContent = String(ONLINE_MAX_ROUNDS);
    $("onlineTimer").textContent = formatTime(onlineState.timeLeft);
    $("onlineTimer").classList.toggle("urgent", onlineState.timeLeft <= 15);
  }

  function startOnlineRound(roundNum, drawerRole, secretWord, wordBlanks) {
    onlineState.round = roundNum;
    onlineState.drawerRole = drawerRole;
    onlineState.currentWord = secretWord || "";
    onlineState.wordBlanks = wordBlanks || "";
    onlineState.timeLeft = ONLINE_ROUND_SECONDS;
    onlineState.roundActive = true;

    fillWhite(myCanvas);
    fillWhite(oppCanvas);
    $("onlineGuessInput").value = "";
    $("onlineGuessFeedback").textContent = "";
    $("onlineGuessFeedback").className = "feedback-text";
    $("drawerGuessFeed").textContent = "";

    const amDrawer = isMyTurnToDraw();
    if (amDrawer) {
      $("onlineDrawPanel").classList.remove("hidden");
      $("onlineGuessPanel").classList.add("hidden");
      $("onlineRoleBanner").innerHTML = `Your turn to draw: <strong id="onlineSecretWord">${secretWord}</strong>`;
    } else {
      $("onlineDrawPanel").classList.add("hidden");
      $("onlineGuessPanel").classList.remove("hidden");
      $("onlineRoleBanner").innerHTML = `${onlineState.oppName} is drawing — <strong>Guess it!</strong>`;
      $("oppDrawingTitle").textContent = `${onlineState.oppName}'s Drawing`;
      $("oppGuessHint").textContent = wordBlanks;
    }

    updateOnlineHUD();
    showScreen(onlineGameScreen);

    stopOnlineTimer();
    onlineState.timerId = setInterval(() => {
      onlineState.timeLeft -= 1;
      updateOnlineHUD();
      if (onlineState.timeLeft <= 0) {
        stopOnlineTimer();
        if (onlineState.isHost && onlineState.roundActive) {
          const payload = {
            winner: "none",
            guesserBonus: 0,
            drawerBonus: 0,
            drawerRole: onlineState.drawerRole,
            word: onlineState.currentWord,
          };
          finishOnlineRound(payload);
          onlineState.conn.send({ type: "round_end", ...payload });
        }
      }
    }, 1000);
  }

  function hostStartNextRound() {
    const nextRound = onlineState.round + 1;
    // Odd turns: host draws; Even turns: guest draws
    const drawerRole = nextRound % 2 === 1 ? "host" : "guest";
    const word = randomWord(onlineState.usedWords);
    onlineState.usedWords.add(word);
    const blanks = makeBlanks(word);

    startOnlineRound(nextRound, drawerRole, word, blanks);
    onlineState.conn.send({
      type: "round_start",
      round: nextRound,
      drawerRole,
      word: drawerRole === "guest" ? word : "",
      blanks,
    });
  }

  function finishOnlineRound(payload) {
    stopOnlineTimer();
    onlineState.roundActive = false;

    const iAmDrawer = (onlineState.isHost && payload.drawerRole === "host") ||
                      (!onlineState.isHost && payload.drawerRole === "guest");
    let title = "Time's Up!";
    let body = "Nobody guessed in time this turn.";

    if (payload.winner !== "none") {
      const iWonGuess = (onlineState.isHost && payload.winner === "host") ||
                        (!onlineState.isHost && payload.winner === "guest");
      if (iWonGuess) {
        onlineState.myScore += payload.guesserBonus;
        onlineState.oppScore += payload.drawerBonus;
        title = "You Guessed It!";
        body = `+${payload.guesserBonus} pts for guessing (+${payload.drawerBonus} pts to ${onlineState.oppName})`;
      } else {
        onlineState.oppScore += payload.guesserBonus;
        onlineState.myScore += payload.drawerBonus;
        title = `${onlineState.oppName} Guessed It!`;
        body = `+${payload.drawerBonus} pts for drawing (+${payload.guesserBonus} pts to ${onlineState.oppName})`;
      }
    }

    updateOnlineHUD();

    const wordsHtml = `Secret word: <strong>${payload.word}</strong><br/>Score: ${onlineState.myName} ${onlineState.myScore} – ${onlineState.oppName} ${onlineState.oppScore}`;

    if (onlineState.round >= ONLINE_MAX_ROUNDS) {
      let matchResult = "It's a Tie!";
      if (onlineState.myScore > onlineState.oppScore) matchResult = "🏆 You Won the Match!";
      else if (onlineState.oppScore > onlineState.myScore) matchResult = `${onlineState.oppName} Won the Match!`;

      showModal(
        matchResult,
        `Final score: ${onlineState.myScore} – ${onlineState.oppScore}`,
        wordsHtml,
        "Back to Menu",
        () => {
          cleanupOnline();
          showScreen(lobbyScreen);
        }
      );
    } else {
      const nextDrawerName = iAmDrawer ? onlineState.oppName : "You";
      showModal(
        title,
        `${body} Next up to draw: ${nextDrawerName}.`,
        wordsHtml,
        onlineState.isHost ? "Next Turn" : "Waiting for Host...",
        () => {
          if (onlineState.isHost && onlineState.conn && onlineState.conn.open) {
            hostStartNextRound();
          }
        }
      );
      if (!onlineState.isHost) {
        $("modalActionBtn").disabled = true;
      }
    }
  }

  function handleOnlineMessage(data) {
    if (!data || typeof data !== "object") return;
    if (data.type === "hello") {
      onlineState.oppName = (data.name || "Opponent").slice(0, 16);
      updateOnlineHUD();
      if (onlineState.isHost && !onlineState.matchStarted) {
        startHostMatch();
      }
    } else if (data.type === "welcome") {
      onlineState.oppName = (data.name || "Opponent").slice(0, 16);
      onlineState.myScore = 0;
      onlineState.oppScore = 0;
      onlineState.round = 0;
      updateOnlineHUD();
    } else if (data.type === "round_start") {
      $("modalActionBtn").disabled = false;
      resultModal.classList.add("hidden");
      startOnlineRound(data.round, data.drawerRole, data.word, data.blanks);
    } else if (data.type === "stroke") {
      drawStrokeSegment(oppCanvas, data.seg);
    } else if (data.type === "clear") {
      fillWhite(oppCanvas);
    } else if (data.type === "guess" && onlineState.isHost && onlineState.roundActive && onlineState.drawerRole === "host") {
      const guessText = String(data.text || "").slice(0, 32);
      if (normalizeGuess(guessText) === normalizeGuess(onlineState.currentWord)) {
        const guesserBonus = Math.max(10, 10 + onlineState.timeLeft);
        const drawerBonus = 15;
        const payload = {
          winner: "guest",
          guesserBonus,
          drawerBonus,
          drawerRole: "host",
          word: onlineState.currentWord,
        };
        finishOnlineRound(payload);
        onlineState.conn.send({ type: "round_end", ...payload });
      } else {
        $("drawerGuessFeed").textContent = `${onlineState.oppName} guessed: "${guessText}"`;
        onlineState.conn.send({ type: "guess_wrong", text: guessText });
      }
    } else if (data.type === "guess_wrong") {
      if (isMyTurnToDraw()) {
        $("drawerGuessFeed").textContent = `${onlineState.oppName} guessed: "${data.text}"`;
      } else {
        $("onlineGuessFeedback").textContent = `"${data.text}" — nope, try again!`;
        $("onlineGuessFeedback").className = "feedback-text wrong";
      }
    } else if (data.type === "round_end") {
      finishOnlineRound(data);
    }
  }

  function startHostMatch() {
    if (!onlineState.isHost || onlineState.matchStarted) return;
    if (!onlineState.conn || !onlineState.conn.open) return;
    onlineState.matchStarted = true;
    stopConnectTimer();
    onlineState.conn.send({ type: "welcome", name: onlineState.myName });
    onlineState.myScore = 0;
    onlineState.oppScore = 0;
    onlineState.round = 0;
    onlineState.usedWords.clear();
    hostStartNextRound();
  }

  function setupConnection(conn) {
    onlineState.conn = conn;
    conn.on("data", handleOnlineMessage);
    conn.on("open", () => {
      stopConnectTimer();
      if (onlineState.isHost) {
        $("waitingStatus").textContent = "Connected! Launching turn 1…";
        conn.send({ type: "welcome", name: onlineState.myName });
        setTimeout(() => {
          if (onlineState.isHost && !onlineState.matchStarted && onlineState.conn === conn && conn.open) {
            startHostMatch();
          }
        }, 600);
      } else {
        $("lobbyStatus").textContent = "Connected! Waiting for host to start…";
        conn.send({ type: "hello", name: onlineState.myName });
      }
    });
    conn.on("error", (err) => {
      stopConnectTimer();
      const msg = `Connection error: ${err?.type || err?.message || "unknown"}`;
      if (onlineState.isHost) $("waitingStatus").textContent = msg;
      else $("lobbyStatus").textContent = msg;
    });
    conn.on("close", () => {
      stopOnlineTimer();
      stopConnectTimer();
      onlineState.roundActive = false;
      onlineState.matchStarted = false;
      showModal("Disconnected", "Your opponent left the room.", "Game ended.", "Back to Menu", () => {
        cleanupOnline();
        showScreen(lobbyScreen);
      });
    });
  }

  $("createRoomBtn").addEventListener("click", () => {
    if (typeof Peer === "undefined") {
      $("lobbyStatus").textContent = "PeerJS failed to load. Check your internet connection.";
      return;
    }
    cleanupOnline();
    onlineState.myName = ($("playerNameInput").value || "Player 1").trim();
    onlineState.isHost = true;
    onlineState.roomCode = generateCode();
    $("lobbyStatus").textContent = "Creating room…";

    const peer = new Peer(PEER_PREFIX + onlineState.roomCode, PEER_CONFIG);
    onlineState.peer = peer;

    peer.on("open", () => {
      $("lobbyStatus").textContent = "";
      $("displayRoomCode").textContent = onlineState.roomCode;
      $("waitingStatus").textContent = "Waiting for player 2 to join…";
      showScreen(waitingScreen);
    });

    peer.on("connection", (conn) => {
      $("waitingStatus").textContent = "Opponent found! Establishing direct link…";
      setupConnection(conn);
      stopConnectTimer();
      onlineState.connectTimerId = setTimeout(() => {
        if (!onlineState.matchStarted) {
          $("waitingStatus").textContent = "Direct connection timed out (firewall/NAT may be blocking WebRTC). Try same Wi-Fi, disable VPN, or use Local Pass & Play.";
        }
      }, 10000);
    });

    peer.on("error", (err) => {
      $("lobbyStatus").textContent = `Could not create room: ${err.type || err.message}`;
      showScreen(lobbyScreen);
    });
  });

  $("joinRoomBtn").addEventListener("click", () => {
    if (typeof Peer === "undefined") {
      $("lobbyStatus").textContent = "PeerJS failed to load. Check your internet connection.";
      return;
    }
    const code = ($("roomCodeInput").value || "").trim().toUpperCase();
    if (code.length < 4) {
      $("lobbyStatus").textContent = "Enter a 4-letter room code.";
      return;
    }
    cleanupOnline();
    onlineState.myName = ($("playerNameInput").value || "Player 2").trim();
    onlineState.isHost = false;
    onlineState.roomCode = code;
    $("lobbyStatus").textContent = `Joining ${code}…`;

    const peer = new Peer(PEER_CONFIG);
    onlineState.peer = peer;

    peer.on("open", () => {
      const conn = peer.connect(PEER_PREFIX + code, { reliable: true, serialization: "json" });
      setupConnection(conn);
      stopConnectTimer();
      onlineState.connectTimerId = setTimeout(() => {
        if (!conn.open) {
          $("lobbyStatus").textContent = "Direct connection timed out. Both players may be on restricted networks—try same Wi-Fi or turn off VPN.";
        }
      }, 10000);
    });

    peer.on("error", (err) => {
      $("lobbyStatus").textContent = `Could not join room ${code}: ${err.type || err.message}`;
    });
  });

  $("copyCodeBtn").addEventListener("click", async () => {
    const url = `${window.location.origin}${window.location.pathname}?room=${onlineState.roomCode}`;
    try {
      await navigator.clipboard.writeText(url);
      $("copyCodeBtn").textContent = "Copied!";
      setTimeout(() => { $("copyCodeBtn").textContent = "Copy Link"; }, 1800);
    } catch (_) {
      $("copyCodeBtn").textContent = onlineState.roomCode;
    }
  });

  $("cancelWaitBtn").addEventListener("click", () => {
    cleanupOnline();
    showScreen(lobbyScreen);
  });

  $("onlineGuessForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (!onlineState.roundActive || isMyTurnToDraw()) return;
    const val = $("onlineGuessInput").value.trim();
    if (!val) return;
    $("onlineGuessInput").value = "";

    if (onlineState.isHost) {
      // Host is guessing the guest's drawing; host holds currentWord
      if (normalizeGuess(val) === normalizeGuess(onlineState.currentWord)) {
        const guesserBonus = Math.max(10, 10 + onlineState.timeLeft);
        const drawerBonus = 15;
        const payload = {
          winner: "host",
          guesserBonus,
          drawerBonus,
          drawerRole: "guest",
          word: onlineState.currentWord,
        };
        finishOnlineRound(payload);
        onlineState.conn.send({ type: "round_end", ...payload });
      } else {
        $("onlineGuessFeedback").textContent = `"${val}" — nope, try again!`;
        $("onlineGuessFeedback").className = "feedback-text wrong";
        onlineState.conn.send({ type: "guess_wrong", text: val });
      }
    } else {
      // Guest is guessing the host's drawing; send to host to verify
      onlineState.conn.send({ type: "guess", text: val });
    }
  });

  // Auto-fill room code from URL ?room=XXXX
  const urlRoom = new URLSearchParams(window.location.search).get("room");
  if (urlRoom) {
    $("roomCodeInput").value = urlRoom.toUpperCase().slice(0, 6);
  }

  // =========================================================
  // LOCAL PASS & PLAY (1 Device, 1:30 per draw turn)
  // =========================================================
  const localCanvas = $("localCanvas");
  const localPreviewCanvas = $("localPreviewCanvas");
  fillWhite(localCanvas);
  fillWhite(localPreviewCanvas);

  const localState = {
    totalTurns: 6,
    turnIndex: 0,
    scores: [0, 0],
    word: "",
    usedWords: new Set(),
    timerId: null,
    timeLeft: LOCAL_DRAW_SECONDS,
    phase: "handoff",
    brushColor: COLORS[0],
    brushSize: 4,
    eraser: false,
  };

  createSwatchBar($("localColors"), (hex) => {
    localState.brushColor = hex;
    localState.eraser = false;
    $("localEraserBtn").classList.remove("active");
  });

  $("localBrushSizes").querySelectorAll(".size-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("localBrushSizes").querySelectorAll(".size-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      localState.brushSize = Number(btn.dataset.size);
    });
  });

  $("localEraserBtn").addEventListener("click", () => {
    localState.eraser = !localState.eraser;
    $("localEraserBtn").classList.toggle("active", localState.eraser);
  });

  bindDrawingCanvas(localCanvas, () => ({
    color: localState.eraser ? "#ffffff" : localState.brushColor,
    size: localState.eraser ? localState.brushSize * 2.2 : localState.brushSize,
  }));

  $("clearLocalCanvasBtn").addEventListener("click", () => fillWhite(localCanvas));

  function stopLocalTimer() {
    if (localState.timerId) {
      clearInterval(localState.timerId);
      localState.timerId = null;
    }
  }

  function updateLocalHUD() {
    $("p1ScoreLabel").textContent = String(localState.scores[0]);
    $("p2ScoreLabel").textContent = String(localState.scores[1]);
    $("localTimer").textContent = formatTime(localState.timeLeft);
    $("localTimer").classList.toggle("urgent", localState.timeLeft <= 15);
  }

  function showLocalHandoff() {
    stopLocalTimer();
    const drawer = localState.turnIndex % 2;
    const guesser = 1 - drawer;
    localState.phase = "handoff";
    localState.timeLeft = LOCAL_DRAW_SECONDS;
    updateLocalHUD();

    $("localHandoffCard").classList.remove("hidden");
    $("localDrawArea").classList.add("hidden");
    $("localGuessArea").classList.add("hidden");
    $("handoffTitle").textContent = `Player ${drawer + 1}'s Turn to Draw`;
    $("handoffDesc").textContent = `Pass the device to Player ${drawer + 1}. Make sure Player ${guesser + 1} isn't looking!`;
  }

  function startLocalDrawPhase() {
    localState.word = randomWord(localState.usedWords);
    localState.usedWords.add(localState.word);
    localState.phase = "draw";
    localState.timeLeft = LOCAL_DRAW_SECONDS;
    fillWhite(localCanvas);
    $("localSecretWord").textContent = localState.word;

    $("localHandoffCard").classList.add("hidden");
    $("localDrawArea").classList.remove("hidden");
    $("localGuessArea").classList.add("hidden");
    updateLocalHUD();

    stopLocalTimer();
    localState.timerId = setInterval(() => {
      localState.timeLeft -= 1;
      updateLocalHUD();
      if (localState.timeLeft <= 0) startLocalGuessPhase();
    }, 1000);
  }

  function startLocalGuessPhase() {
    stopLocalTimer();
    const guesser = 1 - (localState.turnIndex % 2);
    localState.phase = "guess";
    localState.timeLeft = LOCAL_GUESS_SECONDS;

    const pCtx = localPreviewCanvas.getContext("2d");
    pCtx.drawImage(localCanvas, 0, 0);

    $("localGuesserTitle").textContent = `Player ${guesser + 1}: Guess the Drawing!`;
    $("localWordLength").textContent = makeBlanks(localState.word);
    $("localGuessInput").value = "";
    $("localGuessFeedback").textContent = "";
    $("localGuessFeedback").className = "feedback-text";

    $("localHandoffCard").classList.add("hidden");
    $("localDrawArea").classList.add("hidden");
    $("localGuessArea").classList.remove("hidden");
    updateLocalHUD();

    localState.timerId = setInterval(() => {
      localState.timeLeft -= 1;
      updateLocalHUD();
      if (localState.timeLeft <= 0) endLocalTurn(false);
    }, 1000);
  }

  function endLocalTurn(guessedCorrectly) {
    stopLocalTimer();
    const guesser = 1 - (localState.turnIndex % 2);
    let bonus = 0;
    if (guessedCorrectly) {
      bonus = Math.max(10, 10 + localState.timeLeft);
      localState.scores[guesser] += bonus;
      localState.scores[1 - guesser] += 15;
    }
    updateLocalHUD();

    localState.turnIndex += 1;
    const isOver = localState.turnIndex >= localState.totalTurns;
    const title = guessedCorrectly ? `Player ${guesser + 1} Got It!` : "Round Over";
    const body = guessedCorrectly
      ? `Player ${guesser + 1} earned +${bonus} pts (and the artist +15 pts)!`
      : "No points awarded this turn.";
    const wordsHtml = `Secret word: <strong>${localState.word}</strong><br/>Score: P1 ${localState.scores[0]} – P2 ${localState.scores[1]}`;

    if (isOver) {
      let winnerText = "It's a Tie!";
      if (localState.scores[0] > localState.scores[1]) winnerText = "🏆 Player 1 Wins!";
      else if (localState.scores[1] > localState.scores[0]) winnerText = "🏆 Player 2 Wins!";
      showModal(winnerText, body, wordsHtml, "Back to Menu", () => showScreen(lobbyScreen));
    } else {
      showModal(title, body, wordsHtml, "Next Turn", showLocalHandoff);
    }
  }

  $("startLocalBtn").addEventListener("click", () => {
    const roundsPerPlayer = Number($("localRoundsSelect").value) || 3;
    localState.totalTurns = roundsPerPlayer * 2;
    localState.turnIndex = 0;
    localState.scores = [0, 0];
    localState.usedWords.clear();
    showScreen(localGameScreen);
    showLocalHandoff();
  });

  $("handoffReadyBtn").addEventListener("click", startLocalDrawPhase);
  $("doneDrawingBtn").addEventListener("click", startLocalGuessPhase);
  $("localSkipBtn").addEventListener("click", () => endLocalTurn(false));

  $("localGuessForm").addEventListener("submit", (e) => {
    e.preventDefault();
    if (localState.phase !== "guess") return;
    const val = $("localGuessInput").value.trim();
    if (!val) return;
    $("localGuessInput").value = "";

    if (normalizeGuess(val) === normalizeGuess(localState.word)) {
      endLocalTurn(true);
    } else {
      $("localGuessFeedback").textContent = `"${val}" — nope, try again!`;
      $("localGuessFeedback").className = "feedback-text wrong";
    }
  });

  homeBtn.addEventListener("click", () => {
    cleanupOnline();
    stopLocalTimer();
    resultModal.classList.add("hidden");
    showScreen(lobbyScreen);
  });
})();
