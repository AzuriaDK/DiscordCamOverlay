'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  let state = null;

  function render(next) {
    state = next;
    document.body.dataset.online = state.serverOnline ? '1' : '0';
    document.body.dataset.capturing = state.capturing ? '1' : '0';
    document.body.dataset.panic = state.panic ? '1' : '0';

    const pill = $('server-pill');
    pill.textContent = state.serverOnline
      ? `Server klar (${state.visibleCount}/${state.participantsCount})`
      : state.serverError
        ? 'Serverfejl'
        : 'Forbinder…';
    pill.title = state.serverError || state.serverUrl;

    const captureBtn = $('capture-btn');
    captureBtn.setAttribute('aria-pressed', String(state.capturing));
    captureBtn.textContent = state.capturing ? 'Capture aktiv' : 'Start capture';

    const panicBtn = $('panic-btn');
    panicBtn.setAttribute('aria-pressed', String(state.panic));
    panicBtn.textContent = state.panic ? 'Ophæv PANIK' : 'PANIK';
    panicBtn.disabled = !state.serverOnline;

    const tabCount = $('tab-count');
    tabCount.hidden = state.participantsCount === 0;
    tabCount.textContent = String(state.participantsCount);

    for (const btn of document.querySelectorAll('.tab[data-tab]')) {
      const active = btn.dataset.tab === state.activeTab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
  }

  for (const btn of document.querySelectorAll('.tab[data-tab]')) {
    btn.addEventListener('click', () => window.desktopApi.setTab(btn.dataset.tab));
  }

  $('capture-btn').addEventListener('click', () => {
    window.desktopApi.updateSettings({ capturing: !(state && state.capturing) });
  });

  $('panic-btn').addEventListener('click', () => {
    window.desktopApi.togglePanic();
  });

  $('reload-discord').addEventListener('click', () => {
    window.desktopApi.reloadDiscord();
  });

  window.desktopApi.onState(render);
  window.desktopApi.getState().then(render);
})();
