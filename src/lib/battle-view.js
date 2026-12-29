// PURE. What the players are allowed to see. Everything the public page
// receives goes through playerView(); it copies fields one by one so that
// something new on a token stays private until it is added here on purpose.
const rules = require('./battle-rules');

function playerView(state, map) {
  const live = Boolean(state.live);
  if (!live) return { live: false, map: null, toks: [], turn: null, round: 0 };

  const visible = rules
    .order(state.toks)
    .filter((t) => !t.hidden && (t.kind === 'pc' || (map && t.x !== null)));

  const toks = visible.map((t) => {
    const token = {
      id: t.id,
      kind: t.kind,
      name: t.name,
      nr: t.nr,
      size: t.size,
      color: t.color,
      x: map ? t.x : null,
      y: map ? t.y : null,
      out: t.out,
    };
    if (t.kind === 'pc') {
      Object.assign(token, { init: t.init, speed: t.speed, max: t.max, act: t.act, move: t.move, diag: t.diag });
    }
    return token;
  });

  return {
    live: true,
    map: map || null,
    toks,
    // A hidden creature's turn shows as "the DM is busy", without its id.
    turn: visible.some((t) => t.id === state.turn) ? state.turn : null,
    dmTurn: Boolean(state.turn) && !visible.some((t) => t.id === state.turn),
    round: state.round,
    count: state.count,
    range: state.range,
    grid: state.grid,
    gridC: state.gridC,
    gridA: state.gridA,
  };
}

module.exports = { playerView };
