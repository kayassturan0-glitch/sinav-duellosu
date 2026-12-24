const $ = (id) => document.getElementById(id);

const t = (key) => (window.I18N ? window.I18N.t(key) : key);
const setText = (elOrId, key) => {
  if (window.I18N) {
    window.I18N.setText(elOrId, key);
  } else {
    const el = typeof elOrId === "string" ? $(elOrId) : elOrId;
    if (el) el.textContent = key;
  }
};

const screens = {
  home: $("screenHome"),
  waiting: $("screenWaiting"),
  arena: $("screenArena"),
  result: $("screenResult"),
};

let clientId = "";
let playerUid = localStorage.getItem("sinav_uid") || "";
let roomId = "";
let oppId = "";
let myName = "";
let oppName = "";
let matchDuration = 60;
let matchStartAt = 0;
let matchEndAt = 0;
let clockOffset = 0;
let hasClockSync = false;
let gamePhase = "idle";

let pollTimerId = null;
let tickTimerId = null;
let heartbeatTimerId = null;
let oppAnimRafId = null;
let lastCountdownNum = -1;
let finishingSent = false;
let isLeaving = false;

let poseLandmarker = null;
let modelLoadingPromise = null;
let mediaStream = null;
let facingMode = "user";
let detectRafId = null;
let cameraReqSeq = 0;
let lastVideoTime = -1;
let lastDetectTs = 0;

let pushupState = "up";
let smoothAngle = 170;
let downSinceMs = 0;
let upSinceMs = 0;
let lastRepMs = 0;
let localScore = 0;
let serverAckedScore = 0;
let repInFlight = false;
let lastKnownOppScore = 0;
let isReady = false;
let oppAnimStart = 0;
let wakeLock = null;
let audioCtx = null;

function serverNow() {
  return Date.now() / 1000 + clockOffset;
}

function isArenaPhase() {
  return gamePhase === "lobby" || gamePhase === "countdown" || gamePhase === "playing";
}

function getPlayerName() {
  return $("usernameInput").value.trim() || t("default_player");
}

function ensureAudio() {
  try {
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  } catch {}
}

function playBeep(freq = 740, duration = 0.1) {
  try {
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.18, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  } catch {}
}

async function requestWakeLock() {
  try {
    if ("wakeLock" in navigator && !wakeLock && isArenaPhase()) {
      wakeLock = await navigator.wakeLock.request("screen");
    }
  } catch {}
}

async function releaseWakeLock() {
  try {
    if (wakeLock) {
      await wakeLock.release();
      wakeLock = null;
    }
  } catch {}
}

async function apiCall(action, payload = {}) {
  const url = `api.php?action=${encodeURIComponent(action)}&_=${Date.now()}`;
  const reqStartSec = Date.now() / 1000;

  const res = await fetch(url, {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      player_uid: playerUid,
      room_id: roomId,
      name: getPlayerName(),
      ...payload,
    }),
  });

  const raw = await res.text();
  const reqEndSec = Date.now() / 1000;
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new Error("API yanıtı JSON değil");
  }

  if (!res.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }

  if (data.client_id && data.client_id !== clientId) {
    clientId = data.client_id;
  }
  if (data.player_uid && data.player_uid !== playerUid) {
    playerUid = data.player_uid;
    try {
      localStorage.setItem("sinav_uid", playerUid);
    } catch {}
  }

  if (typeof data.server_now === "number") {
    const rtt = Math.max(0, reqEndSec - reqStartSec);
    const midClientSec = reqStartSec + rtt / 2;
    const measuredOffset = data.server_now - midClientSec;
    if (!hasClockSync || rtt < 1.5) {
      clockOffset = hasClockSync ? clockOffset * 0.6 + measuredOffset * 0.4 : measuredOffset;
      hasClockSync = true;
    }
  }

  if (typeof data.online_count === "number") {
    $("onlineCount").textContent = String(data.online_count);
  }
  if (typeof data.waiting_count === "number") {
    $("waitingCount").textContent = String(data.waiting_count);
  }

  setText("connStatus", "status_connected");
  $("connStatus").className = "pill conn-pill ok";
  return data;
}

function showScreen(name) {
  Object.values(screens).forEach((el) => el.classList.remove("active"));
  screens[name].classList.add("active");
}

