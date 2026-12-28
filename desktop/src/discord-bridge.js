'use strict';

/**
 * Bro mellem Discord Web-visningen (content.js + rtc-sender.js) og den lokale server.
 *
 * Svarer til extension/background.js, men kører direkte i Electrons hovedproces:
 *  - sender-WebSocket forbindes med chrome-extension:// Origin, så server.js
 *    behandler deltagerne som rigtige Discord-kilder og gemmer godkendelser/slots.
 *  - panel-WebSocket giver topbaren og system-tray live tilstand (PANIK, antal m.m.).
 */

const fs = require('fs');
const path = require('path');
const { WebSocket } = require('ws');

const PING_MS = 20000;
const MAX_RETRY_MS = 5000;

const DEFAULT_SETTINGS = {
  capturing: false,
  includeSelf: false,
  includeScreens: false,
  minimizeToTray: false,
  lastDiscordUrl: ''
};

class ManagedSocket {
  constructor(url, { origin, hello, onOpen = () => {}, onMessage = () => {}, onStatus = () => {} }) {
    Object.assign(this, { url, origin, hello, onOpen, onMessage, onStatus });
    this.stopped = false;
    this.online = false;
    this.attempt = 0;
    this.ws = null;
    this.retry = null;
    this.pinger = null;
    this.connect();
  }

  connect() {
    if (this.stopped) return;
    let ws;
    try {
      ws = new WebSocket(this.url, { headers: { Origin: this.origin } });
    } catch {
      return this.scheduleRetry();
    }
    this.ws = ws;
    ws.on('open', () => {
      if (this.ws !== ws) return ws.close();
      this.attempt = 0;
      this.online = true;
      this.send({ type: 'hello', ...this.hello });
      this.pinger = setInterval(() => this.send({ type: 'ping' }), PING_MS);
      this.onOpen();
      this.onStatus(true);
    });
    ws.on('message', (raw) => {
      if (this.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type !== 'pong') this.onMessage(msg);
    });
    ws.on('close', () => {
      clearInterval(this.pinger);
      this.pinger = null;
      if (this.ws !== ws) return;
      this.ws = null;
      this.online = false;
      this.onStatus(false);
      this.scheduleRetry();
    });
    ws.on('error', () => {
      // close-hændelsen håndterer genforbindelse.
    });
  }

  scheduleRetry() {
    if (this.stopped) return;
    clearTimeout(this.retry);
    const delay = Math.min(500 * 2 ** this.attempt++, MAX_RETRY_MS);
    this.retry = setTimeout(() => this.connect(), delay);
  }

  send(message) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  stop(sendBye = false) {
    this.stopped = true;
    clearTimeout(this.retry);
    clearInterval(this.pinger);
    if (sendBye) this.send({ type: 'bye' });
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // allerede lukket
      }
      this.ws = null;
    }
    this.online = false;
  }
}

class DiscordBridge {
  constructor({ settingsFile, appVersion, onStateChange = () => {} }) {
    this.settingsFile = settingsFile;
    this.appVersion = appVersion;
    this.onStateChange = onStateChange;
    this.wsUrl = 'ws://127.0.0.1:3030';
    this.httpUrl = 'http://127.0.0.1:3030';
    this.settings = this.loadSettings();

    this.discordWebContents = null;
    this.senderId = null;
    this.senderSocket = null;
    this.panelSocket = null;
    this.videos = [];
    this.panelState = null;
    this.serverError = '';
  }

