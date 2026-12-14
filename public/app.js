const socket = io();
const $ = id => document.getElementById(id);
let role = null, roomCode = null, playerName = null, currentQuestion = null, answerLocked = false, countdownTimer = null;
let audioContext = null, audioEnabled = true, audioReady = false, musicTimer = null, musicStep = 0, lastCountdownValue = null, lastRaceStatus = "lobby";

function enterRaceMode() {
  document.body.classList.add("race-mode");
  $("teacherView").classList.add("hidden");
  $("studentView").classList.add("hidden");
  $("teacherTab").classList.add("hidden");
  $("studentTab").classList.add("hidden");
  $("raceView").classList.remove("hidden");
}

function showTab(which) {
  $("teacherTab").classList.toggle("active", which === "teacher");
  $("studentTab").classList.toggle("active", which === "student");
  $("teacherView").classList.toggle("hidden", which !== "teacher");
  $("studentView").classList.toggle("hidden", which !== "student");
}
$("teacherTab").onclick = () => showTab("teacher");
$("studentTab").onclick = () => showTab("student");
$("audioToggle").textContent = "🔊 點我啟用音樂／音效";
$("audioToggle").onclick = () => {
  audioEnabled = !audioEnabled;
  if (!audioEnabled) {
    stopMusic();
    $("audioToggle").textContent = "🔇 音樂／音效：關";
  } else {
    unlockAudio().then(() => {
      $("audioToggle").textContent = "🔊 音樂／音效：開";
      if (["countdown", "racing"].includes(lastRaceStatus)) startMusic();
      playTone(740, 0.12, "sine", 0.045);
    }).catch(() => { $("audioToggle").textContent = "🔊 再點一次啟用音效"; });
  }
  $("audioToggle").setAttribute("aria-pressed", String(audioEnabled));
};

$("createRoom").onclick = () => {
  socket.emit("teacher:create", {}, result => {
    if (!result?.ok) return message(result?.error || "建立教室失敗");
    role = "teacher"; roomCode = result.code;
    $("teacherRoom").classList.remove("hidden");
    $("roomCode").textContent = roomCode;
    $("teacherStatus").textContent = "等待學生加入";
    $("resetRoom").classList.remove("hidden");
    renderState(result.state);
    message("教室建立成功，請學生輸入編號加入。");
  });
};
$("joinRoom").onclick = () => {
  unlockAudio();
  const code = $("joinCode").value.trim(), name = $("joinName").value.trim();
  socket.emit("student:join", { code, name }, result => {
    if (!result?.ok) return $("joinMessage").textContent = result?.error || "加入失敗";
    role = "student"; roomCode = code; playerName = result.name;
    $("joinMessage").textContent = "加入成功！";
    $("waiting").classList.remove("hidden");
    $("joinRoom").disabled = true;
    $("joinCode").disabled = true; $("joinName").disabled = true;
    renderState(result.state);
  });
};
$("startRace").onclick = () => {
  unlockAudio();
  socket.emit("teacher:start", { code: roomCode }, result => {
    if (!result?.ok) message(result?.error || "無法開始");
    else message("已通知全班，準備同步起跑！");
  });
};
$("resetRoom").onclick = () => {
  if (!confirm("確定結束本場教室？")) return;
  socket.emit("teacher:reset", { code: roomCode }, () => location.reload());
};

