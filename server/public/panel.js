'use strict';

/** Panelets DOM-logik. Alt udseende ligger i panel.css og styres af klasser/data-*. */
(() => {
  const $ = (id) => document.getElementById(id);
  const field = (root, name) => root.querySelector(`[data-field="${name}"]`);
  const action = (root, name) => root.querySelector(`[data-action="${name}"]`);

  const OVERLAYS = [
    { id: 'grid', label: 'Samlet', query: 'mode=grid' },
    { id: 'slots', label: 'Faste pladser', query: 'mode=slots' },
    ...Array.from({ length: 16 }, (_, i) => i + 1).map((n) => ({
      id: `slot-${n}`,
      label: `Slot ${n}`,
      query: `slot=${n}`,
      slot: n
    }))
  ];

  const rows = new Map(); // participantId -> element
  const urlRows = new Map(); // overlay-id -> element
  let state = null;

  /** Skriv kun ved ændring, så åbne dropdowns og markeringer ikke forstyrres. */
  function setText(el, value) {
    if (el.textContent !== value) el.textContent = value;
  }

  // --- Deltagere --------------------------------------------------------------

  function populateFilters(select, filters) {
    const groups = new Map();
    for (const { id, name, group } of filters) {
      const label = group || 'Filtre';
      if (!groups.has(label)) {
        const optgroup = document.createElement('optgroup');
        optgroup.label = label;
        groups.set(label, optgroup);
        select.append(optgroup);
      }
      groups.get(label).append(new Option(name, id));
    }
  }

  function createRow(p) {
    const row = $('participant-template').content.firstElementChild.cloneNode(true);
    const select = action(row, 'set-slot');
    for (let slot = 1; slot <= state.slotCount; slot++) {
      select.add(new Option(`Slot ${slot}`, slot));
    }
    const filter = action(row, 'set-filter');
    populateFilters(filter, state.filters);
    filter.addEventListener('change', () => {
      socket.send({ type: 'set-filter', id: p.id, filter: filter.value || null });
    });
    row.dataset.participantId = p.id;
    action(row, 'toggle-approved').addEventListener('click', () => {
      const now = state.participants.find((x) => x.id === p.id);
      if (now) socket.send({ type: 'set-approved', id: p.id, approved: !now.approved });
    });
    action(row, 'toggle-featured').addEventListener('click', () => {
      const now = state.participants.find((x) => x.id === p.id);
      if (now) socket.send({ type: 'set-featured', id: now.featured ? null : p.id });
    });
    select.addEventListener('change', () => {
      socket.send({ type: 'set-slot', id: p.id, slot: Number(select.value) || null });
    });
    return row;
  }

  function describeState(p) {
    if (!p.online) return 'Afbrudt';
    if (!p.approved) return 'Skjult';
    return state.settings.panic ? 'Skjult (panik)' : 'Vises';
  }

  function updateRow(row, p) {
    Object.assign(row.dataset, {
      source: p.source,
      kind: p.kind,
      approved: p.approved ? '1' : '0',
      online: p.online ? '1' : '0'
    });
    row.classList.toggle('is-speaking', p.speaking);
    row
      .querySelector('[data-role="speaking"]')
      .setAttribute('aria-label', p.speaking ? 'Taler' : 'Taler ikke');
    setText(field(row, 'name'), p.name);
    setText(field(row, 'state'), describeState(p));
    setText(
      field(row, 'source'),
      `${p.source === 'mock' ? 'Mock' : 'Discord'}${p.kind === 'screen' ? ' (skærm)' : ''}`
    );
    setText(field(row, 'resolution'), p.width ? `${p.width}×${p.height}` : 'ukendt opløsning');

    const button = action(row, 'toggle-approved');
    setText(button, p.approved ? 'Skjul' : 'Godkend');
    button.setAttribute('aria-label', `${p.approved ? 'Skjul' : 'Godkend'} ${p.name}`);
    const star = action(row, 'toggle-featured');
    star.setAttribute('aria-pressed', String(p.featured));
    star.setAttribute('aria-label', `Fremhæv ${p.name}`);
    star.title = p.featured ? 'Fremhævet' : 'Vis stort';
    const select = action(row, 'set-slot');
    select.setAttribute('aria-label', `Fast slot til ${p.name}`);
    if (document.activeElement !== select || select.dataset.confirmed !== String(p.slot)) {
      select.value = p.slot || '';
    }
    select.dataset.confirmed = String(p.slot);
    const filter = action(row, 'set-filter');
    filter.hidden = p.kind !== 'camera';
    filter.setAttribute('aria-label', `Filter på ${p.name}`);
    if (document.activeElement !== filter || filter.dataset.confirmed !== String(p.filter)) {
      filter.value = p.filter || '';
    }
    filter.dataset.confirmed = String(p.filter);
  }

  function renderParticipants() {
    const ids = new Set(state.participants.map((p) => p.id));
    for (const [id, row] of rows) {
      if (ids.has(id)) continue;
      row.remove();
      rows.delete(id);
    }
    for (const p of state.participants) {
      if (!rows.has(p.id)) {
        rows.set(p.id, createRow(p));
        $('participant-list').append(rows.get(p.id));
      }
      updateRow(rows.get(p.id), p);
    }
    $('filter-all').hidden = !state.participants.some((p) => p.kind === 'camera');
    if ($('filter-all-select').options.length === 3) {
      populateFilters($('filter-all-select'), state.filters);
    }
    $('participants-empty').hidden = state.participants.length > 0;
    setText($('participant-count'), String(state.participants.length));
    const waiting = state.participants.filter((p) => !p.approved).length;
    $('approve-all-button').hidden = waiting < 2;
    setText($('approve-all-button'), `Godkend alle (${waiting})`);
  }

  // --- Indstillinger ------------------------------------------------------------

  function renderSettings() {
    const { settings } = state;
    document.body.dataset.panic = settings.panic ? '1' : '0';
    $('panic-notice').hidden = !settings.panic;
    $('panic-button').setAttribute('aria-pressed', String(settings.panic));
    setText($('panic-button'), settings.panic ? 'Ophæv panik og vis igen' : 'PANIK: Skjul alle');
    for (const radio of document.querySelectorAll('input[name="layout"]')) {
      radio.checked = radio.value === settings.layout;
    }
    for (const input of document.querySelectorAll('[data-setting]')) {
      input.checked = settings[input.dataset.setting];
    }
    const opacity = Number.isFinite(settings.opacity) ? settings.opacity : 100;
    const slider = $('opacity-slider');
    if (slider && document.activeElement !== slider) slider.value = String(opacity);
    setText($('opacity-value'), `${opacity}%`);
  }

  function renderLogging() {
    const { level, retentionDays } = state.logging;
    document.body.dataset.logging = level;
    if (document.activeElement !== $('log-level-select')) $('log-level-select').value = level;
    if (document.activeElement !== $('log-retention-input')) {
      $('log-retention-input').value = retentionDays;
    }
  }

  // --- URL'er og klienter ---------------------------------------------------------

  /** navigator.clipboard findes kun på https/127.0.0.1 – ikke på en LAN-IP eller i alle docks. */
  async function copy(input) {
    try {
      await navigator.clipboard.writeText(input.value);
      return true;
    } catch {
      input.focus();
      input.select();
      return document.execCommand('copy');
    }
  }

  function createUrlRows() {
    for (const overlay of OVERLAYS) {
      const row = $('url-template').content.firstElementChild.cloneNode(true);
      const input = field(row, 'url');
      const button = action(row, 'copy');
      row.dataset.overlay = overlay.id;
      setText(field(row, 'label'), overlay.label);
      input.value = `${location.origin}/overlay.html?${overlay.query}`;
      input.setAttribute('aria-label', `URL til ${overlay.label}`);
      button.setAttribute('aria-label', `Kopiér URL til ${overlay.label}`);
      let timer = null;
      button.addEventListener('click', async () => {
        const ok = await copy(input);
        setText(button, ok ? 'Kopieret' : 'Tryk Ctrl+C');
        if (ok) button.dataset.copied = '1';
        else delete button.dataset.copied;
        clearTimeout(timer);
        timer = setTimeout(() => {
          setText(button, 'Kopiér');
          delete button.dataset.copied;
        }, 1500);
      });
      urlRows.set(overlay.id, row);
      $('url-list').append(row);
    }
  }

  function renderClients() {
    const { overlays, panels, decks, senders } = state.clients;
    $('hidden-notice').hidden = !senders.some((s) => s.online && s.hidden && s.cameras > 0);
    const online = (source) => senders.filter((s) => s.online && s.source === source).length;
    setText($('discord-count'), String(online('discord')));
    setText($('mock-count'), String(online('mock')));
    setText($('overlay-count'), String(overlays.length));
    setText($('panel-count'), String(panels));
    setText($('deck-count'), String(decks));
    for (const [id, row] of urlRows) {
      const count = overlays.filter(
        (o) => (o.mode === 'slot' ? `slot-${o.slot}` : o.mode) === id
      ).length;
      row.dataset.clients = count;
      // Slot 5-16 vises først, når de er i brug, så listen ikke bliver uoverskuelig.
      const { slot } = OVERLAYS.find((o) => o.id === id);
      row.hidden = slot > 4 && !count && !state.participants.some((p) => p.slot === slot);
      setText(field(row, 'clients'), count ? `${count} åben` : 'ikke åben');
    }
  }

  // --- Forbindelse ----------------------------------------------------------------

  const socket = new DWO.WsClient({
    url: DWO.serverWsUrl(),
    hello: { role: 'panel' },
    onStatus(online) {
      document.body.dataset.connection = online ? 'online' : 'offline';
      $('server-status').dataset.state = online ? 'online' : 'offline';
      setText($('server-status'), online ? 'Forbundet' : 'Afbrudt');
      $('panic-button').disabled = !online;
    },
    onMessage(msg) {
      if (msg.type !== 'state') return;
      state = msg;
      renderSettings();
      renderParticipants();
      renderClients();
      renderLogging();
    }
  });

  const mock = new DWO.MockSource({
    url: DWO.serverWsUrl(),
    onChange(active) {
      $('mock-button').setAttribute('aria-pressed', String(active));
      setText($('mock-button'), active ? 'Stop testkameraer' : 'Start testkameraer');
      $('mock-count-select').disabled = active;
    }
  });

  createUrlRows();
  $('panic-button').disabled = true;
  $('panic-button').addEventListener('click', () => {
    socket.send({ type: 'panic', active: !(state && state.settings.panic) });
  });
  $('forget-button').addEventListener('click', () => socket.send({ type: 'forget-offline' }));
  $('mock-button').addEventListener('click', () => {
    if (mock.active) mock.stop();
    else mock.start(Number($('mock-count-select').value));
  });
  $('filter-all-select').addEventListener('change', (event) => {
    const { value } = event.target;
    socket.send({ type: 'set-filter', id: 'all', filter: value === 'none' ? null : value });
    event.target.value = ''; // En handling, ikke en tilstand: den enkelte kan ændres bagefter.
  });
  $('approve-all-button').addEventListener('click', () => socket.send({ type: 'approve-all' }));
  for (const radio of document.querySelectorAll('input[name="layout"]')) {
    radio.addEventListener('change', () => {
      if (radio.checked) socket.send({ type: 'set-setting', name: 'layout', value: radio.value });
    });
  }
  for (const input of document.querySelectorAll('[data-setting]')) {
    input.addEventListener('change', () => {
      socket.send({ type: 'set-setting', name: input.dataset.setting, value: input.checked });
    });
  }
  const opacitySlider = $('opacity-slider');
  if (opacitySlider) {
    opacitySlider.addEventListener('input', () => {
      const value = Number(opacitySlider.value);
      setText($('opacity-value'), `${value}%`);
      socket.send({ type: 'set-setting', name: 'opacity', value });
    });
  }
  $('log-level-select').addEventListener('change', (event) => {
    socket.send({ type: 'set-logging', level: event.target.value });
  });
  $('log-retention-input').addEventListener('change', (event) => {
    const { valueAsNumber: days, validity } = event.target;
    if (validity.valid && Number.isInteger(days)) {
      socket.send({ type: 'set-logging', retentionDays: days });
    } else {
      event.target.value = state ? state.logging.retentionDays : 7;
    }
  });
  socket.logPageErrors();
  addEventListener('pagehide', () => mock.stop());
})();
