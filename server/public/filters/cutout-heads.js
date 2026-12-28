'use strict';

/**
 * "Talende hoveder" (Toasterhead, Kartoffel, Banan, Ristet brød, Pizza, Frø, And, Retro-TV
 * samt egne PNG-billeder i filters/custom/).
 *
 * Erstatter hele hovedet med en sjov figur og klipper personens RIGTIGE, levende øjne
 * og talende mund ud fra live-videoen med blød fjer-kant.
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});

  const LEFT_EYE = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
  const RIGHT_EYE = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
  const LIPS_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];

  let cutCanvas = null;
  let maskCanvas = null;
  const customImages = new Map(); // src -> { ready, img }

  function ensureOffscreen(w, h) {
    const scale = Math.min(1, 960 / Math.max(w, h));
    const rw = Math.max(2, Math.round(w * scale));
    const rh = Math.max(2, Math.round(h * scale));
    if (!cutCanvas) {
      cutCanvas = document.createElement('canvas');
      maskCanvas = document.createElement('canvas');
    }
    if (cutCanvas.width !== rw || cutCanvas.height !== rh) {
      cutCanvas.width = rw;
      cutCanvas.height = rh;
      maskCanvas.width = rw;
      maskCanvas.height = rh;
    }
    return { rw, rh, scale };
  }

  /** Tegner en udvidet polygon omkring øjne eller mund til blød udklipningsmaske. */
  function fillExpandedContour(mctx, pt, indices, sx, sy, scale) {
    let cx = 0;
    let cy = 0;
    const pts = [];
    for (const idx of indices) {
      const p = pt(idx);
      if (!p) return;
      const x = p.x * scale;
      const y = p.y * scale;
      pts.push({ x, y });
      cx += x;
      cy += y;
    }
    cx /= pts.length;
    cy /= pts.length;

    mctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      const x = cx + (pts[i].x - cx) * sx;
      const y = cy + (pts[i].y - cy) * sy;
      if (i === 0) mctx.moveTo(x, y);
      else mctx.lineTo(x, y);
    }
    mctx.closePath();
    mctx.fill();
  }

  /** Klipper brugerens rigtige øjne og mund ud fra videoen med blød kant og lægger dem på ctx. */
  function compositeRealEyesAndMouth(ctx, h, { tint = null } = {}) {
    const { video, width, height, pt, u } = h;
    if (!video.videoWidth || !video.videoHeight) return;

    const { rw, rh, scale } = ensureOffscreen(width, height);
    const mctx = maskCanvas.getContext('2d');
    const cctx = cutCanvas.getContext('2d');

    // 1. Blød udklipningsmaske til venstre øje, højre øje og mund
    mctx.clearRect(0, 0, rw, rh);
    mctx.save();
    mctx.fillStyle = '#ffffff';
    const blur = Math.max(2, Math.min(14, Math.round(u * 2.5 * scale)));
    mctx.filter = `blur(${blur}px)`;
    fillExpandedContour(mctx, pt, LEFT_EYE, 1.55, 2.05, scale);
    fillExpandedContour(mctx, pt, RIGHT_EYE, 1.55, 2.05, scale);
    fillExpandedContour(mctx, pt, LIPS_OUTER, 1.32, 1.52, scale);
    mctx.restore();

    // 2. Klip live-videobilledet med præcis samme object-fit: cover
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const zoom = Math.max(rw / vw, rh / vh);
    const left = (rw - vw * zoom) / 2;
    const top = (rh - vh * zoom) / 2;

    cctx.clearRect(0, 0, rw, rh);
    cctx.globalCompositeOperation = 'source-over';
    cctx.drawImage(video, left, top, vw * zoom, vh * zoom);

    if (tint) {
      cctx.fillStyle = tint;
      cctx.fillRect(0, 0, rw, rh);
    }

    cctx.globalCompositeOperation = 'destination-in';
    cctx.drawImage(maskCanvas, 0, 0);
    cctx.globalCompositeOperation = 'source-over';

    ctx.drawImage(cutCanvas, 0, 0, width, height);
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function withHeadTransform(ctx, h, fn) {
    const head = h.anchorPx('head');
    ctx.save();
    ctx.translate(head.x, head.y);
    ctx.rotate(h.pose.roll);
    ctx.scale(h.u * h.pose.squeeze, h.u);
    fn(ctx);
    ctx.restore();
  }

  // --- 1. Toasterhead (med toastbrød der hopper op, når man åbner munden!) ----

  function drawToaster(ctx, h) {
    const { shapes, pose, now, elapsed, fx } = h;
    const open = Math.max(shapes.jawOpen || 0, pose.open * 2.2);
    const popTarget = open > 0.14 ? 1 : 0;
    fx.pop = (fx.pop || 0) + (popTarget - (fx.pop || 0)) * Math.min(1, elapsed / (popTarget ? 75 : 220));
    const popY = fx.pop * 56;

    withHeadTransform(ctx, h, () => {
      // To skiver ristet brød der popper op fra toppen af brødristeren!
      for (const [dx, tilt] of [[-28, -0.05], [26, 0.06]]) {
        ctx.save();
        ctx.translate(dx, -66 - popY);
        ctx.rotate(tilt);
        // Skorpe
        ctx.fillStyle = '#8f4f1c';
        ctx.strokeStyle = '#572c0b';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(-26, 36);
        ctx.lineTo(-24, -12);
        ctx.bezierCurveTo(-34, -36, -10, -44, 0, -40);
        ctx.bezierCurveTo(10, -44, 34, -36, 24, -12);
        ctx.lineTo(26, 36);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // Gylden midte
        ctx.fillStyle = '#e7b56b';
        ctx.beginPath();
        ctx.moveTo(-20, 32);
        ctx.lineTo(-18, -10);
        ctx.bezierCurveTo(-26, -28, -8, -35, 0, -32);
        ctx.bezierCurveTo(8, -35, 26, -28, 18, -10);
        ctx.lineTo(20, 32);
        ctx.closePath();
        ctx.fill();
        // Smørklat
        ctx.fillStyle = '#ffe978';
        roundRect(ctx, -10, -18, 20, 14, 3);
        ctx.fill();
        ctx.restore();
      }

      // Damp fra toasten når den er poppet op
      if (fx.pop > 0.35) {
        ctx.save();
        ctx.strokeStyle = `rgba(255, 255, 255, ${0.55 * fx.pop})`;
        ctx.lineWidth = 4;
        ctx.lineCap = 'round';
        for (const sx of [-28, 0, 28]) {
          const wave = Math.sin(now * 0.008 + sx) * 6;
          ctx.beginPath();
          ctx.moveTo(sx, -110 - popY * 0.8);
          ctx.quadraticCurveTo(sx + wave, -128 - popY * 0.8, sx - wave * 0.6, -146 - popY * 0.8);
          ctx.stroke();
        }
        ctx.restore();
      }

      // Håndtag på siden (rykker op når toasten popper!)
      const leverY = -20 + (1 - fx.pop) * 44;
      ctx.fillStyle = '#252932';
      roundRect(ctx, 84, -30, 12, 74, 5);
      ctx.fill();
      ctx.fillStyle = '#e63946';
      ctx.strokeStyle = '#6c1018';
      ctx.lineWidth = 2.5;
      roundRect(ctx, 82, leverY, 26, 16, 7);
      ctx.fill();
      ctx.stroke();

      // Fødder under brødristeren
      ctx.fillStyle = '#1b1f26';
      roundRect(ctx, -74, 72, 26, 14, 5);
      ctx.fill();
      roundRect(ctx, 48, 72, 26, 14, 5);
      ctx.fill();

      // Selve krom-brødristeren
      const chrome = ctx.createLinearGradient(-88, -76, 88, 76);
      chrome.addColorStop(0, '#f5f8fc');
      chrome.addColorStop(0.25, '#c4cedb');
      chrome.addColorStop(0.52, '#ffffff');
      chrome.addColorStop(0.78, '#8d99aa');
      chrome.addColorStop(1, '#dce3ed');
      ctx.fillStyle = chrome;
      ctx.strokeStyle = '#4e5866';
      ctx.lineWidth = 3.5;
      roundRect(ctx, -88, -74, 176, 152, 28);
      ctx.fill();
      ctx.stroke();

      // Mørke toast-sprækker øverst
      ctx.fillStyle = '#1b1e24';
      roundRect(ctx, -64, -68, 128, 11, 5);
      ctx.fill();

      // Glansstriber på krom-fronten
      ctx.fillStyle = 'rgba(255, 255, 255, 0.32)';
      roundRect(ctx, -74, -52, 22, 118, 10);
      ctx.fill();

      // Drejeknap + rød power-LED nederst til venstre
      ctx.fillStyle = '#2c313c';
      ctx.beginPath();
      ctx.arc(-58, 52, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#9aa5b5';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(-58, 52);
      ctx.lineTo(-58, 43);
      ctx.stroke();

      ctx.fillStyle = fx.pop > 0.2 ? '#ff9f1c' : '#ff3344';
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(58, 54, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowBlur = 0;
    });

    compositeRealEyesAndMouth(ctx, h);
  }

  // --- 2. Kartoffel ---------------------------

  function drawPotato(ctx, h) {
    withHeadTransform(ctx, h, () => {
      const grad = ctx.createRadialGradient(-26, -34, 12, 0, 0, 118);
      grad.addColorStop(0, '#e3be7a');
      grad.addColorStop(0.55, '#be8c46');
      grad.addColorStop(1, '#7a5220');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#5c3c14';
      ctx.lineWidth = 3;

      // Knoldet kartoffelform
      ctx.beginPath();
      ctx.moveTo(-6, -106);
      ctx.bezierCurveTo(64, -108, 86, -48, 80, 14);
      ctx.bezierCurveTo(78, 76, 44, 114, -4, 110);
      ctx.bezierCurveTo(-56, 108, -86, 66, -82, 6);
      ctx.bezierCurveTo(-78, -56, -62, -104, -6, -106);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Kartoffel-pletter og fordybninger
      ctx.fillStyle = 'rgba(92, 58, 20, 0.28)';
      for (const [x, y, rx, ry] of [[-46, -54, 9, 5], [44, -42, 7, 4], [-52, 46, 10, 6], [48, 56, 8, 5], [14, -76, 6, 3.5], [-18, 80, 9, 4]]) {
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0.3, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    compositeRealEyesAndMouth(ctx, h);
  }

  // --- 3. Ristet brød (Toast-skive med smør) ----------------------------------

  function drawToast(ctx, h) {
    withHeadTransform(ctx, h, () => {
      // Sprød skorpe
      ctx.fillStyle = '#99531c';
      ctx.strokeStyle = '#5c2d09';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.moveTo(-76, 98);
      ctx.lineTo(-72, -30);
      ctx.bezierCurveTo(-102, -96, -34, -124, 0, -110);
      ctx.bezierCurveTo(34, -124, 102, -96, 72, -30);
      ctx.lineTo(76, 98);
      ctx.quadraticCurveTo(0, 108, -76, 98);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Gylden ristet inderside
      const inner = ctx.createRadialGradient(0, -10, 10, 0, 0, 110);
      inner.addColorStop(0, '#f3ca7e');
      inner.addColorStop(0.7, '#d99e4c');
      inner.addColorStop(1, '#b6752c');
      ctx.fillStyle = inner;
      ctx.beginPath();
      ctx.moveTo(-64, 86);
      ctx.lineTo(-60, -24);
      ctx.bezierCurveTo(-84, -80, -28, -106, 0, -94);
      ctx.bezierCurveTo(28, -106, 84, -80, 60, -24);
      ctx.lineTo(64, 86);
      ctx.quadraticCurveTo(0, 94, -64, 86);
      ctx.closePath();
      ctx.fill();

      // Smeltende smørklat i panden
      ctx.fillStyle = '#ffe96b';
      ctx.strokeStyle = '#d4aa24';
      ctx.lineWidth = 2;
      ctx.save();
      ctx.translate(16, -68);
      ctx.rotate(0.18);
      roundRect(ctx, -20, -16, 40, 32, 6);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    });

    compositeRealEyesAndMouth(ctx, h);
  }

  // --- 4. Banan ---------------------------------------------------------------

  function drawBanana(ctx, h) {
    withHeadTransform(ctx, h, () => {
      const grad = ctx.createLinearGradient(-70, -110, 70, 110);
      grad.addColorStop(0, '#fff275');
      grad.addColorStop(0.5, '#ffd426');
      grad.addColorStop(1, '#d99d0a');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#8f6200';
      ctx.lineWidth = 3;

      ctx.beginPath();
      ctx.moveTo(-18, -138);
      ctx.bezierCurveTo(68, -112, 92, 4, 62, 108);
      ctx.bezierCurveTo(44, 138, 12, 142, -8, 128);
      ctx.bezierCurveTo(-56, 88, -76, -10, -48, -114);
      ctx.bezierCurveTo(-40, -136, -28, -142, -18, -138);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Brun stilk øverst + spids nederst
      ctx.fillStyle = '#5e3c14';
      roundRect(ctx, -34, -150, 22, 18, 4);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(16, 134, 8, 0, Math.PI * 2);
      ctx.fill();

      // Lys bue langs bananskrællen
      ctx.strokeStyle = 'rgba(255, 255, 230, 0.55)';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(22, -96);
      ctx.bezierCurveTo(54, -40, 56, 30, 36, 86);
      ctx.stroke();
    });

    compositeRealEyesAndMouth(ctx, h);
  }

  // --- 5. Pizza-slice ---------------------------------------------------------

  function drawPizza(ctx, h) {
    withHeadTransform(ctx, h, () => {
      // Skorpe øverst
      ctx.fillStyle = '#d48a3b';
      ctx.strokeStyle = '#7d4612';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-102, -72);
      ctx.quadraticCurveTo(0, -118, 102, -72);
      ctx.quadraticCurveTo(106, -50, 92, -44);
      ctx.quadraticCurveTo(0, -80, -92, -44);
      ctx.quadraticCurveTo(-106, -50, -102, -72);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Smeltet ost-trekant
      const cheese = ctx.createLinearGradient(0, -64, 0, 128);
      cheese.addColorStop(0, '#ffe169');
      cheese.addColorStop(1, '#f4a924');
      ctx.fillStyle = cheese;
      ctx.beginPath();
      ctx.moveTo(-92, -48);
      ctx.quadraticCurveTo(0, -82, 92, -48);
      ctx.lineTo(0, 130);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Pepperoni-skiver
      ctx.fillStyle = '#c8242b';
      ctx.strokeStyle = '#851218';
      ctx.lineWidth = 2;
      for (const [x, y, r] of [[-48, -42, 14], [48, -38, 13], [0, -56, 12], [-42, 34, 12], [40, 36, 12], [0, 88, 11]]) {
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    });

    compositeRealEyesAndMouth(ctx, h);
  }

  // --- 6. Talende frø (med rigtige øjne & mund + ekstra tunge ved stort gab) --

  function drawTalkingFrog(ctx, h) {
    const { shapes, pose } = h;
    const open = Math.max(shapes.jawOpen || 0, pose.open * 2.2);

    withHeadTransform(ctx, h, () => {
      const grad = ctx.createRadialGradient(0, -12, 16, 0, 0, 110);
      grad.addColorStop(0, '#85e858');
      grad.addColorStop(0.7, '#43b339');
      grad.addColorStop(1, '#267322');
      ctx.fillStyle = grad;
      ctx.strokeStyle = '#1b5218';
      ctx.lineWidth = 3.5;

      // Frøhoved + store øjenbuer
      ctx.beginPath();
      ctx.ellipse(0, 12, 96, 78, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.arc(side * 42, -52, 34, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      // Dæk stregen mellem hoved og øjenbuer
      ctx.beginPath();
      ctx.ellipse(0, 10, 92, 74, 0, 0, Math.PI * 2);
      ctx.fill();

      // Lys mave/hage + lyserøde kinder
      ctx.fillStyle = '#ccf598';
      ctx.beginPath();
      ctx.ellipse(0, 48, 68, 34, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 110, 148, 0.45)';
      for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(side * 64, 14, 18, 12, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    });

    compositeRealEyesAndMouth(ctx, h);

    // Frøtunge skyder ud hvis man gaber højt!
    if (open > 0.36) {
      withHeadTransform(ctx, h, () => {
        const len = Math.min(95, (open - 0.32) * 220);
        ctx.strokeStyle = '#ff5c8a';
        ctx.lineWidth = 11;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 32);
        ctx.quadraticCurveTo(10, 32 + len * 0.6, 0, 32 + len);
        ctx.stroke();
        ctx.fillStyle = '#ff3870';
        ctx.beginPath();
        ctx.arc(0, 32 + len, 8, 0, Math.PI * 2);
        ctx.fill();
      });
    }
  }

  // --- 7. Talende and ---------------------------------------------------------

  function drawTalkingDuck(ctx, h) {
    withHeadTransform(ctx, h, () => {
      // Top-fjer
      ctx.fillStyle = '#ffd524';
      ctx.strokeStyle = '#b37e00';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(-16, -86);
      ctx.quadraticCurveTo(-24, -124, 0, -108);
      ctx.quadraticCurveTo(18, -132, 22, -98);
      ctx.quadraticCurveTo(36, -112, 20, -82);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Blødt gult andehoved
      const grad = ctx.createRadialGradient(-20, -26, 14, 0, 0, 108);
      grad.addColorStop(0, '#fff078');
      grad.addColorStop(0.65, '#ffd424');
      grad.addColorStop(1, '#d99a08');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.ellipse(0, 2, 92, 94, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Orange næb-baggrund omkring munden
      ctx.fillStyle = '#ff7b1c';
      ctx.strokeStyle = '#b54900';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.ellipse(0, 34, 48, 26, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    compositeRealEyesAndMouth(ctx, h);
  }

  // --- 8. Retro-TV (80'er CRT-fjernsyn med antenner & scanlines!) -------------

  function drawRetroTv(ctx, h) {
    const { now, shapes } = h;
    const spark = (shapes.browInnerUp || 0) > 0.25;

    withHeadTransform(ctx, h, () => {
      // Kaninøre-antenner på toppen
      ctx.strokeStyle = '#b6c0ce';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-10, -84);
      ctx.lineTo(-56, -142);
      ctx.moveTo(10, -84);
      ctx.lineTo(56, -142);
      ctx.stroke();
      ctx.fillStyle = spark ? '#00f6ff' : '#e63946';
      ctx.beginPath();
      ctx.arc(-56, -142, 7, 0, Math.PI * 2);
      ctx.arc(56, -142, 7, 0, Math.PI * 2);
      ctx.fill();

      // Retro trækasse
      const wood = ctx.createLinearGradient(-102, -84, 102, 84);
      wood.addColorStop(0, '#8d5630');
      wood.addColorStop(0.5, '#6b3e1f');
      wood.addColorStop(1, '#4a2812');
      ctx.fillStyle = wood;
      ctx.strokeStyle = '#2e180a';
      ctx.lineWidth = 4;
      roundRect(ctx, -104, -84, 208, 170, 22);
      ctx.fill();
      ctx.stroke();

      // Mørk CRT-skærmramme
      ctx.fillStyle = '#182420';
      ctx.strokeStyle = '#2a3338';
      ctx.lineWidth = 5;
      roundRect(ctx, -88, -68, 144, 138, 20);
      ctx.fill();
      ctx.stroke();

      // Kanal-drejeknapper og højttaler-riller til højre
      ctx.fillStyle = '#323842';
      for (const dy of [-38, -4]) {
        ctx.beginPath();
        ctx.arc(76, dy, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#cfd6e0';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(76, dy);
        ctx.lineTo(84, dy - 6);
        ctx.stroke();
      }
      ctx.fillStyle = '#24140a';
      for (let i = 0; i < 6; i++) {
        roundRect(ctx, 64, 22 + i * 7.5, 24, 3.5, 1.5);
        ctx.fill();
      }
    });

    // Rigtige øjne og mund med let grønlig CRT-glød
    compositeRealEyesAndMouth(ctx, h, { tint: 'rgba(60, 255, 170, 0.14)' });

    // CRT-scanlines og glasrefleksion hen over skærmen
    withHeadTransform(ctx, h, () => {
      ctx.save();
      roundRect(ctx, -88, -68, 144, 138, 20);
      ctx.clip();
      ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
      const offset = (now * 0.02) % 6;
      for (let y = -70 + offset; y < 74; y += 6) {
        ctx.fillRect(-90, y, 148, 2);
      }
      // Glasglans øverst til venstre
      ctx.fillStyle = 'rgba(220, 255, 245, 0.14)';
      ctx.beginPath();
      ctx.ellipse(-44, -44, 38, 14, -0.35, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    });
  }

  // --- Egen PNG-figur fra filters/custom/ -------------------------------------

  function drawCustomPng(ctx, src, h) {
    let rec = customImages.get(src);
    if (!rec) {
      const img = new Image();
      rec = { ready: false, img };
      img.onload = () => { rec.ready = true; };
      img.src = src;
      customImages.set(src, rec);
    }
    if (!rec.ready) return;
    withHeadTransform(ctx, h, () => {
      const aspect = rec.img.naturalHeight / Math.max(1, rec.img.naturalWidth);
      const w = 190;
      const height = w * aspect;
      ctx.drawImage(rec.img, -w / 2, -height / 2, w, height);
    });
    compositeRealEyesAndMouth(ctx, h);
  }

  const HEADS = {
    toaster: drawToaster,
    potato: drawPotato,
    toast: drawToast,
    banana: drawBanana,
    pizza: drawPizza,
    frog: drawTalkingFrog,
    duck: drawTalkingDuck,
    tv: drawRetroTv
  };

  DWO.CutoutHeads = {
    draw(ctx, headId, h) {
      if (headId.startsWith('/')) return drawCustomPng(ctx, headId, h);
      const fn = HEADS[headId];
      if (fn) fn(ctx, h);
    }
  };
})();
