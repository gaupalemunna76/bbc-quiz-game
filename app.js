/* BBC — Babu Banega Crorepati | 20-Question Web Game & Auto-Certificate Engine
 * Security hygiene: strict DOM textContent rendering (zero untrusted innerHTML),
 * input validation, honeypot, graceful Apps Script sync + offline resilience.
 */
(function () {
  'use strict';

  const CFG = window.BBC_CONFIG || {};
  const GAME_SIZE = CFG.GAME_SIZE || 20;
  const EASY_COUNT = CFG.EASY_COUNT || 10;
  const HARD_COUNT = CFG.HARD_COUNT || 10;
  const MAX_MATH = CFG.MAX_MATH_PER_GAME != null ? CFG.MAX_MATH_PER_GAME : 3;
  const LETTERS = ['A', 'B', 'C', 'D'];

  const PRIZE_LADDER = [
    '₹0', '₹1,000', '₹2,000', '₹3,000', '₹5,000', '₹10,000',
    '₹20,000', '₹40,000', '₹80,000', '₹1.6 लाख', '₹3.2 लाख',
    '₹6.4 लाख', '₹12.5 लाख', '₹25 लाख', '₹50 लाख', '₹75 लाख',
    '₹1 करोड़', '₹2 करोड़', '₹3 करोड़', '₹5 करोड़', '₹7 करोड़'
  ];

  const MATH_CATS = new Set(['गणित एवं तर्क', 'तार्किक श्रृंखला', 'रोमन अंक एवं तर्क', 'ज्यामिति एवं तर्क', 'घड़ी एवं तर्क']);

  // Official BBC 3-Stage Levels (matches Engine/scene.html!)
  const LEVELS = [
    {
      num: 1,
      name: 'शुरुआत',
      range: 'Q1 – Q7',
      startIdx: 0,
      msg: 'आप BBC के पहले पड़ाव "शुरुआत" में हैं — पूरे आत्मविश्वास के साथ खेलिए!',
      meta: 'Q1–Q7 • ₹1,000 से ₹40,000 (पहला सुरक्षित पड़ाव)',
      cls: 'theme-lvl-1'
    },
    {
      num: 2,
      name: 'चुनौती',
      range: 'Q8 – Q14',
      startIdx: 7,
      msg: 'अब आप "चुनौती" पड़ाव में प्रवेश कर चुके हैं — हर प्रश्न के साथ कठिनाई बढ़ेगी।',
      meta: 'Q8–Q14 • ₹80,000 से ₹50 लाख (दूसरा सुरक्षित पड़ाव)',
      cls: 'theme-lvl-2'
    },
    {
      num: 3,
      name: 'महामंच',
      range: 'Q15 – Q20',
      startIdx: 14,
      msg: 'अब आप "महामंच" पड़ाव में आ गए हैं — कृपया पूरी सावधानी और एकाग्रता से खेलिए।',
      meta: 'Q15–Q20 • ₹75 लाख से ₹7 करोड़ तक (अंतिम चरण)',
      cls: 'theme-lvl-3'
    }
  ];

  function getLevelForIndex(idx) {
    if (idx >= 14) return LEVELS[2];
    if (idx >= 7) return LEVELS[1];
    return LEVELS[0];
  }

  let levelOverlayPending = false;
  let lastLevelNum = 0;

  // State
  let allQuestions = [];
  let gameQuestions = [];
  let answersLog = [];
  let currentIdx = 0;
  let score = 0;
  let mode = 'CLASSIC';
  let timerSec = CFG.TIMER_STD || 20;
  let timerLeft = 20;
  let timerHandle = null;
  let locked = false;
  let soundOn = true;
  let audioCtx = null;
  let lastCertData = null;

  const $ = (id) => document.getElementById(id);

  // Audio FX (Web Audio API — zero external MP3 dependencies!)
  function ensureAudio() {
    if (!soundOn) return null;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) audioCtx = new AC();
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function beep(freq, dur, type, vol, delay) {
    const ctx = ensureAudio();
    if (!ctx) return;
    const t0 = ctx.currentTime + (delay || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type || 'sine';
    osc.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(vol || 0.08, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    osc.connect(g);
    g.connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
  }

  function sfxCorrect() {
    beep(523.25, 0.16, 'triangle', 0.1, 0);
    beep(659.25, 0.18, 'triangle', 0.1, 0.09);
    beep(783.99, 0.25, 'triangle', 0.11, 0.18);
    beep(1046.5, 0.35, 'sine', 0.09, 0.28);
  }
  function sfxWrong() {
    beep(240, 0.24, 'sawtooth', 0.06, 0);
    beep(175, 0.36, 'sawtooth', 0.07, 0.16);
  }
  function sfxTick() { beep(920, 0.045, 'square', 0.03, 0); }
  function sfxFanfare() {
    [523.25, 659.25, 783.99, 1046.5, 1318.5].forEach((f, i) => beep(f, 0.35, 'triangle', 0.09, i * 0.1));
  }
  function sfxLevelUp(lvlNum) {
    if (lvlNum === 3) {
      [220, 277.18, 329.63, 440, 554.37].forEach((f, i) => beep(f, 0.42, 'sawtooth', 0.055, i * 0.11));
    } else {
      [392, 493.88, 587.33, 783.99].forEach((f, i) => beep(f, 0.28, 'triangle', 0.08, i * 0.09));
    }
  }

  function applyLevelTheme(lvl) {
    document.body.classList.remove('theme-lvl-1', 'theme-lvl-2', 'theme-lvl-3');
    document.body.classList.add(lvl.cls);
    for (let i = 1; i <= 3; i++) {
      const st = $('lvlStep' + i);
      if (!st) continue;
      st.classList.toggle('active', i === lvl.num);
      st.classList.toggle('done', i < lvl.num);
    }
    if ($('lvlLine1')) $('lvlLine1').classList.toggle('done', lvl.num >= 2);
    if ($('lvlLine2')) $('lvlLine2').classList.toggle('done', lvl.num >= 3);
    if ($('qLevel')) $('qLevel').textContent = 'L' + lvl.num + ' • ' + lvl.name;
  }

  function showLevelOverlay(lvl, onContinue) {
    stopTimer();
    levelOverlayPending = true;
    const card = $('levelOverlayCard');
    card.className = 'level-overlay-card lvl-' + lvl.num;
    $('lvlOvTag').textContent = 'LEVEL ' + lvl.num + ' OF 3';
    $('lvlOvTitle').textContent = lvl.name + ' पड़ाव';
    $('lvlOvMsg').textContent = lvl.msg;
    $('lvlOvMeta').textContent = lvl.meta;
    $('lvlOvBtn').textContent = lvl.num === 1 ? 'पहला सवाल देखें →' : 'पड़ाव शुरू करें →';
    $('levelOverlay').hidden = false;
    sfxLevelUp(lvl.num);

    $('lvlOvBtn').onclick = () => {
      $('levelOverlay').hidden = true;
      levelOverlayPending = false;
      if (onContinue) onContinue();
    };
  }

  function showScreen(name) {
    ['screenHome', 'screenGame', 'screenResult', 'screenCert'].forEach((id) => {
      $(id).classList.toggle('active', id === name);
    });
    $('topProgressWrap').hidden = (name !== 'screenGame');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
    }
    return a;
  }

  function getRank(s) {
    if (s >= 19) return 'BBC ज्ञान सम्राट';
    if (s >= 16) return 'महामंच विजेता';
    if (s >= 12) return 'ज्ञानी चैलेंजर';
    if (s >= 8)  return 'तेज़ खिलाड़ी';
    if (s >= 4)  return 'उभरता सितारा';
    return 'साहसी प्रतिभागी';
  }

  function genLocalCertId() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const rand = (n) => {
      const buf = new Uint8Array(n);
      crypto.getRandomValues(buf);
      return Array.from(buf, (b) => chars[b % chars.length]).join('');
    };
    return 'BBC-' + rand(4) + '-' + rand(4);
  }

  // Load questions: bundled questions.json first (instant!), then optional live Sheet refresh
  async function loadQuestions() {
    const badge = $('dbStatusBadge');
    try {
      const res = await fetch('questions.json', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (Array.isArray(data) && data.length >= 20) {
        allQuestions = data;
        badge.textContent = allQuestions.length.toLocaleString('en-IN') + ' Verified Questions';
      }
    } catch (e) {
      badge.textContent = 'Offline fallback error';
    }

    if (CFG.APPS_SCRIPT_URL && /^https:\/\/script\.google\.com\//.test(CFG.APPS_SCRIPT_URL)) {
      try {
        const res = await fetch(CFG.APPS_SCRIPT_URL + '?action=questions', { mode: 'cors' });
        const json = await res.json();
        if (json && json.ok && Array.isArray(json.questions) && json.questions.length >= 20) {
          allQuestions = json.questions;
          badge.textContent = allQuestions.length.toLocaleString('en-IN') + ' Live Sheet Questions';
        }
      } catch (_e) {
        // Silently keep bundled questions.json if Sheet endpoint is temporarily unavailable
      }
    }
  }

  // Stratified randomizer: 10 EASY + 10 HARD, balanced categories, math capped at MAX_MATH
  function pickGameQuestions() {
    const easyAll = shuffle(allQuestions.filter((q) => q.d === 'E'));
    const hardAll = shuffle(allQuestions.filter((q) => q.d === 'H'));

    const picked = [];
    const seenIds = new Set();
    let mathCount = 0;

    function pickFrom(pool, needed) {
      const gkFirst = pool.filter((q) => !MATH_CATS.has(q.c));
      const mathPool = pool.filter((q) => MATH_CATS.has(q.c));
      const ordered = shuffle(gkFirst);
      let count = 0;

      // Prefer unique categories first for variety
      const catUsed = {};
      for (const q of ordered) {
        if (count >= needed) break;
        if (seenIds.has(q.id)) continue;
        if ((catUsed[q.c] || 0) >= 2) continue;
        picked.push(q);
        seenIds.add(q.id);
        catUsed[q.c] = (catUsed[q.c] || 0) + 1;
        count++;
      }
      for (const q of ordered) {
        if (count >= needed) break;
        if (seenIds.has(q.id)) continue;
        picked.push(q);
        seenIds.add(q.id);
        count++;
      }
      // Sprinkle up to MAX_MATH if needed or mix 1-2 math fun questions
      if (count < needed) {
        for (const q of mathPool) {
          if (count >= needed) break;
          if (seenIds.has(q.id) || mathCount >= MAX_MATH) continue;
          picked.push(q);
          seenIds.add(q.id);
          mathCount++;
          count++;
        }
      }
    }

    pickFrom(easyAll, EASY_COUNT);
    pickFrom(hardAll, HARD_COUNT);

    // Fallback if Sheet had skewed counts
    if (picked.length < GAME_SIZE) {
      for (const q of shuffle(allQuestions)) {
        if (picked.length >= GAME_SIZE) break;
        if (!seenIds.has(q.id)) {
          picked.push(q);
          seenIds.add(q.id);
        }
      }
    }
    return picked.slice(0, GAME_SIZE);
  }

  function updateWonBadge(bump) {
    const el = $('qWon');
    if (!el) return;
    el.textContent = 'जीती राशि: ' + PRIZE_LADDER[score];
    if (bump) {
      el.classList.remove('bump');
      void el.offsetWidth; // trigger reflow for repeat animation
      el.classList.add('bump');
    }
  }

  function renderClimbLadder(prevScore, newScore, isCorrect) {
    const wrap = $('ladderClimb');
    const head = $('climbHeadline');
    const track = $('climbTrack');
    if (!wrap || !head || !track) return;

    head.textContent = isCorrect
      ? '📈 राशि बढ़ी: ' + PRIZE_LADDER[prevScore] + '  →  ' + PRIZE_LADDER[newScore] + ' !'
      : '⏸ जीती हुई राशि स्थिर: ' + PRIZE_LADDER[newScore] + ' (अगला लक्ष्य: ' + PRIZE_LADDER[Math.min(GAME_SIZE, newScore + 1)] + ')';

    track.textContent = '';
    for (let i = 1; i <= GAME_SIZE; i++) {
      const cell = document.createElement('div');
      cell.className = 'climb-step';
      if (i === 7 || i === 14 || i === 20) cell.classList.add('milestone');
      if (i < newScore) cell.classList.add('done');
      else if (i === newScore && newScore > 0) cell.classList.add(isCorrect ? 'latest' : 'done');
      // Compact label so all 20 fit cleanly in 2 rows of 10 on desktop
      cell.textContent = PRIZE_LADDER[i].replace(',000', 'k').replace(' लाख', 'L').replace(' करोड़', 'Cr');
      cell.title = 'Q' + i + ': ' + PRIZE_LADDER[i];
      track.appendChild(cell);
    }
    wrap.hidden = false;
  }

  function renderLadder() {
    const list = $('ladderList');
    list.textContent = '';
    for (let i = 1; i <= GAME_SIZE; i++) {
      const div = document.createElement('div');
      div.className = 'ladder-item';
      const isMilestone = (i === 7 || i === 14 || i === 20);
      if (isMilestone) div.classList.add('milestone');
      if (i <= score) div.classList.add('reached');
      if (i === currentIdx + 1) div.classList.add('current');
      const star = isMilestone ? ' ★' : '';
      div.textContent = 'Q' + i + ' • ' + PRIZE_LADDER[i] + star;
      list.appendChild(div);
    }
  }

  function stopTimer() {
    if (timerHandle) {
      clearInterval(timerHandle);
      timerHandle = null;
    }
  }

  function startTimer() {
    stopTimer();
    timerLeft = timerSec;
    updateTimerUI();
    timerHandle = setInterval(() => {
      timerLeft -= 0.2;
      if (timerLeft <= 3.2 && timerLeft > 0 && Math.abs(timerLeft - Math.round(timerLeft)) < 0.12) {
        sfxTick();
      }
      if (timerLeft <= 0) {
        timerLeft = 0;
        updateTimerUI();
        stopTimer();
        handleAnswer(''); // time up
        return;
      }
      updateTimerUI();
    }, 200);
  }

  function updateTimerUI() {
    const pct = Math.max(0, (timerLeft / timerSec) * 100);
    const fill = $('timerFill');
    fill.style.width = pct + '%';
    fill.classList.toggle('urgent', timerLeft <= 4);
    $('timerNum').textContent = Math.ceil(timerLeft) + 's';
  }

  function renderQuestion() {
    locked = false;
    const q = gameQuestions[currentIdx];
    const lvl = getLevelForIndex(currentIdx);
    applyLevelTheme(lvl);

    $('qCounter').textContent = 'सवाल ' + (currentIdx + 1) + ' / ' + GAME_SIZE;
    const diffEl = $('qDiff');
    diffEl.textContent = q.d === 'H' ? 'HARD' : 'EASY';
    diffEl.className = 'hud-pill ' + (q.d === 'H' ? 'diff-hard' : 'diff-easy');
    $('qCategory').textContent = q.c;
    $('qPrize').textContent = 'अगला: ' + PRIZE_LADDER[Math.min(GAME_SIZE, score + 1)];
    updateWonBadge(false);
    $('qText').textContent = q.q;
    $('topProgressFill').style.width = (((currentIdx) / GAME_SIZE) * 100) + '%';

    const btns = document.querySelectorAll('#optionsGrid .hex-opt');
    btns.forEach((btn, idx) => {
      btn.disabled = false;
      btn.className = 'hex-opt';
      btn.querySelector('.opt-val').textContent = q.o[idx];
    });

    $('feedbackCard').hidden = true;
    $('feedbackCard').className = 'feedback-card';
    if ($('ladderClimb')) $('ladderClimb').hidden = true;
    renderLadder();

    if (lvl.num !== lastLevelNum) {
      lastLevelNum = lvl.num;
      showLevelOverlay(lvl, () => startTimer());
    } else {
      startTimer();
    }
  }

  function handleAnswer(choice) {
    if (locked) return;
    locked = true;
    stopTimer();

    const q = gameQuestions[currentIdx];
    const prevScore = score;
    const isCorrect = (choice === q.a);
    if (isCorrect) {
      score++;
      sfxCorrect();
    } else {
      sfxWrong();
    }
    updateWonBadge(isCorrect);
    $('qPrize').textContent = 'अगला: ' + PRIZE_LADDER[Math.min(GAME_SIZE, score + 1)];

    answersLog.push({ id: q.id, q: q.q, o: q.o, choice: choice, correct: q.a, explain: q.e, isCorrect: isCorrect });

    document.querySelectorAll('#optionsGrid .hex-opt').forEach((btn) => {
      const opt = btn.getAttribute('data-opt');
      btn.disabled = true;
      if (opt === q.a) btn.classList.add('correct');
      else if (opt === choice && !isCorrect) btn.classList.add('wrong');
      else btn.classList.add('dim');
    });

    const fb = $('feedbackCard');
    fb.hidden = false;
    fb.className = 'feedback-card ' + (isCorrect ? 'ok' : 'bad');
    $('feedbackTitle').textContent = choice === ''
      ? 'समय समाप्त! सही उत्तर: ' + q.a
      : (isCorrect ? 'सही उत्तर! बहुत बढ़िया!' : 'गलत उत्तर! सही जवाब: ' + q.a);
    renderClimbLadder(prevScore, score, isCorrect);
    $('feedbackExplain').textContent = q.e;
    $('nextBtn').textContent = (currentIdx + 1 >= GAME_SIZE) ? 'परिणाम देखें & Certificate →' : 'अगला सवाल →';
    $('topProgressFill').style.width = (((currentIdx + 1) / GAME_SIZE) * 100) + '%';
    renderLadder();
  }

  function nextQuestion() {
    if (currentIdx + 1 >= GAME_SIZE) {
      finishGame();
      return;
    }
    currentIdx++;
    renderQuestion();
  }

  function finishGame() {
    stopTimer();
    const prize = PRIZE_LADDER[score];
    const rank = getRank(score);
    $('resScore').textContent = score + ' / ' + GAME_SIZE;
    $('resPrize').textContent = prize;
    $('resAcc').textContent = Math.round((score / GAME_SIZE) * 100) + '%';
    $('resultRank').textContent = rank;
    document.body.classList.remove('theme-lvl-2', 'theme-lvl-3');
    document.body.classList.add('theme-lvl-1');
    const lvlReached = score >= 15 ? 'महामंच' : (score >= 8 ? 'चुनौती' : 'शुरुआत');
    $('resultBadge').textContent = score >= 16 ? '★ महामंच CHAMPION ★' : ('LEVEL: ' + lvlReached);
    $('formError').hidden = true;
    showScreen('screenResult');
    sfxFanfare();
  }

  function startGame() {
    if (allQuestions.length < 20) {
      alert('Questions load ho rahe hain — kripya 2 second rukiye.');
      return;
    }
    ensureAudio();
    gameQuestions = pickGameQuestions();
    answersLog = [];
    currentIdx = 0;
    score = 0;
    lastLevelNum = 0;
    timerSec = (mode === 'RAPID') ? (CFG.TIMER_RAPID || 5) : (CFG.TIMER_STD || 20);
    $('ladderDrawer').hidden = true;
    showScreen('screenGame');
    renderQuestion();
  }

  // Ornate BBC Royal Navy & Gold Certificate Renderer (1600 x 1131 landscape PNG)
  function drawCertificate(data) {
    const canvas = $('certCanvas');
    const ctx = canvas.getContext('2d');
    const W = 1600, H = 1131;

    // Background royal navy radial gradient
    const bg = ctx.createRadialGradient(W / 2, H * 0.35, 80, W / 2, H / 2, 980);
    bg.addColorStop(0, '#163586');
    bg.addColorStop(0.55, '#0a1642');
    bg.addColorStop(1, '#040818');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Subtle octagon pattern lines
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 194, 76, 0.08)';
    ctx.lineWidth = 2;
    [320, 440, 560, 700].forEach((r) => {
      ctx.beginPath();
      for (let k = 0; k < 8; k++) {
        const a = Math.PI / 8 + (k * Math.PI) / 4;
        const x = W / 2 + r * Math.cos(a);
        const y = H / 2 + r * Math.sin(a);
        if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.stroke();
    });
    ctx.restore();

    // Double gold border
    const gGrad = ctx.createLinearGradient(0, 0, W, H);
    gGrad.addColorStop(0, '#fff3c4');
    gGrad.addColorStop(0.35, '#e8a82e');
    gGrad.addColorStop(0.65, '#ffe696');
    gGrad.addColorStop(1, '#b87610');
    ctx.strokeStyle = gGrad;
    ctx.lineWidth = 10;
    ctx.strokeRect(36, 36, W - 72, H - 72);
    ctx.lineWidth = 2.5;
    ctx.strokeRect(56, 56, W - 112, H - 112);

    // Corner gold accents
    const cs = 44;
    ctx.fillStyle = '#f5c24c';
    [[56, 56], [W - 56 - cs, 56], [56, H - 56 - cs], [W - 56 - cs, H - 56 - cs]].forEach(([x, y]) => {
      ctx.fillRect(x, y, cs, 4);
      ctx.fillRect(x, y, 4, cs);
    });
    ctx.fillRect(W - 60, 56, 4, cs);
    ctx.fillRect(W - 60, H - 56 - cs, 4, cs);
    ctx.fillRect(56, H - 60, cs, 4);
    ctx.fillRect(W - 56 - cs, H - 60, cs, 4);

    // Draw BBC Logo emblem if loaded
    const logoImg = document.querySelector('.brand-logo');
    if (logoImg && logoImg.complete && logoImg.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(W / 2, 165, 72, 0, Math.PI * 2);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(logoImg, W / 2 - 80, 165 - 80, 160, 160);
      ctx.restore();
      ctx.strokeStyle = '#ffe594';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(W / 2, 165, 74, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffe69a';
    ctx.font = '800 22px "Segoe UI", sans-serif';
    ctx.fillText('BABU BANEGA CROREPATI (BBC)  •  HINDI GK QUIZ SHOW', W / 2, 286);

    // Main title
    const tGrad = ctx.createLinearGradient(0, 310, 0, 390);
    tGrad.addColorStop(0, '#fffbe6');
    tGrad.addColorStop(0.55, '#f4ba3f');
    tGrad.addColorStop(1, '#fff0bd');
    ctx.fillStyle = tGrad;
    ctx.font = '900 58px "Cinzel", Georgia, serif';
    ctx.fillText('CERTIFICATE OF ACHIEVEMENT', W / 2, 362);

    // Gold divider
    const dGrad = ctx.createLinearGradient(350, 0, W - 350, 0);
    dGrad.addColorStop(0, 'rgba(245,194,76,0)');
    dGrad.addColorStop(0.5, '#f5c24c');
    dGrad.addColorStop(1, 'rgba(245,194,76,0)');
    ctx.fillStyle = dGrad;
    ctx.fillRect(350, 386, W - 700, 3);

    ctx.fillStyle = '#cfe5ff';
    ctx.font = '600 24px "Noto Sans Devanagari", "Segoe UI", sans-serif';
    ctx.fillText('यह प्रमाणपत्र गर्वपूर्वक प्रदान किया जाता है / This is proudly presented to', W / 2, 444);

    // Auto-sized Recipient Name
    let nameSize = 72;
    ctx.font = '800 ' + nameSize + 'px "Noto Sans Devanagari", Georgia, serif';
    while (ctx.measureText(data.name).width > 1220 && nameSize > 34) {
      nameSize -= 4;
      ctx.font = '800 ' + nameSize + 'px "Noto Sans Devanagari", Georgia, serif';
    }
    ctx.fillStyle = '#fff5cf';
    ctx.fillText(data.name, W / 2, 540);
    ctx.fillStyle = dGrad;
    ctx.fillRect(360, 562, W - 720, 2.5);

    ctx.fillStyle = '#d9ecff';
    ctx.font = '600 25px "Noto Sans Devanagari", "Segoe UI", sans-serif';
    ctx.fillText('for successfully completing the 20-Question Random Hindi GK Challenge', W / 2, 622);

    // 3 Stat Badges
    const cards = [
      { label: 'SCORE ACHIEVED', val: data.score + ' / ' + data.total, x: 400 },
      { label: 'VIRTUAL PRIZE', val: data.virtual_prize, x: 800 },
      { label: 'TITLE EARNED', val: data.rank, x: 1200 }
    ];
    cards.forEach((c) => {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.strokeStyle = 'rgba(245, 194, 76, 0.65)';
      ctx.lineWidth = 2.5;
      roundRect(ctx, c.x - 170, 672, 340, 126, 18);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#8fdcff';
      ctx.font = '700 17px "Segoe UI", sans-serif';
      ctx.fillText(c.label, c.x, 712);

      let fz = 34;
      ctx.font = '800 ' + fz + 'px "Noto Sans Devanagari", "Segoe UI", sans-serif';
      while (ctx.measureText(c.val).width > 300 && fz > 20) {
        fz -= 2;
        ctx.font = '800 ' + fz + 'px "Noto Sans Devanagari", "Segoe UI", sans-serif';
      }
      ctx.fillStyle = '#ffe9a8';
      ctx.fillText(c.val, c.x, 765);
    });

    // Footer metadata
    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffe69a';
    ctx.font = '700 20px "Segoe UI", sans-serif';
    ctx.fillText('Certificate ID: ' + data.cert_id, 120, 916);
    ctx.fillStyle = '#b9d4f5';
    ctx.font = '500 19px "Segoe UI", sans-serif';
    ctx.fillText('Issued: ' + data.issued_at + '  •  Mode: ' + data.mode, 120, 952);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffe69a';
    ctx.font = '700 20px "Segoe UI", sans-serif';
    ctx.fillText(data.verified_server ? '✓ Verified & Logged in BBC Sheet' : '✓ Auto-Generated Official BBC Game Certificate', W - 120, 916);
    ctx.fillStyle = '#8fdcff';
    ctx.font = '600 19px "Segoe UI", sans-serif';
    ctx.fillText('YouTube: @babubanegacrorepati  •  IG: @bbc_babu_banega_crorepati', W - 120, 952);

    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(255,233,168,0.68)';
    ctx.font = '500 16px "Noto Sans Devanagari", "Segoe UI", sans-serif';
    ctx.fillText('Disclaimer: यह मनोरंजन और ज्ञान के लिए वर्चुअल क्विज़ गेम है — इसमें कोई असली नकद इनाम नहीं है। (100% Original BBC Format)', W / 2, 1034);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  async function submitCertificate(ev) {
    ev.preventDefault();
    const errEl = $('formError');
    errEl.hidden = true;

    // Honeypot check
    if ($('hpWebsite').value.trim() !== '') return;

    const name = $('userName').value.trim();
    const email = $('userEmail').value.trim();
    if (name.length < 2 || name.length > 60) {
      errEl.textContent = 'कृपया अपना सही नाम लिखें (2–60 अक्षर)।';
      errEl.hidden = false;
      return;
    }
    if (!/^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(email)) {
      errEl.textContent = 'कृपया सही ईमेल पता लिखें।';
      errEl.hidden = false;
      return;
    }

    const btn = $('certSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Generating Certificate...';

    const nowStr = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
    let certData = {
      cert_id: genLocalCertId(),
      name: name,
      score: score,
      total: GAME_SIZE,
      virtual_prize: PRIZE_LADDER[score],
      rank: getRank(score),
      mode: mode,
      issued_at: nowStr,
      verified_server: false
    };

    // Send to Google Apps Script (if configured) for server-side grading + Google Sheet storage
    if (CFG.APPS_SCRIPT_URL && /^https:\/\/script\.google\.com\//.test(CFG.APPS_SCRIPT_URL)) {
      try {
        const payload = {
          name: name,
          email: email,
          mode: mode,
          website: '',
          answers: answersLog.map((a) => ({ id: a.id, choice: a.choice }))
        };
        const res = await fetch(CFG.APPS_SCRIPT_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload)
        });
        const json = await res.json();
        if (json && json.ok && json.cert_id) {
          certData = {
            cert_id: json.cert_id,
            name: json.name || name,
            score: json.score,
            total: json.total || GAME_SIZE,
            virtual_prize: json.virtual_prize,
            rank: json.rank,
            mode: mode,
            issued_at: json.issued_at || nowStr,
            verified_server: true
          };
        }
      } catch (_err) {
        // Graceful fallback: still instantly show downloadable certificate!
      }
    }

    lastCertData = certData;
    drawCertificate(certData);
    $('certStatusPill').textContent = certData.verified_server
      ? '✓ VERIFIED & SAVED TO BBC GOOGLE SHEET • ' + certData.cert_id
      : '✓ CERTIFICATE GENERATED • ' + certData.cert_id;
    $('reviewBox').hidden = true;
    showScreen('screenCert');
    sfxFanfare();

    btn.disabled = false;
    btn.textContent = 'Certificate Generate करें →';
  }

  function downloadCert() {
    if (!lastCertData) return;
    const canvas = $('certCanvas');
    const a = document.createElement('a');
    a.download = 'BBC_Certificate_' + lastCertData.cert_id + '.png';
    a.href = canvas.toDataURL('image/png');
    a.click();
  }

  function shareScore() {
    if (!lastCertData) return;
    const txt = 'Maine Babu Banega Crorepati (BBC) Quiz mein ' + lastCertData.score + '/20 score kiya (' + lastCertData.virtual_prize + ' virtual)! Kya aap mujhe hara sakte ho? Khelo yahan: ' + (CFG.SITE_URL || location.href);
    if (navigator.share) {
      navigator.share({ title: 'BBC Quiz Score', text: txt, url: CFG.SITE_URL || location.href }).catch(() => {});
    } else if (navigator.clipboard) {
      navigator.clipboard.writeText(txt).then(() => alert('Score message copied! WhatsApp / Insta pe share karo.'));
    } else {
      alert(txt);
    }
  }

  function toggleReview() {
    const box = $('reviewBox');
    if (!box.hidden) { box.hidden = true; return; }
    box.textContent = '';
    answersLog.forEach((a, i) => {
      const div = document.createElement('div');
      div.className = 'review-item';

      const qEl = document.createElement('div');
      qEl.className = 'rv-q';
      qEl.textContent = (i + 1) + '. ' + a.q;

      const sEl = document.createElement('div');
      sEl.className = a.isCorrect ? 'rv-ok' : 'rv-bad';
      const rightTxt = a.o[LETTERS.indexOf(a.correct)] || a.correct;
      const yourTxt = a.choice ? (a.o[LETTERS.indexOf(a.choice)] || a.choice) : 'Time Up';
      sEl.textContent = a.isCorrect
        ? '✓ आपका जवाब: ' + a.choice + ' (' + rightTxt + ')'
        : '✗ आपका जवाब: ' + yourTxt + '  |  सही उत्तर: ' + a.correct + ' (' + rightTxt + ')';

      const eEl = document.createElement('div');
      eEl.className = 'rv-exp';
      eEl.textContent = a.explain;

      div.appendChild(qEl);
      div.appendChild(sEl);
      div.appendChild(eEl);
      box.appendChild(div);
    });
    box.hidden = false;
  }

  async function verifyCertId() {
    const id = $('verifyInput').value.trim().toUpperCase();
    const out = $('verifyResult');
    if (!/^BBC-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(id)) {
      out.textContent = 'Format sahi nahi hai. Example: BBC-1234-ABCD';
      return;
    }
    if (!CFG.APPS_SCRIPT_URL) {
      out.textContent = 'Live Google Sheet API abhi connect nahi hua hai (Apps Script deploy hote hi verify live ho jayega).';
      return;
    }
    out.textContent = 'Checking...';
    try {
      const res = await fetch(CFG.APPS_SCRIPT_URL + '?action=verify&id=' + encodeURIComponent(id));
      const j = await res.json();
      if (j && j.valid) {
        out.textContent = '✓ VALID • ' + j.name_masked + ' • Score: ' + j.score + '/' + j.total + ' • ' + j.rank + ' (' + j.issued_at + ')';
      } else {
        out.textContent = 'Certificate ID record mein nahi mila.';
      }
    } catch (_e) {
      out.textContent = 'Network error — baad mein try karein.';
    }
  }

  // Event bindings
  document.addEventListener('DOMContentLoaded', () => {
    loadQuestions();

    document.querySelectorAll('.mode-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.mode-btn').forEach((b) => b.classList.remove('selected'));
        btn.classList.add('selected');
        mode = btn.getAttribute('data-mode');
      });
    });

    $('startBtn').addEventListener('click', startGame);
    $('nextBtn').addEventListener('click', nextQuestion);
    $('certForm').addEventListener('submit', submitCertificate);
    $('downloadCertBtn').addEventListener('click', downloadCert);
    $('shareBtn').addEventListener('click', shareScore);
    $('reviewBtn').addEventListener('click', toggleReview);
    $('playAgainBtn').addEventListener('click', startGame);

    $('ladderBtn').addEventListener('click', () => { $('ladderDrawer').hidden = !$('ladderDrawer').hidden; });
    $('ladderClose').addEventListener('click', () => { $('ladderDrawer').hidden = true; });

    $('soundToggle').addEventListener('click', () => {
      soundOn = !soundOn;
      $('soundToggle').textContent = soundOn ? '🔊' : '🔇';
    });

    document.querySelectorAll('#optionsGrid .hex-opt').forEach((btn) => {
      btn.addEventListener('click', () => handleAnswer(btn.getAttribute('data-opt')));
    });

    // Verify modal
    $('verifyOpenBtn').addEventListener('click', () => { $('verifyModal').hidden = false; $('verifyResult').textContent = ''; });
    $('verifyCloseBtn').addEventListener('click', () => { $('verifyModal').hidden = true; });
    $('verifyModal').addEventListener('click', (e) => { if (e.target === $('verifyModal')) $('verifyModal').hidden = true; });
    $('verifyCheckBtn').addEventListener('click', verifyCertId);

    // Keyboard shortcuts (A-D / 1-4 / Enter)
    document.addEventListener('keydown', (e) => {
      if (levelOverlayPending) {
        if (e.key === 'Enter' || e.key === ' ') $('lvlOvBtn').click();
        return;
      }
      if (!$('screenGame').classList.contains('active')) return;
      const k = e.key.toUpperCase();
      if (!locked) {
        if (['A', 'B', 'C', 'D'].includes(k)) handleAnswer(k);
        else if (['1', '2', '3', '4'].includes(k)) handleAnswer(LETTERS[Number(k) - 1]);
      } else if (e.key === 'Enter' && !$('feedbackCard').hidden) {
        nextQuestion();
      }
    });
  });
})();
