const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, p) => a + (b - a) * p;
const prog = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
const outCubic = (x) => 1 - Math.pow(1 - x, 3);
const inOutCubic = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const outQuint = (x) => 1 - Math.pow(1 - x, 5);
const smooth = (x) => x * x * (3 - 2 * x);
const fmt = (n) => Math.round(n).toLocaleString("en-US");

const world = $("world");
const dark = $("dark");
const introDot = $("intro-dot");
const introGlow = $("intro-glow");
const ring1 = $("ring1");
const ring2 = $("ring2");
const breathDot = $("breath-dot");
const flash = $("flash");
const lowerScrim = $("lower-scrim");
const toastRail = $("toast-rail");
const toastStage = $("toast-stage");

const typedEmail = $("typed-email");
const cursor = $("cursor");
const joinBtn = $("join-btn");
const proof = $("proof");
const proofAvatars = $("proof-avatars");
const proofCount = $("proof-count");
const liveCount = $("live-count");
const liveActivity = $("live-activity");
const liveHalo = $("live-halo");

const board = $("board");
const refTotal = $("ref-total");
const refReferrals = $("ref-referrals");
const inviteLink = $("invite-link");
const copyBtn = $("copy-btn");
const miniQueue = $("mini-queue");

const founderReply = $("founder-reply");
const upvoteBtn = $("upvote-btn");
const upvoteCount = $("upvote-count");
const communityAvatars = $("community-avatars");
const roadBars = Array.from(document.querySelectorAll(".road-bar i"));

const launchCount = $("launch-count");
const clock = $("clock");
const countdownBar = $("countdown-bar");
const openBtn = $("open-btn");
const queueStrip = $("queue-strip");
const launchGlow = $("launch-glow");
const launchBottom = document.querySelector(".launch-bottom");
const launchStats = document.querySelector(".launch-stats");

const drop = $("drop");
const dropInner = $("drop-inner");
const dropRing1 = $("drop-ring1");
const dropRing2 = $("drop-ring2");
const dropRing3 = $("drop-ring3");
const confetti = $("confetti");

const end = $("end");
const endLogo = $("end-logo");
const endUrl = $("end-url");
const endEyebrow = $("end-eyebrow");
const endHeadline = $("end-headline");
const endPanel = $("end-panel");
const endCount = $("end-count");
const endQueueLine = $("end-queue-line");
const endPulse = $("end-pulse");
const endPanelCaption = $("end-panel-caption");
const endPanelTag = $("end-panel-tag");
const endCta = $("end-cta");
const endNote = $("end-note");
const ctaShimmer = $("cta-shimmer");

const titleSpark = $("title-spark");
const titleQuestion = $("title-question");
const titleWill = $("title-will");
const titleYes = $("title-yes");
const titleAnother1 = $("title-another1");
const titleAnother2 = $("title-another2");
const titleMoving = $("title-moving");
const titleShare = $("title-share");
const titlePeople = $("title-people");
const titleDate = $("title-date");
const titleMovement = $("title-movement");
const titleLaunchday2 = $("title-launchday2");
const titleDropsub2 = $("title-dropsub2");
const sparkDot = document.querySelector(".spark-dot");

const avatarPalette = [
  ["linear-gradient(145deg,#7da14e,#557a30)", "#fbfaf8"],
  ["linear-gradient(145deg,#375a20,#203a11)", "#fbfaf8"],
  ["linear-gradient(145deg,#c8dba7,#9fbc73)", "#26390f"],
  ["linear-gradient(145deg,#b8a06b,#8e7646)", "#fbfaf8"],
  ["linear-gradient(145deg,#47682a,#2d4719)", "#fbfaf8"],
  ["linear-gradient(145deg,#e0d6bd,#beb08d)", "#2b2a22"]
];

function hashName(name) {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h;
}
function initials(name) {
  return name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase();
}
function makeAvatar(name, extraClass = "") {
  const el = document.createElement("div");
  const pair = avatarPalette[hashName(name) % avatarPalette.length];
  el.className = "avatar " + extraClass;
  el.textContent = initials(name);
  el.style.background = pair[0];
  el.style.color = pair[1];
  return el;
}
document.querySelectorAll("[data-avatar]").forEach((el) => {
  const name = el.getAttribute("data-avatar");
  const pair = avatarPalette[hashName(name) % avatarPalette.length];
  el.textContent = initials(name);
  el.style.background = pair[0];
  el.style.color = pair[1];
});

