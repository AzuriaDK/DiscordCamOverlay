'use strict';

/**
 * WebRTC-modtager til overlayet. Kender intet til DOM'en: giver besked via
 * onStream(participantId, stream) og onLost(participantId).
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});
  const WATCHDOG_MS = 1000;
  const CONNECT_TIMEOUT_MS = 8000;
  const DISCONNECT_TIMEOUT_MS = 3000;
  const STALL_TIMEOUT_MS = 5000;
  const MAX_RETRY_MS = 30000;
  const SAMPLE_MS = 30000;

  DWO.RtcViewer = class RtcViewer {
    constructor({ send, onStream, onLost, log = () => {} }) {
      Object.assign(this, { send, onStream, onLost, log }); // log(level, event, data)
      this.sampledAt = Date.now();
      this.connections = new Map(); // participantId -> conn
      this.retries = new Map(); // participantId -> { count, nextAt }
      setInterval(() => this.watchdog(), WATCHDOG_MS);
    }

    /** Afstem mod serverens liste over synlige deltagere: [{ id, epoch, kind }]. */
    setParticipants(list) {
      const wanted = new Map(list.map((p) => [p.id, p]));
      for (const [id, conn] of this.connections) {
        const p = wanted.get(id);
        if (!p) this.retries.delete(id);
        if (!p || p.epoch !== conn.epoch) this.close(id);
      }
      for (const [id, p] of wanted) if (!this.connections.has(id)) this.open(id, p);
    }

    open(id, { epoch, kind }) {
      const pc = new RTCPeerConnection({ iceServers: [] });
      const conn = {
        id,
        epoch,
        kind,
        pc,
        stream: null,
        live: false,
        openedAt: Date.now(),
        disconnectedAt: 0,
        frames: 0,
        framesAt: 0,
        queue: Promise.resolve()
      };
      this.connections.set(id, conn);

      pc.onicecandidate = (event) => {
        if (event.candidate) {
          this.send({
            type: 'ice-candidate',
            participantId: id,
            epoch,
            candidate: event.candidate.toJSON()
          });
        }
      };
      pc.ontrack = (event) => {
        if (event.track.kind !== 'video') return;
        conn.stream = new MediaStream([event.track]);
      };
      pc.onconnectionstatechange = () => {
        conn.disconnectedAt = pc.connectionState === 'disconnected' ? Date.now() : 0;
        this.log(pc.connectionState === 'failed' ? 'warn' : 'debug', 'rtc-modtager', {
          id,
          epoch,
          state: pc.connectionState
        });
        if (pc.connectionState === 'failed') this.recover(conn, 'ice-fejlede');
      };
    }

    handleSignal(msg) {
      const conn = this.connections.get(msg.participantId);
      if (!conn || conn.epoch !== msg.epoch) return;
      conn.queue = conn.queue
        .then(async () => {
          const { pc } = conn;
          if (pc.signalingState === 'closed') return;
          if (msg.type === 'offer') {
            await pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
            await pc.setLocalDescription();
            this.send({
              type: 'answer',
              participantId: conn.id,
              epoch: conn.epoch,
              sdp: pc.localDescription.sdp
            });
          } else if (msg.type === 'ice-candidate') {
            await pc.addIceCandidate(msg.candidate);
          }
        })
        .catch((err) => {
          if (conn.pc.signalingState === 'closed') return;
          console.warn('[overlay] WebRTC-fejl', err);
          this.log('error', 'rtc-modtager-fejl', { id: conn.id, message: String(err) });
        });
    }

    /** Måler dekodede frames, så et frosset billede opdages, selv om ICE ser sundt ud. */
    async watchdog() {
      const now = Date.now();
      const sampling = now - this.sampledAt > SAMPLE_MS;
      const streams = [];
      if (sampling) this.sampledAt = now;
      for (const conn of [...this.connections.values()]) {
        const stats = await conn.pc.getStats().catch(() => null);
        if (this.connections.get(conn.id) !== conn) continue;

        let frames = 0;
        if (stats) {
          for (const report of stats.values()) {
            if (report.type !== 'inbound-rtp') continue;
            frames = report.framesDecoded || 0;
            if (!sampling) continue;
            streams.push({
              id: conn.id,
              state: conn.pc.connectionState,
              size: `${report.frameWidth || 0}x${report.frameHeight || 0}`,
              fps: report.framesPerSecond || 0,
              decoded: frames,
              dropped: report.framesDropped,
              lost: report.packetsLost,
              freezes: report.freezeCount
            });
          }
        }
        if (frames !== conn.frames) {
          conn.frames = frames;
          conn.framesAt = now;
          this.retries.delete(conn.id);
          if (!conn.live && conn.stream) {
            conn.live = true;
            this.log('info', 'video-vises', { id: conn.id, ms: now - conn.openedAt });
            this.onStream(conn.id, conn.stream);
          }
          continue;
        }

        // En stillestående skærmdeling sender lovligt ingen frames.
        const stalled =
          conn.kind !== 'screen' && conn.framesAt && now - conn.framesAt > STALL_TIMEOUT_MS;
        const dropped = conn.disconnectedAt && now - conn.disconnectedAt > DISCONNECT_TIMEOUT_MS;
        const timedOut = !conn.framesAt && now - conn.openedAt > CONNECT_TIMEOUT_MS;
        if (stalled || dropped || timedOut) {
          this.recover(conn, stalled ? 'ingen-frames' : dropped ? 'afbrudt' : 'timeout');
        }
      }
      if (streams.length) this.log('debug', 'måling-overlay', { streams });
    }

    recover(conn, reason) {
      if (this.connections.get(conn.id) !== conn) return;
      if (conn.live) {
        conn.live = false;
        this.onLost(conn.id);
      }
      const retry = this.retries.get(conn.id) || { count: 0, nextAt: 0 };
      if (Date.now() < retry.nextAt) return;
      retry.count++;
      retry.nextAt = Date.now() + Math.min(5000 * retry.count, MAX_RETRY_MS);
      this.retries.set(conn.id, retry);
      this.send({ type: 'request-stream', participantId: conn.id, epoch: conn.epoch, reason });
    }

    close(id) {
      const conn = this.connections.get(id);
      if (!conn) return;
      this.connections.delete(id);
      conn.pc.ontrack = conn.pc.onicecandidate = conn.pc.onconnectionstatechange = null;
      conn.pc.close();
      if (conn.live) this.onLost(id);
    }

    closeAll() {
      for (const id of [...this.connections.keys()]) this.close(id);
      this.retries.clear();
    }
  };
})();
