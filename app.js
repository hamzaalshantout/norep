// Runs the camera and the screens. The rules live in judge.js.
import { PoseLandmarker, FilesetResolver }
  from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/vision_bundle.mjs";
import { EXERCISES, Judge, Smoother, readBody, scoreRep, getRank } from "./judge.js";

const $ = (id) => document.getElementById(id);
const video = $("video"), canvas = $("canvas"), ctx = canvas.getContext("2d");

const HOLD_TO_START = 900;   // stay in position this long and the set begins
const IDLE_TO_END = 8000;    // stop moving this long and the set ends

// ---------- Saved players ----------

const SAVE_KEY = "ranked-gym";
let save = { players: {}, lastName: "", sound: true };
try { save = { ...save, ...JSON.parse(localStorage.getItem(SAVE_KEY)) }; } catch { /* nothing saved yet */ }
const players = new Map(Object.entries(save.players));

function store() {
  save.players = Object.fromEntries(players);
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(save)); } catch { /* private window */ }
}

// ---------- Sound ----------

let audio;
function beep(pitch, length) {
  if (!save.sound || !audio) return;
  const tone = audio.createOscillator(), volume = audio.createGain();
  tone.frequency.value = pitch;
  volume.gain.setValueAtTime(0.15, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + length);
  tone.connect(volume).connect(audio.destination);
  tone.start();
  tone.stop(audio.currentTime + length);
}
function say(words) {
  if (!save.sound || !window.speechSynthesis) return;
  speechSynthesis.cancel();
  const line = new SpeechSynthesisUtterance(words);
  line.lang = "en-US";
  line.rate = 1.25;
  speechSynthesis.speak(line);
}

// ---------- Camera and body tracking ----------

let tracker;
async function loadTracker() {
  if (tracker) return;
  const files = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0/wasm");
  const create = (delegate) => PoseLandmarker.createFromOptions(files, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",
      delegate,
    },
    runningMode: "VIDEO",
    numPoses: 1,
  });
  try { tracker = await create("GPU"); } catch { tracker = await create("CPU"); }
}

async function openCamera() {
  video.srcObject = await navigator.mediaDevices.getUserMedia({
    video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" },
  });
  await video.play();
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
}
function closeCamera() {
  video.srcObject?.getTracks().forEach((track) => track.stop());
  video.srcObject = null;
}

function explain(error) {
  if (error.name === "NotAllowedError") return "Your camera is blocked. Click the icon next to the web address, allow the camera, then try again.";
  if (error.name === "NotFoundError") return "No camera found. Plug one in, or open this page on your phone.";
  if (error.name === "NotReadableError") return "Another app is using your camera. Close it, then try again.";
  return "The body tracker didn't load. Check your internet, then try again.";
}

// ---------- Drawing the skeleton ----------

const BONES = [
  [11, 12], [11, 23], [12, 24], [23, 24],            // body
  [11, 13], [13, 15], [12, 14], [14, 16],            // arms
  [23, 25], [25, 27], [24, 26], [26, 28],            // legs
  [27, 31], [28, 32],                                // feet
];

function drawLine(body, from, to, width, color) {
  if ((body[from].visibility ?? 1) < 0.4 || (body[to].visibility ?? 1) < 0.4) return;
  ctx.beginPath();
  ctx.moveTo(body[from].x * canvas.width, body[from].y * canvas.height);
  ctx.lineTo(body[to].x * canvas.width, body[to].y * canvas.height);
  ctx.lineWidth = width;
  ctx.strokeStyle = color;
  ctx.stroke();
}

function drawBody(body, judged, color) {
  const unit = canvas.width / 640;
  ctx.lineCap = "round";
  for (const [from, to] of BONES) drawLine(body, from, to, 16 * unit, "rgb(47 111 214 / .3)");
  for (const [from, to] of BONES) drawLine(body, from, to, 4 * unit, "#8db8ff");
  // The limb being judged stands out
  const [a, b, c] = judged;
  for (const [from, to] of [[a, b], [b, c]]) drawLine(body, from, to, 10 * unit, color);
}

// ---------- One set ----------

let set = null;

function show(screen) { document.body.dataset.screen = screen; }

