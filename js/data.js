/* ============================================================
 * 疯狂小厨 / Kitchen Rush —— 静态数据：食材、菜谱、关卡、难度
 * ============================================================ */
(function (global) {
  'use strict';

  const TILE = 64;
  const COLS = 15;
  const ROWS = 10;

  // 食材（含加工后的状态）
  const ITEMS = {
    tomato:    { name: '番茄',     emoji: '🍅', color: '#e5484d' },
    tomato_c:  { name: '番茄片',   emoji: '🍅', color: '#e5484d', tag: '切' },
    lettuce:   { name: '生菜',     emoji: '🥬', color: '#46a758' },
    lettuce_c: { name: '生菜叶',   emoji: '🥬', color: '#46a758', tag: '切' },
    onion:     { name: '洋葱',     emoji: '🧅', color: '#c58bd6' },
    onion_c:   { name: '洋葱丁',   emoji: '🧅', color: '#c58bd6', tag: '切' },
    beef:      { name: '生牛肉',   emoji: '🥩', color: '#d9534f' },
    beef_c:    { name: '牛肉饼',   emoji: '🥩', color: '#d9534f', tag: '切' },
    beef_k:    { name: '熟肉饼',   emoji: '🍖', color: '#8b4513', tag: '熟' },
    beef_b:    { name: '焦肉饼',   emoji: '💨', color: '#444444', tag: '糊' },
    cheese:    { name: '奶酪',     emoji: '🧀', color: '#f2b705' },
    cheese_c:  { name: '奶酪片',   emoji: '🧀', color: '#f2b705', tag: '切' },
    potato:    { name: '土豆',     emoji: '🥔', color: '#c69c6d' },
    potato_c:  { name: '土豆条',   emoji: '🥔', color: '#c69c6d', tag: '切' },
    potato_k:  { name: '炸薯条',   emoji: '🍟', color: '#e8a317', tag: '熟' },
    potato_b:  { name: '焦薯条',   emoji: '💨', color: '#444444', tag: '糊' },
    bun:       { name: '面包',     emoji: '🍞', color: '#dfa45b' }
  };

  // 切配映射：原料 -> 切好的成品，以及所需时间（秒）
  const CHOP = {
    tomato:  { to: 'tomato_c',  time: 1.6 },
    lettuce: { to: 'lettuce_c', time: 1.5 },
    onion:   { to: 'onion_c',   time: 1.9 },
    beef:    { to: 'beef_c',    time: 2.1 },
    cheese:  { to: 'cheese_c',  time: 1.4 },
    potato:  { to: 'potato_c',  time: 1.8 }
  };

  // 烹饪映射：切好的食材 -> 熟食；超时后烤糊
  const COOK = {
    beef_c:   { to: 'beef_k',   time: 4.6, burn: 8.0 },
    potato_c: { to: 'potato_k', time: 4.0, burn: 7.2 }
  };

  // 原料箱对应的食材
  const CRATE_ITEMS = {
    T: 'tomato', L: 'lettuce', O: 'onion', B: 'beef',
    U: 'bun',    C: 'cheese',  P: 'potato'
  };

  // 菜谱
  const RECIPES = [
    { id: 'burger',       name: '经典汉堡',   emoji: '🍔', items: ['bun', 'beef_k', 'lettuce_c'], points: 80,  time: 55, tier: 1 },
    { id: 'cheeseburger', name: '芝士汉堡',   emoji: '🍔', items: ['bun', 'beef_k', 'cheese_c'],  points: 95,  time: 58, tier: 1 },
    { id: 'salad',        name: '田园沙拉',   emoji: '🥗', items: ['lettuce_c', 'tomato_c', 'onion_c'], points: 70, time: 52, tier: 1 },
    { id: 'fries',        name: '番茄薯条',   emoji: '🍟', items: ['potato_k', 'tomato_c'],      points: 65,  time: 46, tier: 1 },
    { id: 'steak',        name: '香煎牛排',   emoji: '🥩', items: ['beef_k', 'tomato_c', 'onion_c'], points: 105, time: 56, tier: 2 },
    { id: 'loadedfries',  name: '芝士薯条',   emoji: '🧀', items: ['potato_k', 'cheese_c', 'onion_c'], points: 95, time: 52, tier: 2 },
    { id: 'deluxe',       name: '豪华双层堡', emoji: '🍔', items: ['bun', 'beef_k', 'beef_k', 'cheese_c', 'tomato_c'], points: 160, time: 72, tier: 3 }
  ];

  // 每张订单在难度系数计算后统一增加的耐心时间（秒）
  const ORDER_PATIENCE_BONUS = 20;

  // 难度参数
  const DIFFICULTIES = {
    easy:   { name: '轻松营业', desc: '做完一单再出一单，节奏舒缓', duration: 180, orderGap: 16, orderTime: 1.30, maxOrders: 1, sequentialOrders: true, fireRate: 0.55, star: [350, 750, 1200] },
    normal: { name: '标准忙碌', desc: '经典胡闹节奏',       duration: 150, orderGap: 13, orderTime: 1.00, maxOrders: 4, fireRate: 1.00, star: [450, 900, 1400] },
    hard:   { name: '地狱后厨', desc: '手忙脚乱，火警频发', duration: 120, orderGap: 10, orderTime: 0.82, maxOrders: 5, fireRate: 1.55, star: [500, 1000, 1550] }
  };

  // 地图字符：
  // . 地板  # 普通台面  = 传菜台
  // T/L/O/B/U/C/P 原料箱
  // X 砧板  S 炉灶  D 干净盘架  W 水槽  R 脏盘回收架  M 出餐口  G 垃圾桶
  const LEVELS = [
    {
      id: 'corner',
      name: '街角小馆',
      subtitle: '宽敞顺手，适合新手熟悉流程',
      accent: '#f59e0b',
      spawns: [{ x: 6, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 7 }],
      map: [
        '###############',
        '#T.L.O.B.U.C.P#',
        '#X.X.X.X.X.X.X#',
        '#.............#',
        '#S.##.....##.S#',
        '#S.#D.....W#.S#',
        '#..##.....##..#',
        '#.............#',
        '#R..M...M..G..#',
        '###############'
      ]
    },
    {
      id: 'island',
      name: '双岛协作',
      subtitle: '东西分区，传菜与配合是关键',
      accent: '#3b82f6',
      spawns: [{ x: 4, y: 7 }, { x: 10, y: 7 }, { x: 7, y: 6 }],
      map: [
        '###############',
        '#T.L.O....B.U.#',
        '#X.X.X....X.X.#',
        '#.............#',
        '#S..##...##..S#',
        '#..=#D...W#=..#',
        '#S.##.....##.S#',
        '#..C...P....G.#',
        '#R...M...M....#',
        '###############'
      ]
    },
    {
      id: 'volcano',
      name: '火山料理台',
      subtitle: '通道狭窄、炉灶密集，考验默契',
      accent: '#ef4444',
      spawns: [{ x: 6, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 6 }],
      map: [
        '###############',
        '#T.L.O.B.U.C.P#',
        '#X.X.X...X.X.X#',
        '#..S.......S..#',
        '#..##D...W##..#',
        '#..S.......S..#',
        '#.............#',
        '#....G...G....#',
        '#R..M.....M...#',
        '###############'
      ]
    }
  ];

  // 玩家配色与按键（1~3 人本地同屏）
  const PLAYERS = [
    {
      name: 'P1', color: '#ef4444', dark: '#b91c1c',
      keys: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', act: ['Space', 'KeyF'] },
      keyHint: 'WASD 移动 · 空格/F 操作'
    },
    {
      name: 'P2', color: '#3b82f6', dark: '#1d4ed8',
      keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', act: ['Enter', 'Slash', 'ShiftRight'] },
      keyHint: '方向键移动 · 回车/右Shift 操作'
    },
    {
      name: 'P3', color: '#22c55e', dark: '#15803d',
      keys: { up: 'KeyI', down: 'KeyK', left: 'KeyJ', right: 'KeyL', act: ['KeyU', 'KeyO'] },
      keyHint: 'IJKL 移动 · U/O 操作'
    }
  ];

  global.KData = {
    TILE, COLS, ROWS, ITEMS, CHOP, COOK, CRATE_ITEMS,
    RECIPES, DIFFICULTIES, LEVELS, PLAYERS, ORDER_PATIENCE_BONUS
  };
})(window);