function showOverlay(title, sub, showCamBtn = false, hugeCountdown = false) {
  $("arenaOverlay").classList.remove("hidden");
  $("overlayTitle").textContent = title;
  $("overlayTitle").classList.toggle("huge-countdown", hugeCountdown);
  $("overlaySub").textContent = sub;
  $("btnEnableCamOverlay").style.display = showCamBtn ? "inline-block" : "none";
}

function hideOverlay() {
  $("arenaOverlay").classList.add("hidden");
}

function renderScoreboard(rows, targetBody) {
  targetBody.innerHTML = "";
  if (!rows || rows.length === 0) {
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "empty-cell";
    setText(td, "board_empty");
    tr.appendChild(td);
    targetBody.appendChild(tr);
    return;
  }

  rows.forEach((row, idx) => {
    const tr = document.createElement("tr");
    [
      String(idx + 1),
      row.display_name || t("default_player"),
      String(row.wins || 0),
      String(row.draws || 0),
      String(row.losses || 0),
      String(row.total_pushups || 0),
      String(row.best_round || 0),
    ].forEach((val) => {
      const td = document.createElement("td");
      td.textContent = val;
      tr.appendChild(td);
    });
    targetBody.appendChild(tr);
  });
}

async function fetchScoreboard() {
  try {
    const res = await fetch(`api.php?action=scoreboard&_=${Date.now()}`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      throw new Error(data.error || "Scoreboard error");
    }
    renderScoreboard(data.scoreboard || [], $("homeBoardBody"));
    setText("connStatus", "status_connected");
    $("connStatus").className = "pill conn-pill ok";
  } catch {
    setText("connStatus", "status_error");
    $("connStatus").className = "pill conn-pill err";
    $("homeBoardBody").innerHTML = "";
    const tr = document.createElement("tr");
    const td = document.createElement("td");
    td.colSpan = 7;
    td.className = "empty-cell";
    setText(td, "board_error");
    tr.appendChild(td);
    $("homeBoardBody").appendChild(tr);
  }
}

function drawOpponentAvatar(progress = 0) {
  const canvas = $("oppCanvas");
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const dip = Math.sin(progress * Math.PI);
  const floorY = h - 16;
  const bodyY = 38 + dip * 26;

  ctx.strokeStyle = "#475569";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(12, floorY);
  ctx.lineTo(w - 12, floorY);
  ctx.stroke();

  ctx.strokeStyle = dip > 0.2 ? "#34d399" : "#fbbf24";
  ctx.lineWidth = 4;
  ctx.lineCap = "round";

  const footX = 24;
  const shoulderX = 82;
  const wristX = 86;
  const elbowX = 74 - dip * 8;
  const elbowY = (bodyY + floorY) / 2;

  ctx.beginPath();
  ctx.moveTo(footX, floorY);
  ctx.lineTo(shoulderX, bodyY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(shoulderX, bodyY);
  ctx.lineTo(elbowX, elbowY);
  ctx.lineTo(wristX, floorY);
  ctx.stroke();

  ctx.fillStyle = dip > 0.2 ? "#6ee7b7" : "#fde68a";
  ctx.beginPath();
  ctx.arc(shoulderX + 12, bodyY - 5, 7, 0, Math.PI * 2);
  ctx.fill();
}

function stopOppAnimation() {
  if (oppAnimRafId) {
    cancelAnimationFrame(oppAnimRafId);
    oppAnimRafId = null;
  }
}

function animateOpponentLoop() {
  if (!isArenaPhase()) {
    oppAnimRafId = null;
    return;
  }
  let prog = 0;
  if (oppAnimStart > 0) {
    const elapsed = (performance.now() - oppAnimStart) / 550;
    if (elapsed < 1) prog = elapsed;
    else oppAnimStart = 0;
  }
  drawOpponentAvatar(prog);
  oppAnimRafId = requestAnimationFrame(animateOpponentLoop);
}

async function loadPoseModel() {
  if (poseLandmarker) return poseLandmarker;
  if (modelLoadingPromise) return modelLoadingPromise;

  modelLoadingPromise = (async () => {
    try {
      const mp = await import("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/vision_bundle.mjs");
      const { FilesetResolver, PoseLandmarker } = mp;
      const vision = await FilesetResolver.forVisionTasks(
        "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision/wasm"
      );
      const modelUrl =
        "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";

      try {
        poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: modelUrl, delegate: "GPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        });
      } catch {
        poseLandmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: modelUrl, delegate: "CPU" },
          runningMode: "VIDEO",
          numPoses: 1,
        });
      }
      return poseLandmarker;
    } catch (err) {
      modelLoadingPromise = null;
      throw err;
    }
  })();

  return modelLoadingPromise;
}

