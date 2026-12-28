'use strict';

/**
 * Animerede 2D-effekter oven på MediaPipe-ansigtspunkter og blendshapes.
 * Tegnes direkte på det eksisterende 2D-canvas med lav CPU-belastning.
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});

  const RAINBOW_COLORS = ['#ff2e55', '#ff8c24', '#ffe135', '#2ee068', '#22a6ff', '#9c4dff'];

  function drawStar(ctx, x, y, outerR, innerR, rot) {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = rot + (i * Math.PI) / 4;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  }

  function drawHeart(ctx, x, y, size, rot) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(size, size);
    ctx.beginPath();
    ctx.moveTo(0, 0.35);
    ctx.bezierCurveTo(-0.05, -0.2, -0.95, -0.25, -0.95, 0.3);
    ctx.bezierCurveTo(-0.95, 0.85, -0.2, 1.1, 0, 1.38);
    ctx.bezierCurveTo(0.2, 1.1, 0.95, 0.85, 0.95, 0.3);
    ctx.bezierCurveTo(0.95, -0.25, 0.05, -0.2, 0, 0.35);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawRosyCheeks(ctx, pt, u, alpha = 0.35) {
    for (const idx of [205, 425]) {
      const c = pt(idx);
      const r = u * 16;
      const grad = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
      grad.addColorStop(0, `rgba(255, 102, 148, ${alpha})`);
      grad.addColorStop(1, 'rgba(255, 102, 148, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function irisPair(pt) {
    const hasIris = Boolean(pt(473));
    return [
      hasIris ? pt(468) : pt(159),
      hasIris ? pt(473) : pt(386)
    ];
  }

  // --- 1. Regnbue-bræk ------------------------------------

  function drawRainbow(ctx, h) {
    const { pt, u, pose, shapes, now, elapsed, fx } = h;
    drawRosyCheeks(ctx, pt, u, 0.38);

    // Glitrende stjerneglimt i begge øjne
    const [eyeL, eyeR] = irisPair(pt);
    const twinkle = 0.75 + 0.25 * Math.sin(now * 0.008);
    ctx.fillStyle = `rgba(255, 255, 255, ${0.85 * twinkle})`;
    drawStar(ctx, eyeL.x - u * 2.5, eyeL.y - u * 2.5, u * 5 * twinkle, u * 1.6, now * 0.002);
    drawStar(ctx, eyeR.x - u * 2.5, eyeR.y - u * 2.5, u * 5 * twinkle, u * 1.6, -now * 0.002);

    const openAmt = Math.max(shapes.jawOpen || 0, pose.open * 2.2);
    fx.flow = Math.max(0, Math.min(1, (fx.flow || 0) + (openAmt > 0.16 ? elapsed / 140 : -elapsed / 180)));
    if (fx.flow <= 0.02) return;

    const mouthL = pt(61);
    const mouthR = pt(291);
    const mouthTop = pt(13);
    const mouthBot = pt(14);
    const mx = (mouthTop.x + mouthBot.x) / 2;
    const my = (mouthTop.y + mouthBot.y) / 2;
    const baseW = Math.max(u * 26, Math.hypot(mouthR.x - mouthL.x, mouthR.y - mouthL.y) * 0.85);
    const len = u * 145 * fx.flow;

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(pose.roll);

    // 6 pulserende regnbuestriber i en blød bue nedad
    const bands = RAINBOW_COLORS.length;
    const steps = 16;
    for (let b = 0; b < bands; b++) {
      const f0 = b / bands - 0.5;
      const f1 = (b + 1) / bands - 0.5;
      ctx.fillStyle = RAINBOW_COLORS[b];
      ctx.beginPath();
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const w = baseW * (1 + t * 1.35);
        const sway = Math.sin(t * 6 - now * 0.012) * u * 5 * t;
        const px = sway + f0 * w;
        const py = t * len;
        if (s === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      for (let s = steps; s >= 0; s--) {
        const t = s / steps;
        const w = baseW * (1 + t * 1.35);
        const sway = Math.sin(t * 6 - now * 0.012) * u * 5 * t;
        ctx.lineTo(sway + f1 * w, t * len);
      }
      ctx.closePath();
      ctx.fill();
    }

    // Hvide bobler og gyldne stjerner ved mundingen og ned langs strømmen
    fx.sparks ||= [];
    if (fx.sparks.length < 28 && Math.random() < 0.7) {
      fx.sparks.push({
        x: (Math.random() - 0.5) * baseW * 1.1,
        y: Math.random() * u * 10,
        vx: (Math.random() - 0.5) * u * 0.045,
        vy: u * (0.14 + Math.random() * 0.16),
        size: u * (2.5 + Math.random() * 4.5),
        life: 0,
        max: 450 + Math.random() * 450,
        star: Math.random() < 0.55
      });
    }
    for (let i = fx.sparks.length - 1; i >= 0; i--) {
      const p = fx.sparks[i];
      p.life += elapsed;
      if (p.life >= p.max) {
        fx.sparks.splice(i, 1);
        continue;
      }
      p.x += p.vx * elapsed;
      p.y += p.vy * elapsed;
      const a = 1 - p.life / p.max;
      ctx.fillStyle = p.star ? `rgba(255, 245, 160, ${a})` : `rgba(255, 255, 255, ${a * 0.85})`;
      if (p.star) drawStar(ctx, p.x, p.y, p.size, p.size * 0.35, p.life * 0.01);
      else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  // --- 2. Laserøjne -----------------------------------------------------------

  function drawLaser(ctx, h) {
    const { pt, u, pose, shapes, now, canvas } = h;
    const [eyeL, eyeR] = irisPair(pt);
    const boost = 1 + (shapes.browInnerUp || 0) * 0.8 + (shapes.jawOpen || 0) * 0.9;
    const pulse = 0.85 + 0.15 * Math.sin(now * 0.035);
    const diag = Math.hypot(canvas.width, canvas.height);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const eyes = [
      { p: eyeL, blink: shapes.eyeBlinkLeft || 0, angle: pose.roll + Math.PI * 0.52 - 0.08 },
      { p: eyeR, blink: shapes.eyeBlinkRight || 0, angle: pose.roll + Math.PI * 0.48 + 0.08 }
    ];
    for (const { p, blink, angle } of eyes) {
      if (blink > 0.65) continue;
      const intensity = (1 - blink) * pulse * boost;
      const dx = Math.cos(angle) * diag;
      const dy = Math.sin(angle) * diag;

      // Ydre rød glød
      const glow = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, u * 22 * intensity);
      glow.addColorStop(0, 'rgba(255, 255, 255, 0.95)');
      glow.addColorStop(0.25, 'rgba(255, 60, 40, 0.85)');
      glow.addColorStop(0.6, 'rgba(255, 10, 30, 0.35)');
      glow.addColorStop(1, 'rgba(255, 0, 20, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(p.x, p.y, u * 22 * intensity, 0, Math.PI * 2);
      ctx.fill();

      // Horisontal lens-flare
      ctx.strokeStyle = 'rgba(255, 90, 70, 0.65)';
      ctx.lineWidth = u * 2.2 * intensity;
      ctx.beginPath();
      ctx.moveTo(p.x - u * 34 * intensity, p.y);
      ctx.lineTo(p.x + u * 34 * intensity, p.y);
      ctx.stroke();

      // Laserstråle i 3 lag
      const layers = [
        [u * 13 * intensity, 'rgba(255, 20, 40, 0.28)'],
        [u * 6.5 * intensity, 'rgba(255, 85, 50, 0.7)'],
        [u * 2.4 * intensity, 'rgba(255, 250, 240, 0.96)']
      ];
      ctx.lineCap = 'round';
      for (const [lw, color] of layers) {
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x + dx, p.y + dy);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // --- 3. Grædefilter (vandfaldstårer) ----------------------------------------

  function drawCry(ctx, h) {
    const { pt, u, pose, now, elapsed, fx } = h;
    const underL = pt(145);
    const underR = pt(374);
    const [eyeL, eyeR] = irisPair(pt);

    ctx.save();
    // Blanke vandige øjne
    for (const eye of [eyeL, eyeR]) {
      const g = ctx.createRadialGradient(eye.x, eye.y + u * 3, 0, eye.x, eye.y + u * 3, u * 12);
      g.addColorStop(0, 'rgba(175, 232, 255, 0.62)');
      g.addColorStop(1, 'rgba(110, 195, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y + u * 3, u * 12, 0, Math.PI * 2);
      ctx.fill();
    }

    // Animerede vandfaldsstrømme ned over kinderne
    for (const [side, origin] of [[-1, underL], [1, underR]]) {
      ctx.save();
      ctx.translate(origin.x, origin.y);
      ctx.rotate(pose.roll);
      const streamLen = u * 95;
      const grad = ctx.createLinearGradient(0, 0, 0, streamLen);
      grad.addColorStop(0, 'rgba(145, 224, 255, 0.82)');
      grad.addColorStop(0.7, 'rgba(92, 196, 255, 0.55)');
      grad.addColorStop(1, 'rgba(92, 196, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(-u * 6, 0);
      for (let s = 1; s <= 10; s++) {
        const t = s / 10;
        const w = u * (6 + t * 5) + Math.sin(t * 7 - now * 0.015 + side) * u * 1.4;
        ctx.lineTo(-w, t * streamLen);
      }
      for (let s = 10; s >= 0; s--) {
        const t = s / 10;
        const w = u * (6 + t * 5) + Math.sin(t * 7 - now * 0.015 + side + 1.5) * u * 1.4;
        ctx.lineTo(w, t * streamLen);
      }
      ctx.closePath();
      ctx.fill();

      // Hvide vandrefleksioner der glider ned
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = u * 1.6;
      ctx.lineCap = 'round';
      for (let k = 0; k < 3; k++) {
        const phase = ((now * 0.0022 + k / 3 + (side > 0 ? 0.4 : 0)) % 1);
        const y0 = phase * streamLen * 0.85;
        ctx.beginPath();
        ctx.moveTo((k - 1) * u * 3.5, y0);
        ctx.lineTo((k - 1) * u * 3.8, y0 + u * 12);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Dryppende tåredråber
    fx.drops ||= [];
    if (fx.drops.length < 22 && Math.random() < 0.45) {
      const origin = Math.random() < 0.5 ? underL : underR;
      fx.drops.push({
        x: origin.x + (Math.random() - 0.5) * u * 12,
        y: origin.y + u * 6,
        vx: (Math.random() - 0.5) * u * 0.025,
        vy: u * (0.09 + Math.random() * 0.08),
        r: u * (2.2 + Math.random() * 2.6),
        life: 0,
        max: 650 + Math.random() * 350
      });
    }
    for (let i = fx.drops.length - 1; i >= 0; i--) {
      const d = fx.drops[i];
      d.life += elapsed;
      if (d.life >= d.max) {
        fx.drops.splice(i, 1);
        continue;
      }
      d.x += d.vx * elapsed;
      d.y += d.vy * elapsed;
      d.vy += u * 0.00022 * elapsed;
      const a = 1 - d.life / d.max;
      ctx.fillStyle = `rgba(180, 235, 255, ${a * 0.9})`;
      ctx.beginPath();
      ctx.ellipse(d.x, d.y, d.r * 0.75, d.r * 1.25, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // --- 4. Hjertekrans ---------------------------------------------------------

  function drawHearts(ctx, h) {
    const { pt, u, pose, now } = h;
    drawRosyCheeks(ctx, pt, u, 0.35);
    const [eyeL, eyeR] = irisPair(pt);

    // Mini-hjerter i øjnene
    ctx.fillStyle = 'rgba(255, 70, 125, 0.82)';
    const beat = 1 + 0.14 * Math.sin(now * 0.008);
    drawHeart(ctx, eyeL.x, eyeL.y - u * 4.5, u * 6 * beat, pose.roll);
    drawHeart(ctx, eyeR.x, eyeR.y - u * 4.5, u * 6 * beat, pose.roll);

    // Svævende hjertekrans i 3D-lignende kredsløb over panden
    const brow = pt(10);
    const count = 7;
    ctx.save();
    ctx.translate(brow.x, brow.y - u * 22);
    ctx.rotate(pose.roll);
    const list = [];
    for (let i = 0; i < count; i++) {
      const a = (i / count) * Math.PI * 2 + now * 0.0014;
      const depth = Math.sin(a);
      list.push({
        x: Math.cos(a) * u * 62 * pose.squeeze,
        y: depth * u * 14 + Math.sin(now * 0.005 + i) * u * 4,
        scale: u * (7.5 + depth * 3),
        depth,
        hue: i % 2 === 0 ? '#ff3b7a' : '#ff7eb3'
      });
    }
    list.sort((a, b) => a.depth - b.depth);
    for (const item of list) {
      ctx.globalAlpha = 0.65 + (item.depth + 1) * 0.175;
      ctx.fillStyle = item.hue;
      drawHeart(ctx, item.x, item.y, item.scale, Math.sin(now * 0.004 + item.x) * 0.18);
    }
    ctx.restore();
  }

  // --- 5. Ildøjne -------------------------------------------------------------

  function drawFire(ctx, h) {
    const { pt, u, elapsed, fx } = h;
    const [eyeL, eyeR] = irisPair(pt);
    fx.flames ||= [];

    for (const eye of [eyeL, eyeR]) {
      for (let n = 0; n < 2; n++) {
        if (fx.flames.length < 70) {
          fx.flames.push({
            x: eye.x + (Math.random() - 0.5) * u * 15,
            y: eye.y + (Math.random() - 0.5) * u * 6,
            vx: (Math.random() - 0.5) * u * 0.03,
            vy: -u * (0.08 + Math.random() * 0.11),
            r: u * (5 + Math.random() * 6),
            life: 0,
            max: 320 + Math.random() * 340
          });
        }
      }
    }

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const eye of [eyeL, eyeR]) {
      const g = ctx.createRadialGradient(eye.x, eye.y, 0, eye.x, eye.y, u * 16);
      g.addColorStop(0, 'rgba(255, 250, 190, 0.92)');
      g.addColorStop(0.45, 'rgba(255, 130, 20, 0.65)');
      g.addColorStop(1, 'rgba(255, 30, 0, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, u * 16, 0, Math.PI * 2);
      ctx.fill();
    }

    for (let i = fx.flames.length - 1; i >= 0; i--) {
      const f = fx.flames[i];
      f.life += elapsed;
      if (f.life >= f.max) {
        fx.flames.splice(i, 1);
        continue;
      }
      const t = f.life / f.max;
      f.x += f.vx * elapsed;
      f.y += f.vy * elapsed;
      const r = f.r * (1 - t * 0.72);
      const grad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, r);
      grad.addColorStop(0, `rgba(255, 245, 160, ${(1 - t) * 0.9})`);
      grad.addColorStop(0.45, `rgba(255, 120, 15, ${(1 - t) * 0.75})`);
      grad.addColorStop(1, 'rgba(220, 20, 0, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(f.x, f.y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // --- 6. Thug Life (glidende 8-bit pixel-solbriller med glimt) ---------------

  function drawThug(ctx, h) {
    const { pose, u, now, elapsed, fx } = h;
    fx.drop = Math.min(1, (fx.drop || 0) + elapsed / 520);
    // Blød ease-out bounce
    const t = 1 - Math.pow(1 - fx.drop, 3);
    const dropOffset = (1 - t) * -u * 90;

    const eyes = h.anchorPx('eyes');
    ctx.save();
    ctx.translate(eyes.x, eyes.y + dropOffset);
    ctx.rotate(pose.roll);
    ctx.scale(u * pose.squeeze, u);

    // Pixel-grid: 24 x 6 blokke, centreret på (0,0)
    const px = 4.6;
    const x0 = -12 * px;
    const y0 = -2.6 * px;
    const rows = [
      '########################',
      '###.##..#.####.##..#.###',
      '##..##.##.####.##.##..##',
      '##.#####..####..#####.##',
      '###.....########.....###',
      '########################'
    ];
    // Tegn sorte pixels + hvide skrå refleksioner
    const mask = [
      '111111111111111111111111',
      '111211211100001112112111',
      '112112111100001121121111',
      '011111111000000111111110',
      '001111110000000011111100',
      '000111100000000001111000'
    ];
    void rows;
    for (let r = 0; r < mask.length; r++) {
      for (let c = 0; c < mask[r].length; c++) {
        const ch = mask[r][c];
        if (ch === '0') continue;
        ctx.fillStyle = ch === '2' ? '#ffffff' : '#0c0d10';
        ctx.fillRect(x0 + c * px, y0 + r * px, px + 0.35, px + 0.35);
      }
    }

    // Animeret hvidt lysglimt der fejer over brillerne hvert 3. sekund
    const sweep = ((now % 3000) / 700);
    if (sweep < 1) {
      const gx = x0 + sweep * 24 * px;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.fillRect(gx, y0, px * 1.8, px * 4.5);
    }
    ctx.restore();
  }

  // --- 7. Anime (glitrende øjne + manga-rødme + stjerner) ---------------------

  function drawAnime(ctx, h) {
    const { pt, u, pose, now } = h;
    drawRosyCheeks(ctx, pt, u, 0.48);

    // Skrå anime-rødmestreger på kinderne
    ctx.save();
    ctx.strokeStyle = 'rgba(255, 70, 120, 0.72)';
    ctx.lineWidth = u * 1.9;
    ctx.lineCap = 'round';
    for (const idx of [205, 425]) {
      const c = pt(idx);
      ctx.save();
      ctx.translate(c.x, c.y);
      ctx.rotate(pose.roll);
      for (let k = -1; k <= 1; k++) {
        ctx.beginPath();
        ctx.moveTo(k * u * 5.2 - u * 1.6, u * 4.2);
        ctx.lineTo(k * u * 5.2 + u * 2.2, -u * 4.2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Store glitrende anime-highlights i øjnene
    const [eyeL, eyeR] = irisPair(pt);
    const shimmer = 0.8 + 0.2 * Math.sin(now * 0.01);
    for (const eye of [eyeL, eyeR]) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      ctx.ellipse(eye.x - u * 3.5, eye.y - u * 3, u * 3.8 * shimmer, u * 4.6 * shimmer, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(eye.x + u * 3.2, eye.y + u * 2.6, u * 1.9 * shimmer, 0, Math.PI * 2);
      ctx.fill();
    }

    // Svævende manga-stjerner omkring hovedet
    const head = h.anchorPx('head');
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + now * 0.0012;
      const sx = head.x + Math.cos(a) * u * 78;
      const sy = head.y + Math.sin(a) * u * 64;
      const s = u * (5 + 3.5 * Math.sin(now * 0.007 + i * 1.3));
      ctx.fillStyle = i % 2 === 0 ? 'rgba(255, 240, 140, 0.92)' : 'rgba(255, 175, 225, 0.9)';
      drawStar(ctx, sx, sy, s, s * 0.28, now * 0.002 + i);
    }
    ctx.restore();
  }

  const RENDERERS = {
    rainbow: drawRainbow,
    laser: drawLaser,
    cry: drawCry,
    hearts: drawHearts,
    fire: drawFire,
    thug: drawThug,
    anime: drawAnime
  };

  DWO.Effects2D = {
    draw(ctx, name, helpers) {
      const fn = RENDERERS[name];
      if (fn) fn(ctx, helpers);
    }
  };
})();
