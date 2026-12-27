'use strict';

/** Kører Stream Deck-pluginet mod den rigtige server og en simuleret Stream Deck (15 taster), XL og +. */

const assert = require('assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocket, WebSocketServer } = require('ws');
const { DASHBOARDS } = require('./generate-streamdeck-profiles');

if (typeof globalThis.WebSocket === 'undefined') {
  console.log('  sprunget over: Stream Deck-testen kræver Node.js 22+ (pluginet bruger Stream Decks egen Node)');
  process.exit(0);
}

const PLUGIN = path.join(__dirname, '../../streamdeck/dk.azuria.discordcam.sdPlugin');
const PREFIX = 'dk.azuria.discordcam.';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const children = [];

async function until(label, fn) {
  for (let i = 0; i < 100; i++) {
    if (fn()) return;
    await wait(50);
  }
  throw new Error(`Timeout: ${label}`);
}

async function main() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-deck-'));
  const port = 20000 + Math.floor(Math.random() * 20000);
  const base = `http://127.0.0.1:${port}`;
  const config = path.join(dir, 'config.json');
  fs.writeFileSync(config, JSON.stringify({ port, logging: { level: 'off' } }));
  const startServer = () => {
    const child = spawn(process.execPath, ['server.js'], {
      cwd: path.join(__dirname, '..'),
      env: { ...process.env, OVERLAY_CONFIG: config, OVERLAY_LOG_DIR: path.join(dir, 'logs') }
    });
    children.push(child);
    return child;
  };

  // Simuleret Stream Deck-app
  const images = new Map();
  const feedback = [];
  let plugin = null;
  const app = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise((r) => app.once('listening', r));
  app.on('connection', (ws) => {
    plugin = ws;
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      if (m.event === 'getGlobalSettings') {
        ws.send(JSON.stringify({ event: 'didReceiveGlobalSettings', payload: { settings: { serverUrl: base } } }));
      } else if (m.event === 'setImage') {
        images.set(m.context, decodeURIComponent(m.payload.image.split(',').slice(1).join(',')));
      } else if (m.event === 'setFeedback') {
        images.set(m.context, Buffer.from(m.payload.canvas.split(',')[1], 'base64').toString());
      } else feedback.push(m);
    });
  });
  const child = spawn(process.execPath, [
    path.join(PLUGIN, 'bin/plugin.js'), '-port', String(app.address().port), '-pluginUUID', 'test',
    '-registerEvent', 'registerPlugin', '-info', '{}'
  ]);
  children.push(child);
  child.stderr.on('data', (d) => process.stderr.write(d));
  await until('plugin forbinder', () => plugin && feedback.some((m) => m.event === 'registerPlugin'));

  const emit = (event, context, extra = {}) => plugin.send(JSON.stringify({ event, context, device: 'D', ...extra }));
  const appear = (context, kind, row, column, settings = {}) =>
    emit('willAppear', context, { action: PREFIX + kind, payload: { coordinates: { row, column }, settings } });
  const appearOn = (device, context, row, column, controller = 'Keypad') =>
    emit('willAppear', context, { device, action: `${PREFIX}auto`, payload: { controller, coordinates: { row, column }, settings: {} } });
  const press = async (context, ms = 40) => {
    emit('keyDown', context);
    await wait(ms);
    emit('keyUp', context);
  };
  const shows = (context, value) => (images.get(context) || '').includes(value);

  for (let i = 14; i >= 0; i--) appear(`k${i}`, 'auto', Math.floor(i / 5), i % 5); // Omvendt med vilje.
  await until('slukket server vises', () => shows('k0', 'er slukket'));

  let server = startServer();
  const connect = (hello, origin) =>
    new Promise((resolve, reject) => {
      const ws = new WebSocket(base.replace('http', 'ws'), { origin });
      ws.once('error', reject);
      ws.once('open', () => {
        ws.send(JSON.stringify({ type: 'hello', ...hello }));
        resolve(ws);
      });
    });
  await until('panik-tast', () => shows('k14', 'PANIK'));
  const status = async () => (await fetch(`${base}/api/status`)).json();
  const sender = await connect({ role: 'sender', senderId: 's' }, 'chrome-extension://test');
  const names = Array.from({ length: 13 }, (_, i) => `Person${i + 1}`);
  const announce = (list) =>
    sender.send(JSON.stringify({
      type: 'participants',
      participants: list.map((name) => ({ id: name, name, hasName: true, kind: 'camera', width: 640, height: 360 }))
    }));

  announce(names);
  await until('udfyldt', () => shows('k0', 'Person1<') && shows('k9', 'Person10'));
  assert.ok(shows('k10', '13 venter') && shows('k11', 'Følg') && shows('k12', 'Bundrække') && shows('k13', '1 / 2'));
  console.log('  ok    auto-taster fordeler deltagere og funktioner');

  await press('k13');
  await until('side 2', () => shows('k0', 'Person11') && shows('k2', 'Person13'));
  await press('k13');
  await until('side 1', () => shows('k0', 'Person1<'));
  console.log('  ok    sideskift ved flere deltagere end taster');

  await press('k1');
  await until('godkendt', () => shows('k1', 'Vises'));
  assert.equal((await status()).participants[1].approved, true);
  await press('k2', 700);
  await until('fremhævet', () => shows('k2', '★') && shows('k12', 'Fremhævet'));
  assert.equal((await status()).participants[2].approved, true, 'Langt tryk må ikke også skjule');
  console.log('  ok    kort tryk godkender, langt tryk fremhæver');

  announce(names.filter((n) => n !== 'Person1'));
  await until('forladt plads', () => !shows('k0', 'Person1<'));
  assert.ok(shows('k1', 'Person2'), 'Tasterne flyttede sig');
  console.log('  ok    andre beholder deres tast, når én går');

  await press('k14');
  await until('panik', () => shows('k14', 'SKJULT'));
  assert.equal((await status()).settings.panic, true);
  await press('k14');
  await until('panik ophævet', () => shows('k14', 'PANIK'));

  for (let i = 0; i < 10; i++) appear(`l${i}`, 'layout', 3, i);
  await until('layout-taster', () => shows('l0', 'Bundrække') && shows('l9', 'Fremhævet'));
  await press('l8');
  await until('gitter', () => shows('k12', 'Gitter'));
  console.log('  ok    PANIK og layout-taster');

  for (let i = 0; i < 32; i++) appearOn('XL', `x${i}`, Math.floor(i / 8), i % 8);
  await until('XL', () => shows('x1', 'Person2') && shows('x16', 'Bundrække') && shows('x25', 'Fremhævet'));
  assert.ok(shows('x26', 'Følg') && shows('x27', 'Godkend') && shows('x30', 'Side') && shows('x31', 'PANIK'));
  console.log('  ok    XL: deltagere, alle layouts og funktioner');

  for (let i = 0; i < 8; i++) appearOn('P', `p${i}`, Math.floor(i / 4), i % 4);
  for (let i = 0; i < 4; i++) appearOn('P', `d${i}`, 0, i, 'Encoder');
  await until('+', () => shows('p6', 'Godkend') && shows('p7', 'PANIK') && shows('d0', 'Gitter') && shows('d2', '1 / 3'));
  emit('dialRotate', 'd0', { payload: { ticks: -2 } });
  await until('drej layout', () => shows('d0', 'Begge sider'));
  emit('dialRotate', 'd2', { payload: { ticks: 1 } });
  await until('drej side', () => shows('d2', '2 / 3') && shows('p0', 'Person7'));
  const featured = async () => (await status()).participants.find((p) => p.featured)?.name;
  const before = await featured();
  emit('dialRotate', 'd1', { payload: { ticks: 1 } });
  await wait(300);
  const after = await featured();
  assert.ok(after && after !== before && shows('d1', after));
  emit('touchTap', 'd1');
  await until('fremhævning fjernet', () => shows('d1', 'Ingen'));
  emit('dialDown', 'd3');
  await until('følg til', () => shows('d3', 'Til') && shows('x26', 'Til'));
  console.log('  ok    Stream Deck +: taster og fire drejeknapper');

  appear('f1', 'filter', 5, 0, { filter: 'dog' });
  appear('f2', 'filter', 5, 1, { filter: 'none' });
  await until('filter-taster', () => shows('f1', 'Hund') && shows('f2', 'Fjern'));
  const filterOf = async (name) => (await status()).participants.find((p) => p.name === name).filter;
  const approvedBefore = (await status()).participants.find((p) => p.name === 'Person5').approved;
  await press('f1');
  await until('klar til valg', () => shows('f1', 'Vælg person'));
  await press('x4');
  await until('hund på én', () => shows('x4', 'Hund'));
  assert.equal(await filterOf('Person5'), 'dog');
  assert.equal(await filterOf('Person6'), null);
  assert.equal((await status()).participants.find((p) => p.name === 'Person5').approved, approvedBefore);
  await press('f1');
  await press('f1', 700);
  await until('hund på alle', () => shows('x5', 'Hund') && shows('x6', 'Hund'));
  await press('f2');
  await until('fjernet', () => !shows('x5', 'Hund'));
  emit('willDisappear', 'f1');
  emit('willDisappear', 'f2');
  console.log('  ok    filtre: vælg person, alle og fjern');

  // De færdige dashboards, side for side.
  for (const [b, board] of DASHBOARDS.entries()) {
    for (const [s, page] of board.pages.entries()) {
      const placed = [
        ...page.keys.map((k, i) => [k, 'Keypad', Math.floor(i / board.columns), i % board.columns]),
        ...(page.dials || []).map((k, i) => [k, 'Encoder', 0, i])
      ].map(([k, controller, row, column]) => {
        const context = `b${b}s${s}${controller}${row}${column}`;
        emit('willAppear', context, {
          device: `B${b}`,
          action: PREFIX + k.action,
          payload: { controller, coordinates: { row, column }, settings: k.settings }
        });
        return [context, k];
      });
      const wanted = { panic: 'PANIK', 'approve-all': 'Godkend', follow: 'taleren', page: 'Side' };
      await until(`dashboard ${b}/${s}`, () =>
        placed.every(([c, k]) => images.has(c) && (!wanted[k.action] || shows(c, wanted[k.action])))
      );
      const texts = placed.filter(([, k]) => ['layout', 'toggle', 'filter'].includes(k.action)).map(([c]) => images.get(c));
      assert.equal(new Set(texts).size, texts.length, 'To taster med samme funktion');
      if (s === 0) assert.ok(shows(placed[1][0], 'Person2'));
      if (!(process.env.DECK_DUMP)) for (const [c] of placed) emit('willDisappear', c);
    }
  }
  console.log('  ok    færdige dashboards til XL og +');
  if (process.env.DECK_DUMP) fs.writeFileSync(process.env.DECK_DUMP, JSON.stringify([...images]));

  server.kill();
  await until('server væk', () => shows('k0', 'er slukket'));
  feedback.length = 0;
  await press('k14');
  await until('advarsel', () => feedback.some((m) => m.event === 'showAlert'));
  server = startServer();
  await until('server tilbage', () => shows('k14', 'PANIK'));
  console.log('  ok    tåler at serveren genstartes');
  sender.terminate();
  plugin.terminate();
  await until('plugin lukker', () => child.exitCode !== null);
  app.close();
  fs.rmSync(dir, { recursive: true, force: true });
}

main()
  .then(() => console.log('\nStream Deck-test bestået'))
  .catch((err) => {
    console.error(`  FEJL  ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    children.forEach((c) => c.kill());
    setTimeout(() => process.exit(), 300);
  });