async function startCamera() {
  stopCamera();
  const mySeq = ++cameraReqSeq;
  showOverlay(t("cam_opening_title"), t("cam_opening_sub"), false);

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error(
        window.isSecureContext === false ? t("cam_https_error") : "getUserMedia unsupported"
      );
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 640 },
        height: { ideal: 480 },
      },
      audio: false,
    });

    if (mySeq !== cameraReqSeq || !isArenaPhase()) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    mediaStream = stream;
    const video = $("webcam");
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    video.classList.toggle("mirrored", facingMode === "user");
    await video.play();

    if (mySeq !== cameraReqSeq || !isArenaPhase()) {
      stopCamera();
      return;
    }

    showOverlay(t("ai_loading_title"), t("ai_loading_sub"), false);
    $("poseFeedback").textContent = t("pose_model_loading");
    await loadPoseModel();

    if (mySeq !== cameraReqSeq || !isArenaPhase()) {
      stopCamera();
      return;
    }

    $("youStateBadge").textContent = t("cam_on");
    $("btnReady").disabled = gamePhase !== "lobby";
    hideOverlay();
    requestWakeLock();
    apiCall("camera_status", { status: "on" }).catch(() => {});

    lastVideoTime = -1;
    detectLoop();
  } catch (err) {
    if (mySeq !== cameraReqSeq || !isArenaPhase()) return;
    $("youStateBadge").textContent = t("cam_err_badge");
    $("btnReady").disabled = true;
    apiCall("camera_status", { status: "denied" }).catch(() => {});
    const detailMsg = `${t("cam_detail")}: ${err?.name || "Error"} - ${err?.message || t("cam_retry")}`;
    showOverlay(t("cam_err_title"), detailMsg, true);
  }
}

function stopCamera() {
  cameraReqSeq++;
  if (detectRafId) {
    cancelAnimationFrame(detectRafId);
    detectRafId = null;
  }
  if (mediaStream) {
    mediaStream.getTracks().forEach((track) => track.stop());
    mediaStream = null;
  }
  const video = $("webcam");
  if (video) {
    video.srcObject = null;
  }
  const canvas = $("poseCanvas");
  if (canvas) {
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  releaseWakeLock();
}

function calcAngle(a, b, c) {
  const rad = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(a.y - b.y, a.x - b.x);
  let deg = Math.abs((rad * 180) / Math.PI);
  if (deg > 180) deg = 360 - deg;
  return deg;
}

function sendRepUpdate(targetSeq) {
  if (repInFlight || !isArenaPhase()) return;
  repInFlight = true;
  apiCall("rep", { seq: targetSeq })
    .then((res) => {
      if (res.room) syncRoomState(res.room, res.scoreboard);
    })
    .catch(() => {})
    .finally(() => {
      repInFlight = false;
      if (gamePhase === "playing" && localScore > serverAckedScore) {
        setTimeout(() => sendRepUpdate(localScore), 150);
      }
    });
}

function detectLoop() {
  const video = $("webcam");
  const canvas = $("poseCanvas");

  if (!mediaStream || !isArenaPhase()) {
    detectRafId = null;
    return;
  }

  if (video.readyState >= 2 && video.videoWidth > 0 && poseLandmarker) {
    if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
    }

    if (video.currentTime !== lastVideoTime) {
      lastVideoTime = video.currentTime;
      const now = performance.now();
      if (now > lastDetectTs) {
        lastDetectTs = now;
        try {
          const result = poseLandmarker.detectForVideo(video, now);
          processLandmarks(result?.landmarks?.[0] || null);
        } catch {}
      }
    }
  }

  detectRafId = requestAnimationFrame(detectLoop);
}

