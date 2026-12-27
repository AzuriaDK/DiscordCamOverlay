'use strict';

/** WebSocket med automatisk genforbindelse. Bruges af overlay, panel og mock. */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});
  const PING_MS = 10000;
  const SILENCE_MS = 25000;

  DWO.serverWsUrl = () => `ws://${location.host}`;

  DWO.WsClient = class WsClient {
    /** @param {{url: string, hello: object, onMessage: Function, onStatus?: Function}} options */
    constructor({ url, hello, onMessage, onStatus = () => {} }) {
      Object.assign(this, { url, hello, onMessage, onStatus });
      this.ws = null;
      this.stopped = false;
      this.attempt = 0;
      this.connect();
    }

    connect() {
      if (this.stopped) return;
      const ws = new WebSocket(this.url);
      let lastMessage = Date.now();
      let pinger = null;
      this.ws = ws;

      ws.onopen = () => {
        this.attempt = 0;
        lastMessage = Date.now();
        this.send({ type: 'hello', ...this.hello });
        pinger = setInterval(() => {
          if (Date.now() - lastMessage > SILENCE_MS) ws.close();
          else this.send({ type: 'ping' });
        }, PING_MS);
        this.onStatus(true);
      };
      ws.onmessage = (event) => {
        lastMessage = Date.now();
        const msg = JSON.parse(event.data);
        if (msg.type === 'welcome') {
          // OBS genindlæser ikke selv sine kilder. Uden dette kører et åbent overlay
          // videre med gammel kode, når serveren er opdateret og genstartet.
          if (this.build && msg.build && this.build !== msg.build) return location.reload();
          this.build = msg.build;
        }
        if (msg.type !== 'pong') this.onMessage(msg);
        return undefined;
      };
      ws.onclose = () => {
        clearInterval(pinger);
        if (this.ws !== ws) return;
        this.ws = null;
        this.onStatus(false);
        if (this.stopped) return;
        const delay = Math.min(500 * 2 ** this.attempt++, 5000);
        this.retry = setTimeout(() => this.connect(), delay);
      };
    }

    send(message) {
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
      this.ws.send(JSON.stringify(message));
      return true;
    }

    /** Hændelse til serverens debug-log. Går tabt, hvis serveren er væk. */
    log(level, event, data) {
      this.send({ type: 'log', level, event, data });
    }

    /** Sender sidens egne JavaScript-fejl til loggen. */
    logPageErrors() {
      addEventListener('error', (e) =>
        this.log('error', 'javascript-fejl', { message: e.message, at: `${e.filename}:${e.lineno}` })
      );
      addEventListener('unhandledrejection', (e) =>
        this.log('error', 'javascript-fejl', { message: String(e.reason) })
      );
    }

    /** Lukker permanent. `bye` beder serveren rydde op med det samme. */
    stop() {
      this.stopped = true;
      clearTimeout(this.retry);
      this.send({ type: 'bye' });
      if (this.ws) this.ws.close();
    }
  };
})();