  loadSettings() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8'));
      return {
        capturing: Boolean(parsed.capturing),
        includeSelf: Boolean(parsed.includeSelf),
        includeScreens: Boolean(parsed.includeScreens),
        minimizeToTray: Boolean(parsed.minimizeToTray),
        lastDiscordUrl: typeof parsed.lastDiscordUrl === 'string' ? parsed.lastDiscordUrl : ''
      };
    } catch {
      return { ...DEFAULT_SETTINGS };
    }
  }

  setLastDiscordUrl(url) {
    if (typeof url !== 'string' || url === this.settings.lastDiscordUrl) return;
    this.settings.lastDiscordUrl = url;
    this.saveSettings();
  }

  saveSettings() {
    try {
      fs.mkdirSync(path.dirname(this.settingsFile), { recursive: true });
      fs.writeFileSync(this.settingsFile, `${JSON.stringify(this.settings, null, 2)}\n`);
    } catch {
      // ignorer skrivefejl
    }
  }

  setServerAddress({ httpUrl, wsUrl }) {
    this.httpUrl = httpUrl;
    this.wsUrl = wsUrl;
    this.connectPanel();
    if (this.senderSocket && this.senderId) this.startSenderSocket();
    this.emitState();
  }

  setServerError(error) {
    this.serverError = error || '';
    this.emitState();
  }

  connectPanel() {
    if (this.panelSocket) this.panelSocket.stop(false);
    this.panelSocket = new ManagedSocket(this.wsUrl, {
      origin: this.httpUrl,
      hello: { role: 'panel', version: this.appVersion },
      onMessage: (msg) => {
        if (msg.type === 'state') {
          this.panelState = msg;
          this.emitState();
        }
      },
      onStatus: () => this.emitState()
    });
  }

  startSenderSocket() {
    if (this.senderSocket) this.senderSocket.stop(true);
    this.senderSocket = new ManagedSocket(this.wsUrl, {
      origin: 'chrome-extension://discordcamoverlaydesktop',
      hello: { role: 'sender', senderId: this.senderId, version: this.appVersion },
      onOpen: () => this.postToDiscord({ type: 'online' }),
      onMessage: (message) => this.postToDiscord({ type: 'message', message }),
      onStatus: () => this.emitState()
    });
  }

  stopSenderSocket() {
    if (this.senderSocket) {
      this.senderSocket.stop(true);
      this.senderSocket = null;
    }
    this.emitState();
  }

  postToDiscord(msg) {
    if (this.discordWebContents && !this.discordWebContents.isDestroyed()) {
      this.discordWebContents.send('discord:port-message', msg);
    }
  }

  handleDiscordConnect(webContents) {
    this.discordWebContents = webContents;
    this.emitState();
  }

  handleDiscordDisconnect() {
    this.stopSenderSocket();
    this.videos = [];
    this.emitState();
  }

  handleDiscordMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'start') {
      this.senderId = msg.senderId;
      this.startSenderSocket();
    } else if (msg.type === 'stop') {
      this.stopSenderSocket();
    } else if (msg.type === 'send') {
      if (this.senderSocket) this.senderSocket.send(msg.message);
    } else if (msg.type === 'debug') {
      this.videos = Array.isArray(msg.videos) ? msg.videos : [];
      this.emitState();
    }
  }

  updateSettings(patch) {
    const changes = {};
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (typeof patch[key] !== 'boolean' || patch[key] === this.settings[key]) continue;
      changes[key] = { oldValue: this.settings[key], newValue: patch[key] };
      this.settings[key] = patch[key];
    }
    if (!Object.keys(changes).length) return;
    this.saveSettings();
    if (this.discordWebContents && !this.discordWebContents.isDestroyed()) {
      this.discordWebContents.send('discord:storage-changed', changes);
    }
    this.emitState();
  }

  getCaptureStorage() {
    return {
      capturing: this.settings.capturing,
      includeSelf: this.settings.includeSelf,
      includeScreens: this.settings.includeScreens
    };
  }

  togglePanic() {
    const active = !(this.panelState && this.panelState.settings && this.panelState.settings.panic);
    if (this.panelSocket) this.panelSocket.send({ type: 'panic', active });
  }

  approveAll() {
    if (this.panelSocket) this.panelSocket.send({ type: 'approve-all' });
  }

  snapshot() {
    const serverOnline = Boolean(this.panelSocket && this.panelSocket.online);
    const participants = this.panelState ? this.panelState.participants : [];
    const settings = this.panelState ? this.panelState.settings : {};
    const senders = this.panelState?.clients?.senders || [];
    const videos =
      this.senderSocket && !this.senderSocket.online
        ? this.videos.map((v) => (v.status === 'sending' ? { ...v, status: 'waiting' } : v))
        : this.videos;
    return {
      serverOnline,
      serverUrl: this.httpUrl,
      serverError: this.serverError,
      capturing: this.settings.capturing,
      includeSelf: this.settings.includeSelf,
      includeScreens: this.settings.includeScreens,
      minimizeToTray: this.settings.minimizeToTray,
      discordReady: Boolean(this.discordWebContents && !this.discordWebContents.isDestroyed()),
      panic: Boolean(settings.panic),
      layout: settings.layout || 'bottom-row',
      participantsCount: participants.length,
      visibleCount: participants.filter((p) => p.online && p.approved && !settings.panic).length,
      hiddenWarning: senders.some((s) => s.online && s.hidden && s.cameras > 0),
      videos
    };
  }

  emitState() {
    this.onStateChange(this.snapshot());
  }

  dispose() {
    this.stopSenderSocket();
    if (this.panelSocket) {
      this.panelSocket.stop(false);
      this.panelSocket = null;
    }
  }
}

module.exports = { DiscordBridge };
