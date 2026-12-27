'use strict';

/**
 * Skriver obs/discord-web-overlay-scenes.json ud fra host/port i config.json.
 * Kør `npm run obs` efter et skift af host. UUID'erne er udledt af navnene, så de
 * er de samme hver gang.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { normalize } = require('../lib/config');

const SERVER = path.join(__dirname, '..');
const OUT = path.join(SERVER, '..', 'obs', 'discord-web-overlay-scenes.json');
const configFile = ['config.json', 'config.example.json']
  .map((f) => path.join(SERVER, f))
  .find((f) => fs.existsSync(f));
const { host, port } = normalize(JSON.parse(fs.readFileSync(configFile, 'utf8')));
const publicHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
const base = `http://${publicHost.includes(':') ? `[${publicHost}]` : publicHost}:${port}/overlay.html`;

const OBS_VERSION = 30 * 2 ** 24; // 30.0.0
const BROWSER_CSS =
  'body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }';

function uuid(name) {
  const hex = crypto.createHash('sha256').update(`discord-web-overlay:${name}`).digest('hex').split('');
  hex[12] = '4';
  hex[16] = '89ab'[parseInt(hex[16], 16) % 4];
  const h = hex.join('');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}

function source(id, name, settings, extra = {}) {
  return {
    prev_ver: OBS_VERSION,
    name,
    uuid: uuid(name),
    id,
    versioned_id: id,
    settings,
    mixers: id === 'scene' ? 0 : 255,
    sync: 0,
    flags: 0,
    volume: 1.0,
    balance: 0.5,
    enabled: true,
    muted: false,
    'push-to-mute': false,
    'push-to-mute-delay': 0,
    'push-to-talk': false,
    'push-to-talk-delay': 0,
    hotkeys: {},
    deinterlace_mode: 0,
    deinterlace_field_order: 0,
    monitoring_type: 0,
    private_settings: {},
    ...extra
  };
}

const browser = (name, query, width, height) =>
  source('browser_source', name, {
    url: `${base}?${query}`,
    width,
    height,
    fps: 30,
    fps_custom: false,
    css: BROWSER_CSS,
    shutdown: false,
    restart_when_active: false,
    reroute_audio: false
  });

function scene(name, placements) {
  const items = placements.map(({ src, x, y }, i) => ({
    name: src.name,
    source_uuid: src.uuid,
    visible: true,
    locked: false,
    rot: 0.0,
    pos: { x, y },
    scale: { x: 1.0, y: 1.0 },
    align: 5,
    bounds_type: 0,
    bounds_align: 0,
    bounds_crop: false,
    bounds: { x: 0.0, y: 0.0 },
    crop_left: 0,
    crop_top: 0,
    crop_right: 0,
    crop_bottom: 0,
    id: i + 1,
    group_item_backup: false,
    scale_filter: 'disable',
    blend_method: 'default',
    blend_type: 'normal',
    show_transition: { duration: 0 },
    hide_transition: { duration: 0 },
    private_settings: {}
  }));
  return source('scene', name, { id_counter: items.length, custom_size: false, items });
}

const all = browser('Discord Overlay', 'mode=grid', 1920, 1080);
const slots = [1, 2, 3, 4].map((n) => browser(`Discord Slot ${n}`, `slot=${n}`, 480, 270));
const scenes = [
  scene('Discord Overlay - Samlet', [{ src: all, x: 0, y: 0 }]),
  scene(
    'Discord Overlay - Faste Slots',
    slots.map((src, i) => ({ src, x: i * 480, y: 1080 - 270 }))
  )
];

const collection = {
  name: 'Discord Web Overlay',
  current_scene: scenes[0].name,
  current_program_scene: scenes[0].name,
  scene_order: scenes.map((s) => ({ name: s.name })),
  sources: [all, ...slots, ...scenes],
  groups: [],
  quick_transitions: [],
  transitions: [],
  saved_projectors: [],
  current_transition: 'Fade',
  transition_duration: 300,
  preview_locked: false,
  scaling_enabled: false,
  scaling_level: 0,
  scaling_off_x: 0.0,
  scaling_off_y: 0.0,
  modules: {}
};

fs.writeFileSync(OUT, `${JSON.stringify(collection, null, 4)}\n`);
console.log(`Skrev ${path.relative(process.cwd(), OUT)} med ${base}`);
