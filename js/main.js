/* ============================================================
 * 疯狂小厨 / Kitchen Rush —— 界面绑定、输入与游戏循环
 * ============================================================ */
(function (global) {
  'use strict';

  const D = global.KData;
  const $ = id => document.getElementById(id);

  const audio = new global.KitchenAudio();
  const canvas = $('gameCanvas');
  const el = {
    hud: $('hud'), hudStage: $('hudStage'), timerBox: $('timerBox'),
    timerNum: $('timerNum'), timerFill: $('timerFill'),
    scoreNum: $('scoreNum'), comboBox: $('comboBox'), comboNum: $('comboNum'),
    soundBtn: $('soundBtn'), pauseBtn: $('pauseBtn'),
    orderBar: $('orderBar'), toast: $('toast'), rushBadge: $('rushBadge'),
    menuOverlay: $('menuOverlay'), pauseOverlay: $('pauseOverlay'), endOverlay: $('endOverlay'),
    helpOverlay: $('helpOverlay'), helpBody: $('helpBody'), helpBtn: $('helpBtn'),
    menuControls: $('menuControls'), playerLegend: $('playerLegend'),
    padStatus: $('padStatus'), levelChoices: $('levelChoices'),
    durationRange: $('durationRange'), durationValue: $('durationValue'), durationPresets: $('durationPresets'),
    endStars: $('endStars'), endScore: $('endScore'), endStats: $('endStats')
  };

  const selection = { players: 1, difficulty: 'normal', level: 0, duration: D.DIFFICULTIES.normal.duration };
  let durationCustom = false;

  let toastTimer = null;
  let orderSig = '';
  const orderEls = new Map();
  const padState = { prev: new Map(), sig: null, assignedCount: 0 };

  const game = new global.KitchenGame(canvas, audio, {
    onToast(msg, type) {
      el.toast.textContent = msg;
      el.toast.className = 'toast show ' + (type || '');
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.toast.className = 'toast'; }, 2400);
      if (type === 'good') rumble(90, 0.25, 0.45);
      else if (type === 'warn') rumble(180, 0.5, 0.75);
    },
    onEnd(result) {
      el.endStars.textContent = '★'.repeat(result.stars) + '☆'.repeat(3 - result.stars);
      el.endScore.textContent = result.score + ' 分';
      el.endStats.innerHTML =
        `<div>完成订单<strong>${result.served}</strong></div>` +
        `<div>最高连击<strong>${result.bestCombo}</strong></div>` +
        `<div>超时订单<strong>${result.missed}</strong></div>`;
      el.pauseOverlay.classList.add('hidden');
      el.endOverlay.classList.remove('hidden');
      el.rushBadge.classList.add('hidden');
    }
  });

  /* ---------- 菜单初始化 ---------- */
  function buildMenu() {
    el.levelChoices.innerHTML = D.LEVELS.map((lv, i) =>
      `<button class="choice ${i === selection.level ? 'active' : ''}" data-level="${i}">
        <b>${lv.name}</b><span>${lv.subtitle}</span>
      </button>`).join('');

    el.menuControls.innerHTML = D.PLAYERS.map(p =>
      `<div class="ctrl-item"><span class="ctrl-dot" style="background:${p.color}"></span>
        <b>${p.name}</b><span>${p.keyHint.replace('移动 · ', ' ').replace('操作', '操作')}</span></div>`).join('') +
      `<div class="ctrl-item"><span>🎮</span><span>手柄：左摇杆/十字键 · A/X/RT 操作</span></div>` +
      `<div class="ctrl-item"><kbd>Esc</kbd><span>暂停 / 继续</span></div>` +
      `<div class="ctrl-item"><kbd>按住操作键</kbd><span>切菜 · 灭火 · 加速洗盘</span></div>`;

    buildLegend();
    buildHelp();
    updateDurationUI();
    updatePadUI(getConnectedPads().slice(0, 3));
  }

  function buildHelp() {
    const chain = Object.keys(D.CHOP).map(id =>
      `<span class="chip"><b>${D.ITEMS[id].emoji}</b>${D.ITEMS[id].name} → ${D.ITEMS[D.CHOP[id].to].name}</span>`).join('');
    const cook = Object.keys(D.COOK).map(id =>
      `<span class="chip"><b>${D.ITEMS[id].emoji}</b>${D.ITEMS[id].name} → ${D.ITEMS[D.COOK[id].to].name}（过久会糊并起火）</span>`).join('');
    const recipes = D.RECIPES.map(r =>
      `<div class="help-row"><b>${r.emoji} ${r.name}</b>
        <span>${r.items.map(i => D.ITEMS[i].name).join(' + ')}</span>
        <em>+${r.points}</em></div>`).join('');
    el.helpBody.innerHTML =
      `<h4>🔪 砧板切配</h4><div class="help-flow">${chain}</div>` +
      `<h4>🔥 炉灶烹饪（按住操作键可切菜 / 灭火 / 加速洗盘）</h4><div class="help-flow">${cook}</div>` +
      `<h4>🍽️ 全部菜谱</h4>${recipes}` +
      `<h4>💡 小提示</h4><div>拿净盘 → 在台面上把食材放到盘子里 → 端到「出餐」窗口匹配订单。
       出餐后脏盘回到「脏盘架」，端到「水槽」洗净后循环使用。烤糊会扣分，长时间不处理会起火。
       手柄：左摇杆/十字键移动，A/X/RT 拿取与操作，Start 暂停，Select 打开本页。</div>`;
  }

  function buildLegend() {
    el.playerLegend.innerHTML = D.PLAYERS.slice(0, selection.players).map((p, i) =>
      `<div class="legend-pill"><span class="legend-dot" style="background:${p.color}"></span>
        <b>${p.name}</b><span>${p.keyHint}</span>${i < padState.assignedCount ? '<span title="已接入手柄">🎮</span>' : ''}</div>`).join('');
  }

  function updateDurationUI() {
    el.durationRange.value = selection.duration;
    el.durationValue.textContent = fmtTime(selection.duration) + ' · ' + selection.duration + '秒';
    el.durationPresets.querySelectorAll('.choice').forEach(b =>
      b.classList.toggle('active', Number(b.getAttribute('data-duration')) === selection.duration));
  }

  function setDuration(sec, custom) {
    selection.duration = clamp(Number(sec), 30, 300);
    if (custom) durationCustom = true;
    updateDurationUI();
  }

  function bindGroup(containerId, key, attr) {
    const container = $(containerId);
    container.addEventListener('click', e => {
      const btn = e.target.closest('button[' + attr + ']');
      if (!btn) return;
      selection[key] = attr === 'data-players' || attr === 'data-level'
        ? Number(btn.getAttribute(attr)) : btn.getAttribute(attr);
      container.querySelectorAll('.choice').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      if (attr === 'data-players') buildLegend();
      if (attr === 'data-diff' && !durationCustom) setDuration(D.DIFFICULTIES[selection.difficulty].duration, false);
    });
  }

  bindGroup('playerChoices', 'players', 'data-players');
  bindGroup('diffChoices', 'difficulty', 'data-diff');
  bindGroup('levelChoices', 'level', 'data-level');
  el.durationRange.addEventListener('input', e => setDuration(e.target.value, true));
  el.durationPresets.addEventListener('click', e => {
    const btn = e.target.closest('button[data-duration]');
    if (btn) setDuration(btn.getAttribute('data-duration'), true);
  });

  function startGame() {
    el.menuOverlay.classList.add('hidden');
    el.pauseOverlay.classList.add('hidden');
    el.endOverlay.classList.add('hidden');
    el.helpOverlay.classList.add('hidden');
    el.toast.className = 'toast';
    orderSig = '';
    orderEls.clear();
    el.orderBar.innerHTML = '';
    game.start({
      players: selection.players,
      difficulty: selection.difficulty,
      level: selection.level,
      duration: selection.duration
    });
    el.hudStage.textContent = `${game.level.name} · ${game.diff.name} · ${selection.players} 人`;
    el.rushBadge.classList.add('hidden');
    audio.ensure();
  }

  function backToMenu() {
    game.state = 'menu';
    game.keys.clear();
    audio.stopBgm();
    el.pauseOverlay.classList.add('hidden');
    el.endOverlay.classList.add('hidden');
    el.helpOverlay.classList.add('hidden');
    el.menuOverlay.classList.remove('hidden');
    el.rushBadge.classList.add('hidden');
    el.toast.className = 'toast';
  }

  function togglePause() {
    if (game.state !== 'playing' && game.state !== 'paused') return;
    game.pause();
    if (game.state === 'paused') {
      el.pauseOverlay.classList.remove('hidden');
      game.keys.clear();
    } else {
      el.pauseOverlay.classList.add('hidden');
    }
  }

  function openHelp() {
    if (game.state !== 'playing' && game.state !== 'paused') return;
    if (!el.helpOverlay.classList.contains('hidden')) return;
    if (game.state === 'playing') game.pause();
    game.keys.clear();
    el.pauseOverlay.classList.add('hidden');
    el.helpOverlay.classList.remove('hidden');
  }

  function closeHelp() {
    if (el.helpOverlay.classList.contains('hidden')) return;
    el.helpOverlay.classList.add('hidden');
    if (game.state === 'paused') game.pause();
  }

  $('startBtn').addEventListener('click', startGame);
  $('resumeBtn').addEventListener('click', togglePause);
  $('restartBtn').addEventListener('click', startGame);
  $('backMenuBtn').addEventListener('click', backToMenu);
  $('againBtn').addEventListener('click', startGame);
  $('endMenuBtn').addEventListener('click', backToMenu);
  $('pauseBtn').addEventListener('click', togglePause);
  el.helpBtn.addEventListener('click', openHelp);
  $('closeHelpBtn').addEventListener('click', closeHelp);
  el.soundBtn.addEventListener('click', () => {
    const on = audio.toggle();
    el.soundBtn.textContent = on ? '🔊' : '🔇';
  });

  /* ---------- 键盘输入 ---------- */
  const GAME_CODES = new Set();
  D.PLAYERS.forEach(p => {
    Object.keys(p.keys).forEach(k => {
      const v = p.keys[k];
      if (Array.isArray(v)) v.forEach(c => GAME_CODES.add(c));
      else GAME_CODES.add(v);
    });
  });

  global.addEventListener('keydown', e => {
    if (!el.helpOverlay.classList.contains('hidden')) {
      if (e.code === 'Escape' || e.code === 'KeyH') { e.preventDefault(); closeHelp(); }
      return;
    }
    if (e.code === 'KeyH') {
      if (game.state === 'playing' || game.state === 'paused') { e.preventDefault(); openHelp(); }
      return;
    }
    if (e.code === 'Escape' || e.code === 'KeyP') {
      if (game.state === 'playing' || game.state === 'paused') {
        e.preventDefault();
        togglePause();
      }
      return;
    }
    if (game.state === 'playing') {
      if (GAME_CODES.has(e.code)) e.preventDefault();
      game.setInput(e.code, true);
    }
  });
  global.addEventListener('keyup', e => {
    game.setInput(e.code, false);
  });
  global.addEventListener('blur', () => {
    game.keys.clear();
    if (game.state === 'playing') togglePause();
  });

  /* ---------- 手柄（Gamepad API，支持 1~3 个手柄热插拔） ---------- */
  function getConnectedPads() {
    if (!navigator.getGamepads) return [];
    try { return Array.from(navigator.getGamepads()).filter(Boolean); }
    catch (e) { return []; }
  }

  function padBtn(pad, i) {
    const b = pad.buttons[i];
    return !!(b && (b.pressed || b.value > 0.5));
  }

  function axisVal(v, dz) {
    const a = Math.abs(v || 0);
    if (a < dz) return 0;
    return Math.sign(v) * Math.min(1, (a - dz) / (1 - dz));
  }

  function shortPadName(id) {
    return String(id || '游戏手柄').split('(')[0].trim().slice(0, 26) || '游戏手柄';
  }

  function rumble(duration, weak, strong) {
    const pads = getConnectedPads();
    if (!pads.length) return;
    for (const pad of pads) {
      const act = pad.vibrationActuator;
      if (act && act.playEffect) {
        try {
          act.playEffect('dual-rumble', {
            startDelay: 0, duration, weakMagnitude: weak, strongMagnitude: strong
          }).catch(() => {});
        } catch (e) { /* 不支持震动时忽略 */ }
      }
    }
  }

  function updatePadUI(assigned) {
    padState.assignedCount = assigned.length;
    const sig = assigned.map((p, i) => i + ':' + p.index + ':' + p.id).join('|');
    if (sig === padState.sig) return;
    padState.sig = sig;
    if (!assigned.length) {
      el.padStatus.className = 'pad-status';
      el.padStatus.textContent = '🎮 未检测到手柄：可直接用键盘开玩；接入手柄后按任意键即可识别，自动分配给 P1 / P2 / P3';
    } else {
      el.padStatus.className = 'pad-status connected';
      el.padStatus.innerHTML = '🎮 已连接手柄：' +
        assigned.map((p, i) =>
          `<span class="pad-tag" style="color:${D.PLAYERS[i].color};border-color:${D.PLAYERS[i].color}">` +
          `${D.PLAYERS[i].name} ← ${shortPadName(p.id)}</span>`).join('') +
        '<span>左摇杆/十字键移动 · A/X/RT 操作 · Start 暂停 · Select 速查</span>';
    }
    buildLegend();
  }

  function pollGamepads() {
    const assigned = getConnectedPads().slice(0, 3);
    updatePadUI(assigned);
    for (let i = 0; i < 3; i++) {
      const pad = assigned[i];
      if (!pad) { game.setPadInput(i, null); continue; }
      let ix = axisVal(pad.axes[0], 0.25);
      if (padBtn(pad, 14)) ix = -1;
      if (padBtn(pad, 15)) ix = 1;
      let iy = axisVal(pad.axes[1], 0.25);
      if (padBtn(pad, 12)) iy = -1;
      if (padBtn(pad, 13)) iy = 1;
      const act = padBtn(pad, 0) || padBtn(pad, 2) || padBtn(pad, 7);
      game.setPadInput(i, { ix, iy, act });

      const prev = padState.prev.get(pad.index) || { start: false, select: false };
      const start = padBtn(pad, 9);
      const select = padBtn(pad, 8);
      if (start && !prev.start) {
        if (!el.helpOverlay.classList.contains('hidden')) closeHelp();
        else if (game.state === 'playing' || game.state === 'paused') togglePause();
      }
      if (select && !prev.select && i === 0) {
        if (!el.helpOverlay.classList.contains('hidden')) closeHelp();
        else if (game.state === 'playing' || game.state === 'paused') openHelp();
      }
      padState.prev.set(pad.index, { start, select });
    }
  }

  global.addEventListener('gamepadconnected', () => updatePadUI(getConnectedPads().slice(0, 3)));
  global.addEventListener('gamepaddisconnected', () => updatePadUI(getConnectedPads().slice(0, 3)));

  /* ---------- HUD 同步 ---------- */
  function fmtTime(sec) {
    const s = Math.max(0, Math.ceil(sec));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  function syncOrders() {
    const sig = game.orders.map(o => o.uid).join(',');
    if (sig !== orderSig) {
      orderSig = sig;
      orderEls.clear();
      el.orderBar.innerHTML = '';
      for (const o of game.orders) {
        const r = o.recipe;
        const chips = r.items.map(id => {
          const it = D.ITEMS[id];
          return `<span class="chip"><b>${it.emoji}</b>${it.name}</span>`;
        }).join('');
        const card = document.createElement('div');
        card.className = 'order-card';
        card.innerHTML =
          `<div class="order-top"><span class="order-emoji">${r.emoji}</span>
            <span class="order-name">${r.name}</span><span class="order-pts">+${r.points}</span></div>
           <div class="order-items">${chips}</div>
           <div class="order-time-track"><div class="order-time-fill"></div></div>`;
        el.orderBar.appendChild(card);
        orderEls.set(o.uid, { card, fill: card.querySelector('.order-time-fill') });
      }
    }
    for (const o of game.orders) {
      const ref = orderEls.get(o.uid);
      if (!ref) continue;
      const ratio = Math.max(0, o.timeLeft / o.totalTime);
      ref.fill.style.width = (ratio * 100).toFixed(1) + '%';
      ref.card.classList.toggle('urgent', o.timeLeft <= 10);
    }
  }

  function syncHud() {
    if (game.state === 'menu') return;
    el.timerNum.textContent = fmtTime(game.timeLeft);
    el.timerFill.style.width = (clamp(game.timeLeft / game.duration, 0, 1) * 100).toFixed(1) + '%';
    el.timerBox.classList.toggle('urgent', game.timeLeft <= 15);
    el.scoreNum.textContent = game.score;
    el.comboNum.textContent = 'x' + game.combo;
    el.comboBox.classList.toggle('hot', game.combo >= 3);
    el.rushBadge.classList.toggle('hidden', !(game.rushActive && game.state === 'playing'));
    syncOrders();
  }

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }

  /* ---------- 主循环 ---------- */
  let last = performance.now();
  function loop(now) {
    const dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    pollGamepads();
    game.update(dt);
    game.render();
    syncHud();
    requestAnimationFrame(loop);
  }

  global.__kitchenGame = game;
  buildMenu();
  requestAnimationFrame(loop);
})(window);