async function startSet() {
  const name = $("name").value.trim();
  const key = new FormData($("form")).get("exercise");
  if (!name) return;
  save.lastName = name;
  store();

  audio ??= new AudioContext();
  audio.resume();
  $("start").disabled = $("again").disabled = true;
  $("message").textContent = tracker ? "Opening your camera..." : "Loading the judge. The first time takes a few seconds.";
  try {
    await loadTracker();
    await openCamera();
  } catch (error) {
    console.error(error);
    closeCamera();
    show("home");
    $("message").textContent = explain(error);
    return;
  } finally {
    $("start").disabled = $("again").disabled = false;
  }
  $("message").textContent = "";

  const exercise = EXERCISES[key];
  set = {
    name, exercise, judge: new Judge(exercise), smoother: new Smoother(),
    started: false, readySince: null, lostSince: null, lastMove: 0, moveAngle: 0,
    clean: 0, bad: 0, streak: 0, best: 0, points: 0, reasons: {}, frame: -1,
  };
  $("reps").textContent = "0";
  $("points").textContent = "0 points";
  $("lights").replaceChildren();
  $("call").className = "";
  $("hint").textContent = exercise.position;
  $("fill").style.transform = "scaleY(0)";
  show("live");
  requestAnimationFrame(loop);
}

// Runs for every frame while a set is on
function loop() {
  if (!set) return;
  if (video.currentTime !== set.frame) {
    set.frame = video.currentTime;
    const now = performance.now();
    const body = tracker.detectForVideo(video, now).landmarks[0];
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    watch(body, now);
  }
  if (set) requestAnimationFrame(loop);
}

function watch(body, now) {
  const { exercise, judge, smoother } = set;
  const look = body ? readBody(body, exercise, canvas.width, canvas.height) : { visible: false };

  if (body) drawBody(body, look.points, look.inPosition ? "#f2b90f" : "#f3f1ec");

  if (!look.visible || !look.inPosition) {
    set.readySince = null;
    set.lostSince ??= now;
    // Gone for a second: forget the half-finished rep
    if (now - set.lostSince > 1000) { judge.reset(); set.smoother = new Smoother(); }
    $("hint").textContent = look.visible ? exercise.position : "Back up, I can't see you properly";
    if (set.started) checkIdle(now);
    return;
  }
  set.lostSince = null;

  const angle = smoother.add(look.angle, now);
  const depth = (exercise.up - angle) / (exercise.up - exercise.deep);   // 0 at the top, 1 at full depth
  $("fill").style.transform = `scaleY(${Math.min(Math.max(depth, 0), 1.2) / 1.2})`;
  $("fill").classList.toggle("hit", judge.moving ? judge.low <= exercise.deep : depth >= 1);

  if (!set.started) {
    if (angle < exercise.up) {
      set.readySince = null;
      $("hint").textContent = exercise.position;
      return;
    }
    set.readySince ??= now;
    $("hint").textContent = "Hold it...";
    if (now - set.readySince > HOLD_TO_START) {
      set.started = true;
      set.lastMove = now;
      set.moveAngle = angle;
      call("Go", "", "go", 700);
      say("Go");
      beep(880, 0.3);
      $("hint").textContent = "";
    }
    return;
  }

  if (Math.abs(angle - set.moveAngle) > 12) { set.moveAngle = angle; set.lastMove = now; }
  const verdict = judge.update(angle, now);
  if (verdict) verdict.clean ? cleanRep(verdict.low) : noRep(verdict.reason);
  checkIdle(now);
}

function checkIdle(now) {
  const left = IDLE_TO_END - (now - set.lastMove);
  if (left <= 0) return endSet();
  if (left < 4000) $("hint").textContent = `Set ends in ${Math.ceil(left / 1000)}`;
  else if (set.lostSince === null) $("hint").textContent = "";
}

function cleanRep(low) {
  set.clean++;
  set.streak++;
  set.best = Math.max(set.best, set.streak);
  set.points += scoreRep(set.exercise, low, set.streak);
  $("reps").textContent = set.clean;
  $("reps").classList.remove("pop");
  void $("reps").offsetWidth;             // restarts the animation
  $("reps").classList.add("pop");
  $("points").textContent = `${set.points} points`;
  light("good");
  beep(660, 0.12);
  say(String(set.clean));
}

function noRep(reason) {
  set.bad++;
  set.streak = 0;
  set.reasons[reason] = (set.reasons[reason] ?? 0) + 1;
  call("No rep", reason, "bad", 1000);
  light("bad");
  beep(140, 0.45);
  say(`No rep. ${reason}`);
}

