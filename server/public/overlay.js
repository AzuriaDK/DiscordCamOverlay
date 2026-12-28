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
  const opacityParam = Number(params.get('opacity'));
  const opacityOverride =
    params.has('opacity') && Number.isFinite(opacityParam) && opacityParam >= 10 && opacityParam <= 100
      ? Math.round(opacityParam)
      : null;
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
      const rectHeight = tile.el.getBoundingClientRect().height || tile.el.offsetHeight;
      // Ansigtet skal være tydeligt nok til at finde, også på et lille felt.
      const pixels = Math.max(rectHeight * devicePixelRatio, tile.hasFilter ? 360 : 0);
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
    const layoutChanged = body.dataset.layout !== settings.layout;
    body.dataset.layout = settings.layout;
    body.dataset.panic = settings.panic ? '1' : '0';
    body.dataset.labels = labelsOverride ?? (settings.showLabels ? '1' : '0');
    body.dataset.border = borderOverride ?? (settings.showSpeakerFrame ? '1' : '0');
    const opacity = opacityOverride ?? (Number.isFinite(settings.opacity) ? settings.opacity : 100);
    stage.style.setProperty('--overlay-opacity', String(Math.min(100, Math.max(10, opacity)) / 100));
    if (mode === 'grid') renderGrid(participants, settings.layout);
    else renderSlots(participants, settings.layout, fixedCount || state.slotCapacity);
    if (layoutChanged) loadTransform(settings.layout);
    updateEditBox();
    reportHeights();
  }

  // --- Interaktiv flyt & resize (OBS "Interager") -----------------------------

  const MIN_SCALE = 0.25;
  const MAX_SCALE = 2.5;
  const IDLE_HIDE_MS = 2000;
  const editBox = document.getElementById('edit-box');
  const editInfo = document.getElementById('edit-info');
  const editReset = document.getElementById('edit-reset');
  const canEdit = mode !== 'slot' && Boolean(editBox);

  let transform = { x: 0, y: 0, scale: 1 };
  let activeLayout = 'bottom-row';
  let idleTimer = null;
  let drag = null;

  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const storageKey = (layout) => `dwo-transform:${mode}:${layout}`;

  function applyTransform() {
    stage.style.setProperty('--pos-x', `${Math.round(transform.x)}px`);
    stage.style.setProperty('--pos-y', `${Math.round(transform.y)}px`);
    stage.style.setProperty('--scale', String(Math.round(transform.scale * 1000) / 1000));
    if (editInfo) {
      const pct = Math.round(transform.scale * 100);
      editInfo.textContent = `${pct}% · Træk for at flytte`;
    }
    updateEditBox();
  }

  function saveTransform() {
    if (!canEdit) return;
    try {
      const isDefault =
        Math.abs(transform.x) < 1 && Math.abs(transform.y) < 1 && Math.abs(transform.scale - 1) < 0.005;
      if (isDefault) localStorage.removeItem(storageKey(activeLayout));
      else localStorage.setItem(storageKey(activeLayout), JSON.stringify(transform));
    } catch {
      // ignorer storage-fejl
    }
  }

  function loadTransform(layout) {
    activeLayout = layout;
    transform = { x: 0, y: 0, scale: 1 };
    if (canEdit) {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey(layout)) || 'null');
        if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y) && Number.isFinite(saved.scale)) {
          transform = {
            x: saved.x,
            y: saved.y,
            scale: clamp(saved.scale, MIN_SCALE, MAX_SCALE)
          };
        }
      } catch {
        // brug standard
      }
    }
    applyTransform();
  }

  function visibleBounds() {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const tile of [...slotTiles.values(), ...gridTiles.values()]) {
      if (!tile.participantId || tile.el.hidden || tile.el.classList.contains('is-leaving')) continue;
      const r = tile.el.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      left = Math.min(left, r.left);
      top = Math.min(top, r.top);
      right = Math.max(right, r.right);
      bottom = Math.max(bottom, r.bottom);
    }
    return left < right && top < bottom ? { left, top, right, bottom, width: right - left, height: bottom - top } : null;
  }

  /** #stage's u-transformerede top-left i viewporten (bruges til forankret skalering). */
  function stageOrigin() {
    const r = stage.getBoundingClientRect();
    return { left: r.left - transform.x, top: r.top - transform.y };
  }

  function updateEditBox() {
    if (!canEdit) return;
    const bounds = visibleBounds();
    if (!bounds) {
      editBox.hidden = true;
      return;
    }
    const pad = 6;
    const left = bounds.left - pad;
    const top = bounds.top - pad;
    editBox.hidden = false;
    editBox.style.left = `${left}px`;
    editBox.style.top = `${top}px`;
    editBox.style.width = `${bounds.width + pad * 2}px`;
    editBox.style.height = `${bounds.height + pad * 2}px`;
    editBox.classList.toggle('is-near-top', top < 48);
  }

  function showInteractChrome() {
    if (!canEdit) return;
    updateEditBox();
    body.classList.add('is-interacting');
    clearTimeout(idleTimer);
    if (!drag) {
      idleTimer = setTimeout(() => body.classList.remove('is-interacting'), IDLE_HIDE_MS);
    }
  }

  function hideInteractChrome() {
    if (drag) return;
    clearTimeout(idleTimer);
    body.classList.remove('is-interacting');
  }

  function scaleAround(anchorX, anchorY, nextScale) {
    const s0 = transform.scale;
    const s1 = clamp(nextScale, MIN_SCALE, MAX_SCALE);
    if (Math.abs(s1 - s0) < 0.0005) return;
    const origin = stageOrigin();
    const ratio = s1 / s0;
    transform = {
      x: anchorX - origin.left - ratio * (anchorX - origin.left - transform.x),
      y: anchorY - origin.top - ratio * (anchorY - origin.top - transform.y),
      scale: s1
    };
    applyTransform();
  }

  function resetTransform() {
    transform = { x: 0, y: 0, scale: 1 };
    applyTransform();
    saveTransform();
    reportHeights();
  }

  if (canEdit) {
    window.addEventListener('pointermove', (event) => {
      if (drag) {
        if (drag.type === 'move') {
          transform = {
            x: drag.startX + (event.clientX - drag.pointerX),
            y: drag.startY + (event.clientY - drag.pointerY),
            scale: drag.startScale
          };
          applyTransform();
        } else if (drag.type === 'resize') {
          const dx = event.clientX - drag.anchorX;
          const dy = event.clientY - drag.anchorY;
          const dist = Math.hypot(dx, dy);
          const factor = drag.startDist > 10 ? dist / drag.startDist : 1;
          const nextScale = clamp(drag.startScale * factor, MIN_SCALE, MAX_SCALE);
          const ratio = nextScale / drag.startScale;
          transform = {
            x: drag.anchorX - drag.originLeft - ratio * (drag.anchorX - drag.originLeft - drag.startX),
            y: drag.anchorY - drag.originTop - ratio * (drag.anchorY - drag.originTop - drag.startY),
            scale: nextScale
          };
          applyTransform();
        }
        return;
      }
      showInteractChrome();
    });

    editBox.addEventListener('pointerdown', (event) => {
      if (event.button !== 0 || event.target.closest('.edit-box__bar')) return;
      const bounds = visibleBounds();
      if (!bounds) return;
      event.preventDefault();
      const handle = event.target.closest('[data-handle]')?.dataset.handle || null;
      const origin = stageOrigin();
      if (handle) {
        const anchorX = handle.includes('w') ? bounds.right : bounds.left;
        const anchorY = handle.includes('n') ? bounds.bottom : bounds.top;
        drag = {
          type: 'resize',
          anchorX,
          anchorY,
          originLeft: origin.left,
          originTop: origin.top,
          startX: transform.x,
          startY: transform.y,
          startScale: transform.scale,
          startDist: Math.hypot(event.clientX - anchorX, event.clientY - anchorY)
        };
      } else {
        drag = {
          type: 'move',
          pointerX: event.clientX,
          pointerY: event.clientY,
          startX: transform.x,
          startY: transform.y,
          startScale: transform.scale
        };
      }
      body.classList.add('is-dragging');
      clearTimeout(idleTimer);
      editBox.setPointerCapture?.(event.pointerId);
    });

    const endDrag = () => {
      if (!drag) return;
      drag = null;
      body.classList.remove('is-dragging');
      saveTransform();
      reportHeights();
      showInteractChrome();
    };

    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);
    document.addEventListener('pointerleave', hideInteractChrome);
    window.addEventListener('blur', hideInteractChrome);

    editBox.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        showInteractChrome();
        const factor = event.deltaY < 0 ? 1.06 : 1 / 1.06;
        scaleAround(event.clientX, event.clientY, transform.scale * factor);
        saveTransform();
        reportHeights();
      },
      { passive: false }
    );

    editBox.addEventListener('dblclick', (event) => {
      if (event.target.closest('.edit-box__bar')) return;
      resetTransform();
    });

    editReset?.addEventListener('click', (event) => {
      event.stopPropagation();
      resetTransform();
    });

    window.addEventListener('keydown', (event) => {
      if (!body.classList.contains('is-interacting')) return;
      const step = event.shiftKey ? 10 : 1;
      if (event.key === 'ArrowLeft') transform.x -= step;
      else if (event.key === 'ArrowRight') transform.x += step;
      else if (event.key === 'ArrowUp') transform.y -= step;
      else if (event.key === 'ArrowDown') transform.y += step;
      else if (event.key === '0' || event.key === 'r' || event.key === 'R') return resetTransform();
      else return;
      event.preventDefault();
      applyTransform();
      saveTransform();
      showInteractChrome();
    });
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

  addEventListener('resize', () => {
    updateEditBox();
    reportHeights();
  });
  socket.logPageErrors();
  loadTransform(current.settings.layout);
  render(current);
})();
