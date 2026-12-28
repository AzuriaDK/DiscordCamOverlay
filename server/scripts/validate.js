'use strict';

/** Syntaks- og strukturtjek af hele projektet. Afslutter med kode 1 ved fejl. */

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
let failures = 0;

function check(label, fn) {
  try {
    fn();
    console.log(`  ok    ${label}`);
  } catch (err) {
    failures++;
    console.error(`  FEJL  ${label}\n        ${String(err.stderr || err.message).trim()}`);
  }
}
function assert(condition, message) {
  if (!condition) throw new Error(message);
}
function jsFiles(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    if (e.name === 'node_modules') return [];
    const file = path.posix.join(dir, e.name);
    return e.isDirectory() ? jsFiles(file) : e.name.endsWith('.js') ? [file] : [];
  });
}
/** Fjerner kommentarer, så reglerne kun gælder kode. */
const code = (file) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

console.log('Syntaks');
for (const file of [...jsFiles('server'), ...jsFiles('extension'), ...jsFiles('streamdeck'), ...jsFiles('desktop/src')]) {
  check(file, () => execFileSync(process.execPath, ['--check', path.join(ROOT, file)], { stdio: 'pipe' }));
}

console.log('JSON');
check('server/config.example.json', () => {
  const config = JSON.parse(read('server/config.example.json'));
  assert(config.host === '127.0.0.1' && config.port === 3030, 'Standard skal være 127.0.0.1:3030');
});
check('extension/manifest.json', () => {
  const m = JSON.parse(read('extension/manifest.json'));
  assert(m.manifest_version === 3, 'manifest_version skal være 3');
  const files = [
    m.background.service_worker,
    m.action.default_popup,
    ...m.content_scripts.flatMap((c) => c.js)
  ];
  for (const f of files) assert(fs.existsSync(path.join(ROOT, 'extension', f)), `Mangler ${f}`);
});
check('streamdeck manifest.json', () => {
  const dir = 'streamdeck/dk.azuria.discordcam.sdPlugin';
  const m = JSON.parse(read(`${dir}/manifest.json`));
  assert(fs.existsSync(path.join(ROOT, dir, m.CodePath)), `Mangler ${m.CodePath}`);
  assert(m.Actions.every((a) => a.UUID.startsWith(`${m.UUID}.`)), 'Action-UUID skal starte med pluginets UUID');
});
check('obs/discord-web-overlay-scenes.json', () => {
  const obs = JSON.parse(read('obs/discord-web-overlay-scenes.json'));
  const uuids = obs.sources.map((s) => s.uuid);
  const names = obs.sources.map((s) => s.name);
  const pattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
  assert(uuids.every((u) => pattern.test(u)), 'Ugyldigt UUID');
  assert(new Set(uuids).size === uuids.length, 'UUID er ikke unikt');
  assert(new Set(names).size === names.length, 'Kildenavn er ikke unikt');
  const scenes = obs.sources.filter((s) => s.id === 'scene');
  assert(
    JSON.stringify(scenes.map((s) => s.name)) === JSON.stringify(obs.scene_order.map((s) => s.name)),
    'scene_order passer ikke med scenerne'
  );
  assert(names.includes(obs.current_scene), 'current_scene findes ikke');
  for (const scene of scenes) {
    for (const item of scene.settings.items) {
      const target = obs.sources.find((s) => s.uuid === item.source_uuid);
      assert(target && target.name === item.name, `${scene.name}: ${item.name} peger forkert`);
    }
  }
});

console.log('Ufravigelige regler');
check('rtc-sender.js er ens i extension og server', () => {
  assert(
    read('extension/rtc-sender.js') === read('server/public/rtc-sender.js'),
    'Kopiér den ene over den anden'
  );
});
check('filterkataloget er ens i server og Stream Deck-plugin', () => {
  assert(
    read('server/public/filters/catalog.js') === read('streamdeck/dk.azuria.discordcam.sdPlugin/bin/catalog.js'),
    'Kopiér server/public/filters/catalog.js over den anden'
  );
});
check('content.js åbner ikke selv netværk', () => {
  assert(!/\b(WebSocket|fetch|XMLHttpRequest|EventSource)\b/.test(code('extension/content.js')), 'Skal gå via background.js');
});
check('ingen lyd-tracks eller tokens', () => {
  for (const file of [...jsFiles('extension'), ...jsFiles('server/public')]) {
    assert(!/getAudioTracks|getUserMedia|kind === 'audio'|document\.cookie|authorization/i.test(code(file)), file);
  }
});
check('ingen localhost eller STUN/TURN i klientkoden', () => {
  for (const file of [...jsFiles('extension'), ...jsFiles('server/public')]) {
    assert(!/localhost|stun:|turns?:/i.test(code(file)), file);
  }
});

console.log(failures ? `\n${failures} fejl` : '\nAlt i orden');
process.exit(failures ? 1 : 0);
