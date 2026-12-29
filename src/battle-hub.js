// Pushes the live battle to open screens with Server-Sent Events: plain HTTP,
// so it works through nginx without websocket configuration. Connections live
// in this process — run the app as ONE pm2 instance (fork mode), not a cluster.
const battlesRepo = require('./repositories/battles');
const mapsRepo = require('./repositories/battleMaps');
const { playerView } = require('./lib/battle-view');

const clients = { admin: new Set(), player: new Set() };
const HEARTBEAT_MS = 20000;

async function snapshot() {
  const [{ state, version }, maps] = await Promise.all([battlesRepo.get(), mapsRepo.list()]);
  return { state, version, maps };
}

function publicMap(state, maps) {
  if (state.map === 'blank') return { id: 'blank', file: null, w: 1920, h: 1280, cell: 64, ox: 0, oy: 0 };
  const m = maps.find((x) => x.id === state.map);
  // The map's name can give the plot away, so it stays with the DM.
  return m ? { id: m.id, file: m.file, w: m.w, h: m.h, cell: m.cell, ox: m.ox, oy: m.oy } : null;
}

const payloadFor = (role, snap) =>
  role === 'admin' ? snap : playerView(snap.state, publicMap(snap.state, snap.maps));

const write = (res, data) => res.write(`data: ${JSON.stringify(data)}\n\n`);

// Broadcasts run one after another, so a slow query can't make an old position
// arrive after a newer one.
let queue = Promise.resolve();
function broadcast(client = null) {
  queue = queue
    .then(async () => {
      const snap = await snapshot();
      const shared = JSON.stringify(payloadFor('player', snap));
      for (const res of clients.player) res.write(`data: ${shared}\n\n`);
      for (const res of clients.admin) write(res, { ...snap, client });
    })
    .catch((err) => console.error('battle broadcast failed:', err.message));
  return queue;
}

function subscribe(role) {
  return async (req, res, next) => {
    try {
      const snap = await snapshot();
      res.set({
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        'X-Accel-Buffering': 'no', // nginx: pass every event on at once
      });
      res.flushHeaders();
      res.write('retry: 2000\n\n');
      write(res, payloadFor(role, snap));
      clients[role].add(res);
      const beat = setInterval(() => res.write(': ok\n\n'), HEARTBEAT_MS);
      res.on('close', () => {
        clearInterval(beat);
        clients[role].delete(res);
      });
    } catch (err) {
      next(err);
    }
  };
}

// Open streams would otherwise keep server.close() waiting forever.
function closeAll() {
  for (const set of Object.values(clients)) for (const res of set) res.end();
}

module.exports = { snapshot, broadcast, subscribe, closeAll };
