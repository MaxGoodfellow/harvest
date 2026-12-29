// DM screen. Every change goes into S, is drawn at once and then saved; the
// server passes it on to the players' screens.
(function () {
  const R = window.BattleRules;
  const { createBoard, C, esc, hex, face } = window.BattleBoard;
  const $ = (s) => document.querySelector(s);
  const { base, csrf } = document.body.dataset;
  const me = Math.random().toString(36).slice(2);
  const uid = () => `t${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`;
  const num = (v, lo, hi, fallback) => {
    const n = parseFloat(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
  };
  const speedOf = (v, fallback) => 5 * Math.round(num(v, 0, 500, fallback) / 5);
  const PC_COLORS = ['#2458b8', '#0b7a75', '#6b3fa0', '#2e7d32', '#8a5a00', '#ad2f6e'];
  const MON_COLORS = ['#a81f28', '#7a3b12', '#54402f', '#8b1e5b', '#3d4a55', '#5c5a0f'];
  const BLANK = { id: 'blank', name: 'Leeg grid', file: null, w: 1920, h: 1280, cell: 64, ox: 0, oy: 0 };

  let S = { map: null, toks: [], turn: null, round: 0, count: true, range: true, grid: true, gridC: '#000000', gridA: 45, live: true };
  let maps = [];
  let battle = null; // the open one: {id, name, onTable}; S is its state
  let library = []; // summaries of all battles, loaded when the library opens
  let version = 0;
  let ready = false;
  let history = [];
  let tab = 'fight';
  let sel = null;
  let queue = []; // tokens waiting to be placed with a tap
  let aligning = false;
  let alignN = 3;

  const tok = (id) => S.toks.find((t) => t.id === id);
  const curMap = () => (S.map === 'blank' ? BLANK : maps.find((m) => m.id === S.map) || null);
  const clamp = (t, x, y) => R.clamp(curMap(), t, x, y);

  /* ---------- server ---------- */
  let dirty = false;
  let saving = false;
  let timer = 0;
  let loggedOut = false;

  const api = (path, options = {}) =>
    fetch(`${base}/battle/api/${path}`, { ...options, headers: { 'X-CSRF-Token': csrf, ...options.headers } });

  function banner(text, reload) {
    const el = $('#conn');
    el.hidden = !text;
    el.textContent = text || '';
    if (reload) {
      const b = document.createElement('button');
      b.textContent = 'Opnieuw inloggen';
      b.onclick = () => window.location.reload();
      el.append(' ', b);
    }
  }
  function sessionGone() {
    $('#lib').close();
    loggedOut = true;
    banner('Je sessie is verlopen; je laatste wijziging is niet opgeslagen.', true);
  }

  // For everything except saving S: gives the answer, or null after telling
  // the DM what went wrong.
  async function send(method, path, body) {
    const res = await api(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    }).catch(() => null);
    if (res?.ok) return res.json();
    if (res?.status === 401 || res?.status === 403) sessionGone();
    else toast((await res?.json().catch(() => null))?.error || 'Dat lukt nu niet. Probeer het nog eens.');
    return null;
  }

  function save() {
    dirty = true;
    if (!saving) flush();
  }
  async function flush() {
    if (saving || !dirty || loggedOut) return;
    saving = true;
    dirty = false;
    clearTimeout(timer);
    try {
      const res = await api(`battles/${battle.id}/state`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ state: S, version, client: me }),
      });
      if (res.status === 401 || res.status === 403) sessionGone();
      else if (res.status === 409) {
        dirty = false;
        const snap = await res.json();
        const same = snap.battle.id === battle.id;
        take(snap);
        toast(same ? 'Dit gevecht was net in een ander venster gewijzigd. Je ziet nu die stand.' : 'Dat gevecht bestaat niet meer. Je ziet nu de tafel.');
      } else if (res.ok) {
        version = (await res.json()).version;
        banner('');
      } else throw new Error((await res.json().catch(() => ({}))).error || `fout ${res.status}`);
    } catch (err) {
      dirty = true;
      banner(`Opslaan lukt niet (${err.message}). Ik probeer het opnieuw.`);
      timer = setTimeout(flush, 2500);
      saving = false;
      return;
    }
    saving = false;
    if (dirty) flush();
  }

  // Another window's version, or another battle.
  function take(snap) {
    const before = S.map;
    const other = snap.battle.id !== battle?.id;
    battle = snap.battle;
    if (other) {
      sel = null;
      queue = [];
      aligning = false;
    }
    remembered();
    maps = snap.maps;
    S = snap.state;
    version = snap.version;
    history = [];
    queue = queue.filter(tok);
    paint();
    if (other || S.map !== before) board.fit();
  }

  // A battle in preparation is in the address, so a reload opens it again.
  function remembered() {
    window.history.replaceState(null, '', battle.onTable ? window.location.pathname : `?gevecht=${battle.id}`);
  }

  let events;
  function connect() {
    const id = battle?.id || new URLSearchParams(window.location.search).get('gevecht');
    events = new EventSource(`${base}/battle/api/events${id ? `?battle=${encodeURIComponent(id)}` : ''}`);
    events.onmessage = (e) => {
      const snap = JSON.parse(e.data);
      if (!ready || snap.battle.id !== battle.id) {
        const gone = ready;
        ready = true;
        dirty = false;
        take(snap);
        if (gone) toast('Dat gevecht bestaat niet meer. Je ziet nu de tafel.');
        return;
      }
      if (JSON.stringify(battle) !== JSON.stringify(snap.battle)) {
        battle = snap.battle;
        remembered();
        draw();
      }
      if (snap.client !== me && snap.version > version && !dirty && !saving && !board.busy()) take(snap);
      else if (JSON.stringify(maps) !== JSON.stringify(snap.maps)) {
        maps = snap.maps;
        draw();
      }
    };
    events.onerror = () => {
      if (events.readyState === EventSource.CLOSED && !loggedOut) setTimeout(connect, 3000);
    };
  }

  // Waits until the open battle is saved, so switching never loses anything.
  async function saved() {
    for (let i = 0; i < 100 && (dirty || saving); i += 1) await new Promise((done) => setTimeout(done, 50));
    if (!dirty && !saving) return true;
    toast('Je laatste wijziging is nog niet opgeslagen. Probeer het zo nog eens.');
    return false;
  }
  async function openBattle(id) {
    if (id === battle?.id) return true;
    if (!(await saved())) return false;
    events.close();
    ready = false;
    battle = { id, name: '', onTable: false };
    S = { ...S, map: null, toks: [], turn: null, round: 0 };
    history = [];
    sel = null;
    queue = [];
    aligning = false;
    connect();
    return true;
  }

  /* ---------- changes ---------- */
  function remember() {
    history.push(JSON.stringify(S));
    if (history.length > 60) history.shift();
  }
  function commit(fn) {
    if (!ready) return;
    remember();
    fn();
    save();
    draw();
  }
  function undo() {
    if (!history.length) return;
    const before = S.map;
    S = JSON.parse(history.pop());
    if (S.map !== 'blank' && S.map !== null && !curMap()) S.map = 'blank';
    queue = [];
    aligning = false;
    save();
    paint();
    if (S.map !== before) board.fit();
  }

  /* ---------- drawing the panes ---------- */
  let down = false;
  let want = false;
  addEventListener('pointerdown', () => (down = true), true);
  for (const n of ['pointerup', 'pointercancel']) {
    addEventListener(n, () => setTimeout(() => ((down = false), want && paint())), true);
  }
  // Deferred, and never between mouse down and up: otherwise a button would be
  // replaced under the pointer right after typing in a field.
  function draw() {
    want = true;
    setTimeout(() => want && !down && paint());
  }
  // Redrawing keeps the focus and what is being typed.
  function redraw(fn) {
    const active = document.activeElement;
    const id = active?.closest?.('#pfight,#pmap,.cards') && active.id;
    const typed = id && active.matches('input:not([type=checkbox])') && active.value !== active.defaultValue ? active.value : null;
    fn();
    const again = id && document.getElementById(id);
    if (again) {
      again.focus({ preventScroll: true });
      if (typed !== null) again.value = typed;
      else if (again.matches('input[type=number]')) again.select();
    }
  }
  function paint() {
    want = false;
    if (!tok(sel)) sel = null;
    queue = queue.filter(tok);
    for (const t of ['fight', 'add', 'map']) {
      $(`#p${t}`).hidden = t !== tab;
      $(`#tab-${t}`).setAttribute('aria-selected', t === tab);
    }
    const top = $('#pfight').scrollTop;
    redraw(() => {
      $('#pfight').innerHTML = fightPane();
      $('#pfight').scrollTop = top;
      $('#pmap').innerHTML = mapPane();
    });
    paintWhich();
    $('#undo').disabled = !history.length;
    $('#live').checked = S.live;
    $('#l-live').hidden = !battle?.onTable;
    $('#empty').hidden = !ready || Boolean(curMap());
    board.draw();
    hint();
  }

  let which = '';
  function paintWhich() {
    const html = !battle?.name
      ? ''
      : battle.onTable
        ? `<strong>${esc(battle.name)}</strong><small>Ligt op tafel${S.live ? '' : ', spelers zien een wachtscherm'}</small>`
        : `<strong>${esc(battle.name)}</strong><small>In voorbereiding, spelers zien dit niet</small>
          <div class="acts"><button class="main" data-a="table">Zet op tafel</button><button data-a="totable">Terug naar de tafel</button></div>`;
    $('#which').classList.toggle('prep', Boolean(battle?.name) && !battle.onTable);
    if (html !== which) $('#which').innerHTML = html;
    which = html;
  }

  const sizeOptions = (kind, size) =>
    Object.entries(R.SIZES)
      .filter(([k]) => kind === 'mon' || k === 'S' || k === 'M' || k === size)
      .map(([k, [name]]) => `<option value="${k}" ${k === size ? 'selected' : ''}>${k} (${name})</option>`)
      .join('');

  function fightPane() {
    if (!S.toks.length) {
      return `<p>Nog niemand op het bord. Voeg eerst je avonturiers toe; die gaan daarna vanzelf mee naar elk nieuw gevecht.</p>
        <button class="main" data-tab="add">Avonturier of monster toevoegen</button>`;
    }
    const now = tok(S.turn);
    const waiting = S.toks.filter((t) => t.x === null && !t.out);
    const hidden = S.toks.filter((t) => t.hidden);
    let html = '';
    if (now) {
      const pips = Array.from(
        { length: Math.max(now.max, now.act) },
        (_, i) =>
          `<button id="pip${i}" data-a="pip" data-i="${i}" class="${i < now.act ? 'on' : ''}" aria-label="Actie ${i + 1}, ${i < now.act ? 'beschikbaar' : 'gebruikt'}"><span></span></button>`
      ).join('');
      html += `<div id="turn"><p>Ronde ${S.round}${now.hidden ? ', verborgen voor spelers' : ''}</p><h2>${esc(R.label(now))}</h2>
        <div class="two"><div>Acties over: ${now.act}<div class="pips">${pips}</div></div>
        <div class="right">Kan nog lopen<div class="ft"><button id="ftm" data-a="ft" data-i="-5" aria-label="5 feet minder" ${R.available(now) < 5 ? 'disabled' : ''}>−5</button><strong>${R.available(now)} ft</strong><button id="ftp" data-a="ft" data-i="5" aria-label="5 feet meer">+5</button></div></div></div>
        <p>${now.move ? `Nog ${now.move} ft in deze Stride, daarna ${now.speed} ft per actie.` : `${now.speed} ft per actie.`}</p>
        <label><input type="checkbox" id="count" ${S.count ? 'checked' : ''}>Verplaatsen kost beweging</label>
        <button class="main" data-a="next" id="next" title="Toets N">Volgende beurt</button></div>`;
    } else html += '<div class="start"><button class="main" data-a="start">Start gevecht</button></div>';
    const extra = [];
    if (S.toks.some((t) => t.kind === 'mon' && t.init === null)) extra.push('<button data-a="roll" id="roll">Rol initiatief voor monsters</button>');
    if (waiting.length && curMap()) extra.push(`<button data-a="placeall" id="placeall">Plaats op de kaart (${waiting.length})</button>`);
    if (hidden.length > 1) extra.push(`<button data-a="showall" id="showall">Toon alle verborgen monsters (${hidden.length})</button>`);
    if (extra.length) html += `<div class="start gap">${extra.join('')}</div>`;
    return `${html}<ol>${R.order(S.toks).map(row).join('')}</ol>`;
  }

  function row(t) {
    const id = esc(t.id);
    const open = t.id === sel;
    const where = t.out ? 'uitgeschakeld' : t.x === null ? 'niet geplaatst' : t.hidden ? 'verborgen voor spelers' : t.kind === 'pc' ? 'avonturier' : 'monster/NPC';
    return `<li class="${t.id === S.turn ? 'now' : ''} ${open ? 'open' : ''} ${t.out ? 'outd' : ''}" style="--c:${hex(t.color, '#444444')}"><div class="row" data-id="${id}">
      <input type="number" step="any" id="i-${id}" data-f="init" value="${t.init ?? ''}" placeholder="–" aria-label="Initiatief ${esc(R.label(t))}">
      <span class="dot ${t.kind}">${esc(face(t))}</span>
      <button class="nm" id="n-${id}" aria-expanded="${open}">${esc(R.label(t))}<small>${t.size}, ${where}</small></button>
      <div class="st"><span aria-label="${t.act} acties over">${'◆'.repeat(t.act)}${'◇'.repeat(Math.max(0, t.max - t.act))}</span><br>${R.available(t)} ft</div></div>${open ? editor(t, id) : ''}</li>`;
  }

  const editor = (t, id) => `<div class="edit" data-id="${id}"><div class="f">
    <label class="wide">Naam${t.kind === 'mon' ? ' (zien spelers ook)' : ''}<input id="e-${id}-name" data-f="name" maxlength="150" value="${esc(t.name)}"></label>
    ${t.kind === 'mon' ? `<label>Volgnummer<input id="e-${id}-nr" data-f="nr" type="number" min="1" value="${t.nr ?? ''}" placeholder="geen"></label>` : ''}
    <label>Grootte<select id="e-${id}-size" data-f="size">${sizeOptions(t.kind, t.size)}</select></label>
    <label>Speed (ft)<input id="e-${id}-speed" data-f="speed" type="number" min="0" step="5" value="${t.speed}"></label>
    <label>Acties per beurt<input id="e-${id}-max" data-f="max" type="number" min="0" max="6" value="${t.max}"></label>
    ${t.kind === 'mon' ? `<label>Initiatiefbonus<input id="e-${id}-mod" data-f="mod" type="number" value="${t.mod}"></label>` : ''}</div>
    <div class="sw">${(t.kind === 'pc' ? PC_COLORS : MON_COLORS).map((c, k) => `<button id="c-${id}-${k}" data-a="color" data-c="${c}" style="--c:${c}" aria-label="Kleur ${k + 1}" aria-pressed="${c === t.color}"></button>`).join('')}</div>
    <div class="acts">${curMap() ? `<button data-a="${t.x === null ? 'place' : 'lift'}">${t.x === null ? 'Plaatsen' : 'Van de kaart'}</button>` : ''}
      ${t.kind === 'mon' ? `<button data-a="hide">${t.hidden ? 'Toon aan spelers' : 'Verberg voor spelers'}</button>` : ''}
      <button data-a="out">${t.out ? 'Doet weer mee' : 'Uitgeschakeld'}</button><button data-a="del">Verwijderen</button></div>
    ${t.creature_id ? `<div class="acts links"><a href="${base}/calculator?creatureId=${Number(t.creature_id)}" target="_blank" rel="noopener">Harvest check</a><a href="${base}/monsters/${Number(t.creature_id)}" target="_blank" rel="noopener">Monster in Harvest</a></div>` : ''}</div>`;

  const r2 = (n) => Math.round(n * 100) / 100;
  function mapPane() {
    const m = curMap();
    const blank = !m || m.id === 'blank';
    return `<section><h2>Plattegrond</h2>
      ${maps.length ? `<label class="lab">Kaart van dit gevecht<select id="m-pick">${m ? '' : '<option value="" selected disabled>Kies een kaart</option>'}<option value="blank" ${m && blank ? 'selected' : ''}>Leeg grid</option>${maps.map((x) => `<option value="${Number(x.id)}" ${x.id === S.map ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}
      <div class="acts"><button class="main" data-a="pick" id="m-new">Plattegrond inladen</button>${blank ? '' : '<button data-a="delmap" id="m-del">Verwijder deze kaart</button>'}</div>
      <p class="dim">Wil je iets voorbereiden zonder dat spelers het zien? Maak dan een nieuw gevecht in de bibliotheek.</p></section>
    ${
      blank
        ? ''
        : `<section><h2>Grid gelijkleggen</h2>
      <p>Staan er al vakjes op de kaart? Sleep een vierkant over een blok van precies zoveel vakjes. Een groter blok is nauwkeuriger.</p>
      <div class="f"><label>Blok van<select id="m-n">${[1, 2, 3, 4, 5, 8, 10].map((n) => `<option value="${n}" ${n === alignN ? 'selected' : ''}>${n} bij ${n}</option>`).join('')}</select></label><button data-a="align" id="m-cal" class="end">Sleep op kaart</button></div>
      <p>Geen vakjes op de kaart? Vul in hoeveel vakjes van 5 ft hij breed is.</p>
      <div class="f"><label>Vakjes breed<input id="m-cols" data-m="cols" type="number" min="2" max="400" step="any" value="${r2(m.w / m.cell)}"></label><label>Vakje (pixels)<input id="m-cell" data-m="cell" type="number" min="8" step="any" value="${r2(m.cell)}"></label>
      <label>Naar rechts (px)<input id="m-ox" data-m="ox" type="number" step="any" value="${r2(m.ox)}"></label><label>Omlaag (px)<input id="m-oy" data-m="oy" type="number" step="any" value="${r2(m.oy)}"></label></div></section>`
    }
    <section><h2>Weergave</h2><label class="chk"><input type="checkbox" id="v-grid" ${S.grid ? 'checked' : ''}>Gridlijnen tonen</label><label class="chk"><input type="checkbox" id="v-range" ${S.range ? 'checked' : ''}>Loopbereik tonen tijdens een beurt</label>
      <div class="f"><label>Lijnkleur<select id="v-col"><option value="#000000" ${S.gridC === '#000000' ? 'selected' : ''}>Zwart</option><option value="#ffffff" ${S.gridC === '#ffffff' ? 'selected' : ''}>Wit</option></select></label><label>Sterkte (%)<input id="v-a" type="number" min="5" max="100" step="5" value="${Number(S.gridA)}"></label></div></section>`;
  }

  function hint() {
    const t = tok(queue[0]);
    const el = $('#hint');
    el.hidden = !(t || aligning);
    $('#board').classList.toggle('place', Boolean(t));
    $('#board').classList.toggle('cal', aligning);
    if (aligning) el.firstElementChild.textContent = `Sleep van hoek tot hoek over ${alignN} bij ${alignN} vakjes`;
    else if (t) el.firstElementChild.textContent = `Tik op een vakje voor ${R.label(t)}${queue.length > 1 ? ` (nog ${queue.length})` : ''}`;
  }
  let toastTimer;
  function toast(text) {
    const el = $('#toast');
    el.textContent = text;
    el.hidden = false;
    // The open library covers the board.
    const note = $('#lib-note');
    note.textContent = text;
    note.hidden = !$('#lib').open;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (el.hidden = note.hidden = true), 5000);
  }

  /* ---------- on the board ---------- */
  const taken = (t, x, y) =>
    S.toks.find((o) => o !== t && !o.out && o.x !== null && x < o.x + R.side(o) && o.x < x + R.side(t) && y < o.y + R.side(o) && o.y < y + R.side(t));

  // Square under the pointer; grab = where the token was picked up.
  function squareAt(t, at, grab) {
    const middle = (R.side(t) * C) / 2;
    const [gx, gy] = grab || [middle, middle];
    return clamp(t, Math.round((at[0] - gx) / C), Math.round((at[1] - gy) / C));
  }

  function ghost(t, x, y, ruler) {
    const n = R.side(t) * C;
    let html = `<rect x="${x * C}" y="${y * C}" width="${n}" height="${n}" fill="#fff6" stroke="#fff" stroke-width="3"/>`;
    if (ruler && (x !== t.x || y !== t.y)) {
      const paid = S.turn === t.id && S.count;
      const cost = R.moveCost(x - t.x, y - t.y, paid ? t.diag : 0);
      const tooFar = paid && cost > R.available(t);
      const color = tooFar ? '#a81f28' : '#0c2427';
      const s = 1 / board.view.z;
      const cx = x * C + n / 2;
      const text = `${cost} ft${tooFar ? ` (max ${R.available(t)})` : ''}`;
      const w = (text.length * 9 + 18) * s;
      const line = `M${t.x * C + n / 2} ${t.y * C + n / 2}L${cx} ${y * C + n / 2}`;
      html += `<path d="${line}" stroke="#fff" stroke-width="${7 * s}"/><path d="${line}" stroke="${color}" stroke-width="${4 * s}"/>
        <g transform="translate(${cx},${y * C - 20 * s})"><rect x="${-w / 2}" y="${-15 * s}" width="${w}" height="${28 * s}" rx="${5 * s}" fill="${color}"/><text text-anchor="middle" y="${5 * s}" fill="#fff" font-weight="700" font-size="${17 * s}">${text}</text></g>`;
    }
    board.overlay(html);
  }

  function moveTo(t, tx, ty) {
    const [x, y] = clamp(t, tx, ty);
    if (x === t.x && y === t.y) return board.overlay();
    const paid = S.turn === t.id && S.count;
    const cost = R.moveCost(x - t.x, y - t.y, t.diag);
    if (paid && cost > R.available(t)) {
      board.overlay();
      return toast(`${R.label(t)} kan nog ${R.available(t)} ft lopen, dit is ${cost} ft. Zet 'Verplaatsen kost beweging' uit om toch te verplaatsen.`);
    }
    const other = taken(t, x, y);
    commit(() => {
      if (paid) {
        t.diag += Math.min(Math.abs(x - t.x), Math.abs(y - t.y));
        R.spend(t, cost);
      }
      t.x = x;
      t.y = y;
    });
    if (other) toast(`Let op: ${R.label(other)} staat hier ook.`);
  }

  function dragToken(t, at) {
    const grab = [at[0] - t.x * C, at[1] - t.y * C];
    const node = board.node(t.id);
    const stop = () => node?.classList.remove('drag');
    return {
      move(now) {
        node?.classList.add('drag');
        ghost(t, ...squareAt(t, now, grab), true);
      },
      end(now) {
        stop();
        const current = tok(t.id);
        if (current) moveTo(current, ...squareAt(current, now, grab));
      },
      cancel() {
        stop();
        board.overlay();
      },
    };
  }

  function dragAlign(from) {
    const box = (to) => {
      const s = Math.max(Math.abs(to[0] - from[0]), Math.abs(to[1] - from[1]));
      return { x: to[0] < from[0] ? from[0] - s : from[0], y: to[1] < from[1] ? from[1] - s : from[1], s };
    };
    return {
      move(to) {
        const b = box(to);
        const k = b.s / alignN;
        let d = '';
        for (let i = 0; i <= alignN; i += 1) d += `M${b.x + i * k} ${b.y}v${b.s}M${b.x} ${b.y + i * k}h${b.s}`;
        const s = 1 / board.view.z;
        board.overlay(`<path d="${d}" stroke="#fff" stroke-width="${4 * s}"/><path d="${d}" stroke="#a81f28" stroke-width="${2 * s}"/>`);
      },
      end(to) {
        const m = curMap();
        const b = box(to);
        const scale = C / m.cell;
        const cell = b.s / alignN / scale;
        board.overlay();
        if (cell < 8) return toast('Sleep een groter vierkant.');
        aligning = false;
        const near = (v) => {
          const o = v % cell;
          return o < cell * 0.02 || o > cell * 0.98 ? 0 : o;
        };
        return setGrid(m, { cell, ox: near(b.x / scale + m.ox), oy: near(b.y / scale + m.oy) });
      },
      cancel: () => board.overlay(),
    };
  }

  const board = createBoard($('#board'), base, () => ({ ...S, map: curMap(), sel }), {
    start(at, id, e) {
      if (!ready) return undefined;
      if (aligning) return dragAlign(at);
      const t = !queue.length && e.button === 0 && tok(id);
      return t ? dragToken(t, at) : undefined;
    },
    tap(at, id) {
      if (aligning) return;
      const next = tok(queue[0]);
      if (next) {
        const [x, y] = squareAt(next, at);
        const other = taken(next, x, y);
        if (other) {
          toast(`Hier staat ${R.label(other)} al.`);
          return;
        }
        commit(() => {
          next.x = x;
          next.y = y;
          queue.shift();
        });
        return;
      }
      sel = id && id !== sel ? id : null;
      if (sel) tab = 'fight';
      draw();
      if (sel) setTimeout(() => $('#pfight li.open')?.scrollIntoView({ block: 'nearest' }), 40);
    },
    hover(at) {
      const next = !aligning && tok(queue[0]);
      if (next) ghost(next, ...squareAt(next, at));
    },
  });

  /* ---------- maps ---------- */
  const pullIn = () => {
    const outside = S.toks.some((t) => t.x !== null && String(clamp(t, t.x, t.y)) !== String([t.x, t.y]));
    if (outside) commit(() => S.toks.forEach((t) => t.x !== null && ([t.x, t.y] = clamp(t, t.x, t.y))));
  };
  async function setGrid(m, grid) {
    Object.assign(m, grid);
    paint();
    board.fit();
    pullIn();
    const res = await api(`maps/${m.id}/grid`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(grid),
    }).catch(() => null);
    if (!res?.ok) toast('Het grid is niet opgeslagen. Probeer het nog eens.');
  }
  function useMap(id) {
    const had = S.toks.some((t) => t.x !== null);
    queue = [];
    aligning = false;
    commit(() => {
      S.map = id;
      S.toks.forEach((t) => (t.x = t.y = null));
    });
    paint();
    board.fit();
    if (had) toast('Andere kaart: iedereen staat klaar om opnieuw te plaatsen.');
  }

  // A size in the file name ("cave 30x18.png") or a common number of pixels per square.
  function guessCell(name, w, h) {
    const m = /(\d{1,3})\s*[x×]\s*(\d{1,3})/i.exec(name);
    if (m && +m[1] >= 4 && +m[2] >= 4 && Math.abs(w / m[1] / (h / m[2]) - 1) < 0.04) return w / m[1];
    const usual = [140, 100, 70, 150, 72, 64, 50, 128, 200, 256];
    return usual.find((c) => w % c === 0 && h % c === 0 && w / c >= 8 && w / c <= 80) || Math.max(8, w / 24);
  }
  // Puts an image in the library -> {map, found, w, h, cell}, or null.
  async function upload(file) {
    try {
      const bitmap = await createImageBitmap(file).catch(() => null);
      if (!bitmap) {
        toast(`${file.name || 'Deze afbeelding'} kan niet worden gelezen. Gebruik PNG, JPG, WebP of GIF.`);
        return null;
      }
      const { width: w, height: h } = bitmap;
      const found = window.detectGrid(bitmap);
      bitmap.close();
      const grid = found || { cell: guessCell(file.name || '', w, h), ox: 0, oy: 0 };
      for (const k of ['ox', 'oy']) if (grid[k] < 2.5 || grid.cell - grid[k] < 2.5) grid[k] = 0;
      const name = (file.name || 'Kaart').replace(/\.\w+$/, '').slice(0, 100) || 'Kaart';
      const res = await api(`maps?${new URLSearchParams({ name, w, h, ...grid })}`, { method: 'POST', headers: { 'Content-Type': file.type || 'application/octet-stream' }, body: file });
      if (res.status === 401 || res.status === 403) {
        sessionGone();
        return null;
      }
      if (res.status === 413) {
        toast('De server weigert dit bestand omdat het te groot is. Verklein de afbeelding, of verhoog client_max_body_size in nginx.');
        return null;
      }
      if (!res.ok) {
        toast(`Inladen mislukt: ${(await res.json().catch(() => ({}))).error || res.status}`);
        return null;
      }
      const map = await res.json();
      if (!maps.some((m) => m.id === map.id)) maps.push(map);
      return { map, found };
    } catch (err) {
      toast(`Inladen mislukt: ${err.message}`);
      return null;
    }
  }
  let busy = false;
  // With the library open, images are only added to it. Otherwise the first one
  // becomes the map of the open battle.
  async function loadFiles(list) {
    const files = [...(list || [])];
    if (!files.length || busy || !ready) return;
    busy = true;
    if ($('#lib').open) {
      const added = [];
      for (const [i, file] of files.entries()) {
        toast(files.length > 1 ? `Kaart ${i + 1} van ${files.length} wordt ingeladen…` : 'Kaart wordt ingeladen…');
        const done = await upload(file);
        if (done) added.push(done);
      }
      paintLibrary();
      const unsure = added.filter((a) => !a.found).map((a) => a.map.name);
      if (added.length === files.length) {
        toast(`${added.length === 1 ? 'Kaart toegevoegd' : `${added.length} kaarten toegevoegd`}.${unsure.length ? ` Geen vakjes herkend op ${unsure.join(', ')}: leg daar het grid nog gelijk.` : ''}`);
      } else if (added.length) toast(`${added.length} van de ${files.length} kaarten toegevoegd; de rest is niet gelukt.`);
    } else {
      toast('Kaart wordt ingeladen…');
      const target = battle.id;
      const done = await upload(files[0]);
      if (done && battle.id === target && ready) {
        const { map, found } = done;
        tab = 'map';
        useMap(map.id);
        toast(found ? `Grid herkend: ongeveer ${Math.round(map.w / map.cell)} bij ${Math.round(map.h / map.cell)} vakjes. Klopt het niet, leg het dan zelf gelijk.` : 'Kaart geladen. Leg nu het grid gelijk.');
      }
    }
    busy = false;
  }
  $('#file').onchange = (e) => {
    loadFiles(e.target.files);
    e.target.value = '';
  };
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    loadFiles(e.dataTransfer?.files);
  });
  addEventListener('paste', (e) => {
    const image = [...(e.clipboardData?.files || [])].find((f) => /^image\//.test(f.type));
    if (image) loadFiles([image]);
  });

  /* ---------- library ---------- */
  const thumb = (id) => {
    const m = maps.find((x) => x.id === id);
    return m ? `<img src="${esc(base + m.file)}" alt="" loading="lazy" decoding="async">` : `<span class="nomap">${id === 'blank' ? 'Leeg grid' : 'Nog geen kaart'}</span>`;
  };
  const nameField = (kind, x) =>
    `<input id="${kind}-${Number(x.id)}" data-rename="${kind}" maxlength="100" value="${esc(x.name)}" aria-label="Naam van ${kind === 'battle' ? 'dit gevecht' : 'deze kaart'}">`;

  function battleCard(b) {
    const monsters = b.monsters.map((m) => esc(m.count > 1 ? `${m.count}× ${m.name}` : m.name)).join(', ');
    return `<article data-lib="${Number(b.id)}" class="${b.onTable ? 'live' : ''}">${thumb(b.map)}
      <div>${nameField('battle', b)}
      <p>${b.onTable ? '<strong>Op tafel.</strong> ' : ''}${b.round ? `Ronde ${Number(b.round)}. ` : ''}${monsters || 'Nog geen monsters'}</p>
      <div class="acts"><button id="open-${Number(b.id)}" data-a="open">${b.id === battle?.id ? 'Verder' : 'Openen'}</button>
      ${b.onTable ? '' : `<button id="table-${Number(b.id)}" data-a="table">Zet op tafel</button>`}<button id="copy-${Number(b.id)}" data-a="copy">Kopie</button>
      ${b.onTable ? '' : `<button id="delb-${Number(b.id)}" data-a="delbattle">Verwijderen</button>`}</div></div></article>`;
  }
  function mapCard(m) {
    const used = library.filter((b) => b.map === m.id).length;
    return `<article data-lib="${Number(m.id)}">${thumb(m.id)}
      <div>${nameField('map', m)}
      <p>${Math.round(m.w / m.cell)} bij ${Math.round(m.h / m.cell)} vakjes${used ? `, in ${used} ${used === 1 ? 'gevecht' : 'gevechten'}` : ''}</p>
      <div class="acts"><button id="with-${Number(m.id)}" data-a="withmap">Nieuw gevecht</button>${used ? '' : `<button id="delm-${Number(m.id)}" data-a="delfrom">Verwijderen</button>`}</div></div></article>`;
  }
  let libHtml = '';
  function paintLibrary() {
    const battles = library.map(battleCard).join('');
    const mapCards = [...maps].reverse().map(mapCard).join('') || '<p>Nog geen kaarten.</p>';
    if (battles + mapCards !== libHtml) {
      libHtml = battles + mapCards;
      redraw(() => {
        $('#lib-battles').innerHTML = battles;
        $('#lib-maps').innerHTML = mapCards;
      });
    }
    const pick = $('#b-map');
    const { value } = pick;
    pick.innerHTML = `<option value="">Later kiezen</option><option value="blank">Leeg grid</option>${[...maps].reverse().map((m) => `<option value="${Number(m.id)}">${esc(m.name)}</option>`).join('')}`;
    pick.value = value;
    if (pick.selectedIndex < 0) pick.value = '';
  }
  async function loadLibrary() {
    const list = await send('GET', 'battles');
    if (list) library = list;
    paintLibrary();
  }
  async function newBattle(options) {
    if (!(await saved())) return; // the party comes from the table as it is now
    const made = await send('POST', 'battles', options);
    if (!made || !(await openBattle(made.id))) return;
    tab = options.map ? 'add' : 'fight';
    $('#lib').close();
    toast(`"${options.name}" staat klaar om voor te bereiden.`);
  }
  const libItem = (b) => Number(b.closest('[data-lib]').dataset.lib);
  $('#newbattle').onsubmit = async (e) => {
    e.preventDefault();
    const map = $('#b-map').value;
    const name = $('#b-name').value.trim();
    if (!name || !ready) return;
    await newBattle({ name, map: map === '' ? null : map === 'blank' ? map : Number(map) });
    if (!$('#lib').open) e.target.reset();
  };

  /* ---------- buttons ---------- */
  function sure(button, fn) {
    if (button.classList.contains('sure')) return fn();
    const text = button.textContent;
    button.classList.add('sure');
    button.textContent = 'Zeker weten?';
    return setTimeout(() => {
      button.classList.remove('sure');
      button.textContent = text;
    }, 3000);
  }
  function pickFiles(multiple) {
    $('#file').multiple = multiple;
    $('#file').click();
  }
  const actions = {
    library() {
      actions.stop();
      $('#lib').showModal();
      $('#lib-note').hidden = true;
      loadLibrary();
    },
    closelib: () => $('#lib').close(),
    pickmany: () => pickFiles(true),
    async open(b) {
      if (await openBattle(libItem(b))) $('#lib').close();
    },
    // From a library card, or for the battle that is open. Asks twice: the
    // players see the result at once.
    table: (b) =>
      sure(b, async () => {
        const id = b.closest('[data-lib]') ? libItem(b) : battle.id;
        if (!(await saved()) || !(await send('POST', `battles/${id}/table`)) || !(await openBattle(id))) return;
        tab = 'fight';
        $('#lib').close();
        toast('Dit gevecht ligt nu op tafel. Het vorige staat in de bibliotheek.');
      }),
    async totable() {
      const list = await send('GET', 'battles');
      if (list) openBattle(list.find((x) => x.onTable).id);
    },
    async copy(b) {
      const from = libItem(b);
      const name = `${library.find((x) => x.id === from).name.slice(0, 91)} (kopie)`;
      if ((await saved()) && (await send('POST', 'battles', { name, from }))) {
        await loadLibrary();
        toast(`"${name}" gemaakt.`);
      }
    },
    delbattle: (b) =>
      sure(b, async () => {
        const id = libItem(b);
        // Leave it first, back to the table.
        if (id === battle.id && !(await openBattle(library.find((x) => x.onTable).id))) return;
        if (await send('DELETE', `battles/${id}`)) loadLibrary();
      }),
    withmap(b) {
      const id = libItem(b);
      return newBattle({ name: maps.find((m) => m.id === id).name, map: id });
    },
    delfrom: (b) =>
      sure(b, async () => {
        const id = libItem(b);
        if (!(await send('DELETE', `maps/${id}`))) return;
        maps = maps.filter((m) => m.id !== id);
        loadLibrary();
      }),
    pick: () => pickFiles(false),
    blank: () => useMap('blank'),
    stop() {
      queue = [];
      aligning = false;
      board.overlay();
      hint();
    },
    next() {
      commit(() => R.advance(S));
      board.reveal(tok(S.turn));
    },
    start() {
      commit(() => {
        S.round = 1;
        S.toks.forEach(R.refill);
        const first = R.order(S.toks).find((t) => !t.out);
        if (first) R.begin(S, first);
        else S.round = 0;
      });
      board.reveal(tok(S.turn));
    },
    roll: () => commit(() => S.toks.forEach((t) => t.kind === 'mon' && t.init === null && (t.init = 1 + Math.floor(Math.random() * 20) + t.mod))),
    placeall() {
      queue = R.order(S.toks).filter((t) => t.x === null && !t.out).map((t) => t.id);
      aligning = false;
      hint();
    },
    showall: () => commit(() => S.toks.forEach((t) => (t.hidden = false))),
    pip(b) {
      const i = Number(b.dataset.i);
      commit(() => {
        const t = tok(S.turn);
        // Any other action ends the current Stride, so its leftover feet are lost.
        if (i < t.act) Object.assign(t, { act: i, move: 0 });
        else t.act = i + 1;
      });
    },
    ft(b) {
      commit(() => {
        const t = tok(S.turn);
        if (b.dataset.i < 0) R.spend(t, 5);
        else {
          t.move += 5;
          if (t.speed && t.move >= t.speed && t.act < t.max) {
            t.move -= t.speed;
            t.act += 1;
          }
        }
      });
    },
    color: (b, t) => commit(() => (t.color = b.dataset.c)),
    place(b, t) {
      queue = [t.id];
      aligning = false;
      hint();
    },
    lift: (b, t) => commit(() => (t.x = t.y = null)),
    hide: (b, t) => commit(() => (t.hidden = !t.hidden)),
    out: (b, t) => commit(() => (t.out = !t.out)),
    del(b, t) {
      commit(() => {
        if (S.turn === t.id) {
          R.advance(S);
          if (S.turn === t.id) Object.assign(S, { turn: null, round: 0 });
        }
        S.toks = S.toks.filter((o) => o.id !== t.id);
        sel = null;
      });
      toast(`${R.label(t)} verwijderd. Je kunt dit ongedaan maken.`);
    },
    align() {
      aligning = true;
      queue = [];
      hint();
    },
    delmap: (b) =>
      sure(b, async () => {
        const { id } = curMap();
        // Refused while another battle in the library uses it.
        if (!(await send('DELETE', `maps/${id}?battle=${battle.id}`))) return;
        useMap('blank');
        history = [];
        maps = maps.filter((m) => m.id !== id);
        paint();
      }),
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (b?.dataset.tab) {
      tab = b.dataset.tab;
      paint();
      return;
    }
    if (b?.dataset.a) {
      if (ready) actions[b.dataset.a](b, tok(b.closest('[data-id]')?.dataset.id));
      return;
    }
    const line = e.target.closest('.row');
    if (line && !e.target.matches('input')) {
      sel = sel === line.dataset.id ? null : line.dataset.id;
      paint();
      board.reveal(tok(sel));
    }
  });
  $('#undo').onclick = undo;
  $('#live').onchange = (e) => {
    commit(() => (S.live = e.target.checked));
    toast(S.live ? 'Spelers zien de tafel weer.' : 'Spelers zien nu een wachtscherm.');
  };
  $('#fresh').onclick = (e) =>
    ready &&
    sure(e.currentTarget, () => {
      queue = [];
      tab = 'fight';
      commit(() => {
        S.toks = R.freshParty(S.toks);
        Object.assign(S, { turn: null, round: 0 });
      });
      toast('Monsters weg, avonturiers staan klaar.');
    });

  /* ---------- fields ---------- */
  const setField = {
    init: (t, v) => (t.init = v === '' ? null : num(v, -99, 999, null)),
    name: (t, v) => (t.name = v.trim() || t.name),
    nr: (t, v) => (t.nr = v === '' ? null : Math.round(num(v, 1, 999, 1))),
    size(t, v) {
      t.size = v;
      if (t.x !== null && curMap()) [t.x, t.y] = clamp(t, t.x, t.y);
    },
    speed(t, v) {
      t.speed = speedOf(v, t.speed);
      t.move = Math.min(t.move, t.speed);
    },
    mod: (t, v) => (t.mod = Math.round(num(v, -20, 99, 0))),
    max(t, v) {
      const n = Math.round(num(v, 0, 6, 3));
      t.act = Math.min(6, Math.max(0, t.act + n - t.max));
      t.max = n;
    },
  };
  document.addEventListener('change', (e) => {
    const el = e.target;
    const v = el.value;
    if (el.dataset.rename) {
      const kind = el.dataset.rename;
      const id = libItem(el);
      const item = (kind === 'map' ? maps : library).find((x) => x.id === id);
      const name = v.trim();
      if (!name) el.value = item.name;
      else {
        send('PATCH', `${kind}s/${id}`, { name }).then((ok) => {
          if (ok) item.name = name;
          paintLibrary();
        });
      }
    } else if (el.dataset.f) {
      const t = tok(el.closest('[data-id]').dataset.id);
      if (t) commit(() => setField[el.dataset.f](t, v));
    } else if (el.dataset.m) {
      const m = curMap();
      const k = el.dataset.m;
      const n = parseFloat(v);
      if (!Number.isFinite(n) || (k === 'cols' && (n < 2 || m.w / n < 8)) || (k === 'cell' && n < 8)) draw();
      else if (k === 'cols') setGrid(m, { cell: m.w / n, ox: 0, oy: 0 });
      else if (k === 'cell') setGrid(m, { cell: n, ox: m.ox % n, oy: m.oy % n });
      else setGrid(m, { cell: m.cell, ox: m.ox, oy: m.oy, [k]: ((n % m.cell) + m.cell) % m.cell });
    } else if (el.id === 'm-pick') useMap(v === 'blank' ? v : Number(v));
    else if (el.id === 'm-n') alignN = Number(v);
    else if (el.id === 'count') commit(() => (S.count = el.checked));
    else if (el.id === 'v-grid') commit(() => (S.grid = el.checked));
    else if (el.id === 'v-range') commit(() => (S.range = el.checked));
    else if (el.id === 'v-col') commit(() => (S.gridC = v));
    else if (el.id === 'v-a') commit(() => (S.gridA = num(v, 5, 100, 45)));
    else if (el.name === 'kind') kindForm();
  });

  /* ---------- adding, with the Harvest monsters ---------- */
  let creature = null;
  let results = [];
  let searchTimer;
  let searchNr = 0;
  const isMon = () => $('#k-mon').checked;
  const signed = (n) => (n === null ? '?' : n >= 0 ? `+${n}` : n);

  function link(c) {
    creature = c;
    const el = $('#linked');
    el.hidden = !c;
    if (c) el.textContent = `Uit Harvest: level ${c.level}, ${c.creature_type}. Speed ${c.speed_note || (c.speed_ft === null ? 'onbekend, 25 ingevuld' : `${c.speed_ft} ft`)}. Perception ${signed(c.perception)}.`;
  }
  function showResults(list) {
    results = list;
    const el = $('#found');
    el.hidden = !list.length;
    el.innerHTML = list
      .map((c, i) => `<button type="button" data-pick="${i}">${esc(c.name)}<small>Level ${c.level}, ${c.size}, ${esc(c.creature_type)}${c.speed_note ? `, ${esc(c.speed_note)}` : ''}</small></button>`)
      .join('');
  }
  function kindForm() {
    const mon = isMon();
    const size = $('#a-size').value || 'M';
    $('#a-size').innerHTML = sizeOptions(mon ? 'mon' : 'pc', mon || size === 'S' ? size : 'M');
    for (const id of ['#l-mod', '#l-count', '#l-hid']) $(id).hidden = !mon;
    $('#l-name').textContent = mon ? 'Zoek in Harvest of typ een eigen naam' : 'Naam';
    $('#a-note').textContent = mon
      ? 'Bij meer dan één krijgen ze vanzelf een volgnummer. Laat initiatief leeg om het straks te laten rollen.'
      : 'Avonturiers die op tafel liggen gaan vanzelf mee naar elk nieuw gevecht.';
    showResults([]);
    link(null);
  }
  $('#a-name').oninput = () => {
    link(null);
    clearTimeout(searchTimer);
    const q = $('#a-name').value.trim();
    searchNr += 1;
    const nr = searchNr;
    if (!isMon() || q.length < 2) {
      showResults([]);
      return;
    }
    searchTimer = setTimeout(async () => {
      const res = await api(`monsters?q=${encodeURIComponent(q)}`).catch(() => null);
      if (nr !== searchNr) return;
      if (res?.status === 401) sessionGone();
      showResults(res?.ok ? await res.json() : []);
    }, 180);
  };
  $('#found').onclick = (e) => {
    const c = results[e.target.closest('button')?.dataset.pick];
    if (!c) return;
    searchNr += 1;
    $('#a-name').value = c.name;
    $('#a-size').value = c.size;
    $('#a-speed').value = c.speed_ft ?? 25;
    $('#a-mod').value = c.perception ?? 0;
    link(c);
    showResults([]);
    $('#a-count').focus();
    $('#a-count').select();
  };
  $('#add').onsubmit = (e) => {
    e.preventDefault();
    const name = $('#a-name').value.trim();
    if (!name || !ready) return;
    const mon = isMon();
    const n = mon ? Math.round(num($('#a-count').value, 1, 30, 1)) : 1;
    const init = $('#a-init').value;
    const ids = [];
    commit(() => {
      const same = S.toks.filter((t) => t.kind === 'mon' && t.name.toLowerCase() === name.toLowerCase());
      const numbered = mon && (n > 1 || same.length > 0);
      let nr = Math.max(0, ...same.map((t) => t.nr || 0));
      if (numbered) same.filter((t) => !t.nr).forEach((t) => (t.nr = nr += 1));
      const palette = mon ? MON_COLORS : PC_COLORS;
      const used = mon ? new Set(S.toks.filter((t) => t.kind === 'mon').map((t) => t.name.toLowerCase())).size : S.toks.filter((t) => t.kind === 'pc').length;
      for (let i = 0; i < n; i += 1) {
        const t = {
          id: uid(),
          kind: mon ? 'mon' : 'pc',
          creature_id: mon && creature ? creature.id : null,
          name,
          nr: numbered ? (nr += 1) : null,
          size: $('#a-size').value,
          speed: speedOf($('#a-speed').value, 25),
          init: init === '' ? null : num(init, -99, 999, null),
          mod: mon ? Math.round(num($('#a-mod').value, -20, 99, 0)) : 0,
          max: 3,
          act: 3,
          move: 0,
          diag: 0,
          x: null,
          y: null,
          out: false,
          hidden: mon && $('#a-hid').checked,
          color: (mon && same[0]?.color) || palette[used % palette.length],
        };
        S.toks.push(t);
        ids.push(t.id);
      }
    });
    if (curMap()) {
      queue = queue.concat(ids);
      hint();
    } else toast(`${name} toegevoegd. Plaatsen kan zodra er een kaart ligt.`);
    searchNr += 1;
    showResults([]);
    link(null);
    $('#a-name').value = '';
    $('#a-init').value = '';
    $('#a-count').value = 1;
    $('#a-name').focus({ preventScroll: true });
  };

  addEventListener('keydown', (e) => {
    if ($('#lib').open) return;
    if (e.target.matches?.('input,select')) {
      if (e.key === 'Enter' && e.target.dataset.f === 'init') {
        e.preventDefault();
        const all = [...document.querySelectorAll('[data-f=init]')];
        const next = all[all.indexOf(e.target) + 1];
        if (next) next.focus();
        else e.target.blur();
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      undo();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') actions.stop();
    else if (e.key.toLowerCase() === 'n' && S.turn && !e.repeat) actions.next();
    else {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      const t = tok(sel) || tok(S.turn);
      if (d && t && t.x !== null && curMap()) {
        e.preventDefault();
        moveTo(t, t.x + d[0], t.y + d[1]);
      }
    }
  });
  addEventListener('beforeunload', (e) => {
    if ((dirty || saving) && !loggedOut) e.preventDefault();
  });

  kindForm();
  paint();
  connect();
})();
