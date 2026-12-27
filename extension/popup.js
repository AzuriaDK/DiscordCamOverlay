'use strict';

/** Popup'ens DOM-logik. Alt udseende ligger i popup.css og styres af klasser/data-*. */
(() => {
  const DEFAULTS = {
    capturing: false,
    includeSelf: false,
    includeScreens: false,
    serverUrl: 'http://127.0.0.1:3030'
  };
  const STATUS_TEXT = { sending: 'Sendes', waiting: 'Venter på server', paused: 'Klar (pause)', filtered: 'Filtreret fra' };
  const $ = (id) => document.getElementById(id);
  let capturing = false;

  function renderSettings(settings) {
    capturing = settings.capturing;
    document.body.dataset.capturing = capturing ? '1' : '0';
    $('capture-button').setAttribute('aria-pressed', String(capturing));
    $('capture-button').textContent = capturing ? 'Pause capture' : 'Start capture';
    for (const input of document.querySelectorAll('[data-setting]')) {
      input.checked = settings[input.dataset.setting];
    }
    if (document.activeElement !== $('server-url-input')) {
      $('server-url-input').value = settings.serverUrl;
    }
  }

  const refresh = () => chrome.storage.local.get(DEFAULTS).then(renderSettings);

  function renderVideos(videos) {
    const items = videos.map((video) => {
      const item = $('debug-template').content.firstElementChild.cloneNode(true);
      const set = (name, value) => {
        item.querySelector(`[data-field="${name}"]`).textContent = value;
      };
      Object.assign(item.dataset, { videoId: video.id, status: video.status, kind: video.kind });
      item.classList.toggle('is-speaking', video.speaking);
      item
        .querySelector('[data-role="speaking"]')
        .setAttribute('aria-label', video.speaking ? 'Taler' : 'Taler ikke');
      set('name', video.name || 'Intet navn fundet');
      set('status', STATUS_TEXT[video.status]);
      set(
        'meta',
        [
          `${video.width}×${video.height}`,
          video.kind === 'screen' ? 'skærm' : 'kamera',
          video.self ? 'eget' : null,
          video.nameFrom ? `navn fra ${video.nameFrom}` : null,
          video.speaking ? 'taler' : null,
          `ID ${video.id.slice(0, 8)}`
        ]
          .filter(Boolean)
          .join(' · ')
      );
      set('reason', video.reason || '');
      return item;
    });
    $('debug-list').replaceChildren(...items);
    $('debug-count').textContent = String(videos.length);
  }

  function renderStatus(status) {
    const state = status.online ? 'online' : 'offline';
    document.body.dataset.connection = state;
    $('connection-status').dataset.state = state;
    $('connection-status').textContent = status.online ? 'Forbundet' : 'Afbrudt';

    const count = status.tabs.length;
    $('tab-status').textContent = !status.online
      ? 'Ingen kontakt med serveren. Kør start.bat, og lad vinduet stå åbent.'
      : !count
      ? 'Ingen Discord-fane fundet. Åbn discord.com, eller genindlæs fanen.'
      : count === 1
        ? '1 Discord-fane åben.'
        : `${count} Discord-faner åbne. Brug kun én for at undgå dubletter.`;
    renderVideos(status.tabs.flatMap((tab) => tab.videos));
  }

  function connect() {
    const port = chrome.runtime.connect({ name: 'popup' });
    port.onMessage.addListener((msg) => msg.type === 'status' && renderStatus(msg));
    port.onDisconnect.addListener(() => setTimeout(connect, 500));
  }

  function showUrlError(message) {
    $('server-url-error').textContent = message;
    $('server-url-error').hidden = !message;
  }

  async function saveServerUrl(event) {
    event.preventDefault();
    let url;
    try {
      url = new URL($('server-url-input').value.trim());
      if (!/^https?:$/.test(url.protocol)) throw new Error('protokol');
    } catch {
      return showUrlError('Skriv en adresse som http://127.0.0.1:3030');
    }
    // Chrome skal have lov til at kontakte en LAN-IP. 127.0.0.1 er tilladt på forhånd.
    const granted = await chrome.permissions.request({
      origins: [`${url.protocol}//${url.hostname}/*`]
    });
    if (!granted) return showUrlError('Chrome fik ikke adgang til adressen.');
    showUrlError('');
    $('server-url-input').value = url.origin;
    await chrome.storage.local.set({ serverUrl: url.origin });
  }

  $('capture-button').addEventListener('click', () => {
    chrome.storage.local.set({ capturing: !capturing });
  });
  for (const input of document.querySelectorAll('[data-setting]')) {
    input.addEventListener('change', () => {
      chrome.storage.local.set({ [input.dataset.setting]: input.checked });
    });
  }
  $('server-form').addEventListener('submit', saveServerUrl);
  chrome.storage.onChanged.addListener(refresh);
  refresh();
  connect();
})();
