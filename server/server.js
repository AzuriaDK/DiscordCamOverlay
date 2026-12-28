'use strict';

/**
 * Lokal server: statisk hosting, deltagerregister og WebRTC-signalering.
 *
 * Selve videoen passerer ALDRIG serveren – den går direkte fra afsender
 * (extension/mock) til overlay via WebRTC. Serveren afgør kun, hvem der må
 * forbindes med hvem. Protokollen er beskrevet i PROJECT.md.
 */

const http = require('http');
const os = require('os');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const { WebSocketServer, WebSocket } = require('ws');
const { load, validSlot, validRetention, LAYOUTS, LOG_LEVELS, SLOT_COUNT } = require('./lib/config');
const { createLogger } = require('./lib/logger');
const { FILTERS } = require('./public/filters/catalog');
const { version } = require('./package.json');

const CUSTOM_FILTERS_DIR = path.join(__dirname, 'public/filters/custom');
/** Finder eventuelle egne PNG/WebP-hoveder lagt i server/public/filters/custom/. */
function allFilters() {
  const list = FILTERS.map(({ id, name, group }) => ({ id, name, group }));
  if (!fs.existsSync(CUSTOM_FILTERS_DIR)) return list;
  for (const name of fs.readdirSync(CUSTOM_FILTERS_DIR).sort()) {
    if (!/\.(png|webp)$/i.test(name)) continue;
    const label = name.replace(/\.(png|webp)$/i, '').replace(/[-_]+/g, ' ').trim() || name;
    list.push({
      id: `custom:${name}`,
      name: label[0].toUpperCase() + label.slice(1),
      group: 'Egne hoveder'
    });
  }
  return list;
}

const SENDER_GRACE_MS = 5000; // Service workeren må genstarte uden at billedet ryger.
const HEARTBEAT_MS = 15000;
const MAX_PARTICIPANTS_PER_SENDER = 32;
const CLIENT_LOGS_PER_MINUTE = 200;
// "Følg taleren": rolige skift, så et enkelt host ikke flytter billedet.
const FOLLOW_TICK_MS = 250;
const FOLLOW_PAUSE_MS = 800; // Så lang en pause tæller stadig som samme talestrøm.
const FOLLOW_SPEECH_MS = 1200; // Så længe skal en ny person tale, før der skiftes.
const FOLLOW_HOLD_MS = 3000; // Mindste tid mellem to skift.
const SETTING_TYPES = {
  layout: (v) => LAYOUTS.includes(v),
  autoApprove: (v) => typeof v === 'boolean',
  showLabels: (v) => typeof v === 'boolean',
  showSpeakerFrame: (v) => typeof v === 'boolean',
  followSpeaker: (v) => typeof v === 'boolean',
  opacity: (v) => typeof v === 'number' && Number.isFinite(v) && v >= 10 && v <= 100
};

const config = load();
const { host, port, settings, logging } = config.data;
const logger = createLogger({
  dir: process.env.OVERLAY_LOG_DIR || path.join(__dirname, 'logs'),
  options: logging
});
/** log.info('hændelse', { ... }) – skriv aldrig SDP eller IP-adresser. */
const log = Object.fromEntries(
  ['debug', 'info', 'warn', 'error'].map((level) => [
    level,
    (event, data) => logger.write(level, 'server', event, data)
  ])
);
/** Aftryk af siderne. Skifter det, genindlæser åbne overlays og paneler sig selv (se ws-client.js). */
const build = (() => {
  const dir = path.join(__dirname, 'public');
  const hash = crypto.createHash('sha256');
  for (const name of fs.readdirSync(dir, { recursive: true }).sort()) {
    const file = path.join(dir, name);
    if (/\.(html|css|js)$/.test(name)) hash.update(name).update(fs.readFileSync(file));
  }
  return hash.digest('hex').slice(0, 12);
})();
const publicHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
const urlHost = publicHost.includes(':') ? `[${publicHost}]` : publicHost;
const baseUrl = `http://${urlHost}:${port}`;

// ---------------------------------------------------------------------------
// Adgangskontrol
//
// En WebSocket på 127.0.0.1 kan nås fra ENHVER hjemmeside, brugeren besøger.
// Uden Origin-/Host-tjek kunne en fremmed side abonnere på deltagernes video.
// ---------------------------------------------------------------------------

