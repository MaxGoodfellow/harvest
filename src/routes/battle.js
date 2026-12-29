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
const { saveSchema, nameSchema, createSchema, mapSchema, gridSchema, imageExtension } = require('../validation/battle');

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

// The library
router.param('id', (req, res, next, id) => {
  req.id = Number(id);
  return Number.isSafeInteger(req.id) && req.id > 0 ? next() : res.status(404).json({ error: 'Niet gevonden.' });
});

router.get('/api/battles', handle(async (req, res) => res.json(await battlesRepo.list())));

router.post(
  '/api/battles',
  handle(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    const { name, map, from } = parsed.data;
    let state;
    if (from) {
      const source = await battlesRepo.getById(from);
      if (!source) return res.status(404).json({ error: 'Dit gevecht bestaat niet meer.' });
      state = source.state;
    } else {
      if (typeof map === 'number' && !(await mapsRepo.getById(map))) return invalid(res, 'Deze kaart bestaat niet meer.');
      state = { map, toks: rules.freshParty((await battlesRepo.getTable()).state.toks) };
    }
    return res.status(201).json({ id: await battlesRepo.create(name, state) });
  })
);

router.patch(
  '/api/battles/:id',
  handle(async (req, res) => {
    const parsed = nameSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    await battlesRepo.rename(req.id, parsed.data.name);
    hub.broadcast({ battle: req.id });
    return res.json({ ok: true });
  })
);

router.post(
  '/api/battles/:id/table',
  handle(async (req, res) => {
    if (!(await battlesRepo.putOnTable(req.id))) return res.status(404).json({ error: 'Dit gevecht bestaat niet meer.' });
    hub.broadcast();
    return res.json({ ok: true });
  })
);

router.delete(
  '/api/battles/:id',
  handle(async (req, res) => {
    const removed = await battlesRepo.remove(req.id);
    if (!removed && (await battlesRepo.getById(req.id))) {
      return res.status(409).json({ error: 'Dit gevecht ligt op tafel. Zet eerst een ander gevecht op tafel.' });
    }
    hub.broadcast({ battle: req.id });
    return res.json({ ok: true });
  })
);

router.put(
  '/api/battles/:id/state',
  handle(async (req, res) => {
    const parsed = saveSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    const { state, version, client } = parsed.data;
    if (!(await battlesRepo.save(req.id, state, version))) return res.status(409).json(await hub.snapshot(req.id));
    hub.broadcast({ client, battle: req.id });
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
    await mapsRepo.updateGrid(req.id, parsed.data);
    hub.broadcast();
    return res.json({ ok: true });
  })
);

router.patch(
  '/api/maps/:id',
  handle(async (req, res) => {
    const parsed = nameSchema.safeParse(req.body);
    if (!parsed.success) return invalid(res, parsed.error);
    await mapsRepo.rename(req.id, parsed.data.name);
    hub.broadcast();
    return res.json({ ok: true });
  })
);

// ?battle = the battle the DM is removing it from; that one doesn't block.
router.delete(
  '/api/maps/:id',
  handle(async (req, res) => {
    const users = (await battlesRepo.list()).filter((b) => b.map === req.id && b.id !== Number(req.query.battle));
    if (users.length) {
      return res.status(409).json({ error: `Deze kaart is nog in gebruik bij: ${users.map((b) => b.name).join(', ')}.` });
    }
    const map = await mapsRepo.getById(req.id);
    if (map) {
      await mapsRepo.remove(map.id);
      await fs.unlink(path.join(MAPS_DIR, path.basename(map.file))).catch(() => {});
      hub.broadcast();
    }
    return res.json({ ok: true });
  })
);

module.exports = router;
