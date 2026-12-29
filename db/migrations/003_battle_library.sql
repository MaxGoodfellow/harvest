-- Battle library: every battle is kept by name. Exactly one is "on the table"
-- (what the players see); on_table is 1 or NULL, so the unique key allows one.
ALTER TABLE battles
  ADD COLUMN name VARCHAR(100) NOT NULL DEFAULT 'Gevecht' AFTER id,
  ADD COLUMN on_table TINYINT UNSIGNED NULL AFTER name,
  ADD UNIQUE KEY uq_battles_on_table (on_table);

UPDATE battles SET on_table = 1, updated_at = updated_at ORDER BY id LIMIT 1;

-- The battle that was already there takes the name of its map.
UPDATE battles b
  JOIN battle_maps m ON CAST(m.id AS CHAR) = JSON_UNQUOTE(JSON_EXTRACT(b.state_json, '$.map'))
  SET b.name = m.name, b.updated_at = b.updated_at;
