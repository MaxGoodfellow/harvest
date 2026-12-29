// PURE battle rules — no DB, no Express, no DOM. Loaded by the server
// (require) and by both battle screens (served as /js/battle-rules.js), so
// the movement and turn maths exist exactly once.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.BattleRules = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Token size -> [creature size in the DB, squares per side]
  const SIZES = {
    T: ['Tiny', 1],
    S: ['Small', 1],
    M: ['Medium', 1],
    L: ['Large', 2],
    H: ['Huge', 3],
    G: ['Gargantuan', 4],
  };
  const sizeCode = (name) => Object.keys(SIZES).find((k) => SIZES[k][0] === name) || 'M';
  const side = (t) => (SIZES[t.size] || SIZES.M)[1];
  const label = (t) => (t.nr ? `${t.name} ${t.nr}` : t.name);

  // Total feet left this turn: the rest of the current Stride plus one Speed
  // per unspent action.
  const available = (t) => t.move + t.act * t.speed;

  // Highest initiative first. PF2e: on a tie between a PC and a foe, the foe
  // goes first. No initiative yet = last.
  function order(tokens) {
    return tokens
      .map((t, i) => [t, i])
      .sort(
        ([a, i], [b, j]) =>
          (b.init ?? -1e9) - (a.init ?? -1e9) ||
          (a.kind === b.kind ? 0 : a.kind === 'mon' ? -1 : 1) ||
          i - j
      )
      .map(([t]) => t);
  }

  // PF2e: every second diagonal costs 10 ft, counted across the whole turn.
  function moveCost(dx, dy, diagonalsDone) {
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    const diagonals = Math.min(ax, ay);
    return 5 * Math.max(ax, ay) + 5 * Math.floor((diagonals + (diagonalsDone % 2)) / 2);
  }

  // Take feet from the current Stride, starting new Strides (1 action each)
  // when it runs out. Callers check available() first.
  function spend(t, feet) {
    if (feet > t.move) {
      const actions = Math.ceil((feet - t.move) / t.speed);
      t.act -= actions;
      t.move += actions * t.speed;
    }
    t.move -= feet;
  }

  function refill(t) {
    t.act = t.max;
    t.move = 0;
    t.diag = 0;
  }

  function begin(state, t) {
    refill(t);
    state.turn = t.id;
  }

  // The adventurers of `tokens`, rested and off the map, for another battle.
  function freshParty(tokens) {
    return tokens
      .filter((t) => t.kind === 'pc')
      .map((t) => ({ ...t, act: t.max, move: 0, diag: 0, x: null, y: null, init: null, out: false }));
  }

  // A prepared battle gets today's party when it goes on the table: known
  // adventurers are brought up to date where they stand, new ones are added.
  // A battle that has already begun is left as it was.
  function joinParty(state, tableTokens) {
    if (state.round > 0 || state.turn) return { ...state };
    const toks = state.toks.map((t) => ({ ...t }));
    for (const pc of freshParty(tableTokens)) {
      const known = toks.find((t) => t.kind === 'pc' && (t.id === pc.id || t.name.toLowerCase() === pc.name.toLowerCase()));
      if (known) {
        const { name, size, speed, max, color } = pc;
        Object.assign(known, { name, size, speed, max, color });
        refill(known);
      } else toks.push(pc);
    }
    return { ...state, toks };
  }

  // Next creature that is not out of the fight; wrapping starts a new round.
  function advance(state) {
    const o = order(state.toks);
    const n = o.length;
    const i = o.findIndex((t) => t.id === state.turn);
    if (!o.some((t) => !t.out)) {
      state.turn = null;
      state.round = 0;
      return;
    }
    for (let k = 1; k <= n; k += 1) {
      const next = o[(i + k) % n];
      if (i + k === n) {
        state.round += 1;
        state.toks.forEach(refill);
      }
      if (!next.out) {
        begin(state, next);
        return;
      }
    }
  }

  // Grid squares covering the map; slivers thinner than 30% are left out.
  function bounds(map) {
    const range = (offset, length) => [
      offset > map.cell * 0.3 ? -1 : 0,
      Math.max(1, Math.ceil((length - offset) / map.cell - 0.3)),
    ];
    const [x0, x1] = range(map.ox, map.w);
    const [y0, y1] = range(map.oy, map.h);
    return { x0, x1, y0, y1 };
  }

  function clamp(map, t, x, y) {
    const b = bounds(map);
    const n = side(t);
    return [Math.max(b.x0, Math.min(b.x1 - n, x)), Math.max(b.y0, Math.min(b.y1 - n, y))];
  }

  return { SIZES, sizeCode, side, label, available, order, moveCost, spend, refill, begin, freshParty, joinParty, advance, bounds, clamp };
});
