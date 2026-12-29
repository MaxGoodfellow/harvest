-- Battle map: movement/initiative stats on creatures, uploaded maps, and the
-- live battle shown to the players.

ALTER TABLE creatures
  ADD COLUMN speed_ft SMALLINT UNSIGNED NULL AFTER required_proficiency,
  ADD COLUMN speed_note VARCHAR(200) NULL AFTER speed_ft,
  ADD COLUMN perception SMALLINT NULL AFTER speed_note;

CREATE TABLE battle_maps (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL,
  file_path VARCHAR(255) NOT NULL,
  width_px INT UNSIGNED NOT NULL,
  height_px INT UNSIGNED NOT NULL,
  cell_px DECIMAL(10,4) NOT NULL,
  offset_x_px DECIMAL(10,4) NOT NULL DEFAULT 0,
  offset_y_px DECIMAL(10,4) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- One row for now (id 1). `version` guards against two admin tabs silently
-- overwriting each other. Tokens inside state_json carry a creature_id.
CREATE TABLE battles (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  state_json JSON NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