function allowedHostnames() {
  const names = new Set(['127.0.0.1', 'localhost', publicHost]);
  if (host !== publicHost) {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const net of list || []) names.add(net.address);
    }
  }
  return names;
}

function isAllowedHost(hostHeader) {
  try {
    const url = new URL(`http://${hostHeader}`);
    return allowedHostnames().has(url.hostname.replace(/^\[|\]$/g, ''));
  } catch {
    return false;
  }
}

/** Returnerer 'page', 'extension' eller null (afvist). */
function classifyOrigin(req) {
  if (!isAllowedHost(req.headers.host)) return null;
  const origin = req.headers.origin;
  if (!origin) return 'page'; // Ikke en browser (fx testscript på samme maskine).
  if (origin.startsWith('chrome-extension://')) return 'extension';
  return origin === `http://${req.headers.host}` ? 'page' : null;
}

// ---------------------------------------------------------------------------
// Tilstand
// ---------------------------------------------------------------------------

/** clientId -> { id, ws, role, origin, connectedAt, ... } */
const clients = new Map();
/** senderId -> { id, source, client|null, participantIds:Set, graceTimer } */
const senders = new Map();
/** participantId -> { id, key, senderId, source, kind, name, hasName, width, height, speaking } */
const participants = new Map();
/** Godkendelse og slot pr. nøgle for alt, der IKKE skal gemmes på disk (mock/uden navn). */
const volatileRecords = new Map();
/** Nøgler, brugeren bevidst har skjult i denne session (overtrumfes ikke af autoApprove). */
const manuallyHidden = new Set();
/** `${overlayId}|${participantId}` -> epoch; hæves når et overlay beder om en frisk forbindelse. */
const epochs = new Map();
/** Nøglen på den person, der vises stort i layoutet "spotlight". */
let featuredKey = null;
/** Deltager-nøgle -> filter-id. Gemmes ikke, så ingen starter næste stream med hundesnude. */
const faceFilters = new Map();
let featuredAt = 0;

const newId = (prefix) => `${prefix}-${crypto.randomBytes(6).toString('hex')}`;
const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const size = (v) => (Number.isFinite(v) && v > 0 ? Math.min(Math.round(v), 16384) : 0);
const pairKey = (overlayId, participantId) => `${overlayId}|${participantId}`;

function send(client, message) {
  if (client && client.ws.readyState === WebSocket.OPEN) client.ws.send(JSON.stringify(message));
}

function sendIfChanged(client, slotName, message) {
  const json = JSON.stringify(message);
  if (client.sent[slotName] === json) return;
  client.sent[slotName] = json;
  if (client.ws.readyState === WebSocket.OPEN) client.ws.send(json);
}

const byRole = (role) => [...clients.values()].filter((c) => c.role === role);

// --- Deltagerposter ---------------------------------------------------------

const isPersistent = (p) => p.source === 'discord' && p.hasName;

/** Object.hasOwn, så et deltagernavn aldrig kan ramme prototype-egenskaber. */
function findRecord(key) {
  if (volatileRecords.has(key)) return volatileRecords.get(key);
  return Object.hasOwn(config.data.participants, key) ? config.data.participants[key] : undefined;
}

const recordOf = (p) => findRecord(p.key);

function allRecords() {
  return [...volatileRecords.values(), ...Object.values(config.data.participants)];
}

function keyFor(p) {
  const base = p.hasName
    ? `${p.source}:${p.kind}:${p.who.toLowerCase()}`
    : `${p.source}:id:${p.id}`;
  // To samtidige deltagere med samme navn må ikke dele godkendelse.
  let key = base;
  for (let n = 2; [...participants.values()].some((o) => o.id !== p.id && o.key === key); n++) {
    key = `${base}#${n}`;
  }
  return key;
}

/**
 * Samme person fra en afsender, der netop er forsvundet (fx genindlæst extension):
 * den gamle post viger, så personen beholder sin godkendelse i stedet for at blive "navn#2".
 */
