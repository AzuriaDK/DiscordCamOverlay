'use strict';

/** Kaldes af Stream Deck, når tastens indstillinger åbnes. */
// eslint-disable-next-line no-unused-vars
function connectElgatoStreamDeckSocket(port, uuid, registerEvent, info, actionInfo) {
  const { action, payload } = JSON.parse(actionInfo);
  const kind = payload.controller === 'Encoder' ? 'dial' : action.split('.').at(-1);
  const settings = { ...payload.settings };
  const ws = new WebSocket(`ws://127.0.0.1:${port}`);
  const send = (event, data) => ws.send(JSON.stringify({ event, context: uuid, payload: data }));
  const url = document.getElementById('server-url');

  for (const { id, name } of globalThis.DWO.FILTERS) {
    document.getElementById('filter-choice').add(new Option(name, id));
  }
  for (const el of document.querySelectorAll('[data-for]')) {
    el.hidden = !el.dataset.for.split(' ').includes(kind);
  }
  for (const input of document.querySelectorAll('[data-setting]')) {
    if (settings[input.dataset.setting]) input.value = settings[input.dataset.setting];
    input.addEventListener('change', () => {
      settings[input.dataset.setting] = input.value;
      send('setSettings', settings);
    });
  }
  url.addEventListener('change', () => {
    const value = url.value.trim().replace(/\/+$/, '') || 'http://127.0.0.1:3030';
    url.value = value;
    send('setGlobalSettings', { serverUrl: value });
  });
  ws.onopen = () => {
    ws.send(JSON.stringify({ event: registerEvent, uuid }));
    send('getGlobalSettings');
  };
  ws.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.event === 'didReceiveGlobalSettings') url.value = msg.payload.settings.serverUrl || '';
  };
}
