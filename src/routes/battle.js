// DM side of the battle map (behind auth).
const express = require('express');
const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const hub = require('../battle-hub');
const battlesRepo = require('../repositories/battles');
const mapsRepo = require('../repositories/battleMaps');
const creaturesRepo = require('../repositories/creatures');
const rules = require('../lib/battle-rules');
const { saveSchema, mapSchema, gridSchema, imageExtension } = require('../validation/battle');

const router = express.Router();
const PUBLIC_DIR = path.join(__dirname, '..', '..', 'public');
const MAPS_DIR = path.join(PUBLIC_DIR, 'uploads', 'maps');

const handle = (fn) => (req, res, next) => fn(req, res).catch(next);
const invalid = (res, error) =>
  res.status(400).json({ error: error.issues ? `${error.issues[0].path.join('.')}: ${error.issues[0].message}` : error });

router.get('/', (req, res) => res.render('battle/admin', { title: 'Gevechtskaart', layout: false }));
router.get('/api/events', hub.subscribe('admin'));

router.get(
  '/api/monsters',
  handle(async (req, res) => {
    const rows = await creaturesRepo.quickSearch(String(req.query.q || '').trim().slice(0, 100));
    res.json(rows.map((r) => ({ ...r, size: rules.sizeCode(r.size) })));
  })
);

router.put(
  '/api/state',
  handle(async (req, res) => {
    const parsed = saveSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    const { state, version, client } = parsed.data;
    if (!(await battlesRepo.save(state, version))) return res.status(409).json(await hub.snapshot());
    hub.broadcast(client);
    return res.json({ version: version + 1 });
  })
);

// The image is the raw request body; its name and grid come in the query.
router.post(
  '/api/maps',
  express.raw({ type: () => true, limit: '40mb' }),
  handle(async (req, res) => {
    const parsed = mapSchema.safeParse(req.query);
    if (!parsed.success) return invalid(res, parsed.error);
    const ext = imageExtension(req.body);
    if (!ext) return invalid(res, 'Alleen PNG, JPG, WebP of GIF.');
    await fs.mkdir(MAPS_DIR, { recursive: true });
    // Random name: a map being prepared can't be found by guessing its URL.
    const file = `${crypto.randomUUID()}.${ext}`;
    await fs.writeFile(path.join(MAPS_DIR, file), req.body);
    const id = await mapsRepo.create({ ...parsed.data, file: `/uploads/maps/${file}` });
    hub.broadcast();
    return res.status(201).json(await mapsRepo.getById(id));
  })
);

router.put(
  '/api/maps/:id/grid',
  handle(async (req, res) => {
    const parsed = gridSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    await mapsRepo.updateGrid(req.params.id, parsed.data);
    hub.broadcast();
    return res.json({ ok: true });
  })
);

router.delete(
  '/api/maps/:id',
  handle(async (req, res) => {
    const map = await mapsRepo.getById(req.params.id);
    if (map) {
      await mapsRepo.remove(map.id);
      await fs.unlink(path.join(MAPS_DIR, path.basename(map.file))).catch(() => {});
      hub.broadcast();
    }
    return res.json({ ok: true });
  })
);

module.exports = router;
