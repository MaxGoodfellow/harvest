const pool = require('../db/pool');
const { BLANK_STATE } = require('../validation/battle');

// The app has one table, so one battle. The column stays an id so that more
// (one per campaign or per session) can be added without a migration.
const BATTLE_ID = 1;

async function get() {
  const [rows] = await pool.query('SELECT state_json, version FROM battles WHERE id = ?', [BATTLE_ID]);
  if (rows.length) {
    const raw = rows[0].state_json;
    const state = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return { state: { ...BLANK_STATE, ...state }, version: rows[0].version };
  }
  await pool.query('INSERT IGNORE INTO battles (id, state_json) VALUES (?, ?)', [
    BATTLE_ID,
    JSON.stringify(BLANK_STATE),
  ]);
  return get();
}

// Returns false when someone else saved since `version`.
async function save(state, version) {
  const [result] = await pool.query(
    'UPDATE battles SET state_json = ?, version = version + 1 WHERE id = ? AND version = ?',
    [JSON.stringify(state), BATTLE_ID, version]
  );
  return result.affectedRows === 1;
}

module.exports = { get, save };