const proofNames = ["Amara Okafor", "Noah Kim", "Priya Shah", "Leo Martins", "Sofia Rossi"];
proofNames.forEach((name) => proofAvatars.appendChild(makeAvatar(name)));

const activityData = [
  ["Amara Okafor", "joined", "now"],
  ["Noah Kim", "shared a link", "1m"],
  ["Priya Shah", "moved up", "2m"]
];
const activityRows = activityData.map(([name, action, time], i) => {
  const row = document.createElement("div");
  row.className = "activity-row";
  row.appendChild(makeAvatar(name));
  const main = document.createElement("div");
  main.className = "activity-main";
  main.innerHTML = `${name.split(" ")[0]} ${action} <span>· ${time}</span>`;
  row.appendChild(main);
  liveActivity.appendChild(row);
  return { el: row, start: 10.24 + i * 0.95 };
});

const communityNames = ["Amara Okafor", "Noah Kim", "Priya Shah", "Leo Martins", "Sofia Rossi"];
communityNames.forEach((name) => communityAvatars.appendChild(makeAvatar(name)));

const toastData = [
  ["Amara Okafor", 10.15],
  ["Noah Kim", 11.05],
  ["Priya Shah", 11.8],
  ["Leo Martins", 12.55],
  ["Sofia Rossi", 13.3],
  ["Dev Patel", 14.05],
  ["Mina Park", 14.8],
  ["Jonas Weber", 15.55],
  ["Amara Okafor", 16.3],
  ["Noah Kim", 17.05]
];
const toastEls = toastData.map(([name, start]) => {
  const el = document.createElement("div");
  el.className = "toast";
  el.appendChild(makeAvatar(name));
  const copy = document.createElement("div");
  copy.innerHTML = `<div class="toast-name">${name}</div><div class="toast-sub">just joined the waitlist</div>`;
  el.appendChild(copy);
  const check = document.createElement("div");
  check.className = "toast-check";
  check.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.6 4.6L19 7.6"/></svg>`;
  el.appendChild(check);
  toastStage.appendChild(el);
  return { el, start };
});

const boardPeople = [
  { name: "Amara Okafor", refs: 34, start: 0, end: 1, rank0: 1, rank1: 2, pos0: "#1", pos1: "#2", me: false },
  { name: "Noah Kim", refs: 29, start: 1, end: 2, rank0: 2, rank1: 3, pos0: "#2", pos1: "#3", me: false },
  { name: "Maya Chen", refs: 26, start: 2, end: 0, rank0: 3, rank1: 1, pos0: "#3", pos1: "#1", me: true },
  { name: "Priya Shah", refs: 18, start: 3, end: 3, rank0: 4, rank1: 4, pos0: "#4", pos1: "#4", me: false },
  { name: "Leo Martins", refs: 11, start: 4, end: 4, rank0: 5, rank1: 5, pos0: "#5", pos1: "#5", me: false }
];
const boardRows = boardPeople.map((person) => {
  const row = document.createElement("div");
  row.className = "board-row" + (person.me ? " me" : "");
  row.innerHTML = `<span class="rank">${person.rank0}</span><span class="avatar"></span><span class="board-name">${person.name}${person.me ? ' <span class="board-you">You</span>' : ""}</span><span class="board-stat"><b>${person.refs}</b> referrals</span><span class="board-pos">${person.pos0}</span>`;
  const av = row.querySelector(".avatar");
  const pair = avatarPalette[hashName(person.name) % avatarPalette.length];
  av.textContent = initials(person.name);
  av.style.background = pair[0];
  av.style.color = pair[1];
  board.appendChild(row);
  return {
    el: row,
    person,
    rank: row.querySelector(".rank"),
    stat: row.querySelector(".board-stat b"),
    pos: row.querySelector(".board-pos")
  };
});
const floatPlus = document.createElement("div");
floatPlus.className = "float-plus";
floatPlus.textContent = "+12 referrals";
board.appendChild(floatPlus);

