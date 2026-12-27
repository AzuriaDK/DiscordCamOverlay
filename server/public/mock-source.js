'use strict';

/**
 * Test-tilstand: op til 16 syntetiske canvas-kameraer, der bruger samme protokol,
 * godkendelse, slots og WebRTC-afsender som extensionen.
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});
  const FPS = 25;
  const WIDTH = 640;
  const HEIGHT = 360;
  const NAMES = [
    'Anna', 'Bo', 'Clara', 'David', 'Emma', 'Frederik', 'Gry', 'Hans',
    'Ida', 'Jonas', 'Karen', 'Lars', 'Mette', 'Niels', 'Olivia', 'Peter'
  ];
  /** Gylden vinkel giver tydeligt forskellige farver, uanset antal. */
  const PEOPLE = NAMES.map((name, i) => ({ name: `Test ${name}`, hue: (265 + i * 137) % 360 }));

  DWO.MockSource = class MockSource {
    constructor({ url, onChange = () => {} }) {
      Object.assign(this, { url, onChange });
      this.active = false;
    }

    start(count = 4) {
      if (this.active) return;
      this.active = true;
      const session = Math.random().toString(36).slice(2, 10);

      this.cameras = PEOPLE.slice(0, count).map((person, i) => {
        const canvas = document.createElement('canvas');
        canvas.width = WIDTH;
        canvas.height = HEIGHT;
        const ctx = canvas.getContext('2d');
        ctx.fillRect(0, 0, WIDTH, HEIGHT);
        return {
          ...person,
          id: `m-${session}-${i + 1}`,
          number: i + 1,
          ctx,
          track: canvas.captureStream(FPS).getVideoTracks()[0],
          speaking: false,
          toggleAt: Date.now() + 1000 + i * 700
        };
      });

      this.rtc = new DWO.RtcSender({
        send: (msg) => this.socket.send(msg),
        log: (...args) => this.socket.log(...args),
        getTrack: (id) => this.cameras.find((c) => c.id === id)?.track || null
      });
      this.socket = new DWO.WsClient({
        url: this.url,
        hello: { role: 'sender', senderId: `mock-${session}` },
        onStatus: (online) => online && this.announce(),
        onMessage: (msg) => {
          if (msg.type === 'subscriptions') this.rtc.setSubscriptions(msg.items);
          else this.rtc.handleSignal(msg);
        }
      });
      this.worker = new Worker('tick-worker.js');
      this.worker.onmessage = () => this.tick();
      this.worker.postMessage(1000 / FPS);
      this.tick();
      this.onChange(true);
    }

    stop() {
      if (!this.active) return;
      this.active = false;
      this.worker.terminate();
      this.socket.stop();
      this.rtc.closeAll();
      for (const camera of this.cameras) camera.track.stop();
      this.onChange(false);
    }

    announce() {
      this.socket.send({
        type: 'participants',
        participants: this.cameras.map((c) => ({
          id: c.id,
          name: c.name,
          hasName: true,
          kind: 'camera',
          width: WIDTH,
          height: HEIGHT,
          speaking: c.speaking,
          suggestedSlot: c.number
        }))
      });
    }

    tick() {
      const now = Date.now();
      let changed = false;
      for (const camera of this.cameras) {
        if (now >= camera.toggleAt) {
          camera.speaking = !camera.speaking;
          camera.toggleAt = now + 800 + Math.random() * (camera.speaking ? 2000 : 4000);
          changed = true;
        }
        this.draw(camera, now);
      }
      if (changed) this.announce();
    }

    draw({ ctx, hue, name, number, speaking }, now) {
      const t = now / 1000 + number;
      ctx.fillStyle = `hsl(${hue} 55% ${speaking ? 42 : 32}%)`;
      ctx.fillRect(0, 0, WIDTH, HEIGHT);

      ctx.fillStyle = `hsl(${hue} 70% 62%)`;
      ctx.beginPath();
      const x = WIDTH / 2 + Math.sin(t * 1.3) * 230;
      const y = HEIGHT / 2 + Math.cos(t * 1.7) * 110;
      ctx.arc(x, y, speaking ? 46 : 34, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#fff';
      ctx.textAlign = 'center';
      ctx.font = 'bold 84px monospace';
      ctx.fillText(new Date(now).toLocaleTimeString('da-DK', { hour12: false }), WIDTH / 2, 205);
      ctx.font = '28px sans-serif';
      ctx.fillText(`${name} – kamera ${number}`, WIDTH / 2, 90);
    }
  };
})();
