'use strict';

/** Overlayets DOM-logik. Alt udseende ligger i overlay.css og styres af klasser/data-*. */
(() => {
  const SLOT_COUNT = 16;
  const HEIGHTS = [180, 270, 360, 540, 720, 1080];
  const LEAVE_MS = 250; // Skal være mindst lige så lang som udtoningen i overlay.css.
  const OFFLINE_GRACE_MS = 3000;

  const params = new URLSearchParams(location.search);
  const slotParam = Number(params.get('slot'));
  const fixedSlot =
    Number.isInteger(slotParam) && slotParam >= 1 && slotParam <= SLOT_COUNT ? slotParam : null;
  const mode = fixedSlot ? 'slot' : params.get('mode') === 'slots' ? 'slots' : 'grid';
  /** null = følg indstillingen i panelet. */
  const flag = (name) => (['0', '1'].includes(params.get(name)) ? params.get(name) : null);
  const labelsOverride = flag('labels');
  const borderOverride = flag('border');
  /** ?mode=slots&count=12 låser antallet af pladser; ellers bestemmer serveren. */
  const countParam = Number(params.get('count'));
  const fixedCount =
    Number.isInteger(countParam) && countParam >= 1 && countParam <= SLOT_COUNT ? countParam : null;

  const body = document.body;
  const stage = document.getElementById('stage');
  const template = document.getElementById('tile-template');
  const streams = new Map(); // participantId -> MediaStream
  const slotTiles = new Map(); // slotnummer -> tile (faste, fjernes aldrig)
  const gridTiles = new Map(); // participantId -> tile

  body.dataset.mode = mode;
  const faceFilters = new DWO.FaceFilters({ log: (...args) => socket.log(...args) });

  // --- Felter -----------------------------------------------------------------

  function createTile() {
    const el = template.content.firstElementChild.cloneNode(true);
    const video = el.querySelector('[data-role="video"]');
    const tile = { el, video, name: el.querySelector('[data-field="name"]'), participantId: null };
    tile.filter = el.querySelector('[data-role="filter"]');
    const reveal = () => el.classList.toggle('is-visible', Boolean(video.srcObject));
    video.addEventListener('loadeddata', reveal);
    video.addEventListener('playing', reveal);
    return tile;
  }

  function attachStream(tile) {
    const stream = (tile.participantId && streams.get(tile.participantId)) || null;
    if (tile.video.srcObject === stream) return;
    tile.el.classList.remove('is-visible');
    tile.video.srcObject = stream; // null rydder billedet, så intet kan fryse fast.
    if (stream) tile.video.play().catch(() => {});
  }

  function updateTile(tile, participant) {
    const { el } = tile;
    tile.participantId = participant ? participant.id : null;
    el.classList.toggle('is-empty', !participant);
    el.classList.toggle('is-speaking', Boolean(participant && participant.speaking));
    el.dataset.participantId = participant ? participant.id : '';
    el.dataset.source = participant ? participant.source : '';
    el.dataset.kind = participant ? participant.kind : '';
    tile.name.textContent = participant ? participant.name : '';
    attachStream(tile);
    faceFilters.set(tile.filter, tile.video, participant ? participant.filter : null);
    tile.hasFilter = Boolean(participant && participant.filter);
    el.classList.toggle('is-connecting', Boolean(participant && !tile.video.srcObject));
  }

  /**
   * Hvor mange felter i bredden (cols) og højden (rows) et layout skal have plads til.
   * `size` vælger den største feltstørrelse i overlay.css.
   */
  function geometry(layout, count) {
    const n = Math.max(1, count);
    const size = (value, few, some) => (value <= few ? 'few' : value <= some ? 'some' : 'many');
    const lines = n <= 6 ? 1 : Math.max(2, Math.ceil(n / 8));
    switch (layout) {
      case 'left-column':
      case 'right-column':
        return { cols: lines, rows: Math.ceil(n / lines), size: size(n, 6, 9) };
      case 'block-left':
      case 'block-right': {
        const cols = n <= 6 ? 2 : n <= 9 ? 3 : 4;
        return { cols, rows: Math.ceil(n / cols), size: size(n, 6, 9) };
      }
      case 'sides':
        return { cols: 2, rows: Math.ceil(n / 2), size: size(n, 6, 9) };
      case 'corners': {
        const perCorner = Math.ceil(n / 4);
        const cols = perCorner === 1 ? 1 : 2;
        return { cols: cols * 2, rows: Math.ceil(perCorner / cols) * 2, size: size(n, 4, 8) };
      }
      case 'grid': {
        const cols = Math.ceil(Math.sqrt(n));
        return { cols, rows: Math.ceil(n / cols), size: 'few' };
      }
      case 'spotlight': {
        const rest = Math.max(1, n - 1); // Kolonnen ved siden af det store kamera.
        const cols = rest <= 4 ? 1 : rest <= 8 ? 2 : Math.max(3, Math.ceil(rest / 5));
        return { cols, rows: Math.ceil(rest / cols), size: size(rest, 4, 8) };
      }
      default:
        return { cols: Math.ceil(n / lines), rows: lines, size: size(n, 6, 9) };
    }
  }

  function setGeometry(layout, count) {
    const { cols, rows, size } = geometry(layout, count);
    stage.dataset.count = count;
    stage.dataset.size = size;
    stage.style.setProperty('--cols', cols);
    stage.style.setProperty('--rows', rows);
  }

  /** Plads 1, 2, 3 ... Bestemmer rækkefølge, side (sides) og hjørne (corners). */
  function setIndex(tile, index) {
    const { dataset, style } = tile.el;
    const place = Math.floor((index - 1) / 4);
    dataset.index = index;
    dataset.side = index % 2 ? 'left' : 'right';
    dataset.corner = ['top-left', 'top-right', 'bottom-left', 'bottom-right'][(index - 1) % 4];
    style.setProperty('--index', index);
    style.setProperty('--corner-x', place % 2);
    style.setProperty('--corner-y', Math.floor(place / 2));
  }

  /** Fortæl afsenderen, hvor store felterne er, så der ikke sendes unødigt mange pixels. */
  let lastHeights = '';
  function reportHeights() {
    const heights = {};
    for (const tile of [...slotTiles.values(), ...gridTiles.values()]) {
      if (!tile.participantId || tile.el.hidden) continue;
      // Ansigtet skal være tydeligt nok til at finde, også på et lille felt.
      const pixels = Math.max(tile.el.offsetHeight * devicePixelRatio, tile.hasFilter ? 360 : 0);
      heights[tile.participantId] = HEIGHTS.find((h) => h >= pixels) || HEIGHTS.at(-1);
    }
    const json = JSON.stringify(heights);
    if (json === lastHeights) return;
    if (socket.send({ type: 'heights', heights })) lastHeights = json;
  }

  // --- Visning ----------------------------------------------------------------

  function renderSlots(participants, layout, capacity) {
    if (mode === 'slots') {
      for (const [slot, tile] of slotTiles) tile.el.hidden = slot > capacity;
      setGeometry(layout, capacity);
    }
    for (const [slot, tile] of slotTiles) {
      updateTile(tile, participants.find((p) => p.slot === slot));
    }
  }

  function renderGrid(participants, layout) {
    const ids = new Set(participants.map((p) => p.id));
    for (const [id, tile] of gridTiles) {
      if (ids.has(id)) continue;
      gridTiles.delete(id);
      updateTile(tile, null);
      tile.el.classList.add('is-leaving');
      setTimeout(() => tile.el.remove(), LEAVE_MS);
    }
    participants.forEach((p, i) => {
      let tile = gridTiles.get(p.id);
      if (!tile) {
        tile = createTile();
        gridTiles.set(p.id, tile);
        stage.append(tile.el);
      }
      tile.el.dataset.slot = p.slot || '';
      // CSS order i stedet for at flytte noder: en flyttet <video> går i sort et øjeblik.
      setIndex(tile, i + 1);
      updateTile(tile, p);
    });
    setGeometry(layout, participants.length);
  }

  function render(state) {
    const { settings, participants } = state;
    body.dataset.layout = settings.layout;
    body.dataset.panic = settings.panic ? '1' : '0';
    body.dataset.labels = labelsOverride ?? (settings.showLabels ? '1' : '0');
    body.dataset.border = borderOverride ?? (settings.showSpeakerFrame ? '1' : '0');
    if (mode === 'grid') renderGrid(participants, settings.layout);
    else renderSlots(participants, settings.layout, fixedCount || state.slotCapacity);
    reportHeights();
  }

  if (mode !== 'grid') {
    const slots = fixedSlot ? [fixedSlot] : Array.from({ length: SLOT_COUNT }, (_, i) => i + 1);
    slots.forEach((slot, i) => {
      const tile = createTile();
      tile.el.dataset.slot = slot;
      setIndex(tile, i + 1);
      slotTiles.set(slot, tile);
      stage.append(tile.el);
    });
  }

  // --- Forbindelse --------------------------------------------------------------

  let current = {
    settings: { layout: 'bottom-row', showLabels: true, showSpeakerFrame: true, panic: false },
    slotCapacity: 6,
    participants: []
  };

  const viewer = new DWO.RtcViewer({
    send: (msg) => socket.send(msg),
    log: (...args) => socket.log(...args),
    onStream(id, stream) {
      streams.set(id, stream);
      render(current);
    },
    onLost(id) {
      streams.delete(id);
      render(current);
    }
  });

  let offlineTimer = null;
  const socket = new DWO.WsClient({
    url: DWO.serverWsUrl(),
    hello: { role: 'overlay', mode, slot: fixedSlot },
    onStatus(online) {
      body.dataset.connection = online ? 'online' : 'offline';
      lastHeights = '';
      if (online) {
        clearTimeout(offlineTimer);
        offlineTimer = null;
        return;
      }
      if (offlineTimer) return; // Mislykkede genforsøg må ikke forlænge fristen.
      // Uden server virker PANIK ikke, så overlayet må ikke blive ved med at vise video.
      offlineTimer = setTimeout(() => {
        current = { ...current, participants: [] };
        render(current);
        viewer.closeAll();
      }, OFFLINE_GRACE_MS);
    },
    onMessage(msg) {
      if (msg.type === 'state') {
        current = msg;
        render(current); // Skjul først, ryd forbindelser op bagefter.
        viewer.setParticipants(msg.participants);
      } else if (msg.type === 'offer' || msg.type === 'ice-candidate') {
        viewer.handleSignal(msg);
      }
    }
  });

  addEventListener('resize', reportHeights);
  socket.logPageErrors();
  render(current);
})();
