/* =========================================================================
   ONE BUTTON SOULS
   A single-input soulslike. Tap anywhere to parry the closing ring.
   Perfect parries break poise; a full poise bar opens a riposte.
   ========================================================================= */
'use strict';

// ---------- Canvas / DPR ----------
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
let W = 0, H = 0, DPR = 1;

// The play field is locked to a portrait phone aspect. On anything wider than
// MAX_AR it is letterboxed (centered column, black bars) so the layout — boss,
// marks, HUD — always sits in the same mobile frame it was designed for.
const MAX_AR = 0.60; // max width / height (portrait)
function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 2.5);
  const vw = window.innerWidth, vh = window.innerHeight;
  W = vw; H = vh;
  if (W / H > MAX_AR) W = Math.round(H * MAX_AR); // clamp to portrait on wide screens
  canvas.width = Math.floor(W * DPR);
  canvas.height = Math.floor(H * DPR);
  canvas.style.width = W + 'px';
  canvas.style.height = H + 'px';
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
}
window.addEventListener('resize', resize);
resize();

// ---------- Timing windows (ms) ----------
const PERFECT_MS = 58;    // tight — reward precise reads
const GOOD_MS = 132;      // parry-or-bleed window
const WHIFF_LOCK = 340;   // after a mistap you can't parry briefly
const MIN_GAP = 200;      // floor between strikes so combos stay fair with one button

// ---------- Boss roster ----------
// travel = ms for the ring to close (smaller = faster/harder)
// moves reference position patterns: center | alt | arc | scatter
// move.speed < 1 makes that combo's rings close faster (fast jabs/flurries)
const BOSSES = [
  {
    name: 'THE HOLLOW KNIGHT',
    sub: 'Ashen sentinel of the first gate',
    hue: 28, accent: '#c9a23f', maxHp: 115,
    travel: 980, recover: 620, dmg: 18,
    moves: [
      { count: 2, gap: 480, pattern: 'alt' },
      { count: 3, gap: 420, pattern: 'arc' },
      { count: 2, gap: 300, pattern: 'center', speed: 0.66 }, // quick double
      { count: 4, gap: 380, pattern: 'scatter' },
    ],
    silhouette: 'knight',
  },
  {
    name: 'CINDER WIDOW',
    sub: 'She who dances in the pyre',
    hue: 8, accent: '#d84a2b', maxHp: 160,
    travel: 840, recover: 500, dmg: 21,
    moves: [
      { count: 3, gap: 360, pattern: 'alt' },
      { count: 4, gap: 340, pattern: 'scatter' },
      { count: 3, gap: 250, pattern: 'center', speed: 0.6 }, // flurry
      { count: 5, gap: 320, pattern: 'arc' },
      { count: 4, gap: 240, pattern: 'alt', speed: 0.7 },
    ],
    silhouette: 'widow',
  },
  {
    name: 'THE DROWNED GOD',
    sub: 'Old sovereign of the tideless deep',
    hue: 190, accent: '#3fc9c0', maxHp: 210,
    travel: 720, recover: 440, dmg: 24,
    moves: [
      { count: 4, gap: 280, pattern: 'scatter' },
      { count: 6, gap: 270, pattern: 'arc' },
      { count: 4, gap: 220, pattern: 'alt', speed: 0.58 }, // brutal fast
      { count: 8, gap: 240, pattern: 'scatter' },
      { count: 5, gap: 210, pattern: 'center', speed: 0.66 },
    ],
    silhouette: 'god',
  },
];

// ---------- Game state ----------
const S = {
  scene: 'title',          // title | intro | fight | stagger | death | win
  bossIndex: 0,
  boss: null,              // active boss def
  bhp: 0, bhpMax: 0,
  php: 100, phpMax: 100,
  poise: 0, poiseMax: 100,
  phase: 0,
  threats: [],
  particles: [],
  floaters: [],            // "PERFECT" / "-16" text
  nextActionAt: 0,
  busyUntil: 0,
  moveQueue: [],           // spawn schedule for current combo
  lockUntil: 0,            // whiff lock
  shake: 0,
  flash: 0, flashColor: '#fff',
  bossHitFx: 0,            // boss recoil timer
  playerHitFx: 0,
  riposteAt: 0,
  combo: 0,
  attempts: parseInt(localStorage.getItem('obs_attempts') || '0', 10),
  slowmo: 1,
  vignettePulse: 0,
  time: 0,
};

