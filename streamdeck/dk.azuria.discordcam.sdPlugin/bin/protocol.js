'use strict';

/** Forbindelsen til Stream Deck-appen (Elgatos WebSocket-protokol, uden pakker). */
class StreamDeck {
  constructor(argv, onEvent) {
    const arg = (name) => argv[argv.indexOf(name) + 1];
    this.uuid = arg('-pluginUUID');
    this.ws = new WebSocket(`ws://127.0.0.1:${arg('-port')}`);
    this.ws.onopen = () => {
      this.ws.send(JSON.stringify({ event: arg('-registerEvent'), uuid: this.uuid }));
      this.send('getGlobalSettings', this.uuid);
    };
    this.ws.onmessage = (e) => onEvent(JSON.parse(e.data));
    this.ws.onclose = () => process.exit(0); // Appen er lukket.
  }

  send(event, context, payload) {
    if (this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify({ event, context, payload }));
    }
  }

  setImage(context, svg) {
    const image = `data:image/svg+xml;charset=utf8,${encodeURIComponent(svg)}`;
    this.send('setImage', context, { image, target: 0 });
  }

  /** Feltet over en drejeknap på Stream Deck + (se layouts/dial.json). */
  setDial(context, svg) {
    const canvas = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
    this.send('setFeedback', context, { canvas });
  }
}

/** Forbindelsen til overlay-serveren. Prøver igen, til serveren er startet. */
class OverlayServer {
  constructor(onState) {
    this.onState = onState;
    this.url = 'http://127.0.0.1:3030';
    this.ws = null;
    this.connect();
  }

  setUrl(url) {
    if (!/^https?:\/\/[^/]+$/.test(url || '') || url === this.url) return;
    this.url = url;
    if (this.ws) this.ws.close();
  }

  connect() {
    const ws = new WebSocket(this.url.replace(/^http/, 'ws'));
    let pinger = null;
    this.ws = ws;
    ws.onopen = () => {
      this.send({ type: 'hello', role: 'deck' });
      pinger = setInterval(() => this.send({ type: 'ping' }), 10000);
    };
    ws.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.type === 'state') this.onState(msg);
    };
    ws.onerror = () => {}; // onclose følger altid efter og prøver igen.
    ws.onclose = () => {
      clearInterval(pinger);
      this.onState(null);
      setTimeout(() => this.connect(), 2000);
    };
  }

  send(message) {
    if (this.ws.readyState !== WebSocket.OPEN) return false;
    this.ws.send(JSON.stringify(message));
    return true;
  }
}

module.exports = { StreamDeck, OverlayServer };
