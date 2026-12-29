const test = require('node:test');
const assert = require('node:assert');
const R = require('../src/lib/battle-rules');
const { playerView } = require('../src/lib/battle-view');
const { stateSchema, imageExtension, BLANK_STATE } = require('../src/validation/battle');

const token = (over = {}) => ({
  id: 'aaaa1', kind: 'pc', creature_id: null, name: 'Talia', nr: null, size: 'M', speed: 25, init: 10, mod: 0,
  max: 3, act: 3, move: 0, diag: 0, x: 1, y: 1, out: false, hidden: false, color: '#2458b8', ...over,
});

test('every second diagonal costs 10 ft, counted across the turn', () => {
  assert.equal(R.moveCost(1, 1, 0), 5);
  assert.equal(R.moveCost(2, 2, 0), 15);
  assert.equal(R.moveCost(1, 1, 1), 10);
  assert.equal(R.moveCost(-3, 1, 0), 15);
});

test('moving starts a new Stride per Speed', () => {
  const t = token();
  assert.equal(R.available(t), 75);
  R.spend(t, 15);
  assert.deepEqual([t.act, t.move, R.available(t)], [2, 10, 60]);
  R.spend(t, 60);
  assert.deepEqual([t.act, t.move], [0, 0]);
});

test('highest initiative first; a foe wins a tie; no initiative goes last', () => {
  const o = R.order([token({ id: 'none', init: null }), token({ id: 'pc15', init: 15 }), token({ id: 'mon15', kind: 'mon', init: 15 }), token({ id: 'pc20', init: 20 })]);
  assert.deepEqual(o.map((t) => t.id), ['pc20', 'mon15', 'pc15', 'none']);
});

test('advance skips the defeated, wraps into a new round and refills', () => {
  const s = { round: 1, turn: 'a', toks: [token({ id: 'a', init: 3 }), token({ id: 'b', init: 2, out: true }), token({ id: 'c', init: 1, act: 0 })] };
  R.advance(s);
  assert.deepEqual([s.turn, s.round, s.toks[2].act], ['c', 1, 3]);
  R.advance(s);
  assert.deepEqual([s.turn, s.round], ['a', 2]);
  s.toks.forEach((t) => (t.out = true));
  R.advance(s);
  assert.deepEqual([s.turn, s.round], [null, 0]);
});

test('large creatures stay on the map', () => {
  const map = { w: 640, h: 640, cell: 64, ox: 0, oy: 0 };
  assert.deepEqual(R.clamp(map, { size: 'L' }, 20, -4), [8, 0]);
  assert.deepEqual(R.clamp(map, { size: 'G' }, 20, 9), [6, 6]);
});

test('players never receive hidden, unplaced or private monster data', () => {
  const secret = { kind: 'mon', creature_id: 42, mod: 9, speed: 40 };
  const state = {
    ...BLANK_STATE,
    map: 1,
    turn: 'hidden',
    round: 2,
    toks: [token(), token({ ...secret, id: 'hidden', name: 'Lich', hidden: true }), token({ ...secret, id: 'spare', name: 'Reserve', x: null, y: null }), token({ ...secret, id: 'seen', name: 'Witch' })],
  };
  const view = playerView(state, { id: 1, file: '/x.png', w: 1, h: 1, cell: 64, ox: 0, oy: 0 });
  assert.deepEqual(view.toks.map((t) => t.name).sort(), ['Talia', 'Witch']);
  assert.equal(view.turn, null);
  assert.equal(view.dmTurn, true);
  const witch = view.toks.find((t) => t.name === 'Witch');
  assert.deepEqual(Object.keys(witch).sort(), ['color', 'id', 'kind', 'name', 'nr', 'out', 'size', 'x', 'y']);
  assert.doesNotMatch(JSON.stringify(view), /Lich|Reserve|creature_id|hidden/);
  assert.deepEqual(playerView({ ...state, live: false }, null).toks, []);
});

test('state validation refuses broken tokens and strips unknown fields', () => {
  assert.equal(stateSchema.safeParse({ ...BLANK_STATE, toks: [token({ color: 'red;x' })] }).success, false);
  assert.equal(stateSchema.parse({ ...BLANK_STATE, toks: [token({ extra: 1 })] }).toks[0].extra, undefined);
});

test('map type comes from the bytes', () => {
  assert.equal(imageExtension(Buffer.from('<svg xmlns="x"></svg>')), null);
  assert.equal(imageExtension(Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(8)])), 'png');
});

test('a prepared battle gets the current party when it goes on the table', () => {
  const table = [token({ speed: 30, act: 0, x: 7, y: 7, init: 22, out: true }), token({ id: 'new01', name: 'Kale' }), token({ id: 'mon01', kind: 'mon', name: 'Witch' })];
  const prepared = { ...BLANK_STATE, map: 2, toks: [token({ x: 3, y: 4, init: null }), token({ id: 'mon02', kind: 'mon', name: 'Ogre' })] };
  const next = R.joinParty(prepared, table);
  assert.deepEqual(next.toks.map((t) => t.name), ['Talia', 'Ogre', 'Kale']);
  const [talia, , kale] = next.toks;
  assert.deepEqual([talia.speed, talia.act, talia.x, talia.y, talia.init, talia.out], [30, 3, 3, 4, null, false]);
  assert.deepEqual([kale.x, kale.init, kale.act], [null, null, 3]);
  assert.equal(prepared.toks[0].speed, 25, 'input is left alone');
});

test('a battle that has begun keeps its own party', () => {
  const begun = { ...BLANK_STATE, round: 2, turn: 'aaaa1', toks: [token({ act: 1 })] };
  assert.deepEqual(R.joinParty(begun, [token({ speed: 40 }), token({ id: 'new01', name: 'Kale' })]), begun);
});
