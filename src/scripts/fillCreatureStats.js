// Fills creatures.speed_ft / speed_note / perception from db/data/creature-stats.json
// (taken from the Archives of Nethys export). Matches on the AoN link in the GM
// notes, otherwise on name. Only touches rows where Speed AND Perception are
// still empty, so values edited in the app are safe and re-running is harmless.
const pool = require('../db/pool');
const stats = require('../../db/data/creature-stats.json');

async function main() {
  const byName = new Map();
  for (const row of Object.values(stats)) {
    const key = row[0].toLowerCase();
    if (!byName.has(key)) byName.set(key, row);
  }
  const [creatures] = await pool.query(
    'SELECT id, name, gm_notes FROM creatures WHERE speed_ft IS NULL AND perception IS NULL'
  );
  const connection = await pool.getConnection();
  let filled = 0;
  const missing = [];
  try {
    await connection.beginTransaction();
    for (const c of creatures) {
      const link = /2e\.aonprd\.com\/(\w+\.aspx\?ID=\d+)/i.exec(c.gm_notes || '');
      const row = (link && stats[link[1]]) || byName.get(c.name.toLowerCase());
      if (!row) {
        missing.push(c.name);
        continue;
      }
      await connection.query(
        // updated_at stays put: "recently edited" on the dashboard is for real edits
        'UPDATE creatures SET speed_ft = ?, speed_note = ?, perception = ?, updated_at = updated_at WHERE id = ?',
        [row[1], row[2], row[3], c.id]
      );
      filled += 1;
    }
    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }
  console.log(`${filled} of ${creatures.length} monsters filled.`);
  if (missing.length) console.log(`No data for ${missing.length}: ${missing.slice(0, 15).join(', ')}${missing.length > 15 ? ', …' : ''}`);
  await pool.end();
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
