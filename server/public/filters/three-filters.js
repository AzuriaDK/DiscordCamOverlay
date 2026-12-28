'use strict';

/**
 * 3D-ansigtsfiltre med Three.js (importerede GLTF-modeller fra mind-ar-js + procedurelle 3D PBR-modeller).
 * Bruger én delt offscreen Three.js WebGLRenderer til alle deltagere og indlæser først Three.js,
 * når et 3D-filter faktisk aktiveres.
 */
(() => {
  const DWO = (globalThis.DWO = globalThis.DWO || {});

  const FOV_DEG = 35;
  const FOV_RAD = (FOV_DEG * Math.PI) / 180;
  const TAN_HALF_FOV = Math.tan(FOV_RAD / 2);

  let runtimePromise = null;
  let runtime = null;

  function loadRuntime(log) {
    if (runtimePromise) return runtimePromise;
    runtimePromise = (async () => {
      const [THREE, { GLTFLoader }] = await Promise.all([
        import('/vendor/three/build/three.module.js'),
        import('/vendor/three/examples/jsm/loaders/GLTFLoader.js')
      ]);

      const canvas = document.createElement('canvas');
      const renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        premultipliedAlpha: true,
        powerPreference: 'high-performance'
      });
      renderer.setClearColor(0x000000, 0);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.15;

      const scene = new THREE.Scene();
      const camera = new THREE.PerspectiveCamera(FOV_DEG, 1, 10, 10000);

      // Blød studiobelysning med varm nøglelys + køligt kantlys
      const hemi = new THREE.HemisphereLight(0xf6f8ff, 0x3b3248, 1.35);
      scene.add(hemi);
      const keyLight = new THREE.DirectionalLight(0xfff6ea, 1.8);
      keyLight.position.set(160, 220, 320);
      scene.add(keyLight);
      const rimLight = new THREE.DirectionalLight(0x7cc8ff, 0.95);
      rimLight.position.set(-220, 80, -140);
      scene.add(rimLight);

      const root = new THREE.Group();
      scene.add(root);

      // Usynlig 3D-hoved-occluder (skriver kun dybde, så brillestænger og bagside af hatte skjules bag hovedet)
      const occluderGeo = new THREE.SphereGeometry(48, 24, 20);
      occluderGeo.scale(0.92, 1.24, 1.05);
      const occluderMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
      const occluder = new THREE.Mesh(occluderGeo, occluderMat);
      occluder.renderOrder = -10;
      root.add(occluder);

      const modelHost = new THREE.Group();
      root.add(modelHost);

      runtime = {
        log,
        THREE,
        loader: new GLTFLoader(),
        canvas,
        renderer,
        scene,
        camera,
        root,
        occluder,
        modelHost,
        models: new Map(), // id -> { ready, group, anchor, occluderOffset, animate? }
        tmpMat: new THREE.Matrix4(),
        tmpPos: new THREE.Vector3(),
        tmpQuat: new THREE.Quaternion(),
        tmpScale: new THREE.Vector3(),
        tmpEuler: new THREE.Euler()
      };
      return runtime;
    })().catch((err) => {
      log('error', 'filter-3d-init', { message: String(err) });
      runtime = { failed: true };
      return runtime;
    });
    return runtimePromise;
  }

  /** Indlæser en ekstern GLTF/GLB-model og normaliserer størrelsen til ansigtets bredde (100 enheder). */
  function loadGltfModel(rt, url, { targetWidth = 105, offset = [0, 0, 0], rot = [0, 0, 0] }) {
    const { THREE, loader } = rt;
    const holder = new THREE.Group();
    const record = { ready: false, group: holder };
    loader.load(
      url,
      (gltf) => {
        const model = gltf.scene;
        model.rotation.set(rot[0], rot[1], rot[2]);
        model.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(model);
        const size = new THREE.Vector3();
        const center = new THREE.Vector3();
        box.getSize(size);
        box.getCenter(center);
        const span = Math.max(size.x, 0.0001);
        const s = targetWidth / span;
        model.scale.multiplyScalar(s);
        model.position.set(
          -center.x * s + offset[0],
          -center.y * s + offset[1],
          -center.z * s + offset[2]
        );
        holder.add(model);
        record.ready = true;
      },
      undefined,
      (err) => {
        record.failed = true;
        rt.log('error', 'filter-3d-model', { url, message: String(err) });
      }
    );
    return record;
  }

  /** Procedurel 3D PBR-guldkrone med ædelsten. */
  function buildCrown3D(THREE) {
    const group = new THREE.Group();
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xffc940,
      metalness: 0.85,
      roughness: 0.22
    });
    const bandMat = new THREE.MeshStandardMaterial({
      color: 0xc98a12,
      metalness: 0.82,
      roughness: 0.3
    });

    // Hovedbånd (let konisk cylinder)
    const band = new THREE.Mesh(new THREE.CylinderGeometry(48, 43, 24, 32, 1, true), goldMat);
    band.material.side = THREE.DoubleSide;
    band.position.y = 14;
    group.add(band);

    // Øverste og nederste kantring
    const lowerRim = new THREE.Mesh(new THREE.TorusGeometry(43, 3.2, 12, 36), bandMat);
    lowerRim.rotation.x = Math.PI / 2;
    lowerRim.position.y = 3;
    group.add(lowerRim);

    const upperRim = new THREE.Mesh(new THREE.TorusGeometry(47.5, 2.4, 10, 36), bandMat);
    upperRim.rotation.x = Math.PI / 2;
    upperRim.position.y = 25;
    group.add(upperRim);

    // 8 spidser med guldkugler og ædelsten rundt om kronen
    const spikes = 8;
    const gemColors = [0xe81e4a, 0x2488ff, 0x1fd17a, 0x2488ff];
    const gems = [];
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * Math.PI * 2;
      const isFront = i === 0;
      const h = isFront ? 36 : 26;
      const cone = new THREE.Mesh(new THREE.ConeGeometry(9.5, h, 4), goldMat);
      cone.position.set(Math.sin(a) * 46, 25 + h * 0.45, Math.cos(a) * 46);
      cone.rotation.y = a;
      group.add(cone);

      const orb = new THREE.Mesh(new THREE.SphereGeometry(isFront ? 5.2 : 3.8, 12, 10), goldMat);
      orb.position.set(Math.sin(a) * 46, 25 + h * 0.96, Math.cos(a) * 46);
      group.add(orb);

      const gemMat = new THREE.MeshStandardMaterial({
        color: gemColors[i % gemColors.length],
        emissive: gemColors[i % gemColors.length],
        emissiveIntensity: 0.45,
        metalness: 0.25,
        roughness: 0.1
      });
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(isFront ? 6.5 : 4.5, 0), gemMat);
      gem.position.set(Math.sin(a) * 46.5, 14, Math.cos(a) * 46.5);
      group.add(gem);
      gems.push(gem);
    }

    // Mørkerød fløjlspude inde i kronen
    const velvet = new THREE.Mesh(
      new THREE.SphereGeometry(42, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.55),
      new THREE.MeshStandardMaterial({ color: 0x7c1028, roughness: 0.9, metalness: 0.05 })
    );
    velvet.position.y = 6;
    velvet.scale.set(1, 0.72, 1);
    group.add(velvet);

    group.position.set(0, 14, -26);
    group.rotation.x = -0.14;
    return {
      ready: true,
      group,
      animate(now) {
        const pulse = 0.4 + 0.35 * Math.sin(now * 0.005);
        for (const g of gems) g.material.emissiveIntensity = pulse;
      }
    };
  }

  /** Procedurel 3D Cyberpunk VR-visir med lysende holografisk skærm. */
  function buildCyberVisor3D(THREE) {
    const group = new THREE.Group();

    const frameMat = new THREE.MeshStandardMaterial({
      color: 0x161a24,
      metalness: 0.78,
      roughness: 0.25
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x10e8ff,
      emissive: 0x0588b8,
      emissiveIntensity: 0.55,
      metalness: 0.2,
      roughness: 0.08,
      transparent: true,
      opacity: 0.76,
      side: THREE.DoubleSide
    });
    const neonCyan = new THREE.MeshStandardMaterial({
      color: 0x00f6ff,
      emissive: 0x00f6ff,
      emissiveIntensity: 1.4
    });
    const neonPink = new THREE.MeshStandardMaterial({
      color: 0xff2ec8,
      emissive: 0xff2ec8,
      emissiveIntensity: 1.4
    });

    // Krummet visir-glas foran øjnene
    const visorGeo = new THREE.CylinderGeometry(58, 58, 28, 36, 1, true, -Math.PI * 0.46, Math.PI * 0.92);
    const visor = new THREE.Mesh(visorGeo, glassMat);
    visor.position.set(0, 0, -34);
    group.add(visor);

    // Øverste og nederste neon-kant på visiret
    const arcGeo = new THREE.TorusGeometry(58.8, 1.8, 10, 40, Math.PI * 0.92);
    const topBar = new THREE.Mesh(arcGeo, neonCyan);
    topBar.rotation.set(Math.PI / 2, 0, Math.PI * 0.04);
    topBar.position.set(0, 14.5, -34);
    group.add(topBar);

    const botBar = new THREE.Mesh(arcGeo, neonPink);
    botBar.rotation.set(Math.PI / 2, 0, Math.PI * 0.04);
    botBar.position.set(0, -14.5, -34);
    group.add(botBar);

    // Animeret scanner-bjælke der glider hen over visiret
    const scanBar = new THREE.Mesh(new THREE.BoxGeometry(8, 26, 2), neonCyan);
    group.add(scanBar);

    // Side-moduler og hovedbøjle der går bag om hovedet
    for (const side of [-1, 1]) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(11, 11, 8, 18), frameMat);
      pod.rotation.z = Math.PI / 2;
      pod.position.set(side * 56, 0, -28);
      group.add(pod);

      const ring = new THREE.Mesh(new THREE.TorusGeometry(7.5, 1.4, 8, 20), side < 0 ? neonCyan : neonPink);
      ring.rotation.y = Math.PI / 2;
      ring.position.set(side * 60.5, 0, -28);
      group.add(ring);
    }

    const strap = new THREE.Mesh(
      new THREE.TorusGeometry(56, 3.4, 10, 40, Math.PI * 1.15),
      frameMat
    );
    strap.rotation.set(Math.PI / 2, 0, Math.PI * 0.925);
    strap.position.set(0, 0, -34);
    group.add(strap);

    return {
      ready: true,
      group,
      animate(now) {
        const a = Math.sin(now * 0.0032) * 0.9;
        scanBar.position.set(Math.sin(a) * 59.5, 0, -34 + Math.cos(a) * 59.5);
        scanBar.rotation.y = a;
      }
    };
  }

  /** Procedurelle skulpterede 3D-djævlehorn med glødende spidser. */
  function buildHorns3D(THREE) {
    const group = new THREE.Group();
    const hornMat = new THREE.MeshStandardMaterial({
      color: 0xb8121c,
      emissive: 0x420408,
      emissiveIntensity: 0.45,
      metalness: 0.35,
      roughness: 0.24
    });
    const baseMat = new THREE.MeshStandardMaterial({
      color: 0x26080a,
      metalness: 0.5,
      roughness: 0.4
    });

    for (const side of [-1, 1]) {
      // Krummet 3D-horn opbygget af segmenter langs en CatmullRom-kurve
      const curve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(side * 25, 0, -8),
        new THREE.Vector3(side * 42, 18, -2),
        new THREE.Vector3(side * 52, 42, 10),
        new THREE.Vector3(side * 40, 68, 16)
      ]);
      const steps = 16;
      const pts = curve.getPoints(steps);
      for (let i = 0; i < steps; i++) {
        const t0 = i / steps;
        const t1 = (i + 1) / steps;
        const r0 = 12 * Math.pow(1 - t0, 0.72) + 0.8;
        const r1 = 12 * Math.pow(1 - t1, 0.72) + 0.4;
        const segVec = new THREE.Vector3().subVectors(pts[i + 1], pts[i]);
        const segLen = segVec.length();
        const cyl = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, segLen + 1.2, 14), hornMat);
        cyl.position.copy(pts[i]).addScaledVector(segVec, 0.5);
        cyl.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), segVec.clone().normalize());
        group.add(cyl);
      }

      // Mørk horn-ring ved roden
      const collar = new THREE.Mesh(new THREE.TorusGeometry(12.2, 2.6, 10, 20), baseMat);
      collar.position.set(side * 25, 1, -8);
      collar.rotation.set(Math.PI / 2 - 0.3, 0, -side * 0.45);
      group.add(collar);
    }

    return {
      ready: true,
      group,
      animate(now) {
        hornMat.emissiveIntensity = 0.38 + 0.25 * Math.sin(now * 0.0045);
      }
    };
  }

  const SPEC = {
    '3d-glasses': {
      anchor: 'eyes',
      occluderOffset: [0, -14, -46],
      create: (rt) =>
        loadGltfModel(rt, '/filters/models/glasses/scene.gltf', {
          targetWidth: 112,
          offset: [0, -2, -10]
        })
    },
    '3d-clownhat': {
      anchor: 'brow',
      occluderOffset: [0, -48, -42],
      create: (rt) =>
        loadGltfModel(rt, '/filters/models/hat/scene.gltf', {
          targetWidth: 138,
          offset: [0, 32, -26]
        })
    },
    '3d-crown': {
      anchor: 'brow',
      occluderOffset: [0, -48, -42],
      create: (rt) => buildCrown3D(rt.THREE)
    },
    '3d-cyber-visor': {
      anchor: 'eyes',
      occluderOffset: [0, -14, -44],
      create: (rt) => buildCyberVisor3D(rt.THREE)
    },
    '3d-horns': {
      anchor: 'brow',
      occluderOffset: [0, -48, -42],
      create: (rt) => buildHorns3D(rt.THREE)
    }
  };

  function getModel(rt, id) {
    if (!rt.models.has(id)) {
      const def = SPEC[id];
      if (!def) return null;
      const built = def.create(rt);
      // Samme objekt, ikke en kopi: loadGltfModel sætter først `ready`, når filen er hentet.
      rt.models.set(id, Object.assign(built, { anchor: def.anchor, occluderOffset: def.occluderOffset }));
    }
    return rt.models.get(id);
  }

  DWO.ThreeFilters = {
    draw(ctx, modelId, h) {
      if (!runtime) {
        loadRuntime(h.log);
        return;
      }
      if (runtime.failed) return;

      const record = getModel(runtime, modelId);
      if (!record || !record.ready) return;

      const { renderer, scene, camera, root, occluder, modelHost, canvas, tmpMat, tmpPos, tmpQuat, tmpScale, tmpEuler, THREE } = runtime;
      const { width, height, u, pose, matrix, now, fx } = h;
      if (width < 2 || height < 2) return;

      // Skaler 3D-bufferen pænt (maks 1024px) for knivskarp grafik og lav GPU-brug
      const scale = Math.min(1, 1024 / Math.max(width, height));
      const rw = Math.max(2, Math.round(width * scale));
      const rh = Math.max(2, Math.round(height * scale));
      if (canvas.width !== rw || canvas.height !== rh) {
        renderer.setSize(rw, rh, false);
      }

      // Kamera opsættes så z=0 matcher præcis canvas-pixelkoordinaterne 1:1
      camera.aspect = width / height;
      camera.position.set(0, 0, (height / 2) / TAN_HALF_FOV);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      // Udtræk 3D-hovedrotation fra MediaPipes 4x4 matrix (eller fald tilbage til 2D roll)
      if (matrix && matrix.length === 16) {
        tmpMat.fromArray(matrix);
        tmpMat.decompose(tmpPos, tmpQuat, tmpScale);
      } else {
        tmpEuler.set(0, 0, -pose.roll);
        tmpQuat.setFromEuler(tmpEuler);
      }

      // Glid blødt mod mål-rotationen (slerp) så 3D-modellen aldrig dirrer
      if (!fx.quat) fx.quat = tmpQuat.clone();
      else fx.quat.slerp(tmpQuat, Math.min(1, 1 - Math.exp(-h.elapsed / 45)));

      const anchorPx = h.anchorPx(record.anchor);
      root.position.set(anchorPx.x - width / 2, height / 2 - anchorPx.y, 0);
      root.quaternion.copy(fx.quat);
      root.scale.setScalar(u);

      const [ox, oy, oz] = record.occluderOffset;
      occluder.position.set(ox, oy, oz);

      // Udskift aktivt 3D-modelobjekt på scenen
      if (modelHost.children[0] !== record.group) {
        modelHost.clear();
        modelHost.add(record.group);
      }
      if (record.animate) record.animate(now);

      void THREE;
      renderer.render(scene, camera);
      ctx.drawImage(canvas, 0, 0, width, height);
    }
  };
})();
