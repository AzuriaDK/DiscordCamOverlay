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

  DWO.RtcSender = class RtcSender {
    /** @param {{send: Function, getTrack: (participantId: string) => MediaStreamTrack|null}} options */
    constructor({ send, getTrack }) {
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
    }

    close(key) {
      const conn = this.connections.get(key);
      if (!conn) return;
      this.connections.delete(key);
      conn.pc.onicecandidate = null;
      conn.pc.close();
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
