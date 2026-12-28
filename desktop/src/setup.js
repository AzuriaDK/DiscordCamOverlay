'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const STATUS_TEXT = {
    sending: 'Sendes',
    waiting: 'Venter på server',
    paused: 'Klar (pause)',
    filtered: 'Filtreret fra'
  };
  let state = null;
  let feedbackTimer = null;
  let lastUrlBase = '';

  function showFeedback(message, isError = false) {
    const ok = $('feedback-banner');
    const err = $('error-banner');
    clearTimeout(feedbackTimer);
    if (isError) {
      ok.hidden = true;
      err.textContent = message;
      err.hidden = false;
    } else {
      err.hidden = !state?.serverError;
      ok.textContent = message;
      ok.hidden = false;
      feedbackTimer = setTimeout(() => {
        ok.hidden = true;
      }, 6000);
    }
  }

  function renderQuickUrls(baseUrl) {
    if (baseUrl === lastUrlBase) return;
    lastUrlBase = baseUrl;
    const entries = [
      { label: 'Samlet overlay', url: `${baseUrl}/overlay.html?mode=grid` },
      { label: 'Faste pladser', url: `${baseUrl}/overlay.html?mode=slots` },
      { label: 'OBS Dock-panel', url: `${baseUrl}/panel.html` }
    ];
    const container = $('quick-urls');
    container.replaceChildren(
      ...entries.map(({ label, url }) => {
        const row = document.createElement('div');
        row.className = 'url-row';
        const span = document.createElement('span');
        span.className = 'url-row__label';
        span.textContent = label;
        const input = document.createElement('input');
        input.className = 'url-row__input';
        input.readOnly = true;
        input.value = url;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn--ghost';
        btn.textContent = 'Kopiér';
        btn.addEventListener('click', async () => {
          await window.desktopApi.copyText(url);
          btn.textContent = 'Kopieret';
          setTimeout(() => (btn.textContent = 'Kopiér'), 1500);
        });
        row.append(span, input, btn);
        return row;
      })
    );
  }

  function renderVideos(videos) {
    $('video-count').textContent = String(videos.length);
    $('video-empty').hidden = videos.length > 0;
    const tpl = $('video-template');
    const items = videos.map((video) => {
      const el = tpl.content.firstElementChild.cloneNode(true);
      el.dataset.status = video.status || '';
      el.classList.toggle('is-speaking', Boolean(video.speaking));
      el.querySelector('[data-field="name"]').textContent = video.name || 'Intet navn fundet';
      el.querySelector('[data-field="status"]').textContent =
        STATUS_TEXT[video.status] || video.status || '';
      el.querySelector('[data-field="meta"]').textContent = [
        `${video.width}×${video.height}`,
        video.kind === 'screen' ? 'skærm' : 'kamera',
        video.self ? 'eget' : null,
        video.nameFrom ? `navn fra ${video.nameFrom}` : null,
        video.speaking ? 'taler' : null
      ]
        .filter(Boolean)
        .join(' · ');
      el.querySelector('[data-field="reason"]').textContent = video.reason || '';
      return el;
    });
    $('video-list').replaceChildren(...items);
  }

  function render(next) {
    state = next;
    document.body.dataset.capturing = state.capturing ? '1' : '0';
    document.body.dataset.online = state.serverOnline ? '1' : '0';

    $('capture-badge').textContent = state.capturing ? 'Aktiv' : 'Pause';
    $('capture-toggle').textContent = state.capturing ? 'Pause capture' : 'Start capture';
    $('toggle-self').checked = Boolean(state.includeSelf);
    $('toggle-screens').checked = Boolean(state.includeScreens);
    $('toggle-tray').checked = Boolean(state.minimizeToTray);
    $('toggle-autostart').checked = Boolean(state.startOnLogin);
    $('server-url-badge').textContent = state.serverUrl;

    if (state.serverError) {
      $('error-banner').textContent = `Serverfejl: ${state.serverError}`;
      $('error-banner').hidden = false;
    } else {
      $('error-banner').hidden = true;
    }

    renderQuickUrls(state.serverUrl);
    renderVideos(state.videos || []);
  }

  $('capture-toggle').addEventListener('click', () => {
    window.desktopApi.updateSettings({ capturing: !(state && state.capturing) });
  });
  $('open-discord-tab').addEventListener('click', () => window.desktopApi.setTab('discord'));
  $('open-panel-tab').addEventListener('click', () => window.desktopApi.setTab('panel'));

  $('toggle-self').addEventListener('change', (e) => {
    window.desktopApi.updateSettings({ includeSelf: e.target.checked });
  });
  $('toggle-screens').addEventListener('change', (e) => {
    window.desktopApi.updateSettings({ includeScreens: e.target.checked });
  });
  $('toggle-tray').addEventListener('change', (e) => {
    window.desktopApi.updateSettings({ minimizeToTray: e.target.checked });
  });
  $('toggle-autostart').addEventListener('change', async (e) => {
    const res = await window.desktopApi.setStartOnLogin(e.target.checked);
    if (!res.ok) showFeedback(res.message, true);
  });

  $('install-obs').addEventListener('click', async () => {
    const res = await window.desktopApi.installObsScenes();
    showFeedback(res.message, !res.ok);
  });
  $('reveal-obs').addEventListener('click', () => window.desktopApi.revealObsFile());

  $('sd-plugin').addEventListener('click', async () => {
    const res = await window.desktopApi.openStreamDeckItem('plugin');
    showFeedback(res.message, !res.ok);
  });
  $('sd-xl').addEventListener('click', async () => {
    const res = await window.desktopApi.openStreamDeckItem('xl');
    showFeedback(res.message, !res.ok);
  });
  $('sd-plus').addEventListener('click', async () => {
    const res = await window.desktopApi.openStreamDeckItem('plus');
    showFeedback(res.message, !res.ok);
  });
  $('sd-folder').addEventListener('click', () => window.desktopApi.openStreamDeckItem('folder'));

  $('open-config').addEventListener('click', () => window.desktopApi.openPath('config'));
  $('open-logs').addEventListener('click', () => window.desktopApi.openPath('logs'));
  $('restart-server').addEventListener('click', async () => {
    const res = await window.desktopApi.restartServer();
    showFeedback(res.message, !res.ok);
  });
  $('open-browser-panel').addEventListener('click', () => {
    if (state) window.desktopApi.openExternal(`${state.serverUrl}/panel.html`);
  });

  window.desktopApi.onState(render);
  window.desktopApi.getState().then(render);
})();
