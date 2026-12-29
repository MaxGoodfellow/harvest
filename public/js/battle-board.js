// Draws the map, grid, tokens and movement range, and handles pan, zoom and
// pinch. Used by the DM screen and the players' screen; the DM screen adds
// dragging and placing through the hooks.
(function () {
  const R = window.BattleRules;
  const C = 64; // one square, in board units
  const TIERS = ['#ffb52e8c', '#ffb52e70', '#ffb52e45', '#ffb52e28', '#ffb52e1c'];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
  const hex = (c, fallback) => (/^#[0-9a-f]{6}$/i.test(c) ? c : fallback);
  const face = (t) => t.name.slice(0, t.nr ? 1 : 2) + (t.nr || '');

  // get() -> {map, toks, turn, count, range, grid, gridC, gridA, sel}
  // hooks: start(world, tokenId, event) -> {move(world), end(world), cancel()} | undefined (= pan)
  //        tap(world, tokenId), hover(world)
  function createBoard(el, base, get, hooks = {}) {
    el.insertAdjacentHTML(
      'afterbegin',
      `<div id="world" hidden><div id="floor"></div><img id="img" alt="" hidden><div id="grid"></div><svg id="over"></svg><div id="toks"></div></div>
       <div id="zoom"><button data-z="1.3" aria-label="Inzoomen">+</button><button data-z="0.77" aria-label="Uitzoomen">−</button><button data-z="fit" aria-label="Hele kaart tonen" title="Hele kaart tonen">⤢</button></div>`
    );
    const $ = (s) => el.querySelector(s);
    const [world, floor, img, grid, over, layer] = ['#world', '#floor', '#img', '#grid', '#over', '#toks'].map($);
    const view = { x: 0, y: 0, z: 1 };
    const nodes = new Map();
    let shown = null;

    function drawGrid() {
      const s = get();
      if (!s.map) return;
      const b = R.bounds(s.map);
      const w = Math.max(1, 1.2 / view.z);
      const alpha = Math.round(Math.min(100, Math.max(5, Number(s.gridA) || 45)) * 2.55).toString(16).padStart(2, '0');
      const line = hex(s.gridC, '#000000') + alpha;
      Object.assign(grid.style, {
        display: s.grid ? '' : 'none',
        left: `${b.x0 * C}px`,
        top: `${b.y0 * C}px`,
        width: `${(b.x1 - b.x0) * C + w}px`,
        height: `${(b.y1 - b.y0) * C + w}px`,
        backgroundImage: `linear-gradient(90deg,${line} ${w}px,transparent 0),linear-gradient(${line} ${w}px,transparent 0)`,
        backgroundSize: `${C}px ${C}px`,
      });
    }

    function applyView() {
      world.style.transform = `translate(${view.x}px,${view.y}px) scale(${view.z})`;
      world.style.setProperty('--k', Math.min(1.9, Math.max(1, 0.9 / view.z)));
      drawGrid();
    }

    function drawMap(m) {
      const k = C / m.cell;
      for (const node of [img, floor]) {
        Object.assign(node.style, { left: `${-m.ox * k}px`, top: `${-m.oy * k}px`, width: `${m.w * k}px`, height: `${m.h * k}px` });
      }
      if (shown === m.id) return;
      shown = m.id;
      img.hidden = !m.file;
      if (m.file) img.src = base + m.file;
      else img.removeAttribute('src');
      fit();
    }

    // Tokens keep their element, so a changed position can glide.
    function drawTokens(s) {
      const seen = new Set();
      for (const t of s.toks) {
        if (t.x === null || !s.map) continue;
        seen.add(t.id);
        let node = nodes.get(t.id);
        if (!node) {
          node = document.createElement('div');
          node.dataset.id = t.id;
          node.append(document.createElement('i'), document.createElement('b'));
          nodes.set(t.id, node);
          layer.append(node);
        }
        const flags = [t.id === s.turn && 'now', t.id === s.sel && 'sel', t.out && 'out', t.hidden && 'hid'].filter(Boolean);
        node.className = ['tok', t.kind, t.size, ...flags].join(' ');
        const size = `${R.side(t) * C}px`;
        Object.assign(node.style, { left: `${t.x * C}px`, top: `${t.y * C}px`, width: size, height: size });
        node.style.setProperty('--c', hex(t.color, '#444444'));
        node.firstChild.textContent = face(t);
        node.lastChild.textContent = R.label(t);
      }
      for (const [id, node] of nodes) {
        if (!seen.has(id)) {
          node.remove();
          nodes.delete(id);
        }
      }
    }

    function overlay(extra = '') {
      const s = get();
      const t = s.toks.find((o) => o.id === s.turn);
      let html = '';
      // Players don't receive a monster's speed, so no range is drawn for it there.
      if (s.map && t && s.range && s.count && t.x !== null && t.speed > 0 && R.available(t) >= 5) {
        const n = R.side(t);
        const b = R.bounds(s.map);
        const max = R.available(t);
        const paths = {};
        for (let y = b.y0; y < b.y1; y += 1) {
          for (let x = b.x0; x < b.x1; x += 1) {
            let cost = Infinity;
            for (let i = 0; i < n; i += 1) {
              for (let j = 0; j < n; j += 1) cost = Math.min(cost, R.moveCost(x - i - t.x, y - j - t.y, t.diag));
            }
            if (cost && cost <= max) {
              const tier = cost <= t.move ? 0 : Math.min(4, Math.ceil((cost - t.move) / t.speed));
              paths[tier] = `${paths[tier] || ''}M${x * C} ${y * C}h${C}v${C}h${-C}z`;
            }
          }
        }
        for (const tier of Object.keys(paths)) html += `<path d="${paths[tier]}" fill="${TIERS[tier]}"/>`;
      }
      over.innerHTML = html + extra;
    }

    function draw() {
      const s = get();
      world.hidden = !s.map;
      $('#zoom').hidden = !s.map;
      if (s.map) {
        drawMap(s.map);
        drawGrid();
      } else shown = null;
      drawTokens(s);
      overlay();
    }

    function fit() {
      const m = get().map;
      const r = el.getBoundingClientRect();
      if (!m || !r.width) return;
      const k = C / m.cell;
      view.z = Math.min((r.width - 24) / (m.w * k), (r.height - 24) / (m.h * k));
      view.x = (r.width - m.w * k * view.z) / 2 + m.ox * k * view.z;
      view.y = (r.height - m.h * k * view.z) / 2 + m.oy * k * view.z;
      applyView();
    }

    function zoom(factor, x = el.clientWidth / 2, y = el.clientHeight / 2) {
      const z = Math.min(5, Math.max(0.05, view.z * factor));
      view.x = x - ((x - view.x) * z) / view.z;
      view.y = y - ((y - view.y) * z) / view.z;
      view.z = z;
      applyView();
    }

    // Brings a token into view when it is (nearly) off screen.
    function reveal(t) {
      if (!t || t.x === null) return;
      const half = R.side(t) / 2;
      const x = view.x + (t.x + half) * C * view.z;
      const y = view.y + (t.y + half) * C * view.z;
      if (x >= 40 && y >= 40 && x <= el.clientWidth - 40 && y <= el.clientHeight - 40) return;
      view.x += el.clientWidth / 2 - x;
      view.y += el.clientHeight / 2 - y;
      applyView();
    }

    /* pointers */
    const points = new Map();
    let pinch = null;
    let press = null;
    const local = (e) => {
      const r = el.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    const toWorld = (p) => [(p[0] - view.x) / view.z, (p[1] - view.y) / view.z];
    const spread = () => {
      const [a, b] = [...points.values()];
      return { d: Math.hypot(a[0] - b[0], a[1] - b[1]) || 1, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    };
    const cancel = () => {
      press?.job?.cancel?.();
      press = null;
      el.classList.remove('pan');
    };

    el.addEventListener('pointerdown', (e) => {
      if (e.target.closest('button,#empty,#hint,#wait') || !get().map) return;
      document.activeElement?.blur?.();
      const p = local(e);
      points.set(e.pointerId, p);
      el.setPointerCapture(e.pointerId);
      if (points.size === 2) {
        cancel();
        pinch = spread();
        return;
      }
      if (points.size > 2) return;
      const id = e.target.closest('.tok')?.dataset.id;
      const at = toWorld(p);
      press = { p, last: p, id, at, moved: false, job: hooks.start?.(at, id, e) };
    });

    el.addEventListener('pointermove', (e) => {
      const p = local(e);
      if (!points.has(e.pointerId)) {
        if (get().map) hooks.hover?.(toWorld(p));
        return;
      }
      points.set(e.pointerId, p);
      if (pinch && points.size === 2) {
        const now = spread();
        view.x += now.m[0] - pinch.m[0];
        view.y += now.m[1] - pinch.m[1];
        zoom(now.d / pinch.d, ...now.m);
        pinch = now;
        return;
      }
      if (!press) return;
      if (!press.moved && Math.hypot(p[0] - press.p[0], p[1] - press.p[1]) < 5) return;
      press.moved = true;
      if (press.job) press.job.move(toWorld(p));
      else {
        el.classList.add('pan');
        view.x += p[0] - press.last[0];
        view.y += p[1] - press.last[1];
        applyView();
      }
      press.last = p;
    });

    function up(e) {
      if (!points.delete(e.pointerId)) return;
      if (pinch) {
        if (!points.size) pinch = null;
        return;
      }
      const done = press;
      if (!done) return;
      if (e.type === 'pointercancel') {
        cancel();
        return;
      }
      press = null;
      el.classList.remove('pan');
      if (!done.moved) {
        done.job?.cancel?.();
        hooks.tap?.(done.at, done.id);
      } else done.job?.end(toWorld(local(e)));
    }
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    el.addEventListener(
      'wheel',
      (e) => {
        if (!get().map || e.target.closest('#empty,#wait')) return;
        e.preventDefault();
        zoom(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004), ...local(e));
      },
      { passive: false }
    );
    $('#zoom').addEventListener('click', (e) => {
      const z = e.target.closest('button')?.dataset.z;
      if (z === 'fit') fit();
      else if (z) zoom(Number(z));
    });
    new ResizeObserver(fit).observe(el);

    return { draw, overlay, fit, reveal, view, busy: () => Boolean(press?.job), node: (id) => nodes.get(id) };
  }

  window.BattleBoard = { createBoard, C, esc, hex, face };
})();
