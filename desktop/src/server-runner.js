'use strict';

/**
 * Starter og stopper den lokale overlay-server som en underproces af Electron
 * (ELECTRON_RUN_AS_NODE=1), så server/server.js kører uændret uden krav om
 * separat Node.js på brugerens maskine.
 */

const fs = require('fs');
const http = require('http');
const path = require('path');
const { fork } = require('child_process');

const MAX_LOG_LINES = 80;

function resolvePaths(isPackaged, userDataDir) {
  const base = isPackaged ? process.resourcesPath : path.resolve(__dirname, '..', '..');
  const serverDir = path.join(base, 'server');
  return {
    base,
    serverDir,
    serverScript: path.join(serverDir, 'server.js'),
    exampleConfig: path.join(serverDir, 'config.example.json'),
    extensionDir: path.join(base, 'extension'),
    obsFile: path.join(base, 'obs', 'discord-web-overlay-scenes.json'),
    streamDeckDir: path.join(base, 'streamdeck'),
    configFile: path.join(userDataDir, 'config.json'),
    logDir: path.join(userDataDir, 'logs'),
    desktopSettingsFile: path.join(userDataDir, 'desktop-settings.json')
  };
}

function readServerAddress(paths) {
  let raw = {};
  const source = fs.existsSync(paths.configFile) ? paths.configFile : paths.exampleConfig;
  try {
    raw = JSON.parse(fs.readFileSync(source, 'utf8').replace(/^\uFEFF/, ''));
  } catch {
    raw = {};
  }
  const host = typeof raw.host === 'string' && raw.host.trim() ? raw.host.trim() : '127.0.0.1';
  const port = Number.isInteger(Number(raw.port)) && Number(raw.port) > 0 && Number(raw.port) < 65536
    ? Number(raw.port)
    : 3030;
  const publicHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  const urlHost = publicHost.includes(':') ? `[${publicHost}]` : publicHost;
  return {
    host,
    port,
    httpUrl: `http://${urlHost}:${port}`,
    wsUrl: `ws://${urlHost}:${port}`
  };
}

function probeHttp(url) {
  return new Promise((resolve) => {
    const req = http.get(`${url}/api/status`, { timeout: 1000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

class ServerRunner {
  constructor(paths, { onStatus = () => {} } = {}) {
    this.paths = paths;
    this.onStatus = onStatus;
    this.child = null;
    this.stopping = false;
    this.ready = false;
    this.error = '';
    this.output = [];
    this.address = readServerAddress(paths);
  }

  pushOutput(chunk) {
    const lines = String(chunk).replace(/\r\n/g, '\n').split('\n').filter(Boolean);
    for (const line of lines) {
      this.output.push(line);
      if (this.output.length > MAX_LOG_LINES) this.output.shift();
    }
  }

  async start() {
    this.stopping = false;
    this.error = '';
    this.address = readServerAddress(this.paths);
    fs.mkdirSync(path.dirname(this.paths.configFile), { recursive: true });
    fs.mkdirSync(this.paths.logDir, { recursive: true });

    // Hvis serveren allerede kører (fx eksternt), opdag det og brug den eller meld fejl.
    if (await probeHttp(this.address.httpUrl)) {
      this.ready = true;
      this.onStatus({ ready: true, external: true, error: '', address: this.address });
      return true;
    }

    const child = fork(this.paths.serverScript, [], {
      cwd: this.paths.serverDir,
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        OVERLAY_CONFIG: this.paths.configFile,
        OVERLAY_LOG_DIR: this.paths.logDir
      },
      silent: true
    });
    this.child = child;

    child.stdout?.on('data', (chunk) => this.pushOutput(chunk));
    child.stderr?.on('data', (chunk) => this.pushOutput(chunk));
    child.on('exit', (code) => {
      if (this.child === child) this.child = null;
      this.ready = false;
      if (!this.stopping) {
        const lastLine = this.output.at(-1) || `Serveren stoppede (kode ${code})`;
        this.error = lastLine;
        this.onStatus({ ready: false, error: this.error, address: this.address });
      }
    });

    const deadline = Date.now() + 10000;
    while (Date.now() < deadline) {
      if (!this.child) return false;
      if (await probeHttp(this.address.httpUrl)) {
        this.ready = true;
        this.error = '';
        this.onStatus({ ready: true, error: '', address: this.address });
        return true;
      }
      await new Promise((r) => setTimeout(r, 150));
    }

    this.error = this.output.at(-1) || 'Serveren svarede ikke inden for 10 sekunder.';
    this.onStatus({ ready: false, error: this.error, address: this.address });
    return false;
  }

  async stop() {
    this.stopping = true;
    const child = this.child;
    if (!child) return;
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // allerede stoppet
        }
        resolve();
      }, 2000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolve();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(killTimer);
        resolve();
      }
    });
    this.child = null;
    this.ready = false;
  }

  async restart() {
    await this.stop();
    return this.start();
  }
}

module.exports = { ServerRunner, resolvePaths, readServerAddress };