// One light per rep, like judges at a lifting meet: white is good, red is not
let flashTimer, callTimer;
function light(kind) {
  const dot = document.createElement("i");
  if (kind === "bad") dot.className = "bad";
  $("lights").append(dot);
  $("stage").className = kind;
  clearTimeout(flashTimer);
  flashTimer = setTimeout(() => { $("stage").className = ""; }, 350);
}
function call(words, reason, kind, time) {
  const small = document.createElement("small");
  small.textContent = reason;
  $("call").replaceChildren(words, small);
  $("call").className = `show ${kind}`;
  clearTimeout(callTimer);
  callTimer = setTimeout(() => { $("call").className = ""; }, time);
}

// ---------- Results ----------

function endSet() {
  if (!set) return;
  const done = set;
  set = null;
  closeCamera();

  const key = done.name.toLowerCase();
  const player = players.get(key) ?? { name: done.name, points: 0, reps: 0 };
  const before = getRank(player.points);
  player.points += done.points;
  player.reps += done.clean;
  if (done.clean + done.bad > 0) players.set(key, player);
  store();
  drawBoard();

  const rank = getRank(player.points);
  const rankedUp = rank.name !== before.name;
  $("resultTitle").textContent = rankedUp ? `${rank.name}! You ranked up`
    : done.clean ? `${done.clean} clean ${done.clean === 1 ? "rep" : "reps"}, ${done.name}`
    : "Nothing counted that time";
  $("plate").style.setProperty("--rank", rank.color);
  $("rankName").textContent = rank.name;
  $("resultPoints").textContent = `+${done.points} points, ${player.points} total`;
  $("rankBar").style.background = rank.color;
  $("rankBar").style.transform = "scaleX(0)";
  $("toNext").textContent = rank.next ? `${rank.next.from - player.points} points to ${rank.next.name}` : "Top rank. Nobody's above you.";
  $("rClean").textContent = done.clean;
  $("rBad").textContent = done.bad;
  $("rStreak").textContent = done.best;

  const worst = Object.entries(done.reasons).sort((a, b) => b[1] - a[1])[0];
  $("advice").textContent = worst ? `What the judge kept saying: "${worst[0]}."`
    : done.clean ? "Every rep was clean."
    : `${done.exercise.setup}`;
  show("results");
  requestAnimationFrame(() => requestAnimationFrame(() => { $("rankBar").style.transform = `scaleX(${rank.progress})`; }));
  if (rankedUp) { say(`Rank up. ${rank.name}`); beep(990, 0.5); }
  $("again").focus();
}

// ---------- Home ----------

function drawBoard() {
  const list = [...players.values()].sort((a, b) => b.points - a.points).slice(0, 8);
  $("players").replaceChildren(...list.map((player) => {
    const row = document.createElement("li");
    const rank = getRank(player.points);
    row.style.setProperty("--rank", rank.color);
    const parts = { dot: "", who: `${player.name}, ${rank.name}`, pts: player.points };
    for (const [kind, words] of Object.entries(parts)) {
      const part = document.createElement("span");
      part.className = kind;
      part.textContent = words;
      row.append(part);
    }
    return row;
  }));
  $("boardNote").textContent = list.length
    ? "Scores from this device. Pass it to a friend and see who's higher."
    : "Nobody's on the board yet. Finish a set to take first place.";
}

for (const [key, exercise] of Object.entries(EXERCISES)) {
  const label = document.createElement("label");
  label.className = "pick";
  const input = Object.assign(document.createElement("input"), { type: "radio", name: "exercise", value: key, checked: key === "pushup" });
  const words = document.createElement("span");
  words.textContent = exercise.name;
  label.append(input, words);
  input.onchange = () => { $("setup").textContent = exercise.setup; };
  $("exercises").append(label);
}
$("setup").textContent = EXERCISES.pushup.setup;
$("name").value = save.lastName;

function showSound() {
  $("sound").textContent = save.sound ? "Sound on" : "Sound off";
  $("sound").setAttribute("aria-pressed", save.sound);
}
$("sound").onclick = () => {
  save.sound = !save.sound;
  if (!save.sound) window.speechSynthesis?.cancel();
  store();
  showSound();
};
showSound();

$("form").onsubmit = (event) => { event.preventDefault(); startSet(); };
$("again").onclick = startSet;
$("end").onclick = endSet;
$("back").onclick = () => { drawBoard(); show("home"); };
addEventListener("keydown", (event) => { if (event.key === "Escape") endSet(); });
drawBoard();