function dropDisconnectedTwin(p) {
  if (!p.hasName) return;
  for (const o of [...participants.values()]) {
    const same = o.id !== p.id && o.hasName && o.source === p.source && o.kind === p.kind &&
      o.who.toLowerCase() === p.who.toLowerCase();
    if (same && !senders.get(o.senderId)?.client) removeParticipant(o.id);
  }
}

function ensureRecord(p, previous, suggestedSlot) {
  const existing = findRecord(p.key);
  if (existing) {
    if (!existing.approved && settings.autoApprove && !manuallyHidden.has(p.key)) {
      existing.approved = true;
      if (isPersistent(p)) config.save();
    }
    return;
  }
  const record = previous
    ? { ...previous, name: p.name }
    : { name: p.name, approved: settings.autoApprove, slot: null };
  const wanted = validSlot(suggestedSlot);
  if (!previous && wanted && !allRecords().some((r) => r.slot === wanted)) record.slot = wanted;
  if (isPersistent(p)) {
    config.data.participants[p.key] = record;
    config.save();
  } else {
    volatileRecords.set(p.key, record);
  }
}

function removeParticipant(id) {
  const p = participants.get(id);
  if (!p) return;
  participants.delete(id);
  log.info('deltager-fjernet', { id, name: p.name });
  if (!p.hasName) volatileRecords.delete(p.key);
  for (const key of epochs.keys()) if (key.endsWith(`|${id}`)) epochs.delete(key);
}

function removeSender(sender) {
  clearTimeout(sender.graceTimer);
  for (const id of sender.participantIds) removeParticipant(id);
  senders.delete(sender.id);
}

/** Fuldt snapshot fra en afsender; idempotent, så en genforbindelse bare sender det igen. */
function applySnapshot(sender, list) {
  const items = list.slice(0, MAX_PARTICIPANTS_PER_SENDER);
  const incoming = new Set(items.map((item) => text(item && item.id, 120)));
  // Fjern forsvundne først, så en person der tænder kameraet igen (nyt track, samme
  // navn) får sin gamle nøgle og dermed sin slot tilbage i stedet for "navn#2".
  for (const id of sender.participantIds) if (!incoming.has(id)) removeParticipant(id);

  const seen = new Set();
  for (const item of items) {
    const id = text(item && item.id, 120);
    if (!id || seen.has(id)) continue;
    const existing = participants.get(id);
    if (existing && existing.senderId !== sender.id) continue;
    seen.add(id);

    const name = text(item.name, 64);
    const p = existing || { id, senderId: sender.id, source: sender.source };
    const kind = item.kind === 'screen' ? 'screen' : 'camera';
    const hasName = item.hasName === true && name !== '';
    // Fast identitet (brugernavn), hvis afsenderen kender den; ellers visningsnavnet.
    const who = text(item.identity, 64) || name;
    const identityChanged =
      !existing || p.kind !== kind || p.hasName !== hasName || (hasName && p.who !== who);
    const previous = existing ? recordOf(p) : null;
    const previousKey = p.key;
    const wasNamed = p.hasName;

    Object.assign(p, {
      kind,
      hasName,
      who,
      name: name || 'Ukendt deltager',
      width: size(item.width),
      height: size(item.height),
      speaking: item.speaking === true
    });

    if (identityChanged) {
      // Kun "uden navn -> navn fundet" arver godkendelsen. Skifter et kendt navn,
      // kan det være en anden person, og så skal vedkommende godkendes på ny.
      const inherit = existing && !wasNamed && hasName ? previous : null;
      if (existing && !wasNamed) volatileRecords.delete(previousKey);
      dropDisconnectedTwin(p);
      p.key = keyFor(p);
      participants.set(id, p);
      ensureRecord(p, inherit, item.suggestedSlot);
      log.info(existing ? 'deltager-ny-identitet' : 'deltager-fundet', {
        id,
        name: p.name,
        origin: p.source,
        kind,
        size: `${p.width}x${p.height}`,
        approved: recordOf(p).approved,
        slot: recordOf(p).slot
      });
    }
    const record = recordOf(p);
    if (record.name !== p.name) {
      record.name = p.name;
      if (isPersistent(p)) config.save();
    }
  }
  sender.participantIds = seen;
}

/**
 * Antal pladser i ?mode=slots. Følger det højeste tildelte slotnummer – også for
 * dem, der ikke er her lige nu – så pladserne ikke flytter sig, når nogen går.
 */
