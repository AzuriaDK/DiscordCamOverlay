'use strict';

/**
 * Kører på discord.com. Læser KUN passivt fra siden:
 *   - ingen tokens, API-kald eller klik,
 *   - ingen afhængighed af Discords hashede klassenavne,
 *   - kun kloner af video-tracks; lyd røres aldrig.
 *
 * Alle gæt om Discords side ligger i afsnittet "Heuristikker", så de er lette
 * at justere, når Discord ændrer sit design.
 */
(() => {
  // Extensionen kan være genindlæst, mens fanen er åben: afløs den gamle udgave.
  DWO.stopContent?.();

  const SCAN_MS = 1000;
  const MUTATION_DEBOUNCE_MS = 250;
  const SPEAKING_MS = 200;
  const KEEPALIVE_MS = 20000;
  const MISSING_GRACE_MS = 4000; // Discord genskaber/skjuler <video> ved layoutskift.
  const NAME_WAIT_MS = 2500; // Så længe ventes på et navn, før fallback bruges.
  const RENAME_MS = 3000;
  const MIN_WIDTH = 100;
  const MIN_HEIGHT = 60;

  const DEFAULTS = { capturing: false, includeSelf: false, includeScreens: false };
  const senderId = `discord-${crypto.randomUUID()}`;

  let settings = { ...DEFAULTS };
  let port = null;
  let started = false;
  let dead = false;
  let generation = 0;
  let lastError = '';
  let lastAnnounced = '';
  let lastVerdicts = '';
  /** track.id -> kilde, der sendes */
  const sources = new Map();

  // ==========================================================================
  // Heuristikker
  // ==========================================================================

  const SCREEN_LABEL = /^(screen|window|web-contents-media-stream|monitor|display)\b/i;
  const SCREEN_TEXT =
    /(\bscreen ?shar|sharing (their|your) screen|'s (live )?stream\b|skærmdeling|deler (sin )?skærm|\bstream af\b)/i;
  const LIVE_BADGE = /^live$/i;
  /** Korte tekster på et videofelt, som ikke er navne. */
  const NOT_A_NAME =
    /^(live|hd|sd|\d{3,4}p.*|\d+\s*fps|\d{1,2}(:\d{2})+|\d+|[^\p{L}\p{N}]+|you|dig|muted|unmuted|deafened|mute|deafen|video|camera|kamera|stream|call|opkald|options|valgmuligheder|more|settings|indstillinger|flere|loading.*|indlæser.*|watch stream|stop watching|se stream|fullscreen|fuld skærm|pop ?out)$/iu;
  /** Tekst rundt om navnet i aria-labels, fx "Call tile, Navn". */
  const LABEL_PREFIX =
    /^(call tile|video tile|opkaldsfelt|videofelt|stream|video|camera|kamera|avatar|user|bruger)\s*[,:–-]\s*/i;
  const LABEL_SUFFIX = /\s*[,:–-]\s*(call tile|video tile|stream|video|camera|kamera|avatar)$/i;
  /** Discords egne data-attributter på et videofelt (ikke hashede klassenavne). */
  const TILE_SELECTOR = '[data-selenium-video-tile], [data-call-tile]';
  const TILE_WORD = /^(call tile|opkaldsfelt|video tile|videofelt)$/i;
  const STREAM_WORD = /^(live )?stream(ing)?$|^screen( ?share)?$|^skærm(deling)?$/i;
  const SPEAKING_LABEL = /^(is )?speaking$|\bis speaking\b|^taler$|\btaler nu\b/i;

  const normalize = (value) => (value || '').replace(/\s+/g, ' ').trim();

  function asName(value) {
    let name = normalize(value);
    for (let previous = null; previous !== name; ) {
      previous = name;
      name = name.replace(LABEL_PREFIX, '').replace(LABEL_SUFFIX, '');
    }
    return name.length >= 1 && name.length <= 40 && !NOT_A_NAME.test(name) ? name : null;
  }

  /** Kun tracks fra et fysisk kamera på denne maskine har et groupId. */
  const isLocalCamera = (track) => Boolean(track.getSettings().groupId);

  function isMirrored(video, tile) {
    for (let el = video, depth = 0; el && depth < 4; el = el.parentElement, depth++) {
      const style = getComputedStyle(el);
      if (style.scale.startsWith('-1')) return true;
      if (style.transform !== 'none' && new DOMMatrixReadOnly(style.transform).m11 < 0) return true;
      if (el === tile) break;
    }
    return false;
  }

  /**
   * Videofeltets elementer, inderst til yderst: forældre, der kun indeholder
   * denne ene video og ikke er meget større end den.
   */
  function tileLevels(video) {
    const rect = video.getBoundingClientRect();
    const area = Math.max(rect.width * rect.height, 1);
    const levels = [];
    for (let el = video.parentElement; el && el !== document.body; el = el.parentElement) {
      if (levels.length >= 12 || el.querySelectorAll('video').length > 1) break;
      const box = el.getBoundingClientRect();
      if (levels.length && box.width * box.height > area * 1.8) break;
      levels.push(el);
    }
    return levels;
  }

  /** Skjulte hjælpetekster som "Valgmuligheder" må ikke forveksles med et navn. */
  function isScreenReaderOnly(el) {
    if (el.id && document.querySelector(`[aria-describedby~="${CSS.escape(el.id)}"]`)) return true;
    const box = el.getBoundingClientRect();
    return box.width <= 2 || box.height <= 2;
  }

  function tileTexts(root) {
    const texts = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && texts.length < 40; node = walker.nextNode()) {
      const parent = node.parentElement;
      const button = parent.closest('button, [role="button"], [role="tooltip"], style, script');
      // Selve feltet er ofte en role="button"; kun knapper INDE i feltet springes over.
      if (button && button !== root && root.contains(button)) continue;
      if (isScreenReaderOnly(parent)) continue;
      const value = normalize(node.data);
      if (value) texts.push(value);
    }
    return texts;
  }

  /** Visningsnavn fra kanalens brugerliste, fundet via bruger-ID'et i avatarens adresse. */
  const listedNames = new Map();
  function listedName(userId) {
    if (!/^\d+$/.test(userId || '')) return null;
    if (!listedNames.has(userId)) {
      for (const avatar of document.querySelectorAll(`[style*="/${userId}/"]`)) {
        if (avatar.closest(TILE_SELECTOR)) continue;
        for (let el = avatar.parentElement, depth = 0; el && depth < 3; el = el.parentElement, depth++) {
          const labels = el.querySelectorAll('[role="button"][aria-label]');
          if (labels.length > 1) break;
          const name = labels.length && asName(labels[0].getAttribute('aria-label'));
          if (name) {
            listedNames.set(userId, name);
            return name;
          }
        }
      }
    }
    return listedNames.get(userId) || null;
  }

  /**
   * Eget felt: samme bruger-ID som avataren i brugerpanelet nederst til venstre,
   * dvs. avataren ved siden af mikrofon-kontakten.
   */
  let ownUserId = null;
  function isOwnTile(video) {
    const userId = video.closest(TILE_SELECTOR)?.dataset.seleniumVideoTile;
    if (!/^\d+$/.test(userId || '')) return false;
    if (ownUserId) return userId === ownUserId;
    for (const avatar of document.querySelectorAll(`img[src*="/${userId}/"]`)) {
      if (avatar.closest(TILE_SELECTOR)) continue;
      for (let el = avatar.parentElement, depth = 0; el && depth < 8; el = el.parentElement, depth++) {
        if (el.querySelector('button[role="switch"]')) {
          ownUserId = userId;
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Feltets label er fx "Opkaldsfelt, brugernavn". Brugernavnet er unikt og fast,
   * så det bruges som identitet; visningsnavnet bruges kun til at vise.
   */
  function identifyTile(video) {
    const tile = video.closest(TILE_SELECTOR);
    if (!tile) return null;
    for (const el of [tile, ...tile.querySelectorAll('[aria-label]')]) {
      const parts = normalize(el.getAttribute('aria-label')).split(/\s*,\s*/);
      if (!TILE_WORD.test(parts[0])) continue;
      const rest = parts.slice(1).filter(Boolean);
      const username = rest.findLast((part) => !STREAM_WORD.test(part));
      if (!username) continue;
      const listed = listedName(tile.dataset.seleniumVideoTile);
      const shown = listed ? null : tileTexts(tile).map(asName).find(Boolean);
      return {
        identity: username,
        name: listed || shown || username,
        from: listed ? 'brugerliste' : shown ? 'tekst' : 'aria-label',
        stream: rest.some((part) => STREAM_WORD.test(part))
      };
    }
    return null;
  }

  function extractName(levels) {
    for (const el of levels) {
      const label = asName(el.getAttribute('aria-label'));
      if (label) return { name: label, from: 'aria-label' };
      for (const value of tileTexts(el)) {
        const name = asName(value);
        if (name) return { name, from: 'tekst' };
      }
      for (const child of el.querySelectorAll('[aria-label]:not(button, [role="button"], svg), img[alt]')) {
        const name = asName(child.getAttribute('aria-label') || child.getAttribute('alt'));
        if (name) return { name, from: child.hasAttribute('aria-label') ? 'aria-label' : 'alt' };
      }
    }
    return { name: null, from: null };
  }

  function isScreenShare(video, track, levels) {
    if (track.getSettings().displaySurface || SCREEN_LABEL.test(track.label)) return true;
    if (track.contentHint === 'detail' || track.contentHint === 'text') return true;
    if (video.videoWidth >= 1900 || video.videoHeight >= 1080) return true;
    const outer = levels.at(-1);
    if (!outer) return false;
    if (levels.some((el) => SCREEN_TEXT.test(el.getAttribute('aria-label') || ''))) return true;
    return tileTexts(outer).some((t) => SCREEN_TEXT.test(t) || LIVE_BADGE.test(t));
  }

  // --- Taler lige nu ----------------------------------------------------------

  // Kan være null, hvis browseren blokerer canvas mod fingerprinting.
  const colorContext = new OffscreenCanvas(1, 1).getContext('2d', { willReadFrequently: true });
  const greenCache = new Map();

  /** Lærredet oversætter alle CSS-farveformater (rgb, oklab, color-mix ...) til RGBA. */
  function isGreen(color) {
    if (!colorContext) return false;
    if (!greenCache.has(color)) {
      if (greenCache.size > 500) greenCache.clear();
      colorContext.clearRect(0, 0, 1, 1);
      colorContext.fillStyle = 'rgba(0,0,0,0)';
      colorContext.fillStyle = color;
      colorContext.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = colorContext.getImageData(0, 0, 1, 1).data;
      greenCache.set(color, a > 100 && g > 90 && g > r * 1.35 && g > b * 1.15);
    }
    return greenCache.get(color);
  }

  function hasGreenRing(style) {
    if (style.visibility === 'hidden' || Number(style.opacity) < 0.3) return false;
    if (parseFloat(style.outlineWidth) > 0 && style.outlineStyle !== 'none' && isGreen(style.outlineColor)) return true;
    if (parseFloat(style.borderTopWidth) > 0 && style.borderTopStyle !== 'none' && isGreen(style.borderTopColor)) return true;
    if (style.boxShadow === 'none') return false;
    const colors = style.boxShadow.match(/[a-z-]+\([^()]*\)/gi) || [];
    return colors.some(isGreen);
  }

  /** Elementer på størrelse med feltet, der kan bære rammen (små statusprikker tæller ikke). */
  function ringCandidates(video, levels) {
    const outer = levels.at(-1);
    if (!outer) return [];
    const rect = video.getBoundingClientRect();
    const large = [...outer.querySelectorAll('*')].slice(0, 200).filter((el) => {
      const box = el.getBoundingClientRect();
      return box.width >= rect.width * 0.7 && box.height >= rect.height * 0.7;
    });
    return [...levels, ...large.filter((el) => !levels.includes(el))].slice(0, 20);
  }

  function isSpeaking(candidates) {
    return candidates.some((el) => {
      if (!el.isConnected) return false;
      if (SPEAKING_LABEL.test(el.getAttribute('aria-label') || '')) return true;
      if (/^(true|1|speaking)$/i.test(el.dataset.speaking || '')) return true;
      // Discord tegner rammen med sin egen CSS-variabel, uanset tema og farve.
      if (el.style.boxShadow.includes('--status-speaking')) return true;
      if (hasGreenRing(getComputedStyle(el))) return true;
      return ['::before', '::after'].some((pseudo) => {
        const style = getComputedStyle(el, pseudo);
        return style.content !== 'none' && hasGreenRing(style);
      });
    });
  }

  // ==========================================================================
  // Skanning
  // ==========================================================================

  /** Vurderer ét <video>. `reason` er null, når videoen må sendes. */
  function inspect(video) {
    const entry = { video, track: null, width: 0, height: 0, who: null, name: null, nameFrom: null, kind: 'camera', reason: null };
    const stream = video.srcObject;
    const reject = (reason) => Object.assign(entry, { reason });

    if (!(stream instanceof MediaStream)) return reject('Ingen MediaStream (almindelig video)');
    const tracks = stream.getVideoTracks();
    entry.track = tracks.find((t) => t.readyState === 'live' && t.enabled) || tracks[0] || null;
    if (!entry.track) return reject('Intet video-track');
    if (entry.track.readyState !== 'live') return reject('Video-track er stoppet');
    if (!entry.track.enabled) return reject('Video-track er slået fra');

    const rect = video.getBoundingClientRect();
    entry.width = video.videoWidth || Math.round(rect.width);
    entry.height = video.videoHeight || Math.round(rect.height);

    const levels = tileLevels(video);
    const tile = identifyTile(video);
    const { name, from } = tile || extractName(levels);
    // `who` afgør, om det er samme person; `name` er kun til visning.
    Object.assign(entry, { who: tile ? tile.identity : name, name, nameFrom: from });
    entry.kind =
      (tile && tile.stream) || isScreenShare(video, entry.track, levels) ? 'screen' : 'camera';
    entry.candidates = ringCandidates(video, levels);
    // video.muted er med vilje ikke et kriterium: Discord afspiller lyd separat,
    // så også andres videoer kan være muted.
    entry.self =
      entry.kind === 'camera' &&
      (isLocalCamera(entry.track) || isMirrored(video, levels.at(-1)) || isOwnTile(video));

    if (entry.width <= MIN_WIDTH || entry.height <= MIN_HEIGHT) return reject('For lille');
    if (entry.self && !settings.includeSelf) return reject('Eget kamera (slået fra)');
    if (entry.kind === 'screen' && !settings.includeScreens) return reject('Skærmdeling (slået fra)');
    return entry;
  }

  function addSource(entry) {
    const { track } = entry;
    const clone = track.clone();
    const source = {
      // Session med i ID'et: en genindlæst extension må ikke genbruge den gamles ID'er.
      id: `d-${senderId.slice(8, 16)}-${track.id}-${++generation}`,
      track,
      clone,
      video: entry.video,
      who: entry.who,
      name: entry.name,
      mismatchSince: 0,
      kind: entry.kind,
      width: entry.width,
      height: entry.height,
      candidates: entry.candidates,
      speaking: false,
      quietTicks: 0,
      addedAt: Date.now(),
      missingSince: 0
    };
    clone.contentHint = entry.kind === 'screen' ? 'detail' : 'motion';
    clone.addEventListener('ended', () => {
      if (sources.get(track.id) !== source) return;
      removeSource(source, 'track-stoppet');
      announce();
    });
    sources.set(track.id, source);
    return source;
  }

  function removeSource(source, reason) {
    log('info', 'kilde-fjernet', { id: source.id, name: source.name, reason });
    if (sources.get(source.track.id) === source) sources.delete(source.track.id);
    rtc.closeParticipant(source.id);
    source.clone.stop(); // Stopper kun klonen; Discords eget track fortsætter.
  }

  function updateSource(source, entry) {
    // Discord kan genbruge et track til en ny person. Et NYT element med et andet
    // navn er derfor straks en ny deltager, som skal godkendes for sig selv. På
    // SAMME element kan navnet være forsvundet (skjult UI) eller fejllæst et øjeblik.
    const sameElement = entry.video === source.video;
    const mismatch =
      source.who && entry.who !== source.who && (entry.who !== null || !sameElement);
    if (!mismatch) source.mismatchSince = 0;
    else source.mismatchSince ||= Date.now();

    const newPerson = mismatch && entry.who && !sameElement;
    if (newPerson || (mismatch && Date.now() - source.mismatchSince > RENAME_MS)) {
      removeSource(source, 'ny-person');
      source = addSource(entry);
    }
    if (!source.who) source.who = entry.who;
    if (entry.who && entry.who === source.who) source.name = entry.name;
    if (!mismatch) source.video = entry.video;
    source.kind = entry.kind;
    source.width = entry.width;
    source.height = entry.height;
    source.candidates = entry.candidates;
    source.missingSince = 0;
  }

  function scan() {
    if (dead) return;
    try {
      scanPage();
    } catch (err) {
      console.error('[overlay] Skanning fejlede', err);
      const message = String(err && err.stack).slice(0, 600);
      if (message !== lastError) log('error', 'skanning-fejlede', { message });
      lastError = message;
    }
  }

  function scanPage() {
    const now = Date.now();
    const seen = new Set();
    const rejected = new Set();
    const entries = [...document.querySelectorAll('video')].map((video) => {
      const entry = inspect(video);
      const id = entry.track && entry.track.id;
      if (!entry.reason && seen.has(id)) entry.reason = 'Samme video vises allerede';
      else if (!entry.reason) seen.add(id);
      else if (id) rejected.add(id);
      return entry;
    });

    if (settings.capturing) {
      const accepted = entries.filter((e) => !e.reason);
      for (const source of [...sources.values()]) {
        if (seen.has(source.track.id)) continue;
        const replaced = accepted.some(
          (e) => e.who && e.who === source.who && e.kind === source.kind
        );
        const gone = rejected.has(source.track.id) || source.track.readyState !== 'live';
        if (gone || replaced) {
          removeSource(source, gone ? 'filtreret-eller-stoppet' : 'erstattet');
          continue;
        }
        // Så længe Discord stadig leverer live, ikke-mutet video på tracket, beholder vi
        // kilden – også selv om Discord midlertidigt har fjernet <video> fra DOM'en.
        if (!source.track.muted) {
          source.missingSince = 0;
          continue;
        }
        source.missingSince ||= now;
        if (now - source.missingSince > MISSING_GRACE_MS) {
          removeSource(source, 'væk-fra-siden');
        }
      }
      for (const entry of accepted) {
        const source = sources.get(entry.track.id);
        if (source) updateSource(source, entry);
        else addSource(entry);
      }
      announce();
      logVerdicts(entries);
    }
    postDebug(entries);
  }

  /** Logger kun, når vurderingen af siden ændrer sig – ikke ved hver skanning. */
  function logVerdicts(entries) {
    const videos = entries.map((e) => ({
      track: e.track ? e.track.id.slice(0, 8) : null,
      name: e.name,
      from: e.nameFrom,
      kind: e.kind,
      self: Boolean(e.self),
      muted: Boolean(e.track && e.track.muted),
      reason: e.reason
    }));
    const json = JSON.stringify(videos);
    if (json === lastVerdicts) return;
    lastVerdicts = json;
    log('info', 'videoer-på-siden', { hidden: document.hidden, videos });
  }

  function updateSpeaking() {
    let changed = false;
    for (const source of sources.values()) {
      const active = isSpeaking(source.candidates);
      source.quietTicks = active ? 0 : source.quietTicks + 1;
      // Kræv to stille målinger, så rammen ikke flimrer.
      const speaking = active || (source.speaking && source.quietTicks < 2);
      if (speaking !== source.speaking) {
        source.speaking = speaking;
        changed = true;
      }
    }
    if (changed) announce();
  }

  // ==========================================================================
  // Forbindelse (altid via background.js – aldrig direkte WebSocket her)
  // ==========================================================================

  function post(message) {
    if (!port) return;
    try {
      port.postMessage(message);
    } catch {
      port = null;
    }
  }

  const sendToServer = (message) => post({ type: 'send', message });
  /** Til serverens debug-log. Sendes kun under capture. */
  const log = (level, event, data) => {
    if (started) sendToServer({ type: 'log', level, event, data });
  };

  const rtc = new DWO.RtcSender({
    send: sendToServer,
    log,
    getTrack: (id) => [...sources.values()].find((s) => s.id === id)?.clone || null
  });

  function announce(force = false) {
    if (!started) return;
    const now = Date.now();
    const participants = [...sources.values()]
      .filter((s) => s.who || now - s.addedAt > NAME_WAIT_MS)
      .map((s) => ({
        id: s.id,
        name: s.name || `Deltager ${s.track.id.replace(/\W/g, '').slice(0, 4)}`,
        identity: s.who,
        hasName: Boolean(s.who),
        kind: s.kind,
        width: s.width,
        height: s.height,
        speaking: s.speaking
      }));
    const json = JSON.stringify(participants);
    if (!force && json === lastAnnounced) return;
    lastAnnounced = json;
    sendToServer({ type: 'participants', participants });
  }

  function postDebug(entries) {
    post({
      type: 'debug',
      videos: entries.map((e) => {
        const source = e.track && sources.get(e.track.id);
        return {
          id: e.track ? e.track.id : '–',
          width: e.width,
          height: e.height,
          name: e.name,
          nameFrom: e.nameFrom,
          kind: e.kind,
          self: Boolean(e.self),
          speaking: source ? source.speaking : Boolean(e.candidates && isSpeaking(e.candidates)),
          status: e.reason ? 'filtered' : settings.capturing ? 'sending' : 'paused',
          reason: e.reason
        };
      })
    });
  }

  /** Discord stopper alle kameraer kort efter, at siden bliver skjult. Panelet advarer om det. */
  function reportVisibility() {
    if (started) sendToServer({ type: 'visibility', hidden: document.hidden });
  }

  function applyCapture() {
    if (settings.capturing && !started) {
      started = true;
      lastAnnounced = '';
      post({ type: 'start', senderId });
    } else if (!settings.capturing && started) {
      started = false;
      post({ type: 'stop' });
      rtc.closeAll();
      for (const source of [...sources.values()]) removeSource(source);
    }
    scan();
  }

  function connectPort() {
    if (dead) return;
    try {
      port = chrome.runtime.connect({ name: 'content' });
    } catch {
      return shutdown(); // Extensionen er genindlæst; dette script er forældreløst.
    }
    port.onMessage.addListener((msg) => {
      if (msg.type === 'online') {
        lastVerdicts = ''; // Ny serverforbindelse: skriv hele billedet i loggen igen.
        reportVisibility();
        announce(true);
      } else if (msg.type === 'message' && started) {
        if (msg.message.type === 'subscriptions') rtc.setSubscriptions(msg.message.items);
        else if (msg.message.type === 'answer' || msg.message.type === 'ice-candidate') {
          rtc.handleSignal(msg.message);
        }
      }
    });
    port.onDisconnect.addListener(() => {
      port = null;
      setTimeout(connectPort, 500); // Service workeren blev genstartet.
    });
    if (started) post({ type: 'start', senderId });
  }

  const timers = [];
  let debounce = null;
  const observer = new MutationObserver(() => {
    debounce ||= setTimeout(() => {
      debounce = null;
      scan();
    }, MUTATION_DEBOUNCE_MS);
  });

  function shutdown() {
    dead = true;
    started = false;
    observer.disconnect();
    timers.forEach(clearInterval);
    rtc.closeAll();
    for (const source of [...sources.values()]) removeSource(source);
    try {
      if (port) port.disconnect();
    } catch {
      // Extensionen er allerede væk.
    }
    port = null;
  }
  DWO.stopContent = shutdown;

  document.addEventListener('visibilitychange', reportVisibility);

  chrome.storage.onChanged.addListener((changes, area) => {
    if (dead || area !== 'local') return;
    for (const key of Object.keys(DEFAULTS)) {
      if (changes[key]) settings[key] = changes[key].newValue ?? DEFAULTS[key];
    }
    applyCapture();
  });

  chrome.storage.local.get(DEFAULTS).then((stored) => {
    if (dead) return;
    settings = { ...DEFAULTS, ...stored };
    connectPort();
    applyCapture();
    observer.observe(document.documentElement, { childList: true, subtree: true });
    timers.push(
      setInterval(scan, SCAN_MS),
      setInterval(updateSpeaking, SPEAKING_MS),
      setInterval(() => post({ type: 'ping' }), KEEPALIVE_MS)
    );
  });
})();