// ---------- Utility ----------
const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
function shake(n) { S.shake = Math.max(S.shake, n); }
function flash(c, n) { S.flash = Math.max(S.flash, n); S.flashColor = c; }

// arena geometry helpers (recomputed each frame from W/H)
function arena() {
  const cx = W / 2;
  const bossY = H * 0.30;      // boss anchor
  const lineY = H * 0.60;      // where marks resolve (the "strike line")
  return { cx, bossY, lineY };
}

// ---------- Particles ----------
function spark(x, y, color, n, spd) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = rand(spd * 0.3, spd);
    S.particles.push({
      x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - rand(0, 40),
      life: 1, decay: rand(1.4, 3), color, size: rand(1.5, 3.5),
    });
  }
}
function ember() {
  S.particles.push({
    x: rand(0, W), y: H + 10, vx: rand(-8, 8), vy: rand(-30, -60),
    life: 1, decay: rand(0.15, 0.4), color: S.boss ? S.boss.accent : '#c9a23f',
    size: rand(0.8, 2.2), ember: true,
  });
}
function floater(text, x, y, color) {
  S.floaters.push({ text, x, y, life: 1, color });
}

// ---------- Scene helpers (DOM overlays) ----------
const el = id => document.getElementById(id);
function show(id) { el(id).classList.remove('hidden'); }
function hide(id) { el(id).classList.add('hidden'); }

// ---------- Boss / combat setup ----------
function startBoss(i) {
  S.bossIndex = i;
  const b = BOSSES[i];
  S.boss = b;
  S.bhpMax = b.maxHp; S.bhp = b.maxHp;
  S.php = 100; S.phpMax = 100;
  S.poise = 0;
  S.phase = 0;
  S.threats.length = 0;
  S.moveQueue.length = 0;
  S.floaters.length = 0;
  S.combo = 0;
  S.nextActionAt = S.time + 1400;   // grace before first swing
  S.busyUntil = 0;
  S.lockUntil = 0;

  // intro banner
  el('introName').textContent = b.name;
  el('introSub').textContent = b.sub;
  hide('title'); hide('death'); hide('win');
  show('intro');
  S.scene = 'intro';
  // after banner, begin the fight
  setTimeout(() => {
    if (S.scene === 'intro') { hide('intro'); S.scene = 'fight'; }
  }, 2500);
}

// difficulty multipliers by phase (0,1,2) — later phases hit noticeably faster
function phaseTravelMul() { return [1, 0.82, 0.66][S.phase]; }
function phaseGapMul() { return [1, 0.84, 0.72][S.phase]; }
function phaseRecoverMul() { return [1, 0.78, 0.62][S.phase]; }

// pick a spawn position for the visual mark
function markPos(pattern, idx, total) {
  const a = arena();
  const spanW = Math.min(W * 0.78, 620);
  const left = a.cx - spanW / 2;
  switch (pattern) {
    case 'center':
      return { x: a.cx + rand(-20, 20), y: a.lineY };
    case 'alt': {
      const t = total > 1 ? idx / (total - 1) : 0.5;
      const side = idx % 2 === 0 ? 0.22 : 0.78;
      return { x: left + spanW * side, y: a.lineY + (t - .5) * 40 };
    }
    case 'arc': {
      const t = total > 1 ? idx / (total - 1) : 0.5;
      const ang = lerp(Math.PI * 0.85, Math.PI * 0.15, t);
      const r = Math.min(W, H) * 0.26;
      return { x: a.cx + Math.cos(ang) * r, y: a.lineY - Math.sin(ang) * r * 0.5 + r * 0.15 };
    }
    default: // scatter
      return { x: left + rand(0.1, 0.9) * spanW, y: a.lineY + rand(-60, 60) };
  }
}

// schedule a whole combo of threats
function scheduleMove(move) {
  const b = S.boss;
  const travel = b.travel * phaseTravelMul() * (move.speed || 1);
  const gap = Math.max(MIN_GAP, move.gap * phaseGapMul());
  let t = S.time + 240; // windup lead
  for (let i = 0; i < move.count; i++) {
    const pos = markPos(move.pattern, i, move.count);
    S.moveQueue.push({
      spawnAt: t,
      travel,
      x: pos.x, y: pos.y,
      spawned: false,
    });
    t += gap;
  }
  // boss is busy until last strike + recovery
  const recover = b.recover * phaseRecoverMul();
  S.busyUntil = t + travel + recover;
  S.nextActionAt = S.busyUntil;
}