function slotCapacity() {
  const highest = Math.max(0, ...allRecords().map((r) => r.slot || 0));
  return [6, 8, 12].find((n) => n >= highest) || SLOT_COUNT;
}

// --- Synlighed --------------------------------------------------------------

/** Den ENESTE funktion, der afgør, hvad et overlay må se. */
function visibleFor(overlay) {
  if (settings.panic) return [];
  const approved = [...participants.values()].filter((p) => recordOf(p)?.approved);
  if (overlay.mode === 'slot') return approved.filter((p) => recordOf(p).slot === overlay.slot);
  if (overlay.mode === 'slots') return approved.filter((p) => recordOf(p).slot);
  // Grid: den fremhævede først, så faste slots, så resten i den rækkefølge de kom til.
  const rank = (p) =>
    settings.layout === 'spotlight' && p.key === featuredKey ? 0 : recordOf(p).slot || 99;
  return approved.sort((a, b) => rank(a) - rank(b));
}

function sync() {
  const overlays = byRole('overlay');
  const subscriptions = new Map(); // senderId -> []

  for (const overlay of overlays) {
    const visible = visibleFor(overlay);
    const ids = visible.map((p) => p.id);
    if (ids.join() !== [...overlay.visibleIds].join()) {
      log.debug('overlay-viser', { client: overlay.id, mode: overlay.mode, slot: overlay.slot, ids });
    }
    overlay.visibleIds = new Set(ids);
    sendIfChanged(overlay, 'state', {
      type: 'state',
      settings: {
        layout: settings.layout,
        showLabels: settings.showLabels,
        showSpeakerFrame: settings.showSpeakerFrame,
        opacity: settings.opacity,
        panic: settings.panic
      },
      slotCapacity: slotCapacity(),
      participants: visible.map((p) => ({
        id: p.id,
        name: p.name,
        source: p.source,
        kind: p.kind,
        slot: recordOf(p).slot,
        speaking: p.speaking,
        filter: faceFilters.get(p.key) || null,
        epoch: epochs.get(pairKey(overlay.id, p.id)) || 1
      }))
    });
    for (const p of visible) {
      if (!subscriptions.has(p.senderId)) subscriptions.set(p.senderId, []);
      subscriptions.get(p.senderId).push({
        overlayId: overlay.id,
        participantId: p.id,
        epoch: epochs.get(pairKey(overlay.id, p.id)) || 1,
        height: overlay.heights[p.id] || 360
      });
    }
  }

  for (const sender of senders.values()) {
    if (sender.client) {
      sendIfChanged(sender.client, 'subscriptions', {
        type: 'subscriptions',
        items: subscriptions.get(sender.id) || []
      });
    }
  }

  const panelState = { type: 'state', ...describe() };
  for (const panel of [...byRole('panel'), ...byRole('deck')]) sendIfChanged(panel, 'state', panelState);
}

function setFeatured(key, reason) {
  if (key === featuredKey) return;
  featuredKey = key;
  featuredAt = Date.now();
  log.info('fremhævet', { key, reason });
}

/** Lader den store plads følge den, der taler. Kører kun, når det er slået til. */
function followSpeaker() {
  const now = Date.now();
  for (const p of participants.values()) {
    if (!p.speaking) continue;
    if (!p.spokeAt || now - p.spokeAt > FOLLOW_PAUSE_MS) p.speechStart = now;
    p.spokeAt = now;
  }
  if (!settings.followSpeaker || settings.layout !== 'spotlight' || settings.panic) return;
  if (now - featuredAt < FOLLOW_HOLD_MS) return;
  const talking = (p) => p.spokeAt && now - p.spokeAt <= FOLLOW_PAUSE_MS;
  const visible = [...participants.values()].filter((p) => recordOf(p).approved);
  if (visible.some((p) => p.key === featuredKey && talking(p))) return;
  const next = visible
    .filter((p) => talking(p) && now - p.speechStart >= FOLLOW_SPEECH_MS)
    .sort((a, b) => a.speechStart - b.speechStart)[0];
  if (!next) return;
  setFeatured(next.key, 'taler');
  sync();
}