function processLandmarks(lm) {
  const canvas = $("poseCanvas");
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  if (!lm) {
    $("poseFeedback").textContent = t("pose_no_body");
    $("depthFill").style.width = "0%";
    return;
  }

  const mirror = facingMode === "user";
  const px = (p) => (mirror ? 1 - p.x : p.x) * w;
  const py = (p) => p.y * h;

  const pairs = [
    [11, 12], [11, 13], [13, 15],
    [12, 14], [14, 16], [11, 23],
    [12, 24], [23, 24],
  ];
  ctx.lineWidth = 4;
  ctx.strokeStyle = "#34d399";
  pairs.forEach(([i, j]) => {
    if ((lm[i].visibility || 0) > 0.3 && (lm[j].visibility || 0) > 0.3) {
      ctx.beginPath();
      ctx.moveTo(px(lm[i]), py(lm[i]));
      ctx.lineTo(px(lm[j]), py(lm[j]));
      ctx.stroke();
    }
  });

  [0, 11, 12, 13, 14, 15, 16, 23, 24].forEach((idx) => {
    if ((lm[idx].visibility || 0) > 0.3) {
      ctx.beginPath();
      ctx.arc(px(lm[idx]), py(lm[idx]), 6, 0, Math.PI * 2);
      ctx.fillStyle = "#60a5fa";
      ctx.fill();
    }
  });

  const leftVis = Math.min(lm[11].visibility || 0, lm[13].visibility || 0, lm[15].visibility || 0);
  const rightVis = Math.min(lm[12].visibility || 0, lm[14].visibility || 0, lm[16].visibility || 0);

  if (leftVis < 0.35 && rightVis < 0.35) {
    $("poseFeedback").textContent = t("pose_arms_visible");
    return;
  }

  let rawAngle = 170;
  let handsInPushupPos = false;

  if (leftVis >= 0.35 && rightVis >= 0.35) {
    rawAngle = (calcAngle(lm[11], lm[13], lm[15]) + calcAngle(lm[12], lm[14], lm[16])) / 2;
    const avgShoulderY = (lm[11].y + lm[12].y) / 2;
    const avgElbowY = (lm[13].y + lm[14].y) / 2;
    const avgWristY = (lm[15].y + lm[16].y) / 2;
    handsInPushupPos = avgWristY >= avgElbowY - 0.03 && avgWristY >= avgShoulderY - 0.1;
  } else if (leftVis >= rightVis) {
    rawAngle = calcAngle(lm[11], lm[13], lm[15]);
    handsInPushupPos = lm[15].y >= lm[13].y - 0.03 && lm[15].y >= lm[11].y - 0.1;
  } else {
    rawAngle = calcAngle(lm[12], lm[14], lm[16]);
    handsInPushupPos = lm[16].y >= lm[14].y - 0.03 && lm[16].y >= lm[12].y - 0.1;
  }

  smoothAngle = smoothAngle * 0.45 + rawAngle * 0.55;
  const depthPct = Math.max(0, Math.min(100, ((145 - smoothAngle) / (145 - 100)) * 100));
  $("depthFill").style.width = `${Math.round(depthPct)}%`;

  ctx.fillStyle = "rgba(0,0,0,0.65)";
  ctx.fillRect(10, 10, 114, 30);
  ctx.fillStyle = "#fff";
  ctx.font = "bold 15px sans-serif";
  ctx.fillText(`${t("angle_label")}: ${Math.round(smoothAngle)}°`, 18, 30);

  if (gamePhase !== "playing") {
    $("poseFeedback").textContent = handsInPushupPos
      ? t("pose_great_ready")
      : t("pose_get_pos");
    return;
  }

  if (!handsInPushupPos) {
    $("poseFeedback").textContent = t("pose_hands_floor");
    downSinceMs = 0;
    upSinceMs = 0;
    return;
  }

  const nowMs = performance.now();
  if (pushupState === "up") {
    $("poseFeedback").textContent = t("pose_go_down");
    if (smoothAngle <= 108) {
      if (!downSinceMs) downSinceMs = nowMs;
      if (nowMs - downSinceMs >= 45) {
        pushupState = "down";
        downSinceMs = 0;
        upSinceMs = 0;
      }
    } else {
      downSinceMs = 0;
    }
  } else {
    $("poseFeedback").textContent = t("pose_push_up");
    if (smoothAngle >= 140) {
      if (!upSinceMs) upSinceMs = nowMs;
      if (nowMs - upSinceMs >= 45 && nowMs - lastRepMs > 360) {
        pushupState = "up";
        upSinceMs = 0;
        downSinceMs = 0;
        lastRepMs = nowMs;

        localScore += 1;
        $("youScore").textContent = String(localScore);
        $("youScore").classList.add("pop");
        setTimeout(() => $("youScore").classList.remove("pop"), 150);
        playBeep(780, 0.1);

        sendRepUpdate(localScore);
      }
    } else {
      upSinceMs = 0;
    }
  }
}

