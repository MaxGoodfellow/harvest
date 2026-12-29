// One-off: brings a battle over from the earlier stand-alone battle map.
// Usage: npm run battle:import -- <folder with battle.json and the map image>
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pool = require('../db/pool');
const battlesRepo = require('../repositories/battles');
const mapsRepo = require('../repositories/battleMaps');
const { stateSchema, imageExtension } = require('../validation/battle');

async function main() {
  const dir = process.argv[2];
  if (!dir) throw new Error('Usage: npm run battle:import -- <folder>');
  const { map, state } = JSON.parse(fs.readFileSync(path.join(dir, 'battle.json'), 'utf8'));
  const current = await battlesRepo.get();
  if (current.state.toks.length && !process.argv.includes('--force')) {
    throw new Error('There is already a battle on the table. Add --force to replace it.');
  }
  const image = fs.readFileSync(path.join(dir, map.image));
  const ext = imageExtension(image);
  if (!ext) throw new Error('The map is not a PNG, JPG, WebP or GIF.');
  const mapsDir = path.join(__dirname, '..', '..', 'public', 'uploads', 'maps');
  fs.mkdirSync(mapsDir, { recursive: true });
  const parsed = stateSchema.parse({ ...current.state, ...state, map: 'blank' });
  const file = `${crypto.randomUUID()}.${ext}`;
  fs.writeFileSync(path.join(mapsDir, file), image);
  parsed.map = await mapsRepo.create({ ...map, file: `/uploads/maps/${file}` });
  if (!(await battlesRepo.save(parsed, current.version))) throw new Error('The battle changed meanwhile; try again.');
  console.log(`Imported "${map.name}" with ${parsed.toks.length} tokens.`);
  await pool.end();
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