function describe() {
  return {
    settings: { ...settings },
    logging: { level: logging.level, retentionDays: logging.retentionDays },
    layouts: LAYOUTS,
    slotCount: SLOT_COUNT,
    filters: allFilters(),
    participants: [...participants.values()].map((p) => ({
      id: p.id,
      name: p.name,
      hasName: p.hasName,
      source: p.source,
      kind: p.kind,
      width: p.width,
      height: p.height,
      speaking: p.speaking,
      approved: recordOf(p).approved,
      slot: recordOf(p).slot,
      featured: p.key === featuredKey,
      filter: faceFilters.get(p.key) || null,
      online: Boolean(senders.get(p.senderId)?.client)
    })),
    clients: {
      overlays: byRole('overlay').map((c) => ({ id: c.id, mode: c.mode, slot: c.slot })),
      panels: byRole('panel').length,
      decks: byRole('deck').length,
      senders: [...senders.values()].map((s) => ({
        id: s.id,
        source: s.source,
        hidden: Boolean(s.hidden),
        cameras: s.participantIds.size,
        online: Boolean(s.client)
      }))
    }
  };
}

// ---------------------------------------------------------------------------
// Beskeder
// ---------------------------------------------------------------------------

function handleHello(client, msg) {
  if (client.role) return;

  if (msg.role === 'sender') {
    const senderId = text(msg.senderId, 80) || newId('sender');
    const source = client.origin === 'extension' ? 'discord' : 'mock';
    let sender = senders.get(senderId);
    if (sender && sender.source !== source) return client.ws.close(1008, 'senderId i brug');
    if (sender) {
      clearTimeout(sender.graceTimer);
      const old = sender.client;
      sender.client = client;
      if (old) old.ws.close(4000, 'Erstattet af ny forbindelse');
    } else {
      sender = { id: senderId, source, client, participantIds: new Set(), graceTimer: null };
      senders.set(senderId, sender);
    }
    client.sender = sender;
  } else if (client.origin === 'extension' && msg.role !== 'probe') {
    return client.ws.close(1008, 'Rolle ikke tilladt');
  } else if (msg.role === 'overlay') {
    const slot = validSlot(msg.slot);
    client.mode = msg.mode === 'slot' && slot ? 'slot' : msg.mode === 'slots' ? 'slots' : 'grid';
    client.slot = client.mode === 'slot' ? slot : null;
    client.visibleIds = new Set();
    client.heights = {};
  } else if (!['panel', 'deck', 'probe'].includes(msg.role)) {
    return client.ws.close(1008, 'Ukendt rolle');
  }

  client.role = msg.role;
  log.info('klient-forbundet', {
    client: client.id,
    role: client.role,
    mode: client.mode,
    slot: client.slot ?? undefined,
    sender: client.sender?.id,
    version: text(msg.version, 20) || undefined,
    browser: client.browser
  });
  send(client, { type: 'welcome', clientId: client.id, baseUrl, build });
  sync();
}

function relaySignal(client, msg) {
  const p = participants.get(msg.participantId);
  if (!p) return;
  const sender = senders.get(p.senderId);
  const overlay = client.role === 'overlay' ? client : clients.get(msg.overlayId);
  if (!sender || !overlay || overlay.role !== 'overlay') return;
  if (!overlay.visibleIds.has(p.id)) return; // Ikke godkendt til dette overlay.
  if (client.role === 'sender' && client.sender !== sender) return;
  if (msg.epoch !== (epochs.get(pairKey(overlay.id, p.id)) || 1)) return; // Forældet forsøg.

  const out = {
    type: msg.type,
    overlayId: overlay.id,
    participantId: p.id,
    epoch: msg.epoch
  };
  if (msg.type === 'ice-candidate') out.candidate = msg.candidate;
  else if (typeof msg.sdp === 'string') out.sdp = msg.sdp;
  else return;
  send(client.role === 'overlay' ? sender.client : overlay, out);
  if (msg.type !== 'ice-candidate') {
    log.debug('signal', { type: msg.type, overlay: overlay.id, id: p.id, epoch: msg.epoch });
  }
}

