const pool = require('../db/pool');

const SELECT = `SELECT id, name, file_path AS file, width_px AS w, height_px AS h,
  cell_px AS cell, offset_x_px AS ox, offset_y_px AS oy FROM battle_maps`;

async function list() {
  const [rows] = await pool.query(`${SELECT} ORDER BY id`);
  return rows;
}

async function getById(id) {
  const [rows] = await pool.query(`${SELECT} WHERE id = ?`, [id]);
  return rows[0] || null;
}

async function create({ name, file, w, h, cell, ox, oy }) {
  const [result] = await pool.query(
    `INSERT INTO battle_maps (name, file_path, width_px, height_px, cell_px, offset_x_px, offset_y_px)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [name, file, w, h, cell, ox, oy]
  );
  return result.insertId;
}

async function updateGrid(id, { cell, ox, oy }) {
  await pool.query('UPDATE battle_maps SET cell_px = ?, offset_x_px = ?, offset_y_px = ? WHERE id = ?', [
    cell,
    ox,
    oy,
    id,
  ]);
}

async function rename(id, name) {
  await pool.query('UPDATE battle_maps SET name = ? WHERE id = ?', [name, id]);
}

async function remove(id) {
  await pool.query('DELETE FROM battle_maps WHERE id = ?', [id]);
}

module.exports = { list, getById, create, updateGrid, rename, remove };