const mqDots = [];
for (let i = 0; i < 12; i++) {
  const d = document.createElement("div");
  d.className = "mq-dot";
  d.style.left = `${7 + i * 36}px`;
  if (i === 8) d.classList.add("you");
  miniQueue.appendChild(d);
  mqDots.push(d);
}
const mqYou = miniQueue.querySelector(".you");

const queueDots = [];
for (let i = 0; i < 34; i++) {
  const d = document.createElement("div");
  d.className = "q-dot";
  queueStrip.appendChild(d);
  queueDots.push(d);
}

const endQueueDots = [];
for (let i = 0; i < 11; i++) {
  const d = document.createElement("div");
  d.className = "queue-dot" + (i === 10 ? " on" : "");
  d.style.left = `${i * 50}px`;
  $("end-queue").insertBefore(d, endPulse);
  endQueueDots.push(d);
}

function seeded(i, salt) {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453;
  return x - Math.floor(x);
}
const confettiColors = ["#fbfaf8", "#c9f27a", "#e8f4d2", "#2f4d1b", "#8fb961"];
const confettiPieces = [];
for (let i = 0; i < 170; i++) {
  const el = document.createElement("div");
  el.className = "confetti-piece";
  const shape = i % 3;
  const w = 5 + seeded(i, 1) * 9;
  const h = shape === 0 ? w : 7 + seeded(i, 2) * 16;
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  el.style.background = confettiColors[i % confettiColors.length];
  el.style.borderRadius = shape === 0 ? "999px" : shape === 1 ? "2px" : "1px";
  confetti.appendChild(el);
  const angle = seeded(i, 3) * Math.PI * 2;
  confettiPieces.push({
    el,
    angle,
    speed: 420 + seeded(i, 4) * 1050,
    delay: seeded(i, 5) * 0.22,
    spin: (seeded(i, 6) - 0.5) * 1080,
    drift: (seeded(i, 7) - 0.5) * 240
  });
}

const titleDefs = [
  { el: titleSpark, start: 0.4, end: 3.62, stagger: 0.12 },
  { el: titleQuestion, start: 4.18, end: 5.12, stagger: 0.04 },
  { el: titleWill, start: 5.16, end: 7.62, stagger: 0.1 },
  { el: titleYes, start: 8.55, end: 11.7, stagger: 0.04, lower: true },
  { el: titleAnother1, start: 11.9, end: 13.35, stagger: 0.04, lower: true },
  { el: titleAnother2, start: 13.55, end: 15.05, stagger: 0.04, lower: true },
  { el: titleMoving, start: 15.25, end: 17.72, stagger: 0.04, lower: true },
  { el: titleShare, start: 18.62, end: 23.72, stagger: 0.11, lower: true },
  { el: titlePeople, start: 24.62, end: 29.52, stagger: 0.04, lower: true },
  { el: titleDate, start: 30.92, end: 33.28, stagger: 0.04 },
  { el: titleMovement, start: 33.58, end: 36.18, stagger: 0.04 },
  { el: titleLaunchday2, start: 40.05, end: 43.92, stagger: 0.05 },
  { el: titleDropsub2, start: 41.55, end: 43.92, stagger: 0.04 }
];
const lineDelays = {
  "title-spark": [0, 0.1, 0.25],
  "title-will": [0, 0.12],
  "title-share": [0, 0.12],
  "title-people": [0, 2.35],
  "title-movement": [0, 0.82]
};
titleDefs.forEach((def) => {
  def.lines = Array.from(def.el.querySelectorAll(".line > span"));
});