function stopArenaTimers() {
  if (pollTimerId) {
    clearInterval(pollTimerId);
    pollTimerId = null;
  }
  if (tickTimerId) {
    clearInterval(tickTimerId);
    tickTimerId = null;
  }
}

function enterArena(room) {
  roomId = room.id;
  oppId = room.players.find((p) => p !== clientId) || "";
  myName = room.names?.[clientId] || t("you_label");
  oppName = room.names?.[oppId] || t("opp_label");
  matchDuration = room.duration || 60;
  matchStartAt = room.match_start || 0;
  matchEndAt = room.match_end || 0;

  gamePhase = "lobby";
  isLeaving = false;
  isReady = false;
  localScore = Number(room.scores?.[clientId] ?? 0);
  serverAckedScore = localScore;
  lastKnownOppScore = Number(room.scores?.[oppId] ?? 0);
  pushupState = "up";
  smoothAngle = 170;
  downSinceMs = 0;
  upSinceMs = 0;
  lastRepMs = 0;
  lastCountdownNum = -1;
  finishingSent = false;

  $("youName").textContent = myName;
  $("oppName").textContent = oppName;
  $("youScore").textContent = String(localScore);
  $("oppScore").textContent = String(lastKnownOppScore);
  $("timerLabel").textContent = t("timer_ready_up");
  $("timerValue").textContent = String(matchDuration);
  $("youStateBadge").textContent = t("cam_opening_title");
  $("oppStateBadge").textContent = t("opp_connected");
  $("btnReady").textContent = t("btn_ready");
  $("btnReady").classList.remove("is-ready");
  $("btnReady").disabled = true;
  $("btnFlipCam").disabled = false;
  $("btnLeaveArena").textContent = t("btn_leave");

  showScreen("arena");
  startCamera();
  stopOppAnimation();
  animateOpponentLoop();
  startArenaLoops();
}

function startArenaLoops() {
  stopArenaTimers();

  pollTimerId = setInterval(async () => {
    if (gamePhase === "idle" || gamePhase === "finished" || isLeaving) return;
    try {
      if (gamePhase === "playing" && localScore > serverAckedScore) {
        sendRepUpdate(localScore);
      }
      const res = await apiCall("poll");
      if (res.room) {
        syncRoomState(res.room, res.scoreboard);
      }
    } catch {}
  }, 2200);

  tickTimerId = setInterval(() => {
    const now = serverNow();
    if (gamePhase === "countdown") {
      const secs = Math.ceil(matchStartAt - now);
      if (secs > 0) {
        $("timerValue").textContent = String(secs);
        if (secs !== lastCountdownNum) {
          lastCountdownNum = secs;
          showOverlay(String(secs), t("countdown_sub"), false, true);
          playBeep(520, 0.09);
        }
      } else {
        startLocalPlaying();
      }
    } else if (gamePhase === "playing") {
      const rem = Math.max(0, Math.ceil(matchEndAt - now));
      $("timerValue").textContent = String(rem);
      if (rem <= 5 && rem > 0 && rem !== lastCountdownNum) {
        lastCountdownNum = rem;
        playBeep(600, 0.07);
      }
      if (now >= matchEndAt + 0.8 && !finishingSent) {
        if (localScore > serverAckedScore && !repInFlight) {
          sendRepUpdate(localScore);
        }
        finishingSent = true;
        apiCall("finish")
          .then((res) => {
            if (res.room) {
              if (res.room.state !== "finished") {
                finishingSent = false;
              }
              syncRoomState(res.room, res.scoreboard);
            } else {
              finishingSent = false;
            }
          })
          .catch(() => {
            finishingSent = false;
          });
      }
    }
  }, 180);
}

function startLocalPlaying() {
  if (gamePhase === "playing") return;
  gamePhase = "playing";
  pushupState = "up";
  downSinceMs = 0;
  upSinceMs = 0;
  lastCountdownNum = -1;

  $("youScore").textContent = String(localScore);
  $("oppScore").textContent = String(lastKnownOppScore);
  $("timerLabel").textContent = t("timer_time_left");
  $("timerValue").textContent = String(matchDuration);
  $("youStateBadge").textContent = t("state_pushing");
  $("oppStateBadge").textContent = t("state_pushing");
  $("btnReady").disabled = true;
  $("btnFlipCam").disabled = true;
  $("btnLeaveArena").textContent = t("btn_forfeit");
  hideOverlay();
  playBeep(920, 0.25);
}