const panelActions = {
  'set-approved'(msg) {
    const p = participants.get(msg.id);
    if (!p) return;
    const approved = msg.approved === true;
    recordOf(p).approved = approved;
    if (approved) manuallyHidden.delete(p.key);
    else manuallyHidden.add(p.key);
    log.info('godkendelse', { name: p.name, approved });
  },
  /** Vælg selv, hvem der er stor. Et manuelt valg slår "Følg taleren" fra. */
  'set-featured'(msg) {
    const p = participants.get(msg.id);
    settings.followSpeaker = false;
    if (!p) return setFeatured(null, 'manuelt');
    recordOf(p).approved = true;
    manuallyHidden.delete(p.key);
    settings.layout = 'spotlight';
    setFeatured(p.key, 'manuelt');
  },
  /** `id` er en deltager eller "all"; `filter` er et filter-id, "random" eller null. */
  'set-filter'(msg) {
    const catalog = allFilters();
    const known = catalog.some((f) => f.id === msg.filter);
    if (!known && msg.filter !== 'random' && msg.filter !== null) return;
    const targets = [...participants.values()].filter(
      (p) => p.kind === 'camera' && (msg.id === 'all' || p.id === msg.id)
    );
    if (msg.id === 'all' && !msg.filter) faceFilters.clear();
    // Tilfældigt: bland listen, så alle så vidt muligt får forskellige.
    const deal = catalog.map((f) => f.id).sort(() => Math.random() - 0.5);
    targets.forEach((p, i) => {
      const filter = msg.filter === 'random' ? deal[i % deal.length] : msg.filter;
      if (filter) faceFilters.set(p.key, filter);
      else faceFilters.delete(p.key);
    });
    log.info('filter', { filter: msg.filter, names: targets.map((p) => p.name) });
  },
  'approve-all'() {
    const hidden = [...participants.values()].filter((p) => !recordOf(p).approved);
    for (const p of hidden) {
      recordOf(p).approved = true;
      manuallyHidden.delete(p.key);
    }
    log.info('godkend-alle', { names: hidden.map((p) => p.name) });
  },
  'set-slot'(msg) {
    const p = participants.get(msg.id);
    if (!p) return;
    const slot = validSlot(msg.slot);
    // En slot har højst én ejer; den tidligere ejer bliver "Ikke tildelt".
    if (slot) for (const r of allRecords()) if (r.slot === slot) r.slot = null;
    recordOf(p).slot = slot;
    log.info('slot-valgt', { name: p.name, slot });
  },
  'set-setting'(msg) {
    if (!Object.hasOwn(SETTING_TYPES, msg.name) || !SETTING_TYPES[msg.name](msg.value)) return;
    settings[msg.name] = msg.name === 'opacity' ? Math.round(msg.value) : msg.value;
    if (msg.name === 'followSpeaker' && msg.value) settings.layout = 'spotlight';
    if (msg.name === 'autoApprove' && msg.value) {
      manuallyHidden.clear();
      for (const p of participants.values()) recordOf(p).approved = true;
    }
    log.info('indstilling', { name: msg.name, value: msg.value });
  },
  'set-logging'(msg) {
    if (LOG_LEVELS.includes(msg.level) && msg.level !== logging.level) {
      log.info('log-niveau', { from: logging.level, to: msg.level });
      const wasOff = logging.level === 'off';
      logging.level = msg.level;
      if (wasOff) logStart('log-slået-til');
    }
    if (validRetention(msg.retentionDays)) {
      logging.retentionDays = msg.retentionDays;
      logger.cleanup();
    }
  },
  panic(msg) {
    settings.panic = msg.active === true;
    log.info('panik', { active: settings.panic });
    console.log(`[panel] PANIK ${settings.panic ? 'aktiveret – alt er skjult' : 'ophævet'}`);
  },
  'forget-offline'() {
    const live = new Set([...participants.values()].map((p) => p.key));
    for (const key of Object.keys(config.data.participants)) {
      if (!live.has(key)) delete config.data.participants[key];
    }
    for (const key of volatileRecords.keys()) if (!live.has(key)) volatileRecords.delete(key);
  }
};