const camA = [
  { t: 0, x: 960, y: 540, z: 1 },
  { t: 7.9, x: 960, y: 540, z: 1.01 },
  { t: 8.4, x: 960, y: 540, z: 1 },
  { t: 9.7, x: 1000, y: 540, z: 1.03 },
  { t: 11.8, x: 1050, y: 520, z: 1.06 },
  { t: 13, x: 1090, y: 500, z: 1.1 },
  { t: 17.4, x: 1185, y: 480, z: 1.16 },
  { t: 18.3, x: 1720, y: 520, z: 1.04 },
  { t: 19.3, x: 2880, y: 540, z: 1 },
  { t: 20.6, x: 2920, y: 520, z: 1.04 },
  { t: 22.6, x: 2935, y: 490, z: 1.06 },
  { t: 23.7, x: 2940, y: 480, z: 1.08 },
  { t: 24.6, x: 3900, y: 520, z: 1.02 },
  { t: 25.6, x: 4800, y: 540, z: 1 },
  { t: 27.2, x: 4830, y: 510, z: 1.05 },
  { t: 29.3, x: 4870, y: 485, z: 1.1 },
  { t: 29.95, x: 4880, y: 480, z: 1.11 }
];
const camB = [
  { t: 30, x: 6720, y: 540, z: 1 },
  { t: 31, x: 6712, y: 540, z: 1.02 },
  { t: 33, x: 6690, y: 530, z: 1.04 },
  { t: 35.6, x: 6680, y: 520, z: 1.06 },
  { t: 36, x: 6688, y: 518, z: 1.08 },
  { t: 39.4, x: 6725, y: 512, z: 1.15 }
];

function cameraAt(keys, t) {
  if (t <= keys[0].t) return keys[0];
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t <= b.t) {
      const p = inOutCubic(prog(t, a.t, b.t));
      return {
        x: lerp(a.x, b.x, p),
        y: lerp(a.y, b.y, p),
        z: lerp(a.z, b.z, p)
      };
    }
  }
  return keys[keys.length - 1];
}

function renderTitle(def, t) {
  const pin = outCubic(prog(t, def.start, def.start + 0.38));
  const pout = outCubic(prog(t, def.end - 0.3, def.end));
  const op = pin * (1 - pout);
  let holdScale = 1;
  if (def.el === titleWill) holdScale = 1 + 0.018 * prog(t, def.start, def.end);
  if (def.el === titleSpark) holdScale = 1 + 0.012 * prog(t, def.start, def.end);
  def.el.style.opacity = op;
  def.el.style.transform = `translate3d(0, ${(1 - pin) * 14 - pout * 10}px, 0) scale(${holdScale})`;
  const delays = lineDelays[def.el.id];
  def.lines.forEach((line, i) => {
    const delay = delays ? delays[i] || 0 : i * def.stagger;
    const lp = outCubic(prog(t, def.start + delay, def.start + delay + 0.52));
    line.style.transform = `translate3d(0, ${(1 - lp) * 112}%, 0)`;
  });
  return def.lower ? op : 0;
}