function bossThink() {
  if (S.scene !== 'fight') return;
  if (S.time < S.nextActionAt) return;
  if (S.moveQueue.length || S.threats.length) return;
  // choose a move; harder phases favor later (bigger) moves
  const moves = S.boss.moves;
  let pool = moves;
  if (S.phase >= 1) pool = moves; // full pool
  const move = pool[Math.floor(Math.random() * pool.length)];
  scheduleMove(move);
}

// spawn queued threats when their time arrives
function pumpQueue() {
  for (let i = S.moveQueue.length - 1; i >= 0; i--) {
    const q = S.moveQueue[i];
    if (S.time >= q.spawnAt) {
      S.threats.push({
        x: q.x, y: q.y,
        spawnAt: q.spawnAt,
        strikeAt: q.spawnAt + q.travel,
        travel: q.travel,
        state: 'incoming',
        seed: Math.random() * 6.28,
      });
      S.moveQueue.splice(i, 1);
    }
  }
}

// ---------- Input ----------
function onTap() {
  if (S.scene === 'stagger') { doRiposte(); return; }
  if (S.scene !== 'fight') return;
  if (S.time < S.lockUntil) return; // still recovering from a whiff

  // find the incoming threat closest to its strike moment
  let best = null, bestErr = Infinity;
  for (const th of S.threats) {
    if (th.state !== 'incoming') continue;
    const err = Math.abs(S.time - th.strikeAt);
    if (err < bestErr) { bestErr = err; best = th; }
  }

  if (best && bestErr <= GOOD_MS) {
    const perfect = bestErr <= PERFECT_MS;
    resolveParry(best, perfect);
  } else {
    // whiff — you swung at nothing. Brief opening.
    S.lockUntil = S.time + WHIFF_LOCK;
    S.combo = 0;
    const a = arena();
    spark(a.cx, a.lineY, '#6b6455', 6, 90);
    floater('whiff', a.cx, a.lineY - 30, '#6b6455');
  }
}

function resolveParry(th, perfect) {
  th.state = 'parried';
  S.combo++;
  const gain = perfect ? 15 : 5;
  S.poise = clamp(S.poise + gain, 0, S.poiseMax);
  // perfect parries chip health directly
  const chip = perfect ? S.bhpMax * 0.009 : 0;
  S.bhp = clamp(S.bhp - chip, 0, S.bhpMax);

  spark(th.x, th.y, perfect ? '#fff' : S.boss.accent, perfect ? 20 : 10, perfect ? 220 : 140);
  flash(perfect ? '#ffffff' : S.boss.accent, perfect ? 0.5 : 0.22);
  shake(perfect ? 9 : 4);
  floater(perfect ? 'PERFECT' : 'parry', th.x, th.y - 34, perfect ? '#fff' : S.boss.accent);
  if (perfect) S.bossHitFx = 0.18;

  if (S.poise >= S.poiseMax) enterStagger();
  checkPhase();
}

function threatHitsPlayer(th) {
  th.state = 'missed';
  S.combo = 0;
  const dmg = S.boss.dmg * (1 + S.phase * 0.18);
  S.php = clamp(S.php - dmg, 0, S.phpMax);
  S.playerHitFx = 0.35;
  flash('#a01f1f', 0.4);
  shake(12);
  const a = arena();
  spark(W / 2, H * 0.82, '#a01f1f', 14, 160);
  floater('-' + Math.round(dmg), W / 2, H * 0.78, '#e35');
  S.vignettePulse = 1;
  if (S.php <= 0) die();
}