/** Hændelser fra extension, overlay og panel samles i samme fil, så tidslinjen kan læses samlet. */
function handleClientLog(client, msg) {
  const minute = Math.floor(Date.now() / 60000);
  if (client.logMinute !== minute) Object.assign(client, { logMinute: minute, logCount: 0 });
  if (++client.logCount > CLIENT_LOGS_PER_MINUTE) {
    if (client.logCount === CLIENT_LOGS_PER_MINUTE + 1) log.warn('for-mange-logs', { client: client.id });
    return;
  }
  const level = ['debug', 'info', 'warn', 'error'].includes(msg.level) ? msg.level : 'debug';
  logger.write(level, client.sender?.source || client.role, text(msg.event, 60), {
    client: client.id,
    data: msg.data
  });
}

function handleMessage(client, msg) {
  if (msg.type === 'ping') return send(client, { type: 'pong' });
  if (msg.type === 'hello') return handleHello(client, msg);
  if (!client.role) return;
  if (msg.type === 'log') return handleClientLog(client, msg);

  if (client.role === 'sender') {
    if (client.sender.client !== client) return;
    if (msg.type === 'participants' && Array.isArray(msg.participants)) {
      applySnapshot(client.sender, msg.participants);
      return sync();
    }
    if (msg.type === 'visibility') {
      const hidden = msg.hidden === true;
      if (hidden !== Boolean(client.sender.hidden)) {
        client.sender.hidden = hidden;
        log.info(hidden ? 'discord-skjult' : 'discord-synlig', { sender: client.sender.id });
      }
      return sync();
    }
    if (msg.type === 'bye') {
      removeSender(client.sender);
      client.sender = null;
      client.ws.close(1000);
      return sync();
    }
    if (msg.type === 'offer' || msg.type === 'ice-candidate') return relaySignal(client, msg);
  }

  if (client.role === 'overlay') {
    if (msg.type === 'answer' || msg.type === 'ice-candidate') return relaySignal(client, msg);
    if (msg.type === 'heights' && msg.heights && typeof msg.heights === 'object') {
      // Afsenderen skalerer videoen ned til den størrelse, feltet faktisk har.
      client.heights = Object.fromEntries(
        [...client.visibleIds].map((id) => [id, size(msg.heights[id])]).filter(([, h]) => h)
      );
      return sync();
    }
    if (msg.type === 'request-stream' && client.visibleIds.has(msg.participantId)) {
      const key = pairKey(client.id, msg.participantId);
      const current = epochs.get(key) || 1;
      if (msg.epoch === current) epochs.set(key, current + 1);
      log.warn('ny-forbindelse-ønsket', { overlay: client.id, id: msg.participantId, reason: text(msg.reason, 40) });
      return sync();
    }
  }

  if (['panel', 'deck'].includes(client.role) && Object.hasOwn(panelActions, msg.type)) {
    panelActions[msg.type](msg);
    config.save();
    sync();
  }
}

function handleClose(client, code) {
  clients.delete(client.id);
  if (client.role) log.info('klient-afbrudt', { client: client.id, role: client.role, code });
  for (const key of epochs.keys()) if (key.startsWith(`${client.id}|`)) epochs.delete(key);
  const sender = client.sender;
  if (sender && sender.client === client) {
    sender.client = null;
    sender.graceTimer = setTimeout(() => {
      removeSender(sender);
      sync();
    }, SENDER_GRACE_MS);
  }
  sync();
}