function syncRoomState(room, scoreboard = null) {
  if (!room || room.id !== roomId) return;

  if (room.match_start) matchStartAt = room.match_start;
  if (room.match_end) matchEndAt = room.match_end;

  const oppScore = Number(room.scores?.[oppId] ?? 0);
  if (oppScore > lastKnownOppScore) {
    oppAnimStart = performance.now();
  }
  lastKnownOppScore = oppScore;
  $("oppScore").textContent = String(oppScore);

  const serverMyScore = Number(room.scores?.[clientId] ?? 0);
  serverAckedScore = Math.max(serverAckedScore, serverMyScore);
  if (serverMyScore > localScore) {
    localScore = serverMyScore;
    $("youScore").textContent = String(localScore);
  }

  if (room.state === "lobby") {
    const oppCam = room.camera?.[oppId] || "off";
    const oppReady = !!room.ready?.[oppId];
    if (oppReady) {
      $("oppStateBadge").textContent = t("opp_ready");
    } else if (oppCam === "on") {
      $("oppStateBadge").textContent = t("opp_cam_on");
    } else if (oppCam === "denied") {
      $("oppStateBadge").textContent = t("opp_cam_denied");
    } else {
      $("oppStateBadge").textContent = t("opp_preparing");
    }
  } else if (room.state === "countdown") {
    if (gamePhase === "lobby") {
      gamePhase = "countdown";
      $("btnReady").disabled = true;
      $("btnFlipCam").disabled = true;
      $("timerLabel").textContent = t("timer_starting");
    }
  } else if (room.state === "playing") {
    if (gamePhase !== "playing") {
      startLocalPlaying();
    }
  } else if (room.state === "finished") {
    handleGameOver(room, scoreboard);
  }
}

function handleGameOver(room, scoreboard) {
  if (gamePhase === "finished" || gamePhase === "idle") return;
  gamePhase = "finished";
  stopArenaTimers();
  stopOppAnimation();
  stopCamera();
  playBeep(440, 0.3);

  if (room.reason === "cancelled") {
    roomId = "";
    gamePhase = "idle";
    showScreen("home");
    fetchScoreboard();
    alert(t("match_cancelled_alert"));
    return;
  }

  const myFinal = Number(room.scores?.[clientId] ?? localScore);
  const oppFinal = Number(room.scores?.[oppId] ?? lastKnownOppScore);

  $("resYouName").textContent = myName;
  $("resOppName").textContent = oppName;
  $("resYouScore").textContent = String(myFinal);
  $("resOppScore").textContent = String(oppFinal);

  if (room.is_draw) {
    $("resultEmoji").textContent = "🤝";
    $("resultTitle").textContent = t("result_draw");
  } else if (room.winner_id === clientId) {
    $("resultEmoji").textContent = "🏆";
    $("resultTitle").textContent = t("result_won");
  } else {
    $("resultEmoji").textContent = "💪";
    $("resultTitle").textContent = t("result_lost");
  }

  if (room.reason === "forfeit" || room.reason === "disconnect") {
    $("resultReason").textContent =
      room.winner_id === clientId ? t("reason_opp_left") : t("reason_you_left");
  } else {
    $("resultReason").textContent = t("reason_time_up");
  }

  if (scoreboard) {
    renderScoreboard(scoreboard, $("resultBoardBody"));
    renderScoreboard(scoreboard, $("homeBoardBody"));
  } else {
    fetchScoreboard();
  }

  roomId = "";
  showScreen("result");
}

function startWaitingPoll() {
  stopArenaTimers();
  let requeueBusy = false;

  pollTimerId = setInterval(async () => {
    if (gamePhase !== "waiting" || requeueBusy) return;
    try {
      const res = await apiCall("poll");
      if (gamePhase !== "waiting") return;

      if (res.status === "in_room" && res.room) {
        enterArena(res.room);
      } else if (res.status === "idle") {
        requeueBusy = true;
        setText("waitingInfo", "waiting_requeue");
        try {
          const reRes = await apiCall("find_match", { username: getPlayerName() });
          if (gamePhase !== "waiting") return;
          if (reRes.status === "matched" && reRes.room) {
            enterArena(reRes.room);
          } else {
            setText("waitingInfo", "finding_sub");
          }
        } finally {
          requeueBusy = false;
        }
      }
    } catch {}
  }, 1600);
}

