// Players' screen: shows what the server sends, nothing to change here.
(function () {
  const R = window.BattleRules;
  const { createBoard, esc, hex, face } = window.BattleBoard;
  const $ = (s) => document.querySelector(s);
  const base = document.body.dataset.base;
  let S = { live: false, map: null, toks: [] };
  let turnSeen = null;
  const board = createBoard($('#board'), base, () => S);
  $('#board').classList.add('glide');

  function list() {
    const now = S.toks.find((t) => t.id === S.turn);
    let html = '';
    if (now || S.dmTurn) {
      html += `<div id="turn"><p>Aan de beurt</p><h2>${now ? esc(R.label(now)) : 'De DM'}</h2>`;
      if (now?.kind === 'pc') {
        html += `<div class="two"><div>Acties over: ${now.act}<div class="pips">${Array.from({ length: Math.max(now.max, now.act) }, (_, i) => `<div class="${i < now.act ? 'on' : ''}"><span></span></div>`).join('')}</div></div>
          <div class="right">Kan nog lopen<div class="ft"><strong>${R.available(now)} ft</strong></div></div></div>`;
      }
      html += '</div>';
    }
    html += `<ol>${S.toks
      .map(
        (t) => `<li class="${t.id === S.turn ? 'now' : ''} ${t.out ? 'outd' : ''}" style="--c:${hex(t.color, '#444444')}"><div class="row">
        <span class="in">${t.kind === 'pc' ? esc(t.init ?? '–') : ''}</span><span class="dot ${t.kind}">${esc(face(t))}</span>
        <span class="nm"><strong>${esc(R.label(t))}</strong>${t.out ? '<small>uitgeschakeld</small>' : ''}</span>
        <div class="st">${t.kind === 'pc' ? `<span>${'◆'.repeat(t.act)}${'◇'.repeat(Math.max(0, t.max - t.act))}</span><br>${R.available(t)} ft` : ''}</div></div></li>`
      )
      .join('')}</ol>`;
    if (!S.toks.length && S.live) html = '<p>Er staat nog niemand op tafel.</p>';
    $('#pfight').innerHTML = html;
    $('#round').textContent = S.round ? `Ronde ${S.round}` : '';
  }

  function draw() {
    const wait = $('#wait');
    wait.hidden = Boolean(S.live && S.map);
    wait.querySelector('p').textContent = S.live ? 'Er ligt nog geen kaart op tafel.' : 'De DM bereidt iets voor.';
    list();
    board.draw();
    if (S.turn !== turnSeen) {
      turnSeen = S.turn;
      board.reveal(S.toks.find((t) => t.id === S.turn));
    }
  }

  // The browser reconnects by itself and then gets the full current state.
  let warn = 0;
  function connect() {
    const source = new EventSource(`${base}/table/events`);
    source.onmessage = (e) => {
      clearTimeout(warn);
      warn = 0;
      $('#conn').hidden = true;
      S = JSON.parse(e.data);
      draw();
    };
    source.onerror = () => {
      warn ||= setTimeout(() => ($('#conn').hidden = false), 1500);
      // After an error reply (app restarting behind nginx) the browser gives up.
      if (source.readyState === EventSource.CLOSED) setTimeout(connect, 3000);
    };
  }
  draw();
  connect();
})();