// ---------- Stagger / riposte ----------
function enterStagger() {
  S.scene = 'stagger';
  S.threats.length = 0;
  S.moveQueue.length = 0;
  S.poise = 0;
  S.riposteAt = S.time;
  shake(10);
  flash('#fff', 0.35);
  el('tapHint').textContent = 'RIPOSTE';
  show('tapHint');
}
function doRiposte() {
  const dmg = S.bhpMax * 0.19;
  S.bhp = clamp(S.bhp - dmg, 0, S.bhpMax);
  S.bossHitFx = 0.5;
  shake(20);
  flash('#fff', 0.7);
  const a = arena();
  spark(a.cx, a.bossY, '#fff', 40, 320);
  spark(a.cx, a.bossY, S.boss.accent, 30, 240);
  floater('-' + Math.round(dmg), a.cx, a.bossY - 20, '#fff');
  hide('tapHint');
  S.slowmo = 0.25;
  setTimeout(() => { S.slowmo = 1; }, 260);

  if (S.bhp <= 0) { winFight(); return; }
  // resume fight after a beat
  S.scene = 'fight';
  S.nextActionAt = S.time + 1100;
  S.busyUntil = 0;
  checkPhase();
}

function checkPhase() {
  const frac = S.bhp / S.bhpMax;
  let target = 0;
  if (frac <= 0.34) target = 2;
  else if (frac <= 0.67) target = 1;
  if (target > S.phase) {
    S.phase = target;
    flash(S.boss.accent, 0.5);
    shake(14);
    const a = arena();
    floater('PHASE ' + (S.phase + 1), a.cx, a.bossY, S.boss.accent);
    spark(a.cx, a.bossY, S.boss.accent, 26, 200);
  }
}

// ---------- Win / lose ----------
function die() {
  S.attempts++;
  localStorage.setItem('obs_attempts', String(S.attempts));
  S.scene = 'death';
  hide('tapHint');
  S.threats.length = 0; S.moveQueue.length = 0;
  shake(24); flash('#a01f1f', 0.8);
  setTimeout(() => show('death'), 700);
}
function winFight() {
  S.scene = 'win';
  hide('tapHint');
  S.threats.length = 0; S.moveQueue.length = 0;
  const last = S.bossIndex >= BOSSES.length - 1;
  el('winMsg').textContent = last ? 'THE BELL FALLS SILENT' : 'GREAT ENEMY FELLED';
  el('winSub').textContent = last
    ? 'You have bested them all. The arena is yours.'
    : 'Another shadow stirs beyond the gate...';
  el('nextBtn').textContent = last ? 'BEGIN ANEW' : 'PRESS ONWARD';
  el('nextBtn').dataset.last = last ? '1' : '0';
  setTimeout(() => show('win'), 900);
}

// ---------- Update ----------
function update(dt) {
  S.time += dt * 1000;

  // ambient embers
  if (Math.random() < dt * 6) ember();

  // particles
  for (let i = S.particles.length - 1; i >= 0; i--) {
    const p = S.particles[i];
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (!p.ember) p.vy += 220 * dt;
    p.life -= p.decay * dt;
    if (p.life <= 0 || p.y > H + 20) S.particles.splice(i, 1);
  }
  // floaters
  for (let i = S.floaters.length - 1; i >= 0; i--) {
    const f = S.floaters[i];
    f.y -= 32 * dt; f.life -= 1.4 * dt;
    if (f.life <= 0) S.floaters.splice(i, 1);
  }

  // decay fx
  S.shake = Math.max(0, S.shake - dt * 40);
  S.flash = Math.max(0, S.flash - dt * 2.2);
  S.bossHitFx = Math.max(0, S.bossHitFx - dt);
  S.playerHitFx = Math.max(0, S.playerHitFx - dt);
  S.vignettePulse = Math.max(0, S.vignettePulse - dt * 1.6);

  if (S.scene === 'fight') {
    // poise bleeds so you must keep relentless pressure to reach a riposte
    S.poise = Math.max(0, S.poise - dt * 7);
    bossThink();
    pumpQueue();
    // resolve threats that passed their window
    for (const th of S.threats) {
      if (th.state === 'incoming' && S.time - th.strikeAt > GOOD_MS) {
        threatHitsPlayer(th);
      }
    }
    S.threats = S.threats.filter(t => t.state === 'incoming' ||
      (t.state === 'parried' && S.time - t.strikeAt < 200) ||
      (t.state === 'missed' && S.time - t.strikeAt < 120));
  }
}

