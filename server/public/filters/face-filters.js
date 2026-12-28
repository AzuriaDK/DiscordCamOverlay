'use strict';

/**
 * Lægger ansigtsfiltre oven på video (2D SVG/PNG, animerede effekter, WebGL-forvrængning,
 * ansigtsmaling på 478-punkts mesh og 3D Three.js-modeller). Kender intet til felter eller server:
 *   const filters = new DWO.FaceFilters({ log });
 *   filters.set(canvas, video, 'dog');   // null fjerner filteret
 *
 * Ansigterne findes i workers på en nedskaleret kopi. Tegningen kører for sig selv
 * og glider mod det senest fundne ansigt, så bevægelsen er jævn, selv når der er
 * flere ansigter, end der kan måles i hvert billede.
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});
  const INPUT_WIDTH = 320;
  const MIN_INTERVAL_MS = 55; // Højst ca. 18 målinger i sekundet pr. ansigt; tegningen glider imellem.
  const SLOW_FRAME_MS = 24; // Langsommere billeder end dette betyder, at maskinen er presset.
  const FACES_PER_WORKER = 3;
  const MAX_WORKERS = 3;
  const HOLD_MS = 500; // Så længe bliver filteret stående, når ansigtet forsvinder.
  const PIXELS_PER_UNIT = 4;
  const MOUTH_OPEN = 0.07;

  /** Punkt-numre i MediaPipes ansigtsmodel. */
  const P = { brow: 10, chin: 152, nose: 4, left: 234, right: 454, eyeL: 33, eyeR: 263, lipTop: 13, lipBottom: 14 };

  const images = new Map(); // filter-id -> Promise<[{ part, image }]>

  async function loadFilter(id) {
    const filter = DWO.FILTERS.find((f) => f.id === id);
    if (!filter || !filter.parts) return [];
    const drawable = filter.parts.filter((part) => !part.previewOnly && (part.src || part.body));
    return Promise.all(
      drawable.map(async (part) => {
        const [x, y, w, h] = part.box;
        const image = new Image();
        if (part.src) {
          image.src = part.src;
        } else {
          const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w * PIXELS_PER_UNIT}" height="${h * PIXELS_PER_UNIT}" viewBox="${x} ${y} ${w} ${h}">${part.body}</svg>`;
          image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
        }
        await image.decode();
        return { part, image: await createImageBitmap(image) }; // Rasteriseres kun denne ene gang.
      })
    );
  }

  /** Oversætter ansigtspunkter til ankre i videoens pixels. */
  function poseFrom(points, width, height) {
    const at = (i) => ({ x: points[i * 3] * width, y: points[i * 3 + 1] * height, z: points[i * 3 + 2] * width });
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const [left, right, eyeL, eyeR, top, bottom] = [P.left, P.right, P.eyeL, P.eyeR, P.lipTop, P.lipBottom].map(at);
    const size = Math.hypot(right.x - left.x, right.y - left.y, right.z - left.z);
    return {
      size,
      roll: Math.atan2(eyeR.y - eyeL.y, eyeR.x - eyeL.x),
      // Når hovedet drejes, bliver filteret smallere ligesom ansigtet.
      squeeze: Math.max(0.6, Math.hypot(right.x - left.x, right.y - left.y) / size),
      open: Math.hypot(top.x - bottom.x, top.y - bottom.y) / size,
      anchors: {
        brow: at(P.brow),
        nose: at(P.nose),
        eyes: mid(eyeL, eyeR),
        mouth: mid(top, bottom),
        head: mid(at(P.brow), at(P.chin))
      }
    };
  }

  function glide(pose, target, k) {
    const step = (a, b) => a + (b - a) * k;
    const turn = Math.atan2(Math.sin(target.roll - pose.roll), Math.cos(target.roll - pose.roll));
    pose.roll += turn * k;
    for (const name of ['size', 'squeeze', 'open']) pose[name] = step(pose[name], target[name]);
    for (const [name, point] of Object.entries(target.anchors)) {
      pose.anchors[name].x = step(pose.anchors[name].x, point.x);
      pose.anchors[name].y = step(pose.anchors[name].y, point.y);
    }
  }

  function glidePoints(current, target, k) {
    for (let i = 0; i < current.length; i++) {
      current[i] += (target[i] - current[i]) * k;
    }
  }

  DWO.FaceFilters = class FaceFilters {
    constructor({ log = () => {} } = {}) {
      this.log = log;
      this.entries = new Map(); // canvas -> entry
      this.workers = [];
      this.nextId = 1;
      this.failed = false;
      this.frameTime = 16;
      this.frame = this.frame.bind(this);
    }

    set(canvas, video, filterId) {
      const entry = this.entries.get(canvas);
      if ((entry ? entry.filterId : null) === (filterId || null)) return;
      if (!filterId) {
        this.entries.delete(canvas);
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        if (!this.entries.size) this.stopWorkers();
        return;
      }
      const filter =
        DWO.FILTERS.find((f) => f.id === filterId) ||
        (filterId.startsWith('custom:')
          ? { id: filterId, cutout: `/filters/custom/${encodeURIComponent(filterId.slice(7))}` }
          : null);
      const next = entry || {
        id: this.nextId++,
        canvas,
        video,
        pose: null,
        target: null,
        points: null,
        targetPoints: null,
        matrix: null,
        shapes: {},
        lostAt: 0,
        askedAt: 0,
        busy: false,
        alpha: 0,
        parts: [],
        fx: {}
      };
      next.filterId = filterId;
      next.filter = filter;
      next.parts = [];
      next.fx = {};
      this.entries.set(canvas, next);
      if (!images.has(filterId)) images.set(filterId, loadFilter(filterId));
      images.get(filterId).then(
        (parts) => next.filterId === filterId && (next.parts = parts),
        (err) => this.log('error', 'filter-tegning', { filterId, message: String(err) })
      );
      this.adjustWorkers();
      if (!this.running) {
        this.running = true;
        this.last = performance.now();
        requestAnimationFrame(this.frame);
      }
    }

    // --- Ansigtsmåling --------------------------------------------------------------

    adjustWorkers() {
      if (this.failed) return;
      const wanted = Math.min(MAX_WORKERS, Math.ceil(this.entries.size / FACES_PER_WORKER));
      while (this.workers.length < wanted) {
        const worker = new Worker('filters/face-worker.js');
        const slot = { worker, ready: false, entry: null, startedAt: 0, restUntil: 0 };
        worker.onmessage = ({ data }) => this.onWorker(slot, data);
        worker.onerror = (e) => this.fail(e.message);
        this.workers.push(slot);
      }
    }

    stopWorkers() {
      for (const { worker } of this.workers) worker.terminate();
      this.workers = [];
    }

    fail(message) {
      // Uden ansigtsmåling vises kameraet bare uden filter.
      if (!this.failed) this.log('error', 'filter-worker', { message });
      this.failed = true;
      this.stopWorkers();
    }

    onWorker(slot, data) {
      if (data.type === 'ready') {
        slot.ready = true;
        return this.log('info', 'filter-klar', { workers: this.workers.length });
      }
      if (data.type === 'error') return this.fail(data.message);
      // Hold pause mellem målinger, så filtrene aldrig tager CPU'en fra selve streamen.
      const spent = performance.now() - slot.startedAt;
      slot.restUntil = performance.now() + spent * (this.frameTime > SLOW_FRAME_MS ? 3 : 0.7);
      const { entry } = slot;
      slot.entry = null;
      if (!entry) return undefined;
      entry.busy = false;
      if (entry.source !== entry.video.srcObject) return undefined;
      if (!data.points) {
        entry.lostAt ||= performance.now();
        return undefined;
      }
      entry.target = poseFrom(data.points, entry.video.videoWidth, entry.video.videoHeight);
      entry.targetPoints = data.points;
      entry.matrix = data.matrix || null;
      entry.shapes = data.shapes || {};
      entry.lostAt = 0;
      return undefined;
    }

    /** Giver hver ledig worker det ansigt, der har ventet længst. */
    async measure(now) {
      for (const slot of this.workers) {
        if (!slot.ready || slot.entry || now < slot.restUntil) continue;
        const entry = [...this.entries.values()]
          .filter((e) => !e.busy && now - e.askedAt >= MIN_INTERVAL_MS && e.video.readyState >= 2 && e.video.videoWidth)
          .sort((a, b) => a.askedAt - b.askedAt)[0];
        if (!entry) return;
        const { videoWidth: w, videoHeight: h } = entry.video;
        const scale = Math.min(1, INPUT_WIDTH / w);
        Object.assign(entry, { busy: true, askedAt: now, source: entry.video.srcObject });
        slot.entry = entry;
        slot.startedAt = performance.now();
        createImageBitmap(entry.video, { resizeWidth: Math.round(w * scale), resizeHeight: Math.round(h * scale) }).then(
          (bitmap) => slot.worker.postMessage({ id: entry.id, bitmap }, [bitmap]),
          () => {
            entry.busy = false; // Videoen forsvandt i mellemtiden.
            slot.entry = null;
          }
        );
      }
    }

    // --- Tegning ----------------------------------------------------------------------

    frame(now) {
      if (!this.entries.size) {
        this.running = false;
        return;
      }
      const elapsed = Math.min(100, now - this.last);
      this.last = now;
      this.frameTime += (elapsed - this.frameTime) * 0.05;
      this.measure(now);
      for (const entry of this.entries.values()) this.draw(entry, now, elapsed);
      requestAnimationFrame(this.frame);
    }

    draw(entry, now, elapsed) {
      const { canvas, video, filter } = entry;
      const width = Math.round(canvas.clientWidth * devicePixelRatio);
      const height = Math.round(canvas.clientHeight * devicePixelRatio);
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, width, height);

      const live = video.srcObject && entry.source === video.srcObject;
      const visible = live && entry.target && (!entry.lostAt || now - entry.lostAt < HOLD_MS);
      entry.alpha = Math.max(0, Math.min(1, entry.alpha + (visible ? elapsed : -elapsed) / 150));
      if (!live) Object.assign(entry, { alpha: 0, target: null, pose: null, points: null, targetPoints: null, matrix: null });
      if (!entry.alpha || !entry.target) return;

      if (!entry.pose || entry.alpha < 0.1) {
        entry.pose = structuredClone(entry.target);
        if (entry.targetPoints) entry.points = new Float32Array(entry.targetPoints);
      } else {
        // Store bevægelser følges hurtigt, små rystelser dæmpes.
        const moved = Math.hypot(
          entry.target.anchors.nose.x - entry.pose.anchors.nose.x,
          entry.target.anchors.nose.y - entry.pose.anchors.nose.y
        );
        const settle = moved > entry.pose.size * 0.08 ? 25 : 60;
        const k = 1 - Math.exp(-elapsed / settle);
        glide(entry.pose, entry.target, k);
        if (entry.targetPoints) {
          if (!entry.points || entry.points.length !== entry.targetPoints.length) {
            entry.points = new Float32Array(entry.targetPoints);
          } else {
            glidePoints(entry.points, entry.targetPoints, k);
          }
        }
      }

      // Samme beskæring som object-fit: cover på <video>.
      const { pose, points } = entry;
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const zoom = Math.max(width / vw, height / vh);
      const left = (width - vw * zoom) / 2;
      const top = (height - vh * zoom) / 2;
      const unit = (pose.size * zoom) / 100;

      const rawPt = (i) => {
        if (!points || i * 3 + 2 >= points.length) return null;
        return { x: points[i * 3], y: points[i * 3 + 1], z: points[i * 3 + 2] };
      };
      const pt = (i) => {
        if (!points || i * 3 + 1 >= points.length) return null;
        return { x: left + points[i * 3] * vw * zoom, y: top + points[i * 3 + 1] * vh * zoom };
      };
      const anchorPx = (name) => {
        const a = pose.anchors[name];
        return { x: left + a.x * zoom, y: top + a.y * zoom };
      };
      const helpers = {
        canvas,
        video,
        width,
        height,
        u: unit,
        pose,
        points,
        matrix: entry.matrix,
        shapes: entry.shapes || {},
        now,
        elapsed,
        fx: entry.fx,
        pt,
        rawPt,
        anchorPx,
        faceWidthNorm: pose.size / Math.max(1, vw),
        log: this.log
      };

      ctx.globalAlpha = entry.alpha;

      // 1. WebGL-ansigtsforvrængning (erstatter videobilledet under evt. andre lag)
      if (filter && filter.warp && points && DWO.WebGLEffects) {
        DWO.WebGLEffects.drawWarp(ctx, filter.warp, helpers);
      }

      // 2. Ansigtsmaling / makeup på 478-punkts mesh
      if (filter && filter.paint && points && DWO.WebGLEffects) {
        DWO.WebGLEffects.drawPaint(ctx, filter.paint, helpers);
      }

      // 3. Statiske 2D SVG/PNG-dele
      for (const { part, image } of entry.parts) {
        if (part.opens && pose.open < MOUTH_OPEN) continue;
        const anchor = pose.anchors[part.anchor];
        const [x, y, w, h] = part.box;
        const stretch = part.opens ? Math.min(1.3, 0.4 + pose.open * 3) : 1;
        ctx.save();
        ctx.translate(left + anchor.x * zoom, top + anchor.y * zoom);
        ctx.rotate(pose.roll);
        ctx.scale(unit * pose.squeeze, unit * stretch);
        ctx.drawImage(image, x, y, w, h);
        ctx.restore();
      }

      // 4. Animerede 2D-effekter
      if (filter && filter.effect && points && DWO.Effects2D) {
        DWO.Effects2D.draw(ctx, filter.effect, helpers);
      }

      // 5. Talende hoveder (Toasterhead, Kartoffel, Banan, dyr og egne PNG'er med rigtige øjne & mund)
      if (filter && filter.cutout && points && DWO.CutoutHeads) {
        DWO.CutoutHeads.draw(ctx, filter.cutout, helpers);
      }

      // 6. 3D Three.js-modeller (GLTF/GLB med 52 ARKit-blendshapes + procedurelle PBR-modeller)
      if (filter && filter.model3d && DWO.ThreeFilters) {
        DWO.ThreeFilters.draw(ctx, filter.model3d, helpers);
      }
    }
  };
})();
