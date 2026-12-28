'use strict';

/**
 * Indlæsning og persistens af server/config.json.
 *
 * `host` er den ENE variabel, der styrer flytning fra 127.0.0.1 til en LAN-IP:
 * den bruges både til at lytte på og til alle URL'er, serveren viser.
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const EXAMPLE_PATH = path.join(ROOT, 'config.example.json');
const DEFAULT_PATH = path.join(ROOT, 'config.json');

const LAYOUTS = [
  'bottom-row',
  'top-row',
  'left-column',
  'right-column',
  'block-left',
  'block-right',
  'sides',
  'corners',
  'grid',
  'spotlight'
];
const SLOT_COUNT = 16;
const LOG_LEVELS = ['off', 'info', 'debug'];
const MAX_RETENTION_DAYS = 90;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

function validSlot(value) {
  return Number.isInteger(value) && value >= 1 && value <= SLOT_COUNT ? value : null;
}

const validRetention = (v) => Number.isInteger(v) && v >= 1 && v <= MAX_RETENTION_DAYS;

/** Gør vilkårligt JSON-indhold til en gyldig konfiguration. */
function normalize(raw) {
  const src = isObject(raw) ? raw : {};
  const s = isObject(src.settings) ? src.settings : {};
  const l = isObject(src.logging) ? src.logging : {};
  const port = Number(src.port);
  const opacity = Number(s.opacity);
  const participants = {};
  const usedSlots = new Set();

  for (const [key, value] of Object.entries(isObject(src.participants) ? src.participants : {})) {
    if (!isObject(value)) continue;
    let slot = validSlot(value.slot);
    if (slot && usedSlots.has(slot)) slot = null;
    if (slot) usedSlots.add(slot);
    participants[key] = { name: String(value.name || key), approved: value.approved === true, slot };
  }

  return {
    host: typeof src.host === 'string' && src.host.trim() ? src.host.trim() : '127.0.0.1',
    port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 3030,
    settings: {
      layout: LAYOUTS.includes(s.layout) ? s.layout : 'bottom-row',
      autoApprove: bool(s.autoApprove, false),
      showLabels: bool(s.showLabels, true),
      showSpeakerFrame: bool(s.showSpeakerFrame, true),
      followSpeaker: bool(s.followSpeaker, false),
      opacity: Number.isFinite(opacity) ? Math.min(100, Math.max(10, Math.round(opacity))) : 100,
      panic: bool(s.panic, false)
    },
    logging: {
      level: LOG_LEVELS.includes(l.level) ? l.level : 'debug',
      retentionDays: validRetention(l.retentionDays) ? l.retentionDays : 7,
      maxTotalMb: Number.isFinite(l.maxTotalMb) && l.maxTotalMb > 0 ? l.maxTotalMb : 100
    },
    participants
  };
}

function load(file = process.env.OVERLAY_CONFIG || DEFAULT_PATH) {
  if (!fs.existsSync(file)) {
    fs.copyFileSync(EXAMPLE_PATH, file);
    console.log(`[config] Oprettede ${file} ud fra config.example.json`);
  }

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    // Overskriv aldrig en fil, brugeren har lavet en tastefejl i – gem den ved siden af.
    const backup = path.join(path.dirname(file), `config.invalid-${Date.now()}.json`);
    fs.copyFileSync(file, backup);
    console.error(`[config] FEJL: ${file} er ikke gyldig JSON (${err.message}).`);
    console.error(`[config] Bruger standardværdier. Den gamle fil er gemt som ${backup}`);
    raw = JSON.parse(fs.readFileSync(EXAMPLE_PATH, 'utf8'));
  }

  const data = normalize(raw);
  let timer = null;

  function saveNow() {
    clearTimeout(timer);
    timer = null;
    const tmp = `${file}.tmp`;
    try {
      fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`);
      fs.renameSync(tmp, file);
    } catch (err) {
      console.error(`[config] Kunne ikke gemme ${file}: ${err.message}`);
    }
  }

  return {
    data,
    file,
    saveNow,
    save() {
      if (!timer) timer = setTimeout(saveNow, 200);
    },
    flush() {
      if (timer) saveNow();
    }
  };
}

module.exports = { load, normalize, validSlot, validRetention, LAYOUTS, LOG_LEVELS, SLOT_COUNT };