// ---------- Rendering ----------
function drawBackground() {
  const g = ctx.createRadialGradient(W / 2, H * 0.35, 40, W / 2, H * 0.5, Math.max(W, H) * 0.8);
  const hue = S.boss ? S.boss.hue : 30;
  g.addColorStop(0, `hsl(${hue},22%,9%)`);
  g.addColorStop(0.55, 'hsl(240,8%,5%)');
  g.addColorStop(1, '#000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // ground line
  const a = arena();
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, a.lineY + H * 0.14); ctx.lineTo(W, a.lineY + H * 0.14); ctx.stroke();
}

function drawBoss() {
  if (!S.boss) return;
  const a = arena();
  const recoil = S.bossHitFx > 0 ? Math.sin(S.bossHitFx * 40) * 6 : 0;
  const bob = Math.sin(S.time / 700) * 4;
  ctx.save();
  ctx.translate(a.cx + recoil, a.bossY + bob);
  const size = Math.min(W, H) * 0.16;

  // glow
  ctx.shadowColor = S.boss.accent;
  ctx.shadowBlur = S.bossHitFx > 0 ? 60 : 26;
  const bodyCol = S.bossHitFx > 0 ? '#fff' : '#15141a';
  ctx.fillStyle = bodyCol;
  ctx.strokeStyle = S.boss.accent;
  ctx.lineWidth = 2.5;

  drawSilhouette(S.boss.silhouette, size);
  ctx.restore();

  // eyes glow
  ctx.save();
  ctx.translate(a.cx + recoil, a.bossY + bob);
  ctx.fillStyle = S.boss.accent;
  ctx.shadowColor = S.boss.accent; ctx.shadowBlur = 20;
  const es = size * 0.09;
  ctx.beginPath(); ctx.arc(-size * 0.16, -size * 0.5, es, 0, 6.3); ctx.fill();
  ctx.beginPath(); ctx.arc(size * 0.16, -size * 0.5, es, 0, 6.3); ctx.fill();
  ctx.restore();
}