function sendLeaveBeacon() {
  if (!clientId || !navigator.sendBeacon) return;
  let action = "";
  if (gamePhase === "waiting") {
    action = "cancel_match";
  } else if (roomId && isArenaPhase()) {
    action = "leave_room";
  }
  if (!action) return;

  const blob = new Blob(
    [JSON.stringify({ client_id: clientId, player_uid: playerUid, room_id: roomId })],
    { type: "application/json" }
  );
  navigator.sendBeacon(`api.php?action=${action}`, blob);
}

window.addEventListener("pagehide", sendLeaveBeacon);

const savedName = localStorage.getItem("pushup_username");
if (savedName) $("usernameInput").value = savedName;

$("btnFindMatch").addEventListener("click", async () => {
  ensureAudio();
  const rawInput = $("usernameInput").value.trim();
  if (rawInput) {
    localStorage.setItem("pushup_username", rawInput);
  } else {
    localStorage.removeItem("pushup_username");
  }
  const uname = rawInput || t("default_player");

  $("btnFindMatch").disabled = true;
  try {
    const res = await apiCall("find_match", { username: uname, fresh: true });
    if (res.status === "matched" && res.room) {
      enterArena(res.room);
    } else {
      gamePhase = "waiting";
      setText("waitingInfo", "finding_sub");
      showScreen("waiting");
      startWaitingPoll();
    }
  } catch {
    alert(t("server_connect_error"));
  } finally {
    $("btnFindMatch").disabled = false;
  }
});

$("btnCancelMatch").addEventListener("click", async () => {
  stopArenaTimers();
  gamePhase = "idle";
  showScreen("home");
  await apiCall("cancel_match").catch(() => {});
});

$("btnEnableCamOverlay").addEventListener("click", () => {
  ensureAudio();
  startCamera();
});

$("btnFlipCam").addEventListener("click", async () => {
  if (gamePhase !== "lobby") return;
  if (isReady) {
    isReady = false;
    $("btnReady").textContent = t("btn_ready");
    $("btnReady").classList.remove("is-ready");
    await apiCall("ready", { ready: false }).catch(() => {});
  }
  facingMode = facingMode === "user" ? "environment" : "user";
  startCamera();
});

$("btnReady").addEventListener("click", async () => {
  ensureAudio();
  if (gamePhase !== "lobby") return;
  isReady = !isReady;
  if (isReady) {
    $("btnReady").textContent = t("btn_ready_cancel");
    $("btnReady").classList.add("is-ready");
    $("youStateBadge").textContent = t("you_ready_badge");
  } else {
    $("btnReady").textContent = t("btn_ready");
    $("btnReady").classList.remove("is-ready");
    $("youStateBadge").textContent = t("cam_on");
  }
  try {
    const res = await apiCall("ready", { ready: isReady });
    if (res.room) syncRoomState(res.room, res.scoreboard);
  } catch {}
});

$("btnLeaveArena").addEventListener("click", async () => {
  if (isLeaving) return;
  isLeaving = true;
  stopArenaTimers();
  stopOppAnimation();
  stopCamera();
  try {
    const res = await apiCall("leave_room");
    if (res.room && res.room.reason !== "cancelled") {
      handleGameOver(res.room, res.scoreboard);
      return;
    }
  } catch {}
  roomId = "";
  gamePhase = "idle";
  isLeaving = false;
  showScreen("home");
  fetchScoreboard();
});

$("btnBackHome").addEventListener("click", () => {
  gamePhase = "idle";
  roomId = "";
  isLeaving = false;
  showScreen("home");
  fetchScoreboard();
});

$("btnRefreshBoard").addEventListener("click", fetchScoreboard);

async function sendHeartbeat() {
  if (document.hidden || gamePhase !== "idle") return;
  try {
    await apiCall("heartbeat");
  } catch {}
}

fetchScoreboard();
sendHeartbeat();
heartbeatTimerId = setInterval(sendHeartbeat, 12000);
loadPoseModel().catch(() => {});