function renderWorld(t) {
  const cam = cameraAt(t < 30 ? camA : camB, t);
  const drift = t > 8 && t < 39.4 ? 1 : 0;
  const dx = (Math.sin(t * 0.9) * 2.2 + Math.sin(t * 2.3) * 0.8) * drift;
  const dy = (Math.sin(t * 1.13) * 1.5 + Math.cos(t * 2.7) * 0.6) * drift;
  world.style.transform = `translate3d(${960 - cam.x * cam.z + dx}px, ${540 - cam.y * cam.z + dy}px, 0) scale(${cam.z})`;

  let radius = 150;
  if (t >= 7.75 && t < 8.2) radius = 150 * (1 - outCubic(prog(t, 7.75, 8.2)));
  if (t >= 39.35) radius = 150;
  dark.style.clipPath = `circle(${radius}% at 960px 540px)`;
  let darkOp = 0;
  if (t < 8.22) darkOp = 1;
  if (t >= 39.35) darkOp = prog(t, 39.35, 39.46);
  dark.style.opacity = darkOp;

  introDot.style.opacity = outCubic(prog(t, 0.18, 0.62)) * (1 - prog(t, 0.9, 1.22));
  const dotScale = 1 + 0.2 * Math.sin(t * 4.1);
  introDot.style.transform = `translate3d(0,0,0) scale(${dotScale})`;
  introGlow.style.opacity = 0.65 + 0.25 * Math.sin(t * 1.7);

  [[ring1, 0.75], [ring2, 2.55]].forEach(([el, start]) => {
    const q = clamp((t - start) / 1.9, 0, 1);
    el.style.opacity = q > 0 && q < 1 ? 0.36 * (1 - q) : 0;
    el.style.transform = `translate3d(0,0,0) scale(${1 + q * 5.4})`;
  });

  const breath = prog(t, 39.46, 39.58) * (1 - prog(t, 39.94, 40.01));
  breathDot.style.opacity = breath;
  breathDot.style.transform = `translate3d(0,0,0) scale(${1 + 0.3 * Math.sin((t - 39.4) * 20)})`;

  const f1 = prog(t, 7.84, 7.94) * (1 - prog(t, 7.94, 8.18));
  const f2 = prog(t, 39.9, 39.97) * (1 - prog(t, 39.97, 40.2));
  const f3 = prog(t, 29.98, 30.02) * (1 - prog(t, 30.02, 30.18));
  flash.style.opacity = Math.max(f1, f2, f3) * 0.9;

  const email = "maya@halcyon.studio";
  const typed = Math.floor(clamp((t - 8.7) / (9.95 - 8.7), 0, 1) * email.length);
  typedEmail.textContent = email.slice(0, typed);
  cursor.style.opacity = t > 8.58 && t < 10.12 && Math.floor(t * 2) % 2 === 0 ? 1 : 0;
  const press = prog(t, 10.04, 10.28);
  joinBtn.style.transform = `scale(${1 - 0.035 * Math.sin(Math.PI * press)})`;

  const joined = t < 10.15 ? 0 : 1;
  let count = joined;
  if (t >= 11.6) {
    const p = Math.pow(prog(t, 11.6, 17.6), 1.55);
    count = Math.round(lerp(1, 2847, p));
  }
  liveCount.textContent = fmt(count);
  proofCount.textContent = fmt(count);
  proof.style.opacity = outCubic(prog(t, 10.3, 10.7));
  liveHalo.style.opacity = 0.72 + 0.28 * Math.sin(t * 1.6);

  activityRows.forEach(({ el, start }) => {
    const p = outCubic(prog(t, start, start + 0.34));
    el.style.opacity = 0.85 * p;
    el.style.transform = `translate3d(${(1 - p) * 14}px, 0, 0)`;
  });

  toastRail.style.opacity = outCubic(prog(t, 9.98, 10.2)) * (1 - prog(t, 17.62, 17.98));
  toastEls.forEach(({ el, start }) => {
    const tin = outCubic(prog(t, start, start + 0.18));
    const tout = outCubic(prog(t, start + 0.58, start + 0.76));
    el.style.opacity = tin * (1 - tout);
    el.style.transform = `translate3d(${(1 - tin) * 46 - tout * 26}px, 0, 0) scale(${0.97 + 0.03 * tin})`;
  });

  const rp = outCubic(prog(t, 19.15, 20.55));
  refTotal.textContent = fmt(lerp(2700, 2847, rp));
  refReferrals.textContent = fmt(lerp(1130, 1204, rp));

  const swap = t >= 22.02;
  const rowFadeOut = outCubic(prog(t, 21.66, 21.94));
  const rowFadeIn = outCubic(prog(t, 22.06, 22.52));
  const rowOpacity = t < 22.02 ? 1 - rowFadeOut : rowFadeIn;
  boardRows.forEach(({ el, person, rank, stat, pos }) => {
    const y = (swap ? person.end : person.start) * 68;
    const lift = person.me ? (1 - rowFadeIn) * 12 : 0;
    el.style.transform = `translate3d(0, ${y - lift}px, 0)`;
    el.style.opacity = rowOpacity;
    rank.textContent = swap ? person.rank1 : person.rank0;
    pos.textContent = swap ? person.pos1 : person.pos0;
    if (person.me) stat.textContent = fmt(swap ? 38 : 26);
  });
  floatPlus.style.opacity = outCubic(prog(t, 21.95, 22.28)) * (1 - prog(t, 23.18, 23.55));
  floatPlus.style.transform = `translate3d(0, ${(1 - outCubic(prog(t, 21.95, 22.3))) * 12}px, 0)`;

  const copy = prog(t, 20.18, 20.4);
  copyBtn.classList.toggle("copied", copy > 0.5);
  copyBtn.textContent = copy > 0.5 ? "Copied" : "Copy link";
  inviteLink.style.borderColor = copy > 0.5 ? "rgba(201,242,122,0.72)" : "rgba(251,250,248,0.18)";

  const mp = inOutCubic(prog(t, 21.9, 23.35));
  mqYou.style.left = `${7 + lerp(8, 1, mp) * 36}px`;

  const replyP = outCubic(prog(t, 26.35, 26.85));
  founderReply.style.opacity = replyP;
  founderReply.style.transform = `translate3d(0, ${(1 - replyP) * 18}px, 0) scale(${0.98 + 0.02 * replyP})`;

  const upP = prog(t, 28.15, 28.55);
  upvoteCount.textContent = t >= 28.2 ? "129" : "128";
  upvoteBtn.style.transform = `scale(${1 + 0.16 * Math.sin(Math.PI * upP)})`;
  roadBars.forEach((bar, i) => {
    const fill = parseFloat(bar.getAttribute("data-fill"));
    const p = outCubic(prog(t, 25.15 + i * 0.18, 26.6 + i * 0.18));
    bar.style.width = `${fill * 100 * p}%`;
  });

  const lp = Math.pow(clamp((t - 30.4) / 8.1, 0, 1), 1.32);
  launchCount.textContent = fmt(lerp(2847, 12048, lp));
  const secs = clamp(Math.ceil(lerp(10, 0, prog(t, 30.4, 39.4))), 0, 10);
  clock.textContent = `00:${String(secs).padStart(2, "0")}`;
  countdownBar.style.width = `${(1 - secs / 10) * 100}%`;
  const btnPulse = 0.5 + 0.5 * Math.sin(t * 5.4);
  const btnPress = prog(t, 38.98, 39.38);
  const btnScale = 1 + 0.012 * btnPulse - 0.05 * outCubic(btnPress);
  openBtn.style.transform = `scale(${btnScale})`;
  openBtn.style.boxShadow = `0 20px 60px rgba(201,242,122,${0.16 + 0.14 * btnPulse})`;
  launchGlow.style.opacity = outCubic(prog(t, 35.2, 36.6)) * (0.4 + 0.6 * btnPulse);
  launchGlow.style.transform = `scale(${1 + 0.1 * btnPulse})`;
  const btnReveal = outCubic(prog(t, 30.15, 30.7));
  launchBottom.style.opacity = btnReveal;
  launchBottom.style.transform = `translate3d(0, ${(1 - btnReveal) * 16}px, 0)`;
  const statsReveal = outCubic(prog(t, 36.0, 36.42));
  launchStats.style.opacity = statsReveal;
  launchStats.style.transform = `translate3d(0, ${(1 - statsReveal) * 12}px, 0)`;
  queueDots.forEach((d, i) => {
    const x = ((i * 52 + t * 76) % 1720) - 40;
    d.style.left = `${x}px`;
    d.style.opacity = 0.3 + 0.7 * (i % 5 === 0 ? 1 : 0.5);
  });
}