// ---------------------------------------------------------------------------
// HTTP + WebSocket
// ---------------------------------------------------------------------------

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  if (!isAllowedHost(req.headers.host)) return res.status(403).type('text').send('Ukendt host');
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  // Siderne må kun tale med denne server – heller ikke biblioteker må ringe hjem.
  res.set(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:; worker-src 'self'; frame-ancestors 'self'"
  );
  next();
});
app.get('/', (req, res) => res.redirect('/panel.html'));
app.get('/api/status', (req, res) => res.json({ ok: true, baseUrl, ...describe() }));
app.get('/api/logs', (req, res) => res.json({ ...logging, files: logger.files() }));
app.get('/api/logs/latest', (req, res) => {
  const [latest] = logger.files();
  if (!latest) return res.status(404).type('text').send('Der er ingen logfiler endnu');
  res.download(path.join(logger.dir, latest.name));
});
app.get('/api/logs/:name', (req, res) => {
  if (!logger.files().some((f) => f.name === req.params.name)) return res.sendStatus(404);
  res.download(path.join(logger.dir, req.params.name));
});
app.use(
  '/vendor/mediapipe',
  express.static(path.join(__dirname, 'node_modules/@mediapipe/tasks-vision'), {
    // Express kender ikke .cjs som JavaScript, og så afviser browseren filen.
    setHeaders: (res, file) => file.endsWith('.cjs') && res.type('text/javascript')
  })
);
const threeDir = path.join(__dirname, 'node_modules/three');
app.get(/^\/vendor\/three\/examples\/jsm\/(.+\.js)$/, (req, res) => {
  const file = path.resolve(threeDir, 'examples/jsm', req.params[0]);
  if (!file.startsWith(path.join(threeDir, 'examples', 'jsm') + path.sep) || !fs.existsSync(file)) {
    return res.sendStatus(404);
  }
  const src = fs
    .readFileSync(file, 'utf8')
    .replace(/from\s+['"]three['"]/g, "from '/vendor/three/build/three.module.js'");
  res.type('text/javascript').send(src);
});
app.use('/vendor/three', express.static(threeDir));
app.use(express.static(path.join(__dirname, 'public')));

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

server.on('upgrade', (req, socket, head) => {
  const origin = classifyOrigin(req);
  if (!origin) {
    console.warn(`[ws] Afviste forbindelse fra origin ${req.headers.origin || '(ingen)'}`);
    log.warn('forbindelse-afvist', { origin: text(req.headers.origin, 200), host: text(req.headers.host, 200) });
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    const client = { id: newId('c'), ws, origin, role: null, sent: {}, alive: true };
    client.browser = (/(OBS|Edg|OPR|Chrome)\/[\d.]+/.exec(req.headers['user-agent']) || [])[0];
    clients.set(client.id, client);
    ws.on('pong', () => (client.alive = true));
    ws.on('error', (err) => console.warn(`[ws] ${client.id}: ${err.message}`));
    ws.on('close', (code) => handleClose(client, code));
    ws.on('message', (data) => {
      client.alive = true;
      let msg;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      if (msg && typeof msg === 'object') handleMessage(client, msg);
    });
  });
});

const follower = setInterval(followSpeaker, FOLLOW_TICK_MS);

const heartbeat = setInterval(() => {
  for (const client of clients.values()) {
    if (!client.alive) {
      client.ws.terminate();
      continue;
    }
    client.alive = false;
    client.ws.ping();
  }
}, HEARTBEAT_MS);

server.on('error', (err) => {
  log.error('serverfejl', { code: err.code, message: err.message });
  if (err.code === 'EADDRINUSE') {
    console.error(`FEJL: Port ${port} er allerede i brug. Kører serveren i et andet vindue?`);
  } else if (err.code === 'EADDRNOTAVAIL') {
    console.error(`FEJL: ${host} er ikke en adresse på denne maskine. Ret "host" i ${config.file}`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

function logStart(event) {
  log.info(event, { version, node: process.version, platform: process.platform, host, port, settings, logging });
}

for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (err) => {
    console.error(err);
    log.error('nedbrud', { event, message: String(err && err.message), stack: err && err.stack });
    process.exit(1);
  });
}

server.listen(port, host, () => {
  logStart('server-startet');
  console.log('Discord Web -> OBS overlay kører');
  console.log(`  Panel:   ${baseUrl}/panel.html`);
  console.log(`  Overlay: ${baseUrl}/overlay.html?mode=grid`);
  console.log(`  Config:  ${config.file}`);
  console.log(`  Log:     ${logging.level === 'off' ? 'slået fra' : `${logger.dir} (${logging.level}, ${logging.retentionDays} dage)`}`);
  if (host !== '127.0.0.1') {
    console.log('  OBS! Serveren kan nås fra netværket og har ingen adgangskode.');
  }
});

let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  console.log('Lukker ned ...');
  log.info('server-stopper');
  clearInterval(heartbeat);
  clearInterval(follower);
  config.flush();
  for (const s of senders.values()) clearTimeout(s.graceTimer);
  for (const c of clients.values()) c.ws.close(1001, 'Serveren lukker');
  server.close(() => process.exit(0));
  server.closeIdleConnections();
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGHUP', shutdown);
