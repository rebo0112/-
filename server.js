const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const crypto = require("crypto");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
app.use(express.static("public"));

const rooms = new Map();
const MAX_PLAYERS = 8;
const FINISH_METERS = 500;

function code6() {
  let code;
  do { code = String(100000 + crypto.randomInt(900000)); }
  while (rooms.has(code));
  return code;
}
function makeQuestion() {
  const a = crypto.randomInt(2, 10);
  const b = crypto.randomInt(2, 10);
  return { a, b, answer: a * b };
}
function publicState(room) {
  return {
    code: room.code,
    status: room.status,
    countdownAt: room.countdownAt || null,
    players: [...room.players.values()].map(p => ({
      id: p.id, name: p.name, catId: p.catId, catBreed: p.catBreed, distance: p.distance,
      connected: p.connected, finished: p.finished,
      totalQuestions: p.totalQuestions || 0,
      correctCount: p.correctCount || 0,
      wrongCount: p.wrongCount || 0,
      accuracy: (p.totalQuestions || 0) ? Math.round((p.correctCount || 0) / p.totalQuestions * 100) : 0
    })).sort((a, b) => b.distance - a.distance || b.accuracy - a.accuracy || a.name.localeCompare(b.name, "zh-Hant")) .map((p, index, arr) => ({ ...p, rank: index + 1 })),
    winnerLimit: room.winnerLimit || (room.players.size >= 5 ? 3 : 2),
    winners: room.winners
  };
}
function broadcast(room) {
  io.to(room.code).emit("state", publicState(room));
}
function sendQuestion(player) {
  const q = makeQuestion();
  player.question = q;
  io.to(player.id).emit("question", { a: q.a, b: q.b });
}
function endIfReady(room) {
  const target = room.winnerLimit || (room.players.size >= 5 ? 3 : 2);
  if (room.winners.length >= target && room.status === "racing") {
    room.status = "finished";
    room.finishedAt = Date.now();
    broadcast(room);
  }
}

io.on("connection", socket => {
  socket.on("teacher:create", (_, reply) => {
    const code = code6();
    const room = {
      code, teacherId: socket.id, players: new Map(),
      status: "lobby", countdownAt: null, winners: []
    };
    rooms.set(code, room);
    socket.join(code);
    socket.data.role = "teacher";
    socket.data.room = code;
    reply?.({ ok: true, code, state: publicState(room) });
  });

  socket.on("student:join", ({ code, name }, reply) => {
    code = String(code || "").trim();
    name = String(name || "").trim().slice(0, 12);
    const room = rooms.get(code);
    if (!/^\d{6}$/.test(code) || !room) return reply?.({ ok: false, error: "找不到教室，請確認六位數編號。" });
    if (!name) return reply?.({ ok: false, error: "請輸入姓名。" });
    if (room.status !== "lobby") return reply?.({ ok: false, error: "比賽已開始，暫時無法加入。" });
    if (room.players.size >= MAX_PLAYERS) return reply?.({ ok: false, error: "教室人數已滿。" });
    if ([...room.players.values()].some(p => p.name === name)) return reply?.({ ok: false, error: "這個姓名已經加入教室。" });

    const usedCatIds = new Set([...room.players.values()].map(p => p.catId));
    const catId = Array.from({length: 8}, (_, i) => i).find(i => !usedCatIds.has(i));
    const catBreeds = ["橘貓", "賓士貓", "虎斑貓", "三花貓", "暹羅貓", "英國短毛貓", "布偶貓", "黑貓"];
    const player = {
      id: socket.id, name, catId, catBreed: catBreeds[catId], distance: 0, streak: 0,
      totalQuestions: 0, correctCount: 0, wrongCount: 0,
      connected: true, finished: false, question: null
    };
    room.players.set(socket.id, player);
    socket.join(code);
    socket.data.role = "student";
    socket.data.room = code;
    broadcast(room);
    reply?.({ ok: true, name, catId, catBreed: player.catBreed, state: publicState(room) });
  });

  socket.on("teacher:start", ({ code }, reply) => {
    const room = rooms.get(String(code || ""));
    if (!room || room.teacherId !== socket.id) return reply?.({ ok: false, error: "教師教室不存在或連線已失效。" });
    if (room.status !== "lobby") return reply?.({ ok: false, error: "這場比賽已經開始或結束。" });
    if (room.players.size < 2) return reply?.({ ok: false, error: "至少需要 2 位學生加入才能開始。" });
    room.winnerLimit = room.players.size >= 5 ? 3 : 2;
    room.status = "countdown";
    room.countdownAt = Date.now() + 3500;
    broadcast(room);
    reply?.({ ok: true });
    setTimeout(() => {
      if (room.status !== "countdown") return;
      room.status = "racing";
      room.startedAt = Date.now();
      for (const p of room.players.values()) {
        p.distance = 0; p.streak = 0; p.finished = false;
        p.totalQuestions = 0; p.correctCount = 0; p.wrongCount = 0;
        sendQuestion(p);
      }
      broadcast(room);
    }, 3500);
  });

  socket.on("student:answer", ({ answer }, reply) => {
    const code = socket.data.room;
    const room = rooms.get(code);
    const player = room?.players.get(socket.id);
    if (!room || !player || room.status !== "racing" || player.finished || !player.question) {
      return reply?.({ ok: false, error: "目前不能作答。" });
    }
    const submitted = Number(answer);
    if (!Number.isInteger(submitted) || submitted < 0 || submitted > 100) {
      return reply?.({ ok: false, error: "答案格式不正確。" });
    }

    const correct = submitted === player.question.answer;
    player.totalQuestions = (player.totalQuestions || 0) + 1;
    if (correct) player.correctCount = (player.correctCount || 0) + 1;
    else player.wrongCount = (player.wrongCount || 0) + 1;
    let movement;
    if (correct) {
      player.streak += 1;
      if (player.streak === 5) movement = 50;
      else if (player.streak === 10) movement = 100;
      else if (player.streak === 15) movement = 150;
      else movement = 20;
      player.distance = Math.min(FINISH_METERS, player.distance + movement);
    } else {
      player.streak = 0;
      movement = -10;
      player.distance = Math.max(0, player.distance - 10);
    }

    if (player.distance >= FINISH_METERS && !player.finished) {
      player.finished = true;
      room.winners.push({ id: player.id, name: player.name, place: room.winners.length + 1 });
      endIfReady(room);
    }
    reply?.({ ok: true, correct, movement, distance: player.distance, streak: player.streak });
    if (room.status === "racing") sendQuestion(player);
    broadcast(room);
  });

  socket.on("teacher:reset", ({ code }, reply) => {
    const room = rooms.get(String(code || ""));
    if (!room || room.teacherId !== socket.id) return reply?.({ ok: false, error: "找不到教師教室。" });
    for (const p of room.players.values()) io.to(p.id).emit("room:closed", { message: "老師已結束本場教室，請重新加入。" });
    rooms.delete(room.code);
    reply?.({ ok: true });
  });

  socket.on("disconnect", () => {
    const code = socket.data.room;
    const room = rooms.get(code);
    if (!room) return;
    if (socket.data.role === "student") {
      const p = room.players.get(socket.id);
      if (p) { p.connected = false; broadcast(room); }
    }
    if (socket.data.role === "teacher" && room.teacherId === socket.id) {
      room.teacherDisconnectedAt = Date.now();
      io.to(code).emit("teacher:offline");
    }
  });
});

server.listen(PORT, () => console.log(`乘法喵咪賽車 running on ${PORT}`));