function drawSilhouette(kind, s) {
  ctx.beginPath();
  if (kind === 'widow') {
    // spindly cloaked dancer
    ctx.moveTo(0, -s * 0.7);
    ctx.quadraticCurveTo(-s * 0.7, -s * 0.2, -s * 0.5, s * 0.9);
    ctx.quadraticCurveTo(0, s * 0.6, s * 0.5, s * 0.9);
    ctx.quadraticCurveTo(s * 0.7, -s * 0.2, 0, -s * 0.7);
  } else if (kind === 'god') {
    // broad crowned horror
    ctx.moveTo(-s * 0.2, -s * 0.75);
    ctx.lineTo(-s * 0.05, -s * 0.95);
    ctx.lineTo(0, -s * 0.72);
    ctx.lineTo(s * 0.05, -s * 0.95);
    ctx.lineTo(s * 0.2, -s * 0.75);
    ctx.quadraticCurveTo(s * 0.95, -s * 0.1, s * 0.6, s * 0.95);
    ctx.lineTo(-s * 0.6, s * 0.95);
    ctx.quadraticCurveTo(-s * 0.95, -s * 0.1, -s * 0.2, -s * 0.75);
  } else {
    // knight — cowled, shouldered
    ctx.moveTo(0, -s * 0.72);
    ctx.quadraticCurveTo(-s * 0.34, -s * 0.66, -s * 0.32, -s * 0.36);
    ctx.quadraticCurveTo(-s * 0.62, -s * 0.28, -s * 0.5, s * 0.9);
    ctx.lineTo(s * 0.5, s * 0.9);
    ctx.quadraticCurveTo(s * 0.62, -s * 0.28, s * 0.32, -s * 0.36);
    ctx.quadraticCurveTo(s * 0.34, -s * 0.66, 0, -s * 0.72);
  }
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

function drawPlayer() {
  const px = W / 2, py = H * 0.86;
  const s = Math.min(W, H) * 0.075;
  ctx.save();
  ctx.translate(px, py);
  const hit = S.playerHitFx > 0;
  ctx.fillStyle = hit ? '#a01f1f' : '#1a1822';
  ctx.strokeStyle = hit ? '#e35' : 'rgba(233,227,214,.7)';
  ctx.lineWidth = 2;
  ctx.shadowColor = hit ? '#a01f1f' : 'rgba(233,227,214,.3)';
  ctx.shadowBlur = 16;
  // hooded figure from behind
  ctx.beginPath();
  ctx.moveTo(0, -s);
  ctx.quadraticCurveTo(-s * 0.5, -s * 0.9, -s * 0.5, -s * 0.2);
  ctx.quadraticCurveTo(-s * 0.7, s * 0.9, -s * 0.55, s);
  ctx.lineTo(s * 0.55, s);
  ctx.quadraticCurveTo(s * 0.7, s * 0.9, s * 0.5, -s * 0.2);
  ctx.quadraticCurveTo(s * 0.5, -s * 0.9, 0, -s);
  ctx.closePath();
  ctx.fill(); ctx.stroke();
  ctx.restore();
}

function drawThreats() {
  for (const th of S.threats) {
    const a = arena();
    if (th.state === 'parried') {
      // brief flare
      const k = 1 - clamp((S.time - th.strikeAt) / 200, 0, 1);
      ctx.save();
      ctx.globalAlpha = k;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.arc(th.x, th.y, 22 + (1 - k) * 40, 0, 6.3); ctx.stroke();
      ctx.restore();
      continue;
    }
    if (th.state === 'missed') continue;

    const p = clamp((S.time - th.spawnAt) / th.travel, 0, 1.6);
    const perfectNow = Math.abs(S.time - th.strikeAt) <= PERFECT_MS;
    const innerR = 26;
    // outer ring closes from far to inner; ease-in for tension
    const eased = p * p;
    const outerR = lerp(innerR * 4.6, innerR, Math.min(eased, 1));
    const near = 1 - clamp(Math.abs(1 - p) / 0.25, 0, 1); // brightness as it aligns
    const col = S.boss.accent;

    // line from boss to mark (telegraph)
    const ab = arena();
    ctx.save();
    ctx.globalAlpha = 0.12 + near * 0.15;
    ctx.strokeStyle = col; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.moveTo(ab.cx, ab.bossY); ctx.lineTo(th.x, th.y); ctx.stroke();
    ctx.restore();

    // inner target
    ctx.save();
    ctx.strokeStyle = col;
    ctx.shadowColor = col; ctx.shadowBlur = 12 + near * 24;
    ctx.lineWidth = 2.5;
    ctx.globalAlpha = 0.85;
    ctx.beginPath(); ctx.arc(th.x, th.y, innerR, 0, 6.3); ctx.stroke();
    // inner cross
    ctx.globalAlpha = 0.5 + near * 0.5;
    ctx.beginPath();
    ctx.moveTo(th.x - innerR * 0.5, th.y); ctx.lineTo(th.x + innerR * 0.5, th.y);
    ctx.moveTo(th.x, th.y - innerR * 0.5); ctx.lineTo(th.x, th.y + innerR * 0.5);
    ctx.stroke();

    // closing outer ring
    ctx.globalAlpha = clamp(1.1 - Math.abs(1 - p), 0.15, 1);
    ctx.lineWidth = 3 + near * 2;
    ctx.strokeStyle = perfectNow ? '#fff' : col;
    ctx.beginPath();
    const seg = 4, rot = th.seed + S.time / 600;
    for (let i = 0; i < seg; i++) {
      const a0 = rot + i * (6.283 / seg) + 0.25;
      const a1 = a0 + 6.283 / seg - 0.5;
      ctx.arc(th.x, th.y, outerR, a0, a1);
      ctx.stroke();
      ctx.beginPath();
    }
    ctx.restore();
  }
}

function drawParticles() {
  for (const p of S.particles) {
    ctx.globalAlpha = clamp(p.life, 0, 1);
    ctx.fillStyle = p.color;
    if (p.ember) { ctx.shadowColor = p.color; ctx.shadowBlur = 6; }
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, 6.3);
    ctx.fill();
    ctx.shadowBlur = 0;
  }
  ctx.globalAlpha = 1;
}