function message(text) { $("globalMessage").textContent = text || ""; }
function renderState(state) {
  if (!state) return;
  if (role === "teacher") {
    $("studentCount").textContent = `${state.players.length} 人`;
    $("studentList").innerHTML = state.players.length
      ? state.players.map((p,i)=>`<div class="row" style="padding:8px 0;border-bottom:1px solid #edf0f4"><span>${i+1}. ${escapeHtml(p.name)}</span><span>${p.connected ? "🟢 已加入" : "⚪ 已離線"}</span></div>`).join("")
      : '<span class="muted">等待學生加入</span>';
    $("startRace").disabled = state.players.length < 2 || state.status !== "lobby";
    $("teacherStatus").textContent = state.status === "lobby" ? "等待學生加入" : state.status === "finished" ? "比賽結束" : "比賽進行中";
  }
  if (role === "student" || role === "teacher") {
    if (state.status === "countdown" || state.status === "racing" || state.status === "finished") {
      enterRaceMode();
    }
    $("lanes").innerHTML = state.players.map(p => `
      <div class="lane"><b class="small">${escapeHtml(p.name)}</b>
      <div class="track"><div class="startline"></div><div class="finish"></div><span class="car" style="left:${Math.max(0,Math.min(94,p.distance/500*94))}%">${p.id === socket.id ? "🐱" : "🐈"}</span></div>
      <b class="small" style="text-align:right">${Math.round(p.distance)}m</b></div>`).join("");
  }
  if (role === "teacher" && ["countdown", "racing", "finished"].includes(state.status)) {
    $("teacherStatsPanel").classList.remove("hidden");
    renderTeacherStats(state.players);
  } else {
    $("teacherStatsPanel").classList.add("hidden");
  }
  if (state.status === "countdown") {
    startCountdown(state.countdownAt);
    startMusic();
  }
  if (state.status === "racing") {
    $("countdownPanel").classList.add("hidden");
    if (role === "student") $("questionPanel").classList.remove("hidden");
    if (role === "teacher") {
      $("teacherStatsPanel").classList.remove("hidden");
      renderTeacherStats(state.players);
    }
    if (lastRaceStatus !== "racing") startMusic();
  }
  if (state.status === "finished") {
    $("questionPanel").classList.add("hidden");
    $("teacherStatsPanel").classList.add("hidden");
    $("results").classList.remove("hidden");
    const winnerLimit = Number(state.winnerLimit || ((state.players || []).length >= 5 ? 3 : 2));
    const podiumLabels = ["🥇 冠軍", "🥈 亞軍", "🥉 季軍"];
    const finalWinners = (state.winners || []).slice(0, winnerLimit);
    $("winners").innerHTML = `<p class="muted small">本場共 ${ (state.players || []).length } 位選手，取前 ${winnerLimit} 名</p>` +
      finalWinners.map((w, i) => `<div>${podiumLabels[i]}　${escapeHtml(w.name)}</div>`).join("");
    if (lastRaceStatus !== "finished") { stopMusic(); playFinishSound(); }
  }
  lastRaceStatus = state.status;
}
function renderTeacherStats(players = []) {
  $("teacherStatsCount").textContent = `${players.length} 位選手`;
  const sorted = [...players].sort((a, b) => (a.rank || 999) - (b.rank || 999));
  $("teacherStatsList").innerHTML = sorted.length ? sorted.map(p => {
    const total = Number(p.totalQuestions || 0);
    const correct = Number(p.correctCount || 0);
    const wrong = Number(p.wrongCount || 0);
    const accuracy = total ? Math.round(correct / total * 100) : 0;
    const rankIcon = p.rank === 1 ? "🥇" : p.rank === 2 ? "🥈" : p.rank === 3 ? "🥉" : `第 ${p.rank || "—"} 名`;
    return `<article class="teacher-stat-card">
      <div class="teacher-stat-top"><strong>${rankIcon} ${escapeHtml(p.name)}</strong><span class="connection ${p.connected ? "online" : "offline"}">${p.connected ? "● 在線" : "○ 離線"}</span></div>
      <div class="teacher-stat-grid">
        <div><small>目前距離</small><b>${Math.round(p.distance || 0)}m</b></div>
        <div><small>答題題數</small><b>${total}</b></div>
        <div><small>正確</small><b class="correct-number">${correct}</b></div>
        <div><small>錯誤</small><b class="wrong-number">${wrong}</b></div>
        <div><small>正確率</small><b>${accuracy}%</b></div>
        <div><small>目前排名</small><b>第 ${p.rank || "—"} 名</b></div>
      </div>
      <div class="accuracy-bar"><span style="width:${accuracy}%"></span></div>
    </article>`;
  }).join("") : '<p class="muted center">目前沒有選手資料</p>';
}

