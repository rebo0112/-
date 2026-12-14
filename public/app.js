const socket = io();
const $ = id => document.getElementById(id);
let role = null, roomCode = null, playerName = null, currentQuestion = null, answerLocked = false, countdownTimer = null;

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
      <div class="track"><div class="finish"></div><span class="car" style="left:${Math.max(2,Math.min(96,p.distance/500*100))}%">${p.id === socket.id ? "🐱" : "🐈"}</span></div>
      <b class="small" style="text-align:right">${Math.round(p.distance)}m</b></div>`).join("");
  }
  if (state.status === "countdown") startCountdown(state.countdownAt);
  if (state.status === "racing") {
    $("countdownPanel").classList.add("hidden");
    if (role === "student") $("questionPanel").classList.remove("hidden");
  }
  if (state.status === "finished") {
    $("questionPanel").classList.add("hidden");
    $("results").classList.remove("hidden");
    $("winners").innerHTML = (state.winners || []).slice(0,3).map((w,i)=>
      `<div>${["🥇 冠軍","🥈 亞軍","🥉 季軍"][i]}　${escapeHtml(w.name)}</div>`).join("");
  }
}
function startCountdown(at) {
  $("countdownPanel").classList.remove("hidden");
  if (countdownTimer) clearInterval(countdownTimer);
  const tick = () => {
    const remain = Math.max(0, at - Date.now());
    $("countdown").textContent = remain > 500 ? String(Math.ceil(remain/1000)) : "GO!";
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
    $("streak").textContent = result.streak ? `🔥 連續答對 ${result.streak} 題` : "";
  });
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
socket.on("state", renderState);
socket.on("question", renderQuestion);
socket.on("teacher:offline", () => message("老師連線中斷，請等待老師重新連線。"));
socket.on("room:closed", data => { alert(data.message); location.reload(); });
socket.on("disconnect", () => message("連線中斷，請重新整理頁面後再加入。"));
