'use strict';

/** Starter serveren på en ledig port med en midlertidig config, tester den og lukker den igen. */

const assert = require('assert/strict');
const { spawn } = require('child_process');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { WebSocket } = require('ws');

const SERVER = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const freePort = () =>
  new Promise((resolve, reject) => {
    const probe = net.createServer().once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function until(label, fn, tries = 60) {
  for (let i = 0; i < tries; i++) {
    const value = fn();
    if (value) return value;
    await wait(50);
  }
  throw new Error(`Timeout: ${label}`);
}

async function main() {
  const port = Number(process.env.SMOKE_PORT) || (await freePort());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'overlay-smoke-'));
  const file = path.join(dir, 'config.json');
  const example = JSON.parse(fs.readFileSync(path.join(SERVER, 'config.example.json'), 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...example, port }));
  const logs = path.join(dir, 'logs');
  fs.mkdirSync(logs);
  const day = (ago) => {
    const d = new Date();
    d.setDate(d.getDate() - ago);
    const two = (n) => String(n).padStart(2, '0');
    return `overlay-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}.log`;
  };
  for (const ago of [2, 6, 7, 40]) fs.writeFileSync(path.join(logs, day(ago)), '{}\n');
  fs.writeFileSync(path.join(logs, 'mine-noter.txt'), 'skal blive');

  const child = spawn(process.execPath, ['server.js'], {
    cwd: SERVER,
    env: { ...process.env, OVERLAY_CONFIG: file, OVERLAY_LOG_DIR: logs }
  });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const exited = new Promise((r) => child.once('exit', (code) => r(code)));
  const base = `http://127.0.0.1:${port}`;
  const sockets = [];

  function connect(hello, origin = base) {
    const ws = new WebSocket(base.replace('http', 'ws'), { origin });
    const c = { ws, state: null, subscriptions: null, signals: [], send: (m) => ws.send(JSON.stringify(m)) };
    sockets.push(ws);
    ws.on('open', () => c.send({ type: 'hello', ...hello }));
    ws.on('message', (d) => {
      const m = JSON.parse(d);
      if (m.type === 'state') c.state = m;
      else if (m.type === 'subscriptions') c.subscriptions = m.items;
      else if (m.type === 'offer' || m.type === 'answer') c.signals.push(m);
    });
    return c;
  }
  const rejected = (origin) =>
    new Promise((resolve) => {
      const ws = new WebSocket(base.replace('http', 'ws'), { origin });
      ws.on('error', () => resolve(true));
      ws.on('open', () => resolve(false));
    });

  try {
    await until('serveren starter', () => output.includes('kører') || child.exitCode !== null);
    for (const page of ['/panel.html', '/overlay.html', '/api/status']) {
      const res = await fetch(base + page);
      assert.equal(res.status, 200, page);
      console.log(`  ok    GET ${page} -> 200`);
    }

    const badHost = await new Promise((resolve) => {
      http.get({ host: '127.0.0.1', port, path: '/api/status', headers: { host: 'evil.example' } }, (r) => {
        r.resume();
        resolve(r.statusCode);
      });
    });
    assert.equal(badHost, 403);
    assert.equal(await rejected('https://evil.example'), true);
    console.log('  ok    fremmede hjemmesider afvises');

    const panel = connect({ role: 'panel' });
    const grid = connect({ role: 'overlay', mode: 'grid' });
    const slot2 = connect({ role: 'overlay', mode: 'slot', slot: 2 });
    const sender = connect({ role: 'sender', senderId: 's1' }, 'chrome-extension://test');
    await until('hello', () => panel.state && grid.state && slot2.state && sender.subscriptions);
    const person = (id, name) => ({ id, name, hasName: true, kind: 'camera', width: 640, height: 360, speaking: false });
    const announce = (...list) => sender.send({ type: 'participants', participants: list });

    announce(person('a', 'Anna'), person('b', 'Bo'));
    await until('registrering', () => panel.state.participants.length === 2);
    assert.equal(grid.state.participants.length, 0);
    console.log('  ok    nye deltagere er skjult, til de godkendes');

    panel.send({ type: 'set-approved', id: 'a', approved: true });
    panel.send({ type: 'set-slot', id: 'a', slot: 2 });
    await until('godkendelse', () => slot2.state.participants[0]?.id === 'a');
    await until('abonnement', () => sender.subscriptions.length === 2);
    const target = sender.subscriptions[0];
    sender.send({ type: 'offer', ...target, sdp: 'x' });
    await until('offer', () => grid.signals.length + slot2.signals.length === 1);
    console.log('  ok    godkendelse, slot og signalering');

    announce(person('a2', 'Anna'), person('b', 'Bo'));
    await until('nyt track', () => slot2.state.participants[0]?.id === 'a2');
    announce(person('a2', 'Fremmed'), person('b', 'Bo'));
    await until('nyt navn', () => slot2.state.participants.length === 0);
    announce(person('a2', 'Anna'), person('b', 'Bo'), person('c', 'Anna'));
    await until('dublet', () => panel.state.participants.length === 3);
    assert.equal(panel.state.participants.find((p) => p.id === 'a2').approved, true);
    assert.equal(panel.state.participants.find((p) => p.id === 'c').approved, false);
    console.log('  ok    slot følger navnet, og navneskift/dubletter kræver ny godkendelse');

    announce({ ...person('a2', 'Anna'), identity: 'anna' }, person('b', 'Bo'));
    announce({ ...person('a2', 'Anna Ny'), identity: 'anna' }, person('b', 'Bo'));
    await until('nyt visningsnavn', () => slot2.state.participants[0]?.name === 'Anna Ny');
    announce(person('a2', 'Anna'), person('b', 'Bo'));
    await until('gammelt visningsnavn', () => slot2.state.participants[0]?.name === 'Anna');
    console.log('  ok    nyt visningsnavn beholder godkendelsen, når brugernavnet er det samme');

    // Fremhæv og følg taleren
    panel.send({ type: 'set-approved', id: 'b', approved: true });
    panel.send({ type: 'set-featured', id: 'b' });
    await until('fremhævet', () => grid.state.settings.layout === 'spotlight' && grid.state.participants[0].id === 'b');
    panel.send({ type: 'set-setting', name: 'followSpeaker', value: true });
    announce({ ...person('a2', 'Anna'), speaking: true }, person('b', 'Bo'));
    await wait(700);
    assert.equal(grid.state.participants[0].id, 'b', 'Skiftede for hurtigt');
    await until('følger taleren', () => grid.state.participants[0].id === 'a2', 100);
    panel.send({ type: 'set-featured', id: null });
    await until('følg slået fra', () => !panel.state.settings.followSpeaker);
    panel.send({ type: 'set-approved', id: 'b', approved: false });
    announce(person('a2', 'Anna'), person('b', 'Bo'));
    await until('kun Anna', () => grid.state.participants.length === 1);
    console.log('  ok    fremhæv og følg taleren');

    panel.send({ type: 'set-filter', id: 'a2', filter: 'dog' });
    await until('filter', () => grid.state.participants[0].filter === 'dog');
    panel.send({ type: 'set-filter', id: 'a2', filter: '__proto__' });
    panel.send({ type: 'set-filter', id: 'all', filter: 'random' });
    await until('tilfældige', () => panel.state.participants.every((p) => p.filter && p.filter !== '__proto__'));
    panel.send({ type: 'set-filter', id: 'all', filter: null });
    await until('fjernet', () => panel.state.participants.every((p) => p.filter === null));
    for (const file of ['/filters/face-worker.js', '/vendor/mediapipe/vision_bundle.cjs', '/vendor/face_landmarker.task']) {
      const res = await fetch(base + file);
      assert.equal(res.status, 200, file);
      if (!file.endsWith('.task')) assert.match(res.headers.get('content-type'), /javascript/, file);
      await res.body.cancel();
    }
    console.log('  ok    ansigtsfiltre på én og alle, og modellen ligger lokalt');

    sender.send({ type: 'visibility', hidden: true });
    await until('skjult-advarsel', () => panel.state.clients.senders.some((s) => s.hidden && s.cameras === 2));
    sender.send({ type: 'visibility', hidden: false });
    slot2.send({ type: 'heights', heights: { a2: 180 } });
    await until('nedskalering', () => sender.subscriptions.some((s) => s.participantId === 'a2' && s.height === 180));
    console.log('  ok    skjult Discord-vindue og nedskalering');

    panel.send({ type: 'panic', active: true });
    await until('panik', () => grid.state.settings.panic && !sender.subscriptions.length);
    assert.equal(grid.state.participants.length, 0);
    panel.send({ type: 'panic', active: false });
    await until('panik ophævet', () => grid.state.participants.length === 1);
    console.log('  ok    PANIK stopper al video');

    sender.ws.terminate(); // Extensionen genindlæses: ingen "bye", og straks en ny afsender.
    await until('afsender væk', () => panel.state.participants.every((p) => !p.online));
    const again = connect({ role: 'sender', senderId: 's2' }, 'chrome-extension://test');
    await until('ny afsender', () => again.subscriptions);
    again.send({ type: 'participants', participants: [person('x', 'Anna')] });
    await until('samme person igen', () => slot2.state.participants[0]?.id === 'x');
    console.log('  ok    genindlæst extension beholder godkendelse og slot');

    const exists = (ago) => fs.existsSync(path.join(logs, day(ago)));
    const lines = () => fs.readFileSync(path.join(logs, day(0)), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
    assert.deepEqual([2, 6, 7, 40].map(exists), [true, true, false, false]);
    panel.send({ type: 'set-logging', retentionDays: 2 });
    await until('kortere retention', () => !exists(2) && !exists(6));
    assert.ok(fs.existsSync(path.join(logs, 'mine-noter.txt')), 'Slettede en fremmed fil');
    again.send({ type: 'log', level: 'info', event: 'fra-klient', data: { a: 1 } });
    await until('klientlog', () => lines().some((l) => l.event === 'fra-klient' && l.source === 'discord'));
    for (const event of ['server-startet', 'deltager-fundet', 'godkendelse', 'panik', 'forbindelse-afvist']) {
      assert.ok(lines().some((l) => l.event === event), `Mangler ${event} i loggen`);
    }
    assert.ok(!fs.readFileSync(path.join(logs, day(0)), 'utf8').includes('"sdp"'));
    assert.equal((await fetch(`${base}/api/logs/latest`)).status, 200);
    assert.equal((await fetch(`${base}/api/logs/..%2Fconfig.json`)).status, 404);
    panel.send({ type: 'set-logging', level: 'off' });
    await until('log fra', () => panel.state.logging.level === 'off');
    const count = lines().length;
    again.send({ type: 'log', level: 'error', event: 'må-ikke-skrives' });
    await wait(200);
    assert.equal(lines().length, count);
    console.log('  ok    log: hændelser, retention, download og slå fra');

    again.send({ type: 'bye' });
    await wait(5200); // Den gamle afsenders frist udløber.
    await until('oprydning', () => panel.state.participants.length === 0);
    await wait(300);
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.deepEqual(saved.participants['discord:camera:anna'], { name: 'Anna', approved: true, slot: 2 });
    console.log('  ok    godkendelse og slot er gemt i config.json');
  } catch (err) {
    console.error(output);
    throw err;
  } finally {
    // På Windows findes SIGTERM ikke rigtigt; dér afsluttes processen blot.
    child.kill('SIGTERM');
    const code = await Promise.race([exited, wait(3000).then(() => 'hænger')]);
    for (const ws of sockets) ws.terminate();
    if (process.platform !== 'win32') assert.equal(code, 0, `Lukkede ikke pænt (${code})`);
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log('  ok    serveren lukkede pænt ned\n\nSmoke-test bestået');
}

main().catch((err) => {
  console.error(`  FEJL  ${err.message}`);
  process.exitCode = 1;
});