function startCountdown(at) {
  $("countdownPanel").classList.remove("hidden");
  if (countdownTimer) clearInterval(countdownTimer);
  const tick = () => {
    const remain = Math.max(0, at - Date.now());
    const shown = remain > 500 ? String(Math.ceil(remain/1000)) : "GO!";
    $("countdown").textContent = shown;
    if (shown !== lastCountdownValue) {
      lastCountdownValue = shown;
      if (shown === "GO!") playTone(880, 0.24, "sawtooth");
      else playTone(520, 0.12, "sine");
    }
    if (!remain) clearInterval(countdownTimer);
  };
  tick(); countdownTimer = setInterval(tick,100);
}
function renderQuestion(q) {
  currentQuestion = q; answerLocked = false;
  $("question").textContent = `${q.a} × ${q.b} = ?`;
  const correct = q.a*q.b, opts = new Set([correct]);
  while (opts.size < 4) {
    const n = correct + Math.floor(Math.random()*17)-8;
    if (n >= 4 && n <= 81) opts.add(n);
  }
  $("answers").innerHTML = [...opts].sort(()=>Math.random()-.5).map(n=>`<button type="button" data-answer="${n}">${n}</button>`).join("");
  $("answers").querySelectorAll("button").forEach(btn=>btn.onclick=()=>submitAnswer(Number(btn.dataset.answer)));
}
function submitAnswer(value) {
  if (answerLocked) return;
  answerLocked = true;
  $("answers").querySelectorAll("button").forEach(b=>b.disabled=true);
  socket.emit("student:answer", { answer:value }, result => {
    if (!result?.ok) { $("feedback").textContent = result?.error || "目前無法作答"; answerLocked=false; return; }
    $("feedback").textContent = result.correct ? `答對！前進 ${result.movement} 公尺！` : "答錯了！倒退 10 公尺！";
    if (result.correct) playCorrectSound(); else playWrongSound();
    $("streak").textContent = result.streak ? `🔥 連續答對 ${result.streak} 題` : "";
  });
}
// 使用 Web Audio API 合成音樂與音效。瀏覽器通常要求使用者先點擊，才允許播放聲音。
async function unlockAudio() {
  if (!audioEnabled) return false;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return false;
  if (!audioContext) audioContext = new AudioCtx();
  if (audioContext.state !== "running") await audioContext.resume();
  audioReady = audioContext.state === "running";
  return audioReady;
}

function playTone(freq, duration = 0.16, type = "sine", volume = 0.045, delay = 0) {
  if (!audioEnabled || !audioContext || audioContext.state !== "running") return;
  const start = audioContext.currentTime + delay;
  const osc = audioContext.createOscillator();
  const gain = audioContext.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(volume, start + 0.025);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain); gain.connect(audioContext.destination);
  osc.start(start); osc.stop(start + duration + 0.04);
}
async function soundReadyThen(callback) {
  try { await unlockAudio(); if (audioReady && typeof callback === "function") callback(); }
  catch (err) { console.warn("Audio could not start", err); }
}
function playCorrectSound() {
  soundReadyThen(() => {
    playTone(660, 0.13, "sine", 0.065);
    playTone(880, 0.2, "sine", 0.06, 0.12);
  });
}
function playWrongSound() {
  soundReadyThen(() => {
    playTone(260, 0.22, "triangle", 0.06);
    playTone(190, 0.25, "triangle", 0.05, 0.14);
  });
}
function playFinishSound() {
  soundReadyThen(() => [523, 659, 784, 1047].forEach((f, i) => playTone(f, 0.32, "triangle", 0.065, i * 0.17)));
}
function startMusic() {
  if (!audioEnabled || musicTimer) return;
  soundReadyThen(() => {
    if (musicTimer || !audioEnabled) return;
    const notes = [392, 494, 587, 494, 440, 523, 659, 523];
    const playBeat = () => {
      if (!audioEnabled || !audioContext || audioContext.state !== "running") return;
      const f = notes[musicStep % notes.length];
      playTone(f, 0.24, "triangle", 0.024);
      if (musicStep % 2 === 0) playTone(f / 2, 0.3, "sine", 0.014);
      musicStep++;
    };
    playBeat();
    musicTimer = setInterval(playBeat, 430);
  });
}
function stopMusic() {
  if (musicTimer) clearInterval(musicTimer);
  musicTimer = null;
}
// 任何明確的使用者操作都可解鎖音訊，提升平板及手機瀏覽器相容性。
document.addEventListener("pointerdown", () => {
  if (!audioEnabled || audioReady) return;
  soundReadyThen(() => {
    $("audioToggle").textContent = "🔊 音樂／音效：開";
    if (["countdown", "racing"].includes(lastRaceStatus)) startMusic();
  });
}, { passive: true });
document.addEventListener("keydown", () => {
  if (!audioEnabled || audioReady) return;
  soundReadyThen(() => {
    $("audioToggle").textContent = "🔊 音樂／音效：開";
    if (["countdown", "racing"].includes(lastRaceStatus)) startMusic();
  });
}, { passive: true });

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
socket.on("state", renderState);
socket.on("question", renderQuestion);
socket.on("teacher:offline", () => message("老師連線中斷，請等待老師重新連線。"));
socket.on("room:closed", data => { alert(data.message); location.reload(); });
socket.on("disconnect", () => message("連線中斷，請重新整理頁面後再加入。"));
