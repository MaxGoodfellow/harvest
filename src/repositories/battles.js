const pool = require('../db/pool');
const rules = require('../lib/battle-rules');
const { BLANK_STATE } = require('../validation/battle');

// The library: every row is a complete battle. One of them is on the table
// (on_table = 1) and is what the players see; the rest is being prepared.
const parse = (raw) => ({ ...BLANK_STATE, ...(typeof raw === 'string' ? JSON.parse(raw) : raw) });
const toBattle = (row) => ({
  id: row.id,
  name: row.name,
  onTable: row.on_table === 1,
  state: parse(row.state_json),
  version: row.version,
});

async function getById(id) {
  const [rows] = await pool.query('SELECT * FROM battles WHERE id = ?', [id]);
  return rows.length ? toBattle(rows[0]) : null;
}

async function getTable() {
  const [rows] = await pool.query('SELECT * FROM battles WHERE on_table = 1');
  if (rows.length) return toBattle(rows[0]);
  // First use. IGNORE: a second request may have created it in the meantime.
  await pool.query("INSERT IGNORE INTO battles (name, on_table, state_json) VALUES ('Eerste gevecht', 1, ?)", [
    JSON.stringify(BLANK_STATE),
  ]);
  return getTable();
}

// What the library shows about each battle; the full state stays here.
async function list() {
  const [rows] = await pool.query('SELECT * FROM battles ORDER BY on_table DESC, updated_at DESC, id DESC');
  return rows.map(toBattle).map(({ id, name, onTable, state }) => {
    const monsters = new Map();
    for (const t of state.toks) if (t.kind === 'mon') monsters.set(t.name, (monsters.get(t.name) || 0) + 1);
    return {
      id,
      name,
      onTable,
      map: state.map,
      round: state.round,
      pcs: state.toks.filter((t) => t.kind === 'pc').length,
      monsters: [...monsters].map(([monster, count]) => ({ name: monster, count })),
    };
  });
}

async function create(name, state) {
  const [result] = await pool.query('INSERT INTO battles (name, state_json) VALUES (?, ?)', [
    name,
    JSON.stringify({ ...BLANK_STATE, ...state }),
  ]);
  return result.insertId;
}

async function rename(id, name) {
  await pool.query('UPDATE battles SET name = ? WHERE id = ?', [name, id]);
}

// Returns false when someone else saved since `version`, or it was deleted.
async function save(id, state, version) {
  const [result] = await pool.query(
    'UPDATE battles SET state_json = ?, version = version + 1 WHERE id = ? AND version = ?',
    [JSON.stringify(state), id, version]
  );
  return result.affectedRows === 1;
}

// Swaps the battle the players see. The one that was on the table stays in the
// library exactly as it was, so it can be picked up again later.
async function putOnTable(id) {
  await getTable();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [rows] = await connection.query('SELECT * FROM battles WHERE id = ? OR on_table = 1 ORDER BY id FOR UPDATE', [id]);
    const battles = rows.map(toBattle);
    const next = battles.find((b) => b.id === id);
    const current = battles.find((b) => b.onTable);
    if (next && !next.onTable) {
      const state = rules.joinParty(next.state, current.state.toks);
      // "Players are watching" belongs to the table, not to one battle.
      state.live = current.state.live;
      await connection.query('UPDATE battles SET on_table = NULL, updated_at = updated_at WHERE id = ?', [current.id]);
      await connection.query('UPDATE battles SET on_table = 1, state_json = ?, version = version + 1 WHERE id = ?', [
        JSON.stringify(state),
        id,
      ]);
    }
    await connection.commit();
    return Boolean(next);
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
}

// The battle on the table can't be deleted; put another one there first.
async function remove(id) {
  const [result] = await pool.query('DELETE FROM battles WHERE id = ? AND on_table IS NULL', [id]);
  return result.affectedRows === 1;
}

module.exports = { getById, getTable, list, create, rename, save, putOnTable, remove };
