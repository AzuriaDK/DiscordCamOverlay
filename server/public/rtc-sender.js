'use strict';

/**
 * WebRTC-afsender: én RTCPeerConnection pr. (overlay, deltager).
 *
 * Filen findes i to IDENTISKE kopier, fordi extensionen ikke må hente kode fra
 * serveren: extension/rtc-sender.js og server/public/rtc-sender.js.
 * `npm run validate` fejler, hvis de ikke er ens.
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});
  const MAX_BITRATE = 2500000;
  const MAX_FRAMERATE = 30;
  const SAMPLE_MS = 30000;

  DWO.RtcSender = class RtcSender {
    /** @param {{send: Function, getTrack: (participantId: string) => MediaStreamTrack|null, log?: Function}} options */
    constructor({ send, getTrack, log = () => {} }) {
      this.log = log; // log(level, event, data)
      this.sampler = null;
      this.send = send;
      this.getTrack = getTrack;
      this.connections = new Map(); // "overlay|deltager" -> { pc, epoch, participantId, queue }
    }

    static key(item) {
      return `${item.overlayId}|${item.participantId}`;
    }

    /** Afstem mod serverens fulde ønskeliste. Uændrede forbindelser røres ikke. */
    setSubscriptions(items) {
      const wanted = new Map(items.map((item) => [RtcSender.key(item), item]));
      for (const [key, conn] of this.connections) {
        const item = wanted.get(key);
        if (!item || item.epoch !== conn.epoch) this.close(key);
      }
      for (const [key, item] of wanted) if (!this.connections.has(key)) this.open(key, item);
    }

    open(key, item) {
      const track = this.getTrack(item.participantId);
      // Lyd må aldrig sendes. Kontrollen ligger her, så den gælder alle afsendere.
      if (!track || track.kind !== 'video' || track.readyState !== 'live') return;

      const pc = new RTCPeerConnection({ iceServers: [] });
      const conn = { pc, epoch: item.epoch, participantId: item.participantId, queue: null };
      const address = {
        overlayId: item.overlayId,
        participantId: item.participantId,
        epoch: item.epoch
      };
      this.connections.set(key, conn);
      this.sampler ||= setInterval(() => this.sample(), SAMPLE_MS);
      pc.onconnectionstatechange = () => {
        this.log(pc.connectionState === 'failed' ? 'warn' : 'debug', 'rtc-sender', {
          ...address,
          state: pc.connectionState
        });
      };

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          this.send({ type: 'ice-candidate', ...address, candidate: event.candidate.toJSON() });
        }
      };
      pc.addTransceiver(track, {
        direction: 'sendonly',
        sendEncodings: [{ maxBitrate: MAX_BITRATE, maxFramerate: MAX_FRAMERATE }]
      });
      conn.queue = (async () => {
        await pc.setLocalDescription();
        this.send({ type: 'offer', ...address, sdp: pc.localDescription.sdp });
      })().catch((err) => this.fail(key, conn, err));
    }

    handleSignal(msg) {
      const key = RtcSender.key(msg);
      const conn = this.connections.get(key);
      if (!conn || conn.epoch !== msg.epoch) return;
      conn.queue = conn.queue
        .then(async () => {
          if (conn.pc.signalingState === 'closed') return;
          if (msg.type === 'answer') {
            await conn.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
          } else if (msg.type === 'ice-candidate') {
            await conn.pc.addIceCandidate(msg.candidate);
          }
        })
        .catch((err) => this.fail(key, conn, err));
    }

    fail(key, conn, err) {
      if (conn.pc.signalingState === 'closed') return;
      // Overlayets watchdog beder selv om en ny forbindelse (højere epoch).
      console.warn('[overlay] WebRTC-fejl', key, err);
      this.log('error', 'rtc-sender-fejl', { key, message: String(err) });
    }

    close(key) {
      const conn = this.connections.get(key);
      if (!conn) return;
      this.connections.delete(key);
      conn.pc.onicecandidate = conn.pc.onconnectionstatechange = null;
      conn.pc.close();
      if (!this.connections.size) {
        clearInterval(this.sampler);
        this.sampler = null;
      }
    }

    /** Halvt minut mellem målinger: nok til at se CPU-/båndbreddeproblemer i loggen. */
    async sample() {
      const streams = [];
      for (const [key, { pc }] of [...this.connections]) {
        const stats = await pc.getStats().catch(() => null);
        for (const r of stats ? stats.values() : []) {
          if (r.type !== 'outbound-rtp') continue;
          streams.push({
            key,
            state: pc.connectionState,
            size: `${r.frameWidth || 0}x${r.frameHeight || 0}`,
            fps: r.framesPerSecond || 0,
            sent: r.framesSent,
            limitedBy: r.qualityLimitationReason
          });
        }
      }
      if (streams.length) this.log('debug', 'måling-sender', { streams });
    }

    closeParticipant(participantId) {
      for (const [key, conn] of this.connections) {
        if (conn.participantId === participantId) this.close(key);
      }
    }

    closeAll() {
      for (const key of [...this.connections.keys()]) this.close(key);
    }
  };
})();
