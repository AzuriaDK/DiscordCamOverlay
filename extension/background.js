'use strict';

/**
 * Service worker: ejer WebSocket-forbindelserne til den lokale server.
 *
 * content.js må ikke selv åbne en WebSocket (Discords CSP og Chromes Local
 * Network Access gælder for siden), så alt går gennem en port hertil.
 * Hver Discord-fane får sin egen forbindelse.
 *
 * Beskeder fra content.js:  { type: 'start', senderId } | { type: 'stop' }
 *                           { type: 'send', message } | { type: 'debug', ... } | { type: 'ping' }
 * Beskeder til content.js:  { type: 'online' } | { type: 'message', message }
 */

const DEFAULT_SERVER_URL = 'http://127.0.0.1:3030';
const PING_MS = 20000; // Under service workerens tomgangsgrænse på 30 sekunder.
const MAX_RETRY_MS = 5000;
const DISCORD_URL = 'https://discord.com/*';
const CONTENT_FILES = ['rtc-sender.js', 'content.js'];

const links = new Map(); // content-port -> Link
const popups = new Set();
let probe = null; // Kun til statusvisning, mens popup'en er åben.
let serverUrl = DEFAULT_SERVER_URL;

const ready = chrome.storage.local.get({ serverUrl: DEFAULT_SERVER_URL }).then((stored) => {
  serverUrl = stored.serverUrl;
});

class Socket {
  constructor(hello, { onOpen = () => {}, onMessage = () => {}, onStatus = () => {} } = {}) {
    Object.assign(this, { hello, onOpen, onMessage, onStatus });
    this.stopped = false;
    this.online = false;
    this.attempt = 0;
    ready.then(() => this.connect());
  }

  connect() {
    if (this.stopped) return;
    let ws;
    try {
      ws = new WebSocket(serverUrl.replace(/^http/, 'ws'));
    } catch {
      return this.scheduleRetry();
    }
    let pinger = null;
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return ws.close();
      this.attempt = 0;
      this.online = true;
      this.send({ type: 'hello', ...this.hello });
      pinger = setInterval(() => this.send({ type: 'ping' }), PING_MS);
      this.onOpen();
      this.onStatus();
    };
    ws.onmessage = (event) => {
      const message = JSON.parse(event.data);
      if (this.ws === ws && message.type !== 'pong') this.onMessage(message);
    };
    ws.onclose = () => {
      clearInterval(pinger);
      if (this.ws !== ws) return;
      this.ws = null;
      this.online = false;
      this.onStatus();
      this.scheduleRetry();
    };
  }

  scheduleRetry() {
    if (this.stopped) return;
    this.retry = setTimeout(() => this.connect(), Math.min(500 * 2 ** this.attempt++, MAX_RETRY_MS));
  }

  send(message) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(message));
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.retry);
    this.send({ type: 'bye' });
    if (this.ws) this.ws.close();
    this.online = false;
  }
}

function post(port, message) {
  try {
    port.postMessage(message);
  } catch {
    // Porten er lukket; onDisconnect rydder op.
  }
}

// --- Popup --------------------------------------------------------------------

function publishStatus() {
  if (!popups.size) return;
  const status = {
    type: 'status',
    serverUrl,
    online: Boolean(probe && probe.online),
    tabs: [...links.values()].map((link) => ({
      capturing: Boolean(link.socket),
      online: Boolean(link.socket && link.socket.online),
      // Uden server bliver intet sendt, uanset hvad content.js har fundet.
      videos:
        link.socket && !link.socket.online
          ? link.debug.map((v) => (v.status === 'sending' ? { ...v, status: 'waiting' } : v))
          : link.debug
    }))
  };
  for (const port of popups) post(port, status);
}

function restartProbe() {
  if (probe) probe.stop();
  probe = popups.size ? new Socket({ role: 'probe' }, { onStatus: publishStatus }) : null;
  publishStatus();
}

function acceptPopup(port) {
  popups.add(port);
  port.onDisconnect.addListener(() => {
    popups.delete(port);
    if (!popups.size) restartProbe();
  });
  if (!probe) restartProbe();
  ready.then(publishStatus);
  setTimeout(attachOpenTabs, 1500); // Giv eksisterende faner tid til selv at forbinde.
}

// --- Discord-faner --------------------------------------------------------------

/**
 * Chrome indsætter kun content scripts i sider, der indlæses EFTER extensionen.
 * Her kobles allerede åbne faner på, så et igangværende opkald ikke skal genindlæses.
 */
async function attachOpenTabs() {
  const linked = new Set([...links.values()].map((link) => link.tabId));
  for (const tab of await chrome.tabs.query({ url: DISCORD_URL })) {
    if (linked.has(tab.id) || tab.discarded) continue;
    chrome.scripting
      .executeScript({ target: { tabId: tab.id }, files: CONTENT_FILES })
      .catch((err) => console.warn('[overlay] Kunne ikke koble på Discord-fanen:', err.message));
  }
}

chrome.runtime.onInstalled.addListener(attachOpenTabs);

function acceptContent(port) {
  const link = { tabId: port.sender?.tab?.id, socket: null, senderId: null, debug: [] };
  links.set(port, link);

  const stop = () => {
    if (link.socket) link.socket.stop();
    link.socket = null;
  };
  link.start = () => {
    stop();
    link.socket = new Socket(
      { role: 'sender', senderId: link.senderId, version: chrome.runtime.getManifest().version },
      {
        onOpen: () => post(port, { type: 'online' }),
        onMessage: (message) => post(port, { type: 'message', message }),
        onStatus: publishStatus
      }
    );
  };

  port.onMessage.addListener((msg) => {
    if (msg.type === 'start') {
      link.senderId = msg.senderId;
      link.start();
    } else if (msg.type === 'stop') {
      stop();
    } else if (msg.type === 'send') {
      if (link.socket) link.socket.send(msg.message);
    } else if (msg.type === 'debug') {
      link.debug = msg.videos;
    }
    if (msg.type !== 'send' && msg.type !== 'ping') publishStatus();
  });
  port.onDisconnect.addListener(() => {
    stop(); // Sender "bye", så serveren fjerner fanens kameraer med det samme.
    links.delete(port);
    publishStatus();
  });
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name === 'popup') acceptPopup(port);
  else if (port.name === 'content') acceptContent(port);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.serverUrl) return;
  serverUrl = changes.serverUrl.newValue || DEFAULT_SERVER_URL;
  for (const link of links.values()) if (link.socket) link.start();
  restartProbe();
});
