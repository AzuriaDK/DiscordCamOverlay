'use strict';

/** Overlayets DOM-logik. Alt udseende ligger i overlay.css og styres af klasser/data-*. */
(() => {
  const SLOT_COUNT = 6;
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

  const body = document.body;
  const stage = document.getElementById('stage');
  const template = document.getElementById('tile-template');
  const streams = new Map(); // participantId -> MediaStream
  const slotTiles = new Map(); // slotnummer -> tile (faste, fjernes aldrig)
  const gridTiles = new Map(); // participantId -> tile

  body.dataset.mode = mode;

  // --- Felter -----------------------------------------------------------------

  function createTile() {
    const el = template.content.firstElementChild.cloneNode(true);
    const video = el.querySelector('[data-role="video"]');
    const tile = { el, video, name: el.querySelector('[data-field="name"]'), participantId: null };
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
    el.classList.toggle('is-connecting', Boolean(participant && !tile.video.srcObject));
  }

  function setGeometry(count) {
    const columns = Math.max(1, Math.ceil(Math.sqrt(count)));
    stage.dataset.count = count;
    stage.style.setProperty('--count', Math.max(1, count));
    stage.style.setProperty('--columns', columns);
    stage.style.setProperty('--rows', Math.max(1, Math.ceil(count / columns)));
    stage.style.setProperty('--half', Math.max(1, Math.ceil(count / 2)));
    stage.style.setProperty('--rest', Math.max(1, count - 1));
  }

  /** Plads 1, 2, 3 ... Bestemmer både rækkefølge og side i layouts med to sider. */
  function setIndex(tile, index) {
    tile.el.dataset.index = index;
    tile.el.dataset.side = index % 2 ? 'left' : 'right';
    tile.el.style.setProperty('--index', index);
  }

  // --- Visning ----------------------------------------------------------------

  function renderSlots(participants) {
    for (const [slot, tile] of slotTiles) {
      updateTile(tile, participants.find((p) => p.slot === slot));
    }
  }

  function renderGrid(participants) {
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
    setGeometry(participants.length);
  }

  function render(state) {
    const { settings, participants } = state;
    body.dataset.layout = settings.layout;
    body.dataset.panic = settings.panic ? '1' : '0';
    body.dataset.labels = labelsOverride ?? (settings.showLabels ? '1' : '0');
    body.dataset.border = borderOverride ?? (settings.showSpeakerFrame ? '1' : '0');
    if (mode === 'grid') renderGrid(participants);
    else renderSlots(participants);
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
    setGeometry(slots.length);
  }

  // --- Forbindelse --------------------------------------------------------------

  let current = {
    settings: { layout: 'bottom-row', showLabels: true, showSpeakerFrame: true, panic: false },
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

  socket.logPageErrors();
  render(current);
})();