function drawFloaters() {
  ctx.textAlign = 'center';
  for (const f of S.floaters) {
    ctx.globalAlpha = clamp(f.life, 0, 1);
    ctx.fillStyle = f.color;
    const sz = 20 + (1 - f.life) * 8;
    ctx.font = `${sz}px Georgia, serif`;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.globalAlpha = 1;
}

function bar(x, y, w, h, frac, fg, bg, label) {
  ctx.fillStyle = bg; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = fg; ctx.fillRect(x, y, w * clamp(frac, 0, 1), h);
  ctx.strokeStyle = 'rgba(0,0,0,.5)'; ctx.lineWidth = 1;
  ctx.strokeRect(x + .5, y + .5, w - 1, h - 1);
  if (label) {
    ctx.fillStyle = 'rgba(233,227,214,.85)';
    ctx.font = '11px Georgia, serif';
    ctx.textAlign = 'left';
    ctx.fillText(label, x, y - 5);
  }
}

function drawHUD() {
  if (!S.boss || (S.scene !== 'fight' && S.scene !== 'stagger')) return;
  const pad = Math.max(16, W * 0.05);
  // boss health across the top
  const bw = W - pad * 2;
  bar(pad, 26, bw, 14, S.bhp / S.bhpMax, `hsl(${S.boss.hue},55%,42%)`, 'rgba(20,18,22,.85)', null);
  ctx.fillStyle = 'rgba(233,227,214,.9)';
  ctx.font = '13px Georgia, serif'; ctx.textAlign = 'center';
  ctx.fillText(S.boss.name, W / 2, 20);

  // player health bottom-left
  const phw = Math.min(W * 0.44, 260);
  bar(pad, H - 54, phw, 12, S.php / S.phpMax, '#9a2b2b', 'rgba(20,18,22,.85)', 'VIGOR');
  // poise bottom-right
  bar(W - pad - phw, H - 54, phw, 12, S.poise / S.poiseMax,
    S.poise >= S.poiseMax ? '#fff' : '#c9a23f', 'rgba(20,18,22,.85)', 'POISE');

  // combo
  if (S.combo > 1) {
    ctx.fillStyle = 'rgba(201,162,63,.9)';
    ctx.font = '16px Georgia, serif'; ctx.textAlign = 'center';
    ctx.fillText(S.combo + '  parries', W / 2, H - 66);
  }
}

function drawVignette() {
  const v = 0.35 + S.vignettePulse * 0.4;
  const g = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.3, W / 2, H / 2, Math.max(W, H) * 0.75);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(1, `rgba(${S.vignettePulse > 0 ? '80,0,0' : '0,0,0'},${v})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}

function render() {
  ctx.save();
  // screen shake
  if (S.shake > 0.3) {
    ctx.translate(rand(-S.shake, S.shake), rand(-S.shake, S.shake));
  }
  drawBackground();
  drawBoss();
  drawThreats();
  drawPlayer();
  drawParticles();
  drawFloaters();
  ctx.restore();

  drawVignette();
  drawHUD();

  // stagger prompt glow
  if (S.scene === 'stagger') {
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(0, 0, W, H);
  }

  // full-screen flash
  if (S.flash > 0.01) {
    ctx.globalAlpha = clamp(S.flash, 0, 0.85);
    ctx.fillStyle = S.flashColor;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
}

// ---------- Main loop ----------
let last = performance.now();
function loop(now) {
  let dt = (now - last) / 1000;
  last = now;
  dt = Math.min(dt, 0.05) * S.slowmo;
  update(dt);
  render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Wire input ----------
function tapHandler(e) {
  // ignore taps that land on real buttons/overlay UI
  if (e.target.closest('button') || e.target.closest('.howto')) return;
  if (e.cancelable) e.preventDefault();
  onTap();
}
// listen on the whole window so taps anywhere (incl. letterbox bars) count
window.addEventListener('pointerdown', tapHandler, { passive: false });
// keyboard for desktop play
window.addEventListener('keydown', e => {
  if (e.repeat) return;
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowUp' || e.key === 'f') {
    e.preventDefault();
    if (S.scene === 'fight' || S.scene === 'stagger') onTap();
  }
});

// ---------- Buttons ----------
el('startBtn').addEventListener('click', () => startBoss(0));
el('retryBtn').addEventListener('click', () => startBoss(S.bossIndex));
el('nextBtn').addEventListener('click', () => {
  const last = el('nextBtn').dataset.last === '1';
  startBoss(last ? 0 : S.bossIndex + 1);
});

// prevent iOS double-tap zoom / pinch
document.addEventListener('gesturestart', e => e.preventDefault());
document.addEventListener('dblclick', e => e.preventDefault());