function renderDrop(t) {
  const visible = t >= 39.97;
  drop.style.visibility = visible ? "visible" : "hidden";
  drop.style.opacity = visible ? 1 : 0;
  if (!visible) return;

  const p = outCubic(prog(t, 40, 40.46));
  dropInner.style.opacity = p;
  dropInner.style.transform = `scale(${lerp(1.3, 1, p)})`;
  dropInner.style.filter = `blur(${(1 - p) * 16}px)`;

  [[dropRing1, 40.0], [dropRing2, 40.18], [dropRing3, 40.36]].forEach(([el, start]) => {
    const q = clamp((t - start) / 1.5, 0, 1);
    el.style.opacity = q > 0 && q < 1 ? 0.55 * (1 - q) : 0;
    el.style.transform = `translate3d(0,0,0) scale(${1 + outCubic(q) * 7.5})`;
  });

  confettiPieces.forEach((piece, i) => {
    const q = clamp((t - 40 - piece.delay) / 2.7, 0, 1);
    const dist = piece.speed * outCubic(q);
    const x = 960 + Math.cos(piece.angle) * dist + piece.drift * q;
    const y = 540 + Math.sin(piece.angle) * dist + 760 * q * q;
    const op = q > 0 && q < 1 ? (q < 0.82 ? 1 : (1 - q) / 0.18) : 0;
    piece.el.style.opacity = op;
    piece.el.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${piece.spin * q}deg)`;
  });
}

function renderEnd(t) {
  const show = t >= 43.96;
  end.style.visibility = show ? "visible" : "hidden";
  end.style.opacity = show ? prog(t, 43.96, 44.18) : 0;
  if (!show) return;

  const logoP = outCubic(prog(t, 44.02, 44.4));
  endLogo.style.opacity = logoP;
  endLogo.style.transform = `translate3d(0, ${(1 - logoP) * 16}px, 0)`;
  const urlP = outCubic(prog(t, 44.06, 44.42));
  endUrl.style.opacity = urlP;
  endUrl.style.transform = `translate3d(0, ${(1 - urlP) * 10}px, 0)`;
  const eyeP = outCubic(prog(t, 44.12, 44.48));
  endEyebrow.style.opacity = eyeP;
  endEyebrow.style.transform = `translate3d(0, ${(1 - eyeP) * 14}px, 0)`;
  const headP = outCubic(prog(t, 44.18, 44.62));
  endHeadline.style.opacity = headP;
  endHeadline.style.transform = `translate3d(0, ${(1 - headP) * 28}px, 0)`;
  const panelP = outCubic(prog(t, 44.26, 44.68));
  endPanel.style.opacity = panelP;
  endPanel.style.transform = `translate3d(0, ${(1 - panelP) * 22}px, 0) scale(${0.97 + 0.03 * panelP})`;

  const countP = outCubic(prog(t, 44.55, 46.1));
  endCount.textContent = fmt(lerp(0, 12048, countP));

  const queueP = outCubic(prog(t, 44.95, 46.45));
  const lineW = 536 * queueP;
  endQueueLine.style.width = `${lineW}px`;
  endQueueDots.forEach((d, i) => {
    d.style.opacity = clamp((lineW - i * 50) / 28, 0, 1);
    d.classList.toggle("on", lineW >= i * 50 + 8);
  });
  const pulseP = clamp((t - 46.35) / 0.45, 0, 1);
  const pulse = 1 + 0.16 * Math.sin((t - 46.35) * 5.2);
  endPulse.style.opacity = pulseP * (0.86 + 0.14 * Math.sin((t - 46.35) * 5.2));
  endPulse.style.transform = `scale(${pulseP * pulse})`;

  const capP = outCubic(prog(t, 46.3, 46.7));
  endPanelCaption.style.opacity = capP;
  endPanelTag.style.opacity = capP;

  const ctaP = outCubic(prog(t, 44.92, 45.38));
  endCta.style.opacity = ctaP;
  endCta.style.transform = `translate3d(0, ${(1 - ctaP) * 22}px, 0)`;
  const noteP = outCubic(prog(t, 45.25, 45.62));
  endNote.style.opacity = noteP;
  endNote.style.transform = `translate3d(0, ${(1 - noteP) * 10}px, 0)`;
  const shimP = prog(t, 46.5, 47.3);
  ctaShimmer.style.transform = `translateX(${lerp(-170, 720, shimP)}px) rotate(8deg)`;
  ctaShimmer.style.opacity = shimP > 0 && shimP < 1 ? 1 : 0;
}

function renderAt(t) {
  renderWorld(t);
  let lowerOp = 0;
  titleDefs.forEach((def) => {
    const op = renderTitle(def, t);
    if (op > lowerOp) lowerOp = op;
  });
  lowerScrim.style.opacity = lowerOp * 0.98;

  const sparkP = outCubic(prog(t, 0.65, 1.0));
  sparkDot.style.opacity = sparkP;
  sparkDot.style.transform = `translate3d(0,0,0) scale(${sparkP * (0.9 + 0.1 * Math.sin(t * 5.6))})`;

  renderDrop(t);
  renderEnd(t);
}

window.renderAt = renderAt;
renderAt(0);

Promise.all([
  document.fonts.load('500 64px "Inter"'),
  document.fonts.load('600 94px "Inter"'),
  document.fonts.load('700 252px "Inter"'),
  document.fonts.load('650 112px "Inter"'),
  $("end-logo").decode().catch(() => {}),
  document.querySelector(".side-logo").decode().catch(() => {})
]).then(() => document.fonts.ready).then(() => {
  renderAt(0);
  window.ready = true;
});
