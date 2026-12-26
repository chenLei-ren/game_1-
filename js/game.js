/* ============================================================
 * 疯狂小厨 / Kitchen Rush —— 核心玩法与 Canvas 渲染引擎
 * ============================================================ */
(function (global) {
  'use strict';

  const D = global.KData;
  const TILE = D.TILE;
  const COLS = D.COLS;
  const ROWS = D.ROWS;
  const W = COLS * TILE;
  const H = ROWS * TILE;
  const MAX_PLATES = 4;
  const PLAYER_RADIUS = 18;
  const PLAYER_SPEED = 188;

  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function rand(a, b) { return a + Math.random() * (b - a); }
  function sortedKey(arr) { return arr.slice().sort().join('|'); }
  function itemInfo(id) { return D.ITEMS[id] || { name: id, emoji: '❓', color: '#999' }; }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function makePlate(dirty) {
    return { kind: 'plate', items: [], dirty: !!dirty };
  }

  const STATION_LABELS = {
    X: '砧板', S: '炉灶', D: '盘架', W: '水槽', R: '脏盘', M: '出餐', G: '垃圾桶', '=': '传菜台', '#': ''
  };

  class KitchenGame {
    constructor(canvas, audio, hooks) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.audio = audio;
      this.hooks = hooks || {};
      this.canvas.width = W;
      this.canvas.height = H;
      this.state = 'menu';
      this.config = null;
      this.keys = new Set();
      this.padInputs = [null, null, null];
      this.time = 0;
      this.initEmpty();
    }

    initEmpty() {
      this.tiles = [];
      this.players = [];
      this.orders = [];
      this.particles = [];
      this.popups = [];
      this.score = 0;
      this.combo = 0;
      this.bestCombo = 0;
      this.served = 0;
      this.missed = 0;
      this.timeLeft = 0;
      this.elapsed = 0;
      this.orderTimer = 0;
      this.orderSerial = 1;
      this.rushActive = false;
      this.screenShake = 0;
      this.serveFlash = 0;
      this.lastTickSecond = -1;
      this.toastMsg = '';
      this.toastType = '';
      this.toastTimer = 0;
    }

    start(config) {
      this.config = config;
      const level = D.LEVELS[config.level] || D.LEVELS[0];
      const diff = D.DIFFICULTIES[config.difficulty] || D.DIFFICULTIES.normal;
      this.level = level;
      this.diff = diff;
      this.initEmpty();
      this.state = 'playing';
      this.duration = config.duration > 0 ? config.duration : diff.duration;
      this.timeLeft = this.duration;
      this.orderTimer = 2.0;

      this.tiles = level.map.map((row, y) =>
        row.split('').map((ch, x) => ({
          x, y, ch,
          item: null,
          progress: 0,
          duration: 0,
          cooked: false,
          recipe: null,
          cookElapsed: 0,
          burntElapsed: 0,
          fire: false,
          fireProgress: 0,
          fireTime: 0,
          cleanCount: ch === 'D' ? MAX_PLATES : 0,
          dirtyCount: 0,
          glow: 0
        }))
      );
      this.racks = this.tiles.flat().filter(t => t.ch === 'R');
      this.stoves = this.tiles.flat().filter(t => t.ch === 'S');

      const count = clamp(config.players, 1, 3);
      for (let i = 0; i < count; i++) {
        const sp = level.spawns[i] || level.spawns[0];
        const def = D.PLAYERS[i];
        this.players.push({
          id: i, name: def.name, color: def.color, dark: def.dark,
          x: sp.x * TILE + TILE / 2,
          y: sp.y * TILE + TILE / 2,
          facing: { x: 0, y: 1 },
          held: null,
          actDown: false,
          actPressed: false,
          chopAnim: 0,
          walkPhase: 0,
          target: { x: sp.x, y: sp.y + 1 }
        });
      }

      // 轻松模式一次只挂一张单；其他模式开局先来两张
      this.spawnOrder();
      if (!this.diff.sequentialOrders) this.spawnOrder();
      this.audio.play('start');
      this.audio.startBgm();
      this.notify('营业开始！按对应按键拿取食材、切配、烹饪、装盘出餐', 'info');
    }

    notify(msg, type) {
      this.toastMsg = msg;
      this.toastType = type || 'info';
      this.toastTimer = 2.4;
      if (this.hooks.onToast) this.hooks.onToast(msg, type);
    }

    popup(x, y, text, color) {
      this.popups.push({ x, y, text, color: color || '#fff', life: 1.25, max: 1.25 });
    }

    burst(x, y, color, n, spread) {
      for (let i = 0; i < (n || 8); i++) {
        const a = rand(0, Math.PI * 2);
        const sp = rand(30, spread || 110);
        this.particles.push({
          x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 30,
          life: rand(0.35, 0.8), max: 0.8, size: rand(2.5, 5.5), color
        });
      }
    }

    tileAt(tx, ty) {
      if (tx < 0 || ty < 0 || tx >= COLS || ty >= ROWS) return null;
      return this.tiles[ty][tx];
    }

    isSolid(tx, ty) {
      const t = this.tileAt(tx, ty);
      return !t || t.ch !== '.';
    }

    spawnOrder() {
      if (this.orders.length >= this.diff.maxOrders) return;
      const progress = this.elapsed / this.duration;
      const maxTier = progress < 0.18 ? 1 : (progress < 0.5 ? 2 : 3);
      const pool = D.RECIPES.filter(r => r.tier <= maxTier);
      // 避免同一时刻出现完全相同的两张订单
      const activeIds = new Set(this.orders.map(o => o.recipe.id));
      const fresh = pool.filter(r => !activeIds.has(r.id));
      const list = fresh.length ? fresh : pool;
      const recipe = list[Math.floor(Math.random() * list.length)];
      const total = recipe.time * this.diff.orderTime + D.ORDER_PATIENCE_BONUS;
      this.orders.push({
        uid: this.orderSerial++,
        recipe,
        timeLeft: total,
        totalTime: total
      });
      this.audio.play('order');
    }

    canAddToPlate(plate, id) {
      if (plate.dirty || plate.items.length >= 6) return false;
      if (D.ITEMS[id] && (id.endsWith('_b'))) return false;
      const same = plate.items.filter(x => x === id).length;
      return same < 2;
    }

    recipeMatches(plate, recipe) {
      return sortedKey(plate.items) === sortedKey(recipe.items);
    }

    findRecipeForPlate(plate) {
      for (const o of this.orders) {
        if (this.recipeMatches(plate, o.recipe)) return o;
      }
      return null;
    }

    setInput(code, down) {
      if (down) this.keys.add(code);
      else this.keys.delete(code);
    }

    // 手柄输入：{ix, iy, act}，与键盘输入并行合并
    setPadInput(id, input) {
      this.padInputs[id] = input;
    }

    update(dt) {
      this.time += dt;
      if (this.state !== 'playing') return;

      this.elapsed += dt;
      this.timeLeft = Math.max(0, this.duration - this.elapsed);
      if (this.toastTimer > 0) this.toastTimer -= dt;
      if (this.serveFlash > 0) this.serveFlash -= dt;
      if (this.screenShake > 0) this.screenShake -= dt;

      // 高峰时段（轻松模式按单推进，不触发加速）
      if (!this.rushActive && !this.diff.sequentialOrders && this.elapsed >= this.duration * 0.5) {
        this.rushActive = true;
        this.audio.play('rush');
        this.notify('🔥 用餐高峰！订单来得更快了，加油！', 'warn');
      }

      // 最后 10 秒滴答
      const sec = Math.ceil(this.timeLeft);
      if (sec <= 10 && sec > 0 && sec !== this.lastTickSecond) {
        this.lastTickSecond = sec;
        this.audio.play('tick');
      }

      this.updatePlayers(dt);
      this.updateStations(dt);
      this.updateOrders(dt);
      this.updateEffects(dt);

      if (this.timeLeft <= 0) this.finish();
    }

    updatePlayers(dt) {
      for (const p of this.players) {
        const def = D.PLAYERS[p.id].keys;
        const pad = this.padInputs[p.id] || { ix: 0, iy: 0, act: false };
        let ix = pad.ix || 0, iy = pad.iy || 0;
        if (this.keys.has(def.left)) ix = -1;
        if (this.keys.has(def.right)) ix = 1;
        if (this.keys.has(def.up)) iy = -1;
        if (this.keys.has(def.down)) iy = 1;
        const mag = Math.hypot(ix, iy);
        if (mag > 1) { ix /= mag; iy /= mag; }
        if (mag > 0.01) {
          p.facing.x = Math.sign(ix) * (Math.abs(ix) >= Math.abs(iy) ? 1 : 0);
          p.facing.y = Math.sign(iy) * (Math.abs(iy) > Math.abs(ix) ? 1 : 0);
          if (!p.facing.x && !p.facing.y) p.facing.x = Math.sign(ix);
          p.walkPhase += dt * Math.min(12, 6 + mag * 6);
        }

        // 分轴碰撞，便于沿墙滑动
        const nx = p.x + ix * PLAYER_SPEED * dt;
        if (!this.collides(nx, p.y)) p.x = nx;
        const ny = p.y + iy * PLAYER_SPEED * dt;
        if (!this.collides(p.x, ny)) p.y = ny;

        // 目标格
        const cx = Math.floor(p.x / TILE);
        const cy = Math.floor(p.y / TILE);
        p.target = { x: cx + p.facing.x, y: cy + p.facing.y };

        const actCodes = def.act;
        const down = actCodes.some(c => this.keys.has(c)) || !!pad.act;
        p.actPressed = down && !p.actDown;
        p.actDown = down;

        if (p.actPressed) this.interact(p);
        if (down) this.holdInteract(p, dt);
      }
    }

    collides(px, py) {
      const r = PLAYER_RADIUS;
      const pts = [
        [px - r, py - r], [px + r, py - r],
        [px - r, py + r], [px + r, py + r]
      ];
      for (const [x, y] of pts) {
        if (this.isSolid(Math.floor(x / TILE), Math.floor(y / TILE))) return true;
      }
      return false;
    }

    interact(p) {
      const t = this.tileAt(p.target.x, p.target.y);
      if (!t) return;
      const ch = t.ch;
      const hand = p.held;
      const cx = t.x * TILE + TILE / 2;
      const cy = t.y * TILE + TILE / 2;

      // 出餐口
      if (ch === 'M') {
        if (hand && hand.kind === 'plate') this.tryServe(p, t);
        else { this.audio.play('deny'); this.popup(cx, cy - 10, '端菜来出餐！', '#fbbf24'); }
        return;
      }

      // 垃圾桶
      if (ch === 'G') {
        if (hand) {
          if (hand.kind === 'plate') {
            hand.dirty = false;
            hand.items = [];
            const dd = this.findTile('D');
            if (dd && dd.cleanCount < MAX_PLATES) dd.cleanCount++;
          }
          p.held = null;
          this.audio.play('trash');
          this.burst(cx, cy, '#94a3b8', 8, 70);
          this.popup(cx, cy - 12, '已丢弃', '#cbd5e1');
        }
        return;
      }

      // 原料箱
      if (D.CRATE_ITEMS[ch]) {
        if (!hand) {
          p.held = { kind: 'food', id: D.CRATE_ITEMS[ch] };
          this.audio.play('pick');
        } else this.audio.play('deny');
        return;
      }

      // 干净盘架
      if (ch === 'D') {
        if (!hand) {
          if (t.cleanCount > 0) {
            t.cleanCount--;
            p.held = makePlate(false);
            this.audio.play('plate');
          } else {
            this.audio.play('deny');
            this.popup(cx, cy - 14, '没盘子了！去洗盘子', '#f87171');
          }
        } else if (hand.kind === 'plate') {
          if (hand.dirty) {
            const rack = this.racks[0];
            if (rack && rack.dirtyCount < MAX_PLATES) rack.dirtyCount++;
            hand.dirty = false; hand.items = [];
            if (t.cleanCount > 0) { t.cleanCount--; p.held = makePlate(false); }
            else p.held = null;
            this.audio.play('plate');
          } else if (hand.items.length === 0 && t.cleanCount < MAX_PLATES) {
            t.cleanCount++;
            p.held = null;
            this.audio.play('place');
          } else this.audio.play('deny');
        }
        return;
      }

      // 脏盘回收架
      if (ch === 'R') {
        if (!hand && t.dirtyCount > 0) {
          t.dirtyCount--;
          p.held = makePlate(true);
          this.audio.play('pick');
        } else if (hand && hand.kind === 'plate' && hand.dirty && t.dirtyCount < MAX_PLATES) {
          t.dirtyCount++;
          p.held = null;
          this.audio.play('place');
        }
        return;
      }

      // 水槽
      if (ch === 'W') {
        if (!hand) {
          if (t.item) {
            p.held = t.item; t.item = null; t.progress = 0;
            this.audio.play('pick');
          }
        } else if (hand.kind === 'plate' && hand.dirty && !t.item) {
          t.item = hand; t.progress = 0; t.duration = 1.5;
          p.held = null;
          this.audio.play('place');
        } else this.audio.play('deny');
        return;
      }

      // 炉灶
      if (ch === 'S') {
        if (t.fire) return; // 按住灭火
        if (!hand) {
          if (t.item) {
            p.held = t.item;
            t.item = null; t.progress = 0; t.cookElapsed = 0;
            t.cooked = false; t.burntElapsed = 0; t.recipe = null;
            this.audio.play('pick');
          }
        } else if (hand.kind === 'food' && !t.item) {
          if (D.COOK[hand.id]) {
            t.item = hand;
            t.progress = 0; t.cookElapsed = 0;
            t.cooked = false; t.burntElapsed = 0;
            t.recipe = D.COOK[hand.id];
            t.duration = D.COOK[hand.id].time;
            p.held = null;
            this.audio.play('place');
          } else {
            this.audio.play('deny');
            this.popup(cx, cy - 16, D.CHOP[hand.id] ? '先去砧板切配！' : '不用下锅', '#fbbf24');
          }
        } else this.audio.play('deny');
        return;
      }

      // 台面与砧板
      if (ch === 'X' || ch === '#' || ch === '=') {
        // 砧板单按也能切一刀
        if (ch === 'X' && this.isChoppable(t.item) && t.progress < D.CHOP[t.item.id].time) {
          this.doChop(p, t, 0.28);
          return;
        }
        // 盘与食材组合（双向）
        if (hand && t.item) {
          if (hand.kind === 'plate' && !hand.dirty && t.item.kind === 'food' && this.canAddToPlate(hand, t.item.id)) {
            hand.items.push(t.item.id);
            t.item = null; t.progress = 0;
            this.audio.play('add');
            this.burst(cx, cy, '#fde68a', 4, 45);
            return;
          }
          if (t.item.kind === 'plate' && !t.item.dirty && hand.kind === 'food' && this.canAddToPlate(t.item, hand.id)) {
            t.item.items.push(hand.id);
            p.held = null;
            this.audio.play('add');
            this.burst(cx, cy, '#fde68a', 4, 45);
            return;
          }
        }
        if (!hand) {
          if (t.item) {
            p.held = t.item;
            t.item = null; t.progress = 0;
            this.audio.play('pick');
          }
        } else if (!t.item) {
          t.item = hand;
          p.held = null; t.progress = 0;
          this.audio.play('place');
        } else this.audio.play('deny');
      }
    }

    holdInteract(p, dt) {
      const t = this.tileAt(p.target.x, p.target.y);
      if (!t) return;
      const cx = t.x * TILE + TILE / 2;
      const cy = t.y * TILE + TILE / 2;

      // 切菜
      if (t.ch === 'X' && this.isChoppable(t.item)) {
        p.chopAnim = 0.18;
        this.doChop(p, t, dt);
      }
      // 炉灶灭火
      if (t.ch === 'S' && t.fire) {
        t.fireProgress += dt;
        if (Math.random() < dt * 12) this.burst(cx, cy - 10, '#93c5fd', 1, 55);
        if (t.fireProgress >= 1.3) {
          t.fire = false; t.fireProgress = 0; t.fireTime = 0;
          if (t.item) {
            t.item = null; t.cookElapsed = 0; t.burntElapsed = 0; t.cooked = false; t.recipe = null;
          }
          this.audio.play('extinguish');
          this.popup(cx, cy - 16, '灭火成功！', '#93c5fd');
          this.burst(cx, cy, '#bfdbfe', 14, 100);
        }
      }
      // 水槽按住加速清洗
      if (t.ch === 'W' && t.item && t.item.kind === 'plate' && t.item.dirty && !p.held) {
        t.progress += dt * 0.9;
        if (Math.random() < dt * 10) this.burst(cx, cy, '#7dd3fc', 1, 45);
      }
    }

    isChoppable(item) {
      return !!(item && item.kind === 'food' && D.CHOP[item.id] && item.id !== D.CHOP[item.id].to);
    }

    doChop(p, tile, amount) {
      const item = tile.item;
      const cfg = D.CHOP[item.id];
      if (!cfg) return;
      p.chopAnim = 0.16;
      tile.progress += amount;
      const cx = tile.x * TILE + TILE / 2;
      const cy = tile.y * TILE + TILE / 2;
      this.audio.play('chop');
      if (Math.random() < 0.55) this.burst(cx, cy - 6, itemInfo(item.id).color, 2, 60);
      if (tile.progress >= cfg.time) {
        item.id = cfg.to;
        tile.progress = 0;
        this.audio.play('chopDone');
        this.burst(cx, cy, '#fde047', 7, 80);
        this.popup(cx, cy - 22, '切好了 ' + itemInfo(item.id).name, '#fef08a');
      }
    }

    tryServe(p, tile) {
      const plate = p.held;
      const order = this.findRecipeForPlate(plate);
      const cx = tile.x * TILE + TILE / 2;
      const cy = tile.y * TILE + TILE / 2;
      if (!order) {
        this.audio.play('deny');
        this.popup(cx, cy - 20, '没有对应订单！', '#f87171');
        this.notify('菜品与当前订单不匹配，请核对食材组合', 'warn');
        return;
      }
      const tip = Math.round(40 * (order.timeLeft / order.totalTime));
      this.combo++;
      this.bestCombo = Math.max(this.bestCombo, this.combo);
      const mult = 1 + Math.min(this.combo - 1, 5) * 0.15;
      const gain = Math.round((order.recipe.points + tip) * mult);
      this.score += gain;
      this.served++;
      this.orders = this.orders.filter(o => o.uid !== order.uid);
      if (this.diff.sequentialOrders) this.spawnOrder();
      p.held = null;
      if (this.racks[0]) this.racks[0].dirtyCount = Math.min(MAX_PLATES, this.racks[0].dirtyCount + 1);
      tile.glow = 0.6;
      this.serveFlash = 0.35;
      this.audio.play('serve');
      this.burst(cx, cy, '#fbbf24', 18, 150);
      this.burst(cx, cy, '#f472b6', 10, 130);
      this.popup(cx, cy - 24, '+' + gain + (this.combo > 1 ? '  x' + mult.toFixed(2) : ''), '#fde047');
      this.notify(`${order.recipe.name} 出餐成功！+${gain} 分${this.combo >= 3 ? '（连击 ' + this.combo + '）' : ''}`, 'good');
    }

    updateStations(dt) {
      for (const t of this.tiles.flat()) {
        if (t.glow > 0) t.glow = Math.max(0, t.glow - dt);

        // 炉灶烹饪
        if (t.ch === 'S' && t.item && t.item.kind === 'food') {
          const id = t.item.id;
          const cfg = t.recipe || D.COOK[id];
          const cx = t.x * TILE + TILE / 2;
          const cy = t.y * TILE + TILE / 2;
          if (cfg && !t.fire) t.cookElapsed += dt;
          if (cfg && !t.cooked && id !== cfg.to && !id.endsWith('_b') && t.cookElapsed >= cfg.time) {
            t.cooked = true;
            t.item.id = cfg.to;
            this.audio.play('cookDone');
            this.popup(cx, cy - 22, '熟了！快出锅', '#86efac');
            this.burst(cx, cy - 8, '#fde68a', 6, 55);
          }
          if (cfg && t.cooked && t.cookElapsed >= cfg.burn) {
            t.item.id = cfg.to.replace('_k', '_b');
            t.cooked = false;
            t.burntElapsed = 0;
            this.score = Math.max(0, this.score - 10);
            this.combo = 0;
            this.audio.play('burn');
            this.popup(cx, cy - 22, '糊了！-10', '#f87171');
            this.notify('⚠️ 有菜烤糊了！及时把熟食下锅出菜', 'warn');
          }
          if (id.endsWith('_b') && !t.fire) {
            t.burntElapsed += dt;
            const threshold = 4.5 / this.diff.fireRate;
            if (t.burntElapsed >= threshold) {
              t.fire = true;
              t.fireProgress = 0;
              t.fireTime = 0;
              this.score = Math.max(0, this.score - 10);
              this.combo = 0;
              this.audio.play('fire');
              this.popup(cx, cy - 26, '🔥 着火了！按住操作灭火', '#fb923c');
              this.notify('🔥 炉灶起火！站到炉灶旁按住操作键灭火', 'warn');
            }
          }
          if (t.fire) {
            t.fireTime += dt;
            if (Math.random() < dt * 18) this.burst(cx, cy - 18, Math.random() < 0.5 ? '#fb923c' : '#fde047', 1, 65);
          } else if (t.cooked || cfg) {
            if (Math.random() < dt * 5) this.burst(cx + rand(-10, 10), cy - 14, '#e2e8f0', 1, 25);
          }
        }

        // 水槽自动清洗
        if (t.ch === 'W' && t.item && t.item.kind === 'plate' && t.item.dirty) {
          t.progress += dt;
          if (t.progress >= t.duration) {
            t.item.dirty = false;
            t.progress = 0;
            this.audio.play('washDone');
            this.popup(t.x * TILE + TILE / 2, t.y * TILE + TILE / 2 - 20, '洗净啦！', '#93c5fd');
            this.burst(t.x * TILE + TILE / 2, t.y * TILE + TILE / 2, '#bae6fd', 8, 65);
          }
        }
      }
    }

    updateOrders(dt) {
      if (this.diff.sequentialOrders) {
        // 轻松模式：不自动定时出单，始终维持最多一张待完成订单
        for (let i = this.orders.length - 1; i >= 0; i--) {
          const o = this.orders[i];
          o.timeLeft -= dt;
          if (o.timeLeft <= 0) {
            this.orders.splice(i, 1);
            this.missed++;
            this.combo = 0;
            this.score = Math.max(0, this.score - 15);
            this.audio.play('orderFail');
            this.notify(`订单「${o.recipe.name}」超时！-15 分，连击中断`, 'warn');
            this.spawnOrder();
          }
        }
        return;
      }
      this.orderTimer -= dt;
      if (this.orderTimer <= 0) {
        this.spawnOrder();
        const progress = this.elapsed / this.duration;
        const gap = this.diff.orderGap * (1 - 0.28 * progress) * (this.rushActive ? 0.72 : 1);
        this.orderTimer = gap * rand(0.85, 1.15);
      }
      for (let i = this.orders.length - 1; i >= 0; i--) {
        const o = this.orders[i];
        o.timeLeft -= dt;
        if (o.timeLeft <= 0) {
          this.orders.splice(i, 1);
          this.missed++;
          this.combo = 0;
          this.score = Math.max(0, this.score - 15);
          this.audio.play('orderFail');
          this.notify(`订单「${o.recipe.name}」超时！-15 分，连击中断`, 'warn');
        }
      }
    }

    updateEffects(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vy += 180 * dt;
        if (p.life <= 0) this.particles.splice(i, 1);
      }
      for (let i = this.popups.length - 1; i >= 0; i--) {
        const p = this.popups[i];
        p.life -= dt;
        p.y -= 32 * dt;
        if (p.life <= 0) this.popups.splice(i, 1);
      }
    }

    pause() {
      if (this.state === 'playing') {
        this.state = 'paused';
        this.audio.stopBgm();
      } else if (this.state === 'paused') {
        this.state = 'playing';
        this.audio.startBgm();
      }
    }

    finish() {
      if (this.state === 'ended') return;
      this.state = 'ended';
      this.audio.stopBgm();
      this.audio.play('end');
      const scale = this.duration / this.diff.duration;
      const th = this.diff.star.map(v => Math.round(v * scale));
      const stars = this.score >= th[2] ? 3 : (this.score >= th[1] ? 2 : (this.score >= th[0] ? 1 : 0));
      if (this.hooks.onEnd) {
        this.hooks.onEnd({
          score: this.score, stars, served: this.served, missed: this.missed,
          bestCombo: this.bestCombo, level: this.level.name, difficulty: this.diff.name,
          players: this.players.length
        });
      }
    }

    /* ---------------- 渲染 ---------------- */

    render() {
      const ctx = this.ctx;
      ctx.save();
      if (this.screenShake > 0) {
        ctx.translate(rand(-3, 3), rand(-3, 3));
      }
      this.drawFloor(ctx);
      if (!this.tiles.length) { ctx.restore(); return; }
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          this.drawTile(ctx, this.tiles[y][x]);
        }
      }
      // 玩家按 y 排序，形成遮挡层次
      const sorted = this.players.slice().sort((a, b) => a.y - b.y);
      for (const p of sorted) this.drawPlayer(ctx, p);
      this.drawEffects(ctx);
      ctx.restore();
    }

    drawFloor(ctx) {
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          ctx.fillStyle = (x + y) % 2 ? '#f6e7cb' : '#fbf0db';
          ctx.fillRect(x * TILE, y * TILE, TILE, TILE);
          ctx.strokeStyle = 'rgba(160,125,80,0.12)';
          ctx.lineWidth = 1;
          ctx.strokeRect(x * TILE + 0.5, y * TILE + 0.5, TILE - 1, TILE - 1);
          // 地板小斑点
          if ((x * 7 + y * 13) % 5 === 0) {
            ctx.fillStyle = 'rgba(180,145,100,0.08)';
            ctx.fillRect(x * TILE + 14, y * TILE + 22, 6, 3);
          }
        }
      }
    }

    drawCounterBase(ctx, t, top, front, edge) {
      const x = t.x * TILE, y = t.y * TILE;
      // 阴影
      ctx.fillStyle = 'rgba(80,50,25,0.12)';
      roundRect(ctx, x + 3, y + 6, TILE - 2, TILE - 2, 8); ctx.fill();
      // 正面
      ctx.fillStyle = front;
      roundRect(ctx, x + 1, y + 8, TILE - 3, TILE - 9, 7); ctx.fill();
      // 台面
      ctx.fillStyle = top;
      roundRect(ctx, x + 1, y + 1, TILE - 3, TILE - 14, 7); ctx.fill();
      ctx.strokeStyle = edge;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      // 高光
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(x + 6, y + 4, TILE - 14, 2);
    }

    drawTile(ctx, t) {
      const ch = t.ch;
      const x = t.x * TILE, y = t.y * TILE;
      const cx = x + TILE / 2, cy = y + TILE / 2;

      if (ch === '.') return;

      if (ch === '#') {
        this.drawCounterBase(ctx, t, '#f2dfc0', '#c9a87c', '#a4855d');
        if (t.item) this.drawItem(ctx, t.item, cx, cy - 2, 1);
        return;
      }
      if (ch === '=') {
        this.drawCounterBase(ctx, t, '#e8d5b0', '#b79369', '#96744c');
        ctx.fillStyle = 'rgba(120,85,45,0.45)';
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('⇄', cx, cy - 4);
        if (t.item) this.drawItem(ctx, t.item, cx, cy - 4, 0.92);
        return;
      }

      // 原料箱
      if (D.CRATE_ITEMS[ch]) {
        const id = D.CRATE_ITEMS[ch];
        const info = itemInfo(id);
        this.drawCounterBase(ctx, t, '#e5c79b', '#b38a5b', '#8d6a42');
        ctx.fillStyle = '#a4713f';
        roundRect(ctx, x + 7, y + 5, TILE - 15, TILE - 20, 5); ctx.fill();
        ctx.strokeStyle = '#7d5229'; ctx.lineWidth = 2; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.18)';
        ctx.fillRect(x + 10, y + 8, TILE - 21, 3);
        ctx.fillStyle = '#fff8eb';
        ctx.beginPath(); ctx.arc(cx, y + 24, 15, 0, Math.PI * 2); ctx.fill();
        ctx.font = '24px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(info.emoji, cx, y + 24);
        ctx.fillStyle = '#fff7e8';
        ctx.font = 'bold 10px "Microsoft YaHei",sans-serif';
        ctx.fillText(info.name, cx, y + 44);
        return;
      }

      // 砧板
      if (ch === 'X') {
        this.drawCounterBase(ctx, t, '#f0dcb8', '#c4a075', '#9c7b52');
        ctx.fillStyle = '#d9a56b';
        roundRect(ctx, x + 7, y + 5, TILE - 15, TILE - 19, 5); ctx.fill();
        ctx.strokeStyle = '#9e6b38'; ctx.lineWidth = 1.5; ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        for (let i = 0; i < 3; i++) ctx.fillRect(x + 12, y + 11 + i * 8, TILE - 25, 2);
        // 小刀
        ctx.save();
        ctx.translate(x + TILE - 15, y + 18);
        ctx.rotate(-0.5);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(-2, -9, 5, 16);
        ctx.fillStyle = '#7c4a24';
        ctx.fillRect(-1, 7, 3, 8);
        ctx.restore();
        if (t.item) this.drawItem(ctx, t.item, cx - 3, cy - 3, 0.95);
        if (this.isChoppable(t.item)) {
          const cfg = D.CHOP[t.item.id];
          this.drawBar(ctx, x + 9, y + 45, TILE - 19, 6, t.progress / cfg.time, '#f59e0b');
        }
        return;
      }

      // 炉灶
      if (ch === 'S') {
        this.drawCounterBase(ctx, t, '#5b6472', '#3b4250', '#2b313c');
        ctx.fillStyle = '#2f3540';
        roundRect(ctx, x + 8, y + 6, TILE - 17, TILE - 21, 8); ctx.fill();
        ctx.strokeStyle = '#1f242d'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.arc(cx, cy - 4, 16, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = t.fire ? '#f97316' : (t.cooked ? '#4ade80' : '#6b7280');
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(cx, cy - 4, 11, 0, Math.PI * 2); ctx.stroke();
        // 旋钮
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath(); ctx.arc(x + 15, y + 45, 3, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(x + 24, y + 45, 3, 0, Math.PI * 2); ctx.fill();
        if (t.item) this.drawItem(ctx, t.item, cx, cy - 6, 0.98);
        if (t.fire) {
          this.drawFire(ctx, cx, cy - 6);
          this.drawBar(ctx, x + 8, y + 47, TILE - 17, 6, t.fireProgress / 1.3, '#38bdf8');
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 10px "Microsoft YaHei",sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText('按住灭火', cx, y + 44);
        } else if (t.item && t.item.kind === 'food') {
          const cfg = t.recipe || D.COOK[t.item.id];
          if (cfg) {
            const ratio = clamp(t.cookElapsed / cfg.burn, 0, 1);
            const color = t.cookElapsed >= cfg.time ? '#f97316' : '#4ade80';
            this.drawBar(ctx, x + 9, y + 47, TILE - 19, 6, ratio, color);
          } else if (t.item.id.endsWith('_b')) {
            this.drawBar(ctx, x + 9, y + 47, TILE - 19, 6, clamp(t.burntElapsed / (4.5 / this.diff.fireRate), 0, 1), '#ef4444');
          }
        }
        return;
      }

      // 干净盘架
      if (ch === 'D') {
        this.drawCounterBase(ctx, t, '#e9f0f7', '#9db4c9', '#7b94ac');
        for (let i = 0; i < Math.min(3, t.cleanCount); i++) {
          const oy = y + 24 - i * 5;
          ctx.fillStyle = '#ffffff';
          ctx.strokeStyle = '#94a3b8'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.ellipse(cx, oy, 17, 7, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        ctx.fillStyle = '#334155';
        ctx.font = 'bold 11px "Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('净盘 x' + t.cleanCount, cx, y + 44);
        return;
      }

      // 水槽
      if (ch === 'W') {
        this.drawCounterBase(ctx, t, '#cbd5e1', '#8fa3b8', '#71849a');
        ctx.fillStyle = '#64748b';
        roundRect(ctx, x + 8, y + 6, TILE - 17, TILE - 21, 6); ctx.fill();
        ctx.fillStyle = t.item && t.item.dirty ? '#94a3b8' : '#60a5fa';
        roundRect(ctx, x + 11, y + 9, TILE - 23, TILE - 27, 4); ctx.fill();
        ctx.strokeStyle = 'rgba(255,255,255,0.6)'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.arc(cx - 5, cy - 6, 6, 0.2, 2.4); ctx.stroke();
        if (t.item) this.drawItem(ctx, t.item, cx, cy - 5, 0.9);
        if (t.item && t.item.dirty) {
          this.drawBar(ctx, x + 9, y + 46, TILE - 19, 6, t.progress / t.duration, '#38bdf8');
        }
        return;
      }

      // 脏盘架
      if (ch === 'R') {
        this.drawCounterBase(ctx, t, '#d9cbb5', '#a8957c', '#8b775e');
        for (let i = 0; i < Math.min(3, t.dirtyCount); i++) {
          ctx.fillStyle = '#e7dfd0';
          ctx.strokeStyle = '#8d7b63'; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.ellipse(cx, y + 24 - i * 5, 16, 6, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.fillStyle = '#8c6239';
          ctx.beginPath(); ctx.arc(cx + 4, y + 23 - i * 5, 2.5, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(cx - 5, y + 25 - i * 5, 2, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = '#574634';
        ctx.font = 'bold 10px "Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('脏盘 x' + t.dirtyCount, cx, y + 44);
        return;
      }

      // 出餐口
      if (ch === 'M') {
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 4);
        this.drawCounterBase(ctx, t, '#fcd34d', '#d97706', '#b45309');
        ctx.fillStyle = '#7c2d12';
        roundRect(ctx, x + 7, y + 4, TILE - 15, TILE - 20, 5); ctx.fill();
        // 条纹遮阳篷
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = i % 2 ? '#ef4444' : '#fff7ed';
          ctx.fillRect(x + 7 + i * 9.6, y + 3, 9.6, 8);
        }
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath(); ctx.arc(cx, y + 26, 11, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#d97706';
        ctx.font = '17px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('🔔', cx, y + 26);
        ctx.fillStyle = '#fffbeb';
        ctx.font = 'bold 10px "Microsoft YaHei",sans-serif';
        ctx.fillText('出餐', cx, y + 43);
        ctx.strokeStyle = `rgba(254,240,138,${0.25 + pulse * 0.55 + t.glow})`;
        ctx.lineWidth = 2.5;
        roundRect(ctx, x + 3, y + 2, TILE - 7, TILE - 6, 7); ctx.stroke();
        return;
      }

      // 垃圾桶
      if (ch === 'G') {
        this.drawCounterBase(ctx, t, '#cbd5e1', '#64748b', '#475569');
        ctx.fillStyle = '#475569';
        roundRect(ctx, x + 13, y + 10, TILE - 27, TILE - 26, 4); ctx.fill();
        ctx.fillStyle = '#94a3b8';
        roundRect(ctx, x + 10, y + 6, TILE - 21, 7, 3); ctx.fill();
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath(); ctx.arc(cx, y + 27, 10, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#475569';
        ctx.font = '15px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('🗑', cx, y + 27);
        return;
      }
    }

    drawBar(ctx, x, y, w, h, ratio, color) {
      ctx.fillStyle = 'rgba(15,23,42,0.55)';
      roundRect(ctx, x, y, w, h, h / 2); ctx.fill();
      if (ratio > 0) {
        ctx.fillStyle = color;
        roundRect(ctx, x + 1, y + 1, Math.max(2, (w - 2) * clamp(ratio, 0, 1)), h - 2, (h - 2) / 2);
        ctx.fill();
      }
    }

    drawFire(ctx, cx, cy) {
      const f = Math.sin(this.time * 18) * 3;
      ctx.save();
      for (let i = 0; i < 3; i++) {
        const ox = (i - 1) * 10;
        const hh = 22 + Math.sin(this.time * 14 + i * 2) * 5;
        ctx.fillStyle = i === 1 ? '#fbbf24' : '#f97316';
        ctx.beginPath();
        ctx.moveTo(cx + ox - 8, cy + 8);
        ctx.quadraticCurveTo(cx + ox - 7, cy - hh * 0.5, cx + ox + f * 0.4, cy - hh);
        ctx.quadraticCurveTo(cx + ox + 8, cy - hh * 0.4, cx + ox + 8, cy + 8);
        ctx.closePath(); ctx.fill();
      }
      ctx.fillStyle = '#fef08a';
      ctx.beginPath();
      ctx.ellipse(cx, cy - 3, 5, 10, 0, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    drawItem(ctx, item, cx, cy, scale) {
      scale = scale || 1;
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(scale, scale);
      if (item.kind === 'plate') {
        // 盘子
        ctx.fillStyle = item.dirty ? '#d6cbb8' : '#ffffff';
        ctx.strokeStyle = item.dirty ? '#8d7a61' : '#94a3b8';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.ellipse(0, 4, 22, 14, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.strokeStyle = item.dirty ? '#a99980' : '#e2e8f0';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(0, 4, 16, 9, 0, 0, Math.PI * 2); ctx.stroke();
        if (item.dirty) {
          ctx.fillStyle = '#9a6b3f';
          ctx.beginPath(); ctx.arc(-6, 3, 2.4, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(5, 6, 3, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(8, 0, 1.8, 0, Math.PI * 2); ctx.fill();
          ctx.font = '13px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillText('🫧', 0, -10);
        } else if (item.items.length) {
          const n = item.items.length;
          for (let i = 0; i < n; i++) {
            const ang = (i - (n - 1) / 2) * 0.42;
            const ox = Math.sin(ang) * 14;
            const oy = -4 - Math.cos(ang) * 2 - i * 2.2;
            ctx.font = n > 3 ? '16px "Segoe UI Emoji","Apple Color Emoji",sans-serif'
                             : '19px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
            ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
            ctx.fillText(itemInfo(item.items[i]).emoji, ox, oy);
          }
        }
      } else {
        const info = itemInfo(item.id);
        ctx.font = '28px "Segoe UI Emoji","Apple Color Emoji",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(info.emoji, 0, 0);
        if (info.tag) {
          ctx.fillStyle = info.tag === '糊' ? '#7f1d1d' : (info.tag === '熟' ? '#166534' : '#78350f');
          roundRect(ctx, 10, -17, 16, 13, 4); ctx.fill();
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 9px "Microsoft YaHei",sans-serif';
          ctx.fillText(info.tag, 18, -10);
        }
      }
      ctx.restore();
    }

    drawPlayer(ctx, p) {
      const x = p.x, y = p.y;
      const bob = Math.sin(p.walkPhase) * 2;

      // 目标格高亮
      const tx = p.target.x, ty = p.target.y;
      if (this.tileAt(tx, ty)) {
        ctx.save();
        ctx.strokeStyle = p.color;
        ctx.lineWidth = 2.5;
        ctx.setLineDash([5, 4]);
        roundRect(ctx, tx * TILE + 3, ty * TILE + 3, TILE - 6, TILE - 6, 8);
        ctx.stroke();
        ctx.restore();
      }

      // 阴影
      ctx.fillStyle = 'rgba(60,40,20,0.22)';
      ctx.beginPath(); ctx.ellipse(x, y + 17, 17, 7, 0, 0, Math.PI * 2); ctx.fill();

      // 身体
      ctx.fillStyle = p.dark;
      ctx.beginPath(); ctx.ellipse(x, y + 5 + bob * 0.5, 16, 16, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = p.color;
      roundRect(ctx, x - 13, y - 3 + bob * 0.5, 26, 22, 8); ctx.fill();
      // 围裙白条
      ctx.fillStyle = 'rgba(255,255,255,0.9)';
      roundRect(ctx, x - 8, y + 2 + bob * 0.5, 16, 14, 4); ctx.fill();
      ctx.fillStyle = p.color;
      ctx.fillRect(x - 2, y + 2 + bob * 0.5, 4, 14);

      // 手（朝向）
      const hx = x + p.facing.x * 14, hy = y + 2 + p.facing.y * 9 + bob * 0.5;
      ctx.fillStyle = '#ffd7ad';
      ctx.beginPath(); ctx.arc(hx, hy, 5, 0, Math.PI * 2); ctx.fill();

      // 头
      ctx.fillStyle = '#ffd7ad';
      ctx.beginPath(); ctx.arc(x, y - 12 + bob, 12, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = 'rgba(120,70,40,0.3)'; ctx.lineWidth = 1; ctx.stroke();
      // 眼睛
      const ex = p.facing.x * 3, ey = p.facing.y * 2;
      ctx.fillStyle = '#3b2416';
      ctx.beginPath(); ctx.arc(x - 4 + ex, y - 12 + bob + ey, 1.7, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + 4 + ex, y - 12 + bob + ey, 1.7, 0, Math.PI * 2); ctx.fill();
      // 腮红
      ctx.fillStyle = 'rgba(244,114,182,0.45)';
      ctx.beginPath(); ctx.arc(x - 7, y - 9 + bob, 2, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + 7, y - 9 + bob, 2, 0, Math.PI * 2); ctx.fill();

      // 厨师帽
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#d1d5db'; ctx.lineWidth = 1.2;
      roundRect(ctx, x - 10, y - 27 + bob, 20, 8, 3); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(x - 6, y - 29 + bob, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(x + 6, y - 29 + bob, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y - 32 + bob, 8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      // 帽子色带
      ctx.fillStyle = p.color;
      ctx.fillRect(x - 10, y - 22 + bob, 20, 2.5);

      // 切菜动画的刀光
      if (p.chopAnim > 0) {
        p.chopAnim -= 0.016;
        ctx.strokeStyle = 'rgba(255,255,255,0.9)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(hx + 8, hy - 14);
        ctx.lineTo(hx + 14, hy + 4);
        ctx.stroke();
      }

      // 手持物品
      if (p.held) {
        const lift = -44 + Math.sin(this.time * 5 + p.id) * 2;
        ctx.fillStyle = 'rgba(255,255,255,0.85)';
        ctx.beginPath(); ctx.ellipse(x, y + lift + 14, 12, 4, 0, 0, Math.PI * 2); ctx.fill();
        this.drawItem(ctx, p.held, x, y + lift, 0.92);
      }

      // 名牌
      ctx.fillStyle = p.color;
      roundRect(ctx, x - 12, y + 20, 24, 13, 6); ctx.fill();
      ctx.fillStyle = '#fff';
      ctx.font = 'bold 9px sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(p.name, x, y + 26.5);
    }

    drawEffects(ctx) {
      for (const p of this.particles) {
        ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      for (const p of this.popups) {
        ctx.save();
        ctx.globalAlpha = clamp(p.life / p.max, 0, 1);
        ctx.font = 'bold 14px "Microsoft YaHei",sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.lineWidth = 3.5;
        ctx.strokeStyle = 'rgba(30,20,10,0.85)';
        ctx.strokeText(p.text, p.x, p.y);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, p.x, p.y);
        ctx.restore();
      }
      if (this.serveFlash > 0) {
        ctx.fillStyle = `rgba(253,224,71,${this.serveFlash * 0.22})`;
        ctx.fillRect(0, 0, W, H);
      }
    }

    findTile(ch) {
      for (const row of this.tiles) for (const t of row) if (t.ch === ch) return t;
      return null;
    }
  }

  global.KitchenGame = KitchenGame;
})(window);
