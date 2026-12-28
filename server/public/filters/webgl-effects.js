'use strict';

/**
 * WebGL-ansigtsforvrængning (liquify/warp) og ansigtsmaling/makeup på MediaPipes 478-punkts mesh.
 * Bruger ét delt offscreen WebGL-canvas til alle deltagere, så vi aldrig rammer browserens
 * grænse for antal aktive WebGL-kontekster (selv med 16 kameraer).
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});

  // --- MediaPipe kanoniske kontur-indekser ------------------------------------

  const FACE_OVAL = [
    10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
    152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109
  ];
  const LIPS_OUTER = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291, 375, 321, 405, 314, 17, 84, 181, 91, 146];
  const LIPS_INNER = [78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 324, 318, 402, 317, 14, 87, 178, 88, 95];
  const LEFT_EYE = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
  const RIGHT_EYE = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466];
  const LEFT_EYE_TOP = [33, 246, 161, 160, 159, 158, 157, 173, 133];
  const RIGHT_EYE_TOP = [263, 466, 388, 387, 386, 385, 384, 398, 362];
  const LEFT_BROW = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46];
  const RIGHT_BROW = [300, 293, 334, 296, 336, 285, 295, 282, 283, 276];

  // --- Delt WebGL-shader til live video-warp ----------------------------------

  const VERT_SRC = `
    attribute vec2 a_pos;
    varying vec2 v_uv;
    void main() {
      v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
      gl_Position = vec4(a_pos, 0.0, 1.0);
    }
  `;

  // Op til 6 samtidige warp-zoner: (cx, cy, radius, strength) + type (0=bulge/pinch, 1=swirl)
  const FRAG_SRC = `
    precision mediump float;
    uniform sampler2D u_video;
    uniform vec2 u_cropScale;
    uniform vec2 u_cropOffset;
    uniform float u_aspect;
    uniform int u_count;
    uniform vec4 u_zones[6];
    uniform float u_types[6];
    uniform vec4 u_tint;      // rgb = farvetone, a = styrke
    uniform float u_bw;       // 0..1 sorthvid/kontrast (Gigachad)
    varying vec2 v_uv;

    void main() {
      // Konvertér canvas-UV til video-UV (samme som object-fit: cover)
      vec2 uv = v_uv * u_cropScale + u_cropOffset;

      for (int i = 0; i < 6; i++) {
        if (i >= u_count) break;
        vec2 center = u_zones[i].xy;
        float radius = u_zones[i].z;
        float strength = u_zones[i].w;
        float kind = u_types[i];

        vec2 d = uv - center;
        d.x *= u_aspect;
        float dist = length(d);
        if (dist < radius && radius > 0.0001) {
          float pct = 1.0 - dist / radius;
          if (kind < 0.5) {
            // Blød bulge (strength > 0) eller pinch (strength < 0)
            float factor = 1.0 - strength * pct * pct;
            d *= max(0.22, factor);
          } else {
            // Hvirvel (swirl)
            float angle = strength * pct * pct * 3.14159;
            float s = sin(angle);
            float c = cos(angle);
            d = vec2(d.x * c - d.y * s, d.x * s + d.y * c);
          }
          d.x /= u_aspect;
          uv = center + d;
        }
      }

      uv = clamp(uv, vec2(0.001), vec2(0.999));
      vec4 col = texture2D(u_video, uv);

      if (u_bw > 0.01) {
        float lum = dot(col.rgb, vec3(0.299, 0.587, 0.114));
        float boosted = clamp((lum - 0.5) * 1.38 + 0.52, 0.0, 1.0);
        col.rgb = mix(col.rgb, vec3(boosted), u_bw);
      }
      if (u_tint.a > 0.01) {
        col.rgb = mix(col.rgb, col.rgb * u_tint.rgb, u_tint.a);
      }

      gl_FragColor = vec4(col.rgb, 1.0);
    }
  `;

  let glState = null;

  function ensureGl() {
    if (glState) return glState.failed ? null : glState;
    try {
      const canvas = document.createElement('canvas');
      const gl = canvas.getContext('webgl', { premultipliedAlpha: false, antialias: false, preserveDrawingBuffer: false });
      if (!gl) {
        glState = { failed: true };
        return null;
      }
      const compile = (type, src) => {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, src);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
          throw new Error(gl.getShaderInfoLog(shader) || 'Shader-fejl');
        }
        return shader;
      };
      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERT_SRC));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, FRAG_SRC));
      gl.linkProgram(prog);
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(prog) || 'Program-link-fejl');
      }

      const buf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

      const loc = (n) => gl.getUniformLocation(prog, n);
      glState = {
        canvas,
        gl,
        prog,
        buf,
        tex,
        posAttr: gl.getAttribLocation(prog, 'a_pos'),
        uCropScale: loc('u_cropScale'),
        uCropOffset: loc('u_cropOffset'),
        uAspect: loc('u_aspect'),
        uCount: loc('u_count'),
        uZones: loc('u_zones'),
        uTypes: loc('u_types'),
        uTint: loc('u_tint'),
        uBw: loc('u_bw')
      };
      return glState;
    } catch {
      glState = { failed: true };
      return null;
    }
  }

  /** Bygger warp-zoner i normaliserede video-koordinater (0..1). */
  function buildWarpZones(preset, rawPt, faceWidthNorm, now) {
    const p = (i) => rawPt(i);
    const hasIris = Boolean(rawPt(473));
    const eyeL = hasIris ? p(468) : p(159);
    const eyeR = hasIris ? p(473) : p(386);
    const nose = p(4);
    const brow = p(10);
    const chin = p(152);
    const jawL = p(172);
    const jawR = p(397);
    const mouth = { x: (p(13).x + p(14).x) / 2, y: (p(13).y + p(14).y) / 2 };
    const head = { x: (brow.x + chin.x) / 2, y: (brow.y + chin.y) / 2 };
    const fw = faceWidthNorm;

    const zones = []; // [cx, cy, radius, strength, type]
    let tint = [1, 1, 1, 0];
    let bw = 0;

    switch (preset) {
      case 'big-eyes':
        zones.push(
          [eyeL.x, eyeL.y, fw * 0.34, 0.56, 0],
          [eyeR.x, eyeR.y, fw * 0.34, 0.56, 0],
          [mouth.x, mouth.y, fw * 0.28, -0.34, 0],
          [chin.x, chin.y, fw * 0.28, -0.25, 0]
        );
        break;
      case 'alien':
        zones.push(
          [brow.x, brow.y - fw * 0.04, fw * 0.62, 0.48, 0],
          [eyeL.x, eyeL.y, fw * 0.36, 0.62, 0],
          [eyeR.x, eyeR.y, fw * 0.36, 0.62, 0],
          [chin.x, chin.y, fw * 0.42, -0.55, 0],
          [mouth.x, mouth.y, fw * 0.22, -0.35, 0]
        );
        tint = [0.68, 1.18, 0.72, 0.45];
        break;
      case 'gigachad':
        zones.push(
          [jawL.x, jawL.y, fw * 0.36, 0.48, 0],
          [jawR.x, jawR.y, fw * 0.36, 0.48, 0],
          [chin.x, chin.y + fw * 0.04, fw * 0.42, 0.52, 0],
          [p(205).x, p(205).y, fw * 0.22, -0.24, 0],
          [p(425).x, p(425).y, fw * 0.22, -0.24, 0]
        );
        bw = 0.88;
        break;
      case 'tiny-face':
        zones.push([nose.x, nose.y, fw * 0.68, -0.68, 0]);
        break;
      case 'big-head':
        zones.push([head.x, head.y, fw * 0.92, 0.54, 0]);
        break;
      case 'swirl': {
        const wave = 1.05 + 0.18 * Math.sin(now * 0.0025);
        zones.push([nose.x, nose.y, fw * 0.78, wave, 1]);
        break;
      }
      default:
        break;
    }
    return { zones, tint, bw };
  }

  function renderWarp(ctx, preset, h) {
    const state = ensureGl();
    if (!state) return;
    const { video, width, height, rawPt, faceWidthNorm, now } = h;
    if (!video.videoWidth || !video.videoHeight) return;

    // Skaler offscreen-rendering fornuftigt, så 16 kameraer kører let
    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(width, height));
    const rw = Math.max(2, Math.round(width * scale));
    const rh = Math.max(2, Math.round(height * scale));
    if (state.canvas.width !== rw || state.canvas.height !== rh) {
      state.canvas.width = rw;
      state.canvas.height = rh;
    }

    const { gl } = state;
    gl.viewport(0, 0, rw, rh);
    gl.useProgram(state.prog);

    gl.bindBuffer(gl.ARRAY_BUFFER, state.buf);
    gl.enableVertexAttribArray(state.posAttr);
    gl.vertexAttribPointer(state.posAttr, 2, gl.FLOAT, false, 0, 0);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, state.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);

    // Beregn præcis samme beskæring som object-fit: cover
    const vidAspect = video.videoWidth / video.videoHeight;
    const canAspect = width / height;
    let sx = 1;
    let sy = 1;
    if (vidAspect > canAspect) sx = canAspect / vidAspect;
    else sy = vidAspect / canAspect;
    const ox = (1 - sx) * 0.5;
    const oy = (1 - sy) * 0.5;

    const { zones, tint, bw } = buildWarpZones(preset, rawPt, faceWidthNorm, now);
    const zoneData = new Float32Array(24);
    const typeData = new Float32Array(6);
    const count = Math.min(6, zones.length);
    for (let i = 0; i < count; i++) {
      const [cx, cy, r, str, kind] = zones[i];
      zoneData[i * 4] = cx;
      zoneData[i * 4 + 1] = cy;
      zoneData[i * 4 + 2] = r;
      zoneData[i * 4 + 3] = str;
      typeData[i] = kind;
    }

    gl.uniform2f(state.uCropScale, sx, sy);
    gl.uniform2f(state.uCropOffset, ox, oy);
    gl.uniform1f(state.uAspect, vidAspect);
    gl.uniform1i(state.uCount, count);
    gl.uniform4fv(state.uZones, zoneData);
    gl.uniform1fv(state.uTypes, typeData);
    gl.uniform4f(state.uTint, tint[0], tint[1], tint[2], tint[3]);
    gl.uniform1f(state.uBw, bw);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    ctx.drawImage(state.canvas, 0, 0, width, height);

    // Alien-filteret får også blanke, skrå sorte rumvæsen-øjne ovenpå!
    if (preset === 'alien') {
      const hasIris = Boolean(h.pt(473));
      const eyeL = hasIris ? h.pt(468) : h.pt(159);
      const eyeR = hasIris ? h.pt(473) : h.pt(386);
      const { u, pose } = h;
      ctx.save();
      for (const [eye, tilt] of [[eyeL, 0.34], [eyeR, -0.34]]) {
        ctx.save();
        ctx.translate(eye.x, eye.y);
        ctx.rotate(pose.roll + tilt);
        ctx.fillStyle = '#070a0d';
        ctx.beginPath();
        ctx.ellipse(0, 0, u * 18, u * 11, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(215, 255, 235, 0.72)';
        ctx.beginPath();
        ctx.ellipse(-u * 5.5, -u * 3.8, u * 5, u * 2.4, -0.3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  // --- Ansigtsmaling & Makeup direkte på MediaPipe-konturer -------------------

  function traceLoop(ctx, pt, indices) {
    for (let i = 0; i < indices.length; i++) {
      const p = pt(indices[i]);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
  }

  function tracePolyline(ctx, pt, indices) {
    ctx.beginPath();
    for (let i = 0; i < indices.length; i++) {
      const p = pt(indices[i]);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    }
  }

  function drawFaceBase(ctx, pt, fillStyle, cutEyes = true) {
    ctx.beginPath();
    traceLoop(ctx, pt, FACE_OVAL);
    if (cutEyes) {
      traceLoop(ctx, pt, LEFT_EYE);
      traceLoop(ctx, pt, RIGHT_EYE);
    }
    traceLoop(ctx, pt, LIPS_INNER);
    ctx.fillStyle = fillStyle;
    ctx.fill('evenodd');
  }

  function drawJoker(ctx, h) {
    const { pt, u, pose } = h;
    ctx.save();
    // 1. Hvid klovne-base over hele ansigtet
    drawFaceBase(ctx, pt, 'rgba(246, 248, 252, 0.56)', true);

    // 2. Blå/turkis trekantet øjenmaling omkring begge øjne
    for (const [eyeIdx, topIdx, botIdx] of [[159, 66, 205], [386, 296, 425]]) {
      const eye = pt(eyeIdx);
      const top = pt(topIdx);
      const bot = pt(botIdx);
      ctx.fillStyle = 'rgba(28, 128, 165, 0.72)';
      ctx.beginPath();
      ctx.moveTo(top.x, top.y - u * 4);
      ctx.lineTo(eye.x - u * 16, eye.y + u * 2);
      ctx.lineTo(bot.x, bot.y + u * 8);
      ctx.lineTo(eye.x + u * 16, eye.y + u * 2);
      ctx.closePath();
      ctx.fill();
    }

    // 3. Røde øjenbryn
    ctx.fillStyle = 'rgba(205, 24, 42, 0.78)';
    ctx.beginPath();
    traceLoop(ctx, pt, LEFT_BROW);
    traceLoop(ctx, pt, RIGHT_BROW);
    ctx.fill();

    // 4. Rød næsetip
    const nose = pt(4);
    ctx.fillStyle = 'rgba(210, 20, 38, 0.85)';
    ctx.beginPath();
    ctx.arc(nose.x, nose.y, u * 10.5, 0, Math.PI * 2);
    ctx.fill();

    // 5. Bredt rødt Joker-smil der strækker sig ud over mundvigene + følger læberne
    const mL = pt(61);
    const mR = pt(291);
    ctx.fillStyle = 'rgba(198, 16, 36, 0.82)';
    ctx.beginPath();
    traceLoop(ctx, pt, LIPS_OUTER);
    traceLoop(ctx, pt, LIPS_INNER);
    ctx.fill('evenodd');

    ctx.strokeStyle = 'rgba(198, 16, 36, 0.82)';
    ctx.lineWidth = u * 6.5;
    ctx.lineCap = 'round';
    for (const [corner, dir] of [[mL, -1], [mR, 1]]) {
      ctx.save();
      ctx.translate(corner.x, corner.y);
      ctx.rotate(pose.roll);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(dir * u * 10, -u * 2, dir * u * 18, -u * 13);
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function drawSkull(ctx, h) {
    const { pt, u, pose } = h;
    ctx.save();
    // 1. Bleg skelet-ansigtsmaling
    drawFaceBase(ctx, pt, 'rgba(242, 240, 234, 0.66)', true);

    // 2. Mørke øjenhuler + sukkerkranium-blade omkring øjnene
    const hasIris = Boolean(pt(473));
    const eyes = [hasIris ? pt(468) : pt(159), hasIris ? pt(473) : pt(386)];
    for (const eye of eyes) {
      ctx.fillStyle = 'rgba(18, 18, 24, 0.88)';
      ctx.beginPath();
      ctx.ellipse(eye.x, eye.y, u * 16.5, u * 13.5, pose.roll, 0, Math.PI * 2);
      ctx.fill();

      // Dekorative kronblade langs kanten af øjenhulen
      ctx.strokeStyle = 'rgba(120, 220, 255, 0.72)';
      ctx.lineWidth = u * 2;
      ctx.beginPath();
      ctx.ellipse(eye.x, eye.y, u * 19, u * 16, pose.roll, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 3. Omvendt hjerte-næsehule
    const nose = pt(4);
    ctx.save();
    ctx.translate(nose.x, nose.y);
    ctx.rotate(pose.roll);
    ctx.fillStyle = 'rgba(18, 18, 24, 0.9)';
    ctx.beginPath();
    ctx.moveTo(0, -u * 14);
    ctx.lineTo(-u * 8.5, u * 6);
    ctx.quadraticCurveTo(-u * 4, u * 10, 0, u * 4);
    ctx.quadraticCurveTo(u * 4, u * 10, u * 8.5, u * 6);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 4. Sammensyede skelettænder på tværs af munden og ud på kinderne
    const mL = pt(61);
    const mR = pt(291);
    const mTop = pt(13);
    const mBot = pt(14);
    const mx = (mTop.x + mBot.x) / 2;
    const my = (mTop.y + mBot.y) / 2;
    const span = Math.hypot(mR.x - mL.x, mR.y - mL.y) * 0.78;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(pose.roll);
    ctx.strokeStyle = 'rgba(18, 18, 24, 0.9)';
    ctx.lineCap = 'round';
    ctx.lineWidth = u * 2.8;
    ctx.beginPath();
    ctx.moveTo(-span, 0);
    ctx.lineTo(span, 0);
    ctx.stroke();
    const teeth = 9;
    for (let i = 0; i < teeth; i++) {
      const f = (i / (teeth - 1)) * 2 - 1;
      const hTooth = u * (11 - Math.abs(f) * 5.5);
      ctx.beginPath();
      ctx.moveTo(f * span * 0.88, -hTooth);
      ctx.lineTo(f * span * 0.88, hTooth);
      ctx.stroke();
    }
    ctx.restore();
    ctx.restore();
  }

  function drawCyber(ctx, h) {
    const { pt, u, now } = h;
    ctx.save();
    const glow = 0.75 + 0.25 * Math.sin(now * 0.006);

    const drawNeonPath = (indices, color) => {
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = u * 8;
      ctx.lineWidth = u * 2.3;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      tracePolyline(ctx, pt, indices);
      ctx.stroke();
    };

    // Cyber-linjer langs kindben, kæbe og pande
    drawNeonPath([234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152], `rgba(0, 240, 255, ${0.85 * glow})`);
    drawNeonPath([454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152], `rgba(255, 45, 200, ${0.85 * glow})`);
    drawNeonPath([127, 234, 205, 50, 101, 36, 206], `rgba(0, 240, 255, ${0.78 * glow})`);
    drawNeonPath([356, 454, 425, 280, 330, 266, 426], `rgba(255, 45, 200, ${0.78 * glow})`);
    drawNeonPath([10, 151, 9, 8, 168, 6, 197, 195, 5, 4], `rgba(0, 240, 255, ${0.72 * glow})`);

    // Lysende holografiske iris-ringe
    const hasIris = Boolean(pt(473));
    const eyes = [hasIris ? pt(468) : pt(159), hasIris ? pt(473) : pt(386)];
    for (const [i, eye] of eyes.entries()) {
      const color = i === 0 ? '#00f6ff' : '#ff2ec8';
      ctx.strokeStyle = color;
      ctx.shadowColor = color;
      ctx.shadowBlur = u * 10;
      ctx.lineWidth = u * 2.2;
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, u * 8.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(eye.x, eye.y, u * 13.5, now * 0.002 + i, now * 0.002 + i + Math.PI * 1.15);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawGlam(ctx, h) {
    const { pt, u, pose, now } = h;
    ctx.save();
    // 1. Blød rosenrød blush på kindbenene
    for (const idx of [205, 425]) {
      const c = pt(idx);
      const r = u * 22;
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
      g.addColorStop(0, 'rgba(255, 118, 146, 0.36)');
      g.addColorStop(1, 'rgba(255, 118, 146, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Varm gylden/rosa øjenskygge over øjenlågene
    for (const [eyeTop, brow] of [[159, 105], [386, 334]]) {
      const e = pt(eyeTop);
      const b = pt(brow);
      const cx = (e.x + b.x) / 2;
      const cy = e.y * 0.68 + b.y * 0.32;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, u * 16);
      g.addColorStop(0, 'rgba(215, 115, 165, 0.44)');
      g.addColorStop(1, 'rgba(215, 115, 165, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, u * 16, 0, Math.PI * 2);
      ctx.fill();
    }

    // 3. Winged eyeliner langs øverste øjenvippekant
    ctx.strokeStyle = 'rgba(18, 14, 22, 0.88)';
    ctx.lineWidth = u * 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [topCurve, outerIdx, dir] of [[LEFT_EYE_TOP, 33, -1], [RIGHT_EYE_TOP, 263, 1]]) {
      tracePolyline(ctx, pt, topCurve);
      ctx.stroke();
      const outer = pt(outerIdx);
      ctx.save();
      ctx.translate(outer.x, outer.y);
      ctx.rotate(pose.roll);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(dir * u * 7.5, -u * 4.2);
      ctx.stroke();
      ctx.restore();
    }

    // 4. Glossy bær-læbestift (åben mund forbliver gennemsigtig via evenodd!)
    ctx.beginPath();
    traceLoop(ctx, pt, LIPS_OUTER);
    traceLoop(ctx, pt, LIPS_INNER);
    ctx.fillStyle = 'rgba(204, 38, 86, 0.62)';
    ctx.fill('evenodd');

    // Diskret glans på underlæben
    const lowerLip = pt(17);
    ctx.fillStyle = 'rgba(255, 235, 245, 0.45)';
    ctx.beginPath();
    ctx.ellipse(lowerLip.x, lowerLip.y - u * 2, u * 6, u * 2.2, pose.roll, 0, Math.PI * 2);
    ctx.fill();

    // 5. Subtil highlighter-glimmer på kindben og næseryg
    const shimmer = 0.55 + 0.45 * Math.sin(now * 0.005);
    ctx.fillStyle = `rgba(255, 250, 235, ${0.42 * shimmer})`;
    const nose = pt(4);
    ctx.beginPath();
    ctx.arc(nose.x, nose.y - u * 2, u * 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const PAINTS = {
    joker: drawJoker,
    skull: drawSkull,
    cyber: drawCyber,
    glam: drawGlam
  };

  DWO.WebGLEffects = {
    drawWarp: renderWarp,
    drawPaint(ctx, name, h) {
      const fn = PAINTS[name];
      if (fn) fn(ctx, h);
    }
  };
})();
