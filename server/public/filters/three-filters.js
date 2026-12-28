'use strict';

/**
 * 3D-ansigtsfiltre med Three.js:
 *  - Importerede GLTF/GLB-modeller (mind-ar-js briller/hat + Google MediaPipe 3D Vaskebjørn med 52 ARKit-blendshapes)
 *  - Procedurelle 3D PBR-rekvisitter og fulde 3D-dyre-/robothoveder med levende mimik
 * Bruger én delt offscreen Three.js WebGLRenderer til alle deltagere og lazy-loader Three.js.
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
      const [THREE, { GLTFLoader }, { MeshoptDecoder }] = await Promise.all([
        import('/vendor/three/build/three.module.js'),
        import('/vendor/three/examples/jsm/loaders/GLTFLoader.js'),
        import('/vendor/three/examples/jsm/libs/meshopt_decoder.module.js')
      ]);

      const loader = new GLTFLoader();
      if (MeshoptDecoder) loader.setMeshoptDecoder(MeshoptDecoder);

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
      const keyLight = new THREE.DirectionalLight(0xfff6ea, 1.85);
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
        loader,
        canvas,
        renderer,
        scene,
        camera,
        root,
        occluder,
        modelHost,
        models: new Map(), // id -> { ready, group, anchor, occluderOffset, hideOccluder, morphMeshes, animate }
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

  /** Indlæser en ekstern GLTF/GLB-model, normaliserer bredden og finder evt. ARKit-blendshape meshes. */
  function loadGltfModel(rt, url, { targetWidth = 105, offset = [0, 0, 0], rot = [0, 0, 0], boostShapes = {} }) {
    const { THREE, loader } = rt;
    const holder = new THREE.Group();
    const record = { ready: false, group: holder, morphMeshes: [], boostShapes };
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
        model.traverse((obj) => {
          if (obj.isMesh && obj.morphTargetDictionary && obj.morphTargetInfluences) {
            record.morphMeshes.push(obj);
          }
        });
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
    const goldMat = new THREE.MeshStandardMaterial({ color: 0xffc940, metalness: 0.85, roughness: 0.22 });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0xc98a12, metalness: 0.82, roughness: 0.3 });

    const band = new THREE.Mesh(new THREE.CylinderGeometry(48, 43, 24, 32, 1, true), goldMat);
    band.material.side = THREE.DoubleSide;
    band.position.y = 14;
    group.add(band);

    const lowerRim = new THREE.Mesh(new THREE.TorusGeometry(43, 3.2, 12, 36), bandMat);
    lowerRim.rotation.x = Math.PI / 2;
    lowerRim.position.y = 3;
    group.add(lowerRim);

    const upperRim = new THREE.Mesh(new THREE.TorusGeometry(47.5, 2.4, 10, 36), bandMat);
    upperRim.rotation.x = Math.PI / 2;
    upperRim.position.y = 25;
    group.add(upperRim);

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
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x161a24, metalness: 0.78, roughness: 0.25 });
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
    const neonCyan = new THREE.MeshStandardMaterial({ color: 0x00f6ff, emissive: 0x00f6ff, emissiveIntensity: 1.4 });
    const neonPink = new THREE.MeshStandardMaterial({ color: 0xff2ec8, emissive: 0xff2ec8, emissiveIntensity: 1.4 });

    const visor = new THREE.Mesh(
      new THREE.CylinderGeometry(58, 58, 28, 36, 1, true, -Math.PI * 0.46, Math.PI * 0.92),
      glassMat
    );
    visor.position.set(0, 0, -34);
    group.add(visor);

    const arcGeo = new THREE.TorusGeometry(58.8, 1.8, 10, 40, Math.PI * 0.92);
    const topBar = new THREE.Mesh(arcGeo, neonCyan);
    topBar.rotation.set(Math.PI / 2, 0, Math.PI * 0.04);
    topBar.position.set(0, 14.5, -34);
    group.add(topBar);

    const botBar = new THREE.Mesh(arcGeo, neonPink);
    botBar.rotation.set(Math.PI / 2, 0, Math.PI * 0.04);
    botBar.position.set(0, -14.5, -34);
    group.add(botBar);

    const scanBar = new THREE.Mesh(new THREE.BoxGeometry(8, 26, 2), neonCyan);
    group.add(scanBar);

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

    const strap = new THREE.Mesh(new THREE.TorusGeometry(56, 3.4, 10, 40, Math.PI * 1.15), frameMat);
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
    const baseMat = new THREE.MeshStandardMaterial({ color: 0x26080a, metalness: 0.5, roughness: 0.4 });

    for (const side of [-1, 1]) {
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

  // --- Fulde 3D-dyre- og karakterhoveder med levende mimik --------------------

  /** 3D Robot-hoved med LED-øjne der blinker, talende equalizer-mund og roterende antenne. */
  function buildRobotHead3D(THREE) {
    const group = new THREE.Group();
    const metalMat = new THREE.MeshStandardMaterial({ color: 0xb9c4d4, metalness: 0.78, roughness: 0.28 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x202632, metalness: 0.6, roughness: 0.35 });
    const accentMat = new THREE.MeshStandardMaterial({ color: 0xe64838, metalness: 0.5, roughness: 0.3 });
    const cyanLed = new THREE.MeshStandardMaterial({ color: 0x00f6ff, emissive: 0x00f6ff, emissiveIntensity: 1.5 });
    const mouthLed = new THREE.MeshStandardMaterial({ color: 0x38ff8c, emissive: 0x38ff8c, emissiveIntensity: 1.3 });

    const skull = new THREE.Mesh(new THREE.BoxGeometry(118, 128, 102), metalMat);
    skull.position.set(0, 4, -22);
    group.add(skull);

    // Mørk frontskærm
    const faceplate = new THREE.Mesh(new THREE.BoxGeometry(98, 92, 8), darkMat);
    faceplate.position.set(0, 2, 29);
    group.add(faceplate);

    // LED-øjne (skalerer i Y når man blinker)
    const eyeL = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 6, 20), cyanLed);
    eyeL.rotation.x = Math.PI / 2;
    eyeL.position.set(-24, 18, 33);
    group.add(eyeL);

    const eyeR = eyeL.clone();
    eyeR.position.x = 24;
    group.add(eyeR);

    // Bevægelig øjenbrynsbjælke
    const browBar = new THREE.Mesh(new THREE.BoxGeometry(82, 7, 7), accentMat);
    browBar.position.set(0, 36, 35);
    group.add(browBar);

    // 7 equalizer-bjælker som mund (reagerer på jawOpen!)
    const bars = [];
    for (let i = 0; i < 7; i++) {
      const bar = new THREE.Mesh(new THREE.BoxGeometry(7.5, 10, 6), mouthLed);
      bar.position.set((i - 3) * 11, -22, 33);
      group.add(bar);
      bars.push(bar);
    }

    // Øre-møtrikker + antenne med lysende kugle
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.CylinderGeometry(18, 18, 14, 16), accentMat);
      ear.rotation.z = Math.PI / 2;
      ear.position.set(side * 64, 4, -18);
      group.add(ear);
    }
    const antennaGroup = new THREE.Group();
    antennaGroup.position.set(0, 68, -20);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(3, 4.5, 34, 12), metalMat);
    rod.position.y = 17;
    antennaGroup.add(rod);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(9, 14, 12), accentMat);
    bulb.material = new THREE.MeshStandardMaterial({ color: 0xff3b30, emissive: 0xff2020, emissiveIntensity: 1.2 });
    bulb.position.y = 37;
    antennaGroup.add(bulb);
    group.add(antennaGroup);

    return {
      ready: true,
      group,
      animate(now, shapes, pose) {
        const blinkL = Math.max(0.08, 1 - (shapes.eyeBlinkLeft || 0) * 1.15);
        const blinkR = Math.max(0.08, 1 - (shapes.eyeBlinkRight || 0) * 1.15);
        eyeL.scale.set(1, 1, blinkL);
        eyeR.scale.set(1, 1, blinkR);

        browBar.position.y = 36 + (shapes.browInnerUp || 0) * 10;

        const jaw = Math.max(shapes.jawOpen || 0, (pose ? pose.open : 0) * 2.2);
        for (let i = 0; i < bars.length; i++) {
          const centerWeight = 1 - Math.abs(i - 3) * 0.2;
          const wave = 0.55 + 0.45 * Math.sin(now * 0.018 + i * 1.1);
          bars[i].scale.y = 0.45 + jaw * 3.2 * centerWeight * wave;
        }
        antennaGroup.rotation.z = Math.sin(now * 0.004) * 0.14;
        bulb.material.emissiveIntensity = 0.6 + 0.9 * (0.5 + 0.5 * Math.sin(now * 0.008));
      }
    };
  }

  /** 3D Frø-hoved med blinkende topøjne, kæbe + rød tunge der åbner sig og oppustelige kinder. */
  function buildFrogHead3D(THREE) {
    const group = new THREE.Group();
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x4fc947, roughness: 0.38, metalness: 0.05 });
    const bellyMat = new THREE.MeshStandardMaterial({ color: 0xbef288, roughness: 0.5 });
    const cheekMat = new THREE.MeshStandardMaterial({ color: 0xff8ea6, roughness: 0.45 });
    const whiteMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.12 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x101318, roughness: 0.1 });
    const mouthInside = new THREE.MeshStandardMaterial({ color: 0x9c1c36, roughness: 0.5 });
    const tongueMat = new THREE.MeshStandardMaterial({ color: 0xff6289, roughness: 0.35 });

    // Øvre hoved + brede kinder
    const upper = new THREE.Mesh(new THREE.SphereGeometry(62, 26, 20), greenMat);
    upper.scale.set(1.22, 0.88, 0.95);
    upper.position.set(0, 4, -18);
    group.add(upper);

    // Kæbe der roterer ned ved jawOpen
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, -18, -14);
    const lowerJaw = new THREE.Mesh(new THREE.SphereGeometry(56, 22, 16), bellyMat);
    lowerJaw.scale.set(1.16, 0.45, 0.92);
    lowerJaw.position.set(0, -14, 10);
    jawPivot.add(lowerJaw);

    const cavity = new THREE.Mesh(new THREE.SphereGeometry(48, 18, 14), mouthInside);
    cavity.scale.set(1.1, 0.36, 0.84);
    cavity.position.set(0, -6, 16);
    jawPivot.add(cavity);

    const tongue = new THREE.Mesh(new THREE.CylinderGeometry(11, 13, 44, 14), tongueMat);
    tongue.rotation.x = Math.PI / 2;
    tongue.position.set(0, -6, 36);
    jawPivot.add(tongue);
    group.add(jawPivot);

    // Store udstående frøøjne + øjenlåg der blinker
    const lids = [];
    for (const side of [-1, 1]) {
      const bump = new THREE.Mesh(new THREE.SphereGeometry(24, 18, 16), greenMat);
      bump.position.set(side * 38, 52, 4);
      group.add(bump);

      const eye = new THREE.Mesh(new THREE.SphereGeometry(18, 18, 14), whiteMat);
      eye.position.set(side * 38, 52, 16);
      group.add(eye);

      const pupil = new THREE.Mesh(new THREE.SphereGeometry(9.5, 14, 12), darkMat);
      pupil.position.set(side * 38, 52, 29);
      group.add(pupil);

      const lid = new THREE.Mesh(
        new THREE.SphereGeometry(19.2, 16, 12, 0, Math.PI * 2, 0, Math.PI * 0.55),
        greenMat
      );
      lid.position.set(side * 38, 52, 16);
      lid.rotation.x = -Math.PI * 0.5;
      group.add(lid);
      lids.push(lid);
    }

    // Kinder der puster sig op ved smil / cheekPuff
    const cheeks = [];
    for (const side of [-1, 1]) {
      const cheek = new THREE.Mesh(new THREE.SphereGeometry(15, 14, 12), cheekMat);
      cheek.position.set(side * 56, -8, 22);
      group.add(cheek);
      cheeks.push(cheek);
    }

    return {
      ready: true,
      group,
      animate(_now, shapes, pose) {
        const jaw = Math.max(shapes.jawOpen || 0, (pose ? pose.open : 0) * 2.2);
        jawPivot.rotation.x = Math.min(0.75, jaw * 0.95);
        tongue.visible = jaw > 0.18;
        tongue.scale.set(1, 0.5 + jaw * 1.4, 0.4);
        lids[0].rotation.x = -Math.PI * 0.5 + (shapes.eyeBlinkLeft || 0) * Math.PI * 0.48;
        lids[1].rotation.x = -Math.PI * 0.5 + (shapes.eyeBlinkRight || 0) * Math.PI * 0.48;
        const puff = 1 + (shapes.cheekPuff || 0) * 0.75 + ((shapes.mouthSmileLeft || 0) + (shapes.mouthSmileRight || 0)) * 0.2;
        for (const c of cheeks) c.scale.setScalar(puff);
      }
    };
  }

  /** 3D Gummand-hoved med klappende næb ved jawOpen og blinkende øjne. */
  function buildDuckHead3D(THREE) {
    const group = new THREE.Group();
    const yellowMat = new THREE.MeshStandardMaterial({ color: 0xffd524, roughness: 0.25, metalness: 0.05 });
    const beakMat = new THREE.MeshStandardMaterial({ color: 0xff6e1a, roughness: 0.3, metalness: 0.05 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x111318, roughness: 0.08 });
    const shineMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.5 });

    const head = new THREE.Mesh(new THREE.SphereGeometry(68, 26, 22), yellowMat);
    head.scale.set(1.06, 1.04, 1.0);
    head.position.set(0, 6, -16);
    group.add(head);

    // Top-fjer
    const tuft = new THREE.Group();
    tuft.position.set(0, 74, -12);
    for (let i = -1; i <= 1; i++) {
      const feather = new THREE.Mesh(new THREE.ConeGeometry(8, 24, 10), yellowMat);
      feather.position.set(i * 9, 10, 0);
      feather.rotation.z = -i * 0.32;
      tuft.add(feather);
    }
    group.add(tuft);

    // Øjne
    const eyes = [];
    for (const side of [-1, 1]) {
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(side * 30, 22, 42);
      eyeGroup.add(new THREE.Mesh(new THREE.SphereGeometry(12, 16, 14), darkMat));
      const shine = new THREE.Mesh(new THREE.SphereGeometry(3.8, 10, 8), shineMat);
      shine.position.set(-4, 4, 9.5);
      eyeGroup.add(shine);
      group.add(eyeGroup);
      eyes.push(eyeGroup);
    }

    // Øvre + bevægeligt nedre andenæb
    const upperBeak = new THREE.Mesh(new THREE.SphereGeometry(34, 20, 14), beakMat);
    upperBeak.scale.set(1.15, 0.38, 1.28);
    upperBeak.position.set(0, -10, 56);
    group.add(upperBeak);

    const lowerBeakPivot = new THREE.Group();
    lowerBeakPivot.position.set(0, -16, 36);
    const lowerBeak = new THREE.Mesh(new THREE.SphereGeometry(30, 18, 14), beakMat);
    lowerBeak.scale.set(1.05, 0.32, 1.18);
    lowerBeak.position.set(0, -4, 18);
    lowerBeakPivot.add(lowerBeak);
    group.add(lowerBeakPivot);

    return {
      ready: true,
      group,
      animate(now, shapes, pose) {
        const jaw = Math.max(shapes.jawOpen || 0, (pose ? pose.open : 0) * 2.2);
        lowerBeakPivot.rotation.x = Math.min(0.68, jaw * 0.9);
        eyes[0].scale.y = Math.max(0.08, 1 - (shapes.eyeBlinkLeft || 0) * 1.15);
        eyes[1].scale.y = Math.max(0.08, 1 - (shapes.eyeBlinkRight || 0) * 1.15);
        tuft.rotation.z = Math.sin(now * 0.005) * 0.1;
      }
    };
  }

  /** 3D Katte-hoved med vippende ører, smaragdgrønne katteøjne og talende kæbe. */
  function buildCatHead3D(THREE) {
    const group = new THREE.Group();
    const furMat = new THREE.MeshStandardMaterial({ color: 0xf49d4b, roughness: 0.55, metalness: 0.02 });
    const creamMat = new THREE.MeshStandardMaterial({ color: 0xfff0db, roughness: 0.6 });
    const pinkMat = new THREE.MeshStandardMaterial({ color: 0xff8ea8, roughness: 0.4 });
    const eyeMat = new THREE.MeshStandardMaterial({ color: 0x26d86c, emissive: 0x0f5c2a, emissiveIntensity: 0.35, roughness: 0.12 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x101216, roughness: 0.1 });

    const head = new THREE.Mesh(new THREE.SphereGeometry(66, 26, 22), furMat);
    head.scale.set(1.12, 0.98, 0.96);
    head.position.set(0, 4, -18);
    group.add(head);

    // Snude-puder
    for (const side of [-1, 1]) {
      const muzzle = new THREE.Mesh(new THREE.SphereGeometry(19, 16, 14), creamMat);
      muzzle.position.set(side * 16, -18, 42);
      group.add(muzzle);
    }
    const nose = new THREE.Mesh(new THREE.ConeGeometry(8, 10, 3), pinkMat);
    nose.rotation.x = Math.PI;
    nose.position.set(0, -8, 54);
    group.add(nose);

    // Spidse ører der vipper
    const ears = [];
    for (const side of [-1, 1]) {
      const earPivot = new THREE.Group();
      earPivot.position.set(side * 44, 54, -8);
      const outer = new THREE.Mesh(new THREE.ConeGeometry(24, 48, 4), furMat);
      outer.position.y = 18;
      outer.rotation.y = Math.PI / 4;
      earPivot.add(outer);
      const inner = new THREE.Mesh(new THREE.ConeGeometry(15, 34, 4), pinkMat);
      inner.position.set(0, 16, 6);
      inner.rotation.y = Math.PI / 4;
      earPivot.add(inner);
      earPivot.rotation.z = -side * 0.32;
      group.add(earPivot);
      ears.push(earPivot);
    }

    // Katteøjne med lodrette pupiller
    const eyes = [];
    for (const side of [-1, 1]) {
      const eyeGroup = new THREE.Group();
      eyeGroup.position.set(side * 28, 14, 40);
      eyeGroup.add(new THREE.Mesh(new THREE.SphereGeometry(14, 16, 14), eyeMat));
      const slit = new THREE.Mesh(new THREE.BoxGeometry(4.5, 19, 6), darkMat);
      slit.position.z = 11.5;
      eyeGroup.add(slit);
      group.add(eyeGroup);
      eyes.push(eyeGroup);
    }

    // Bevægelig underkæbe + knurhår
    const jawPivot = new THREE.Group();
    jawPivot.position.set(0, -24, 24);
    const chin = new THREE.Mesh(new THREE.SphereGeometry(18, 14, 12), creamMat);
    chin.scale.set(1.2, 0.65, 0.9);
    chin.position.set(0, -8, 12);
    jawPivot.add(chin);
    group.add(jawPivot);

    const whiskerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4 });
    for (const side of [-1, 1]) {
      for (const dy of [-6, 0, 6]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 0.6, 48, 6), whiskerMat);
        w.rotation.z = Math.PI / 2 - side * (dy * 0.025);
        w.position.set(side * 48, -16 + dy, 38);
        group.add(w);
      }
    }

    return {
      ready: true,
      group,
      animate(now, shapes, pose) {
        const jaw = Math.max(shapes.jawOpen || 0, (pose ? pose.open : 0) * 2.2);
        jawPivot.rotation.x = Math.min(0.6, jaw * 0.85);
        eyes[0].scale.y = Math.max(0.08, 1 - (shapes.eyeBlinkLeft || 0) * 1.15);
        eyes[1].scale.y = Math.max(0.08, 1 - (shapes.eyeBlinkRight || 0) * 1.15);
        const brow = (shapes.browInnerUp || 0) * 0.2;
        ears[0].rotation.z = 0.32 + brow + Math.sin(now * 0.003) * 0.04;
        ears[1].rotation.z = -0.32 - brow - Math.sin(now * 0.003 + 1) * 0.04;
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
    },
    '3d-raccoon': {
      anchor: 'head',
      hideOccluder: true,
      create: (rt) =>
        loadGltfModel(rt, '/filters/models/raccoon/raccoon_head.glb', {
          targetWidth: 158,
          offset: [0, 6, 4],
          boostShapes: { jawOpen: 1.15, eyeBlinkLeft: 1.15, eyeBlinkRight: 1.15 }
        })
    },
    '3d-robot': {
      anchor: 'head',
      hideOccluder: true,
      create: (rt) => buildRobotHead3D(rt.THREE)
    },
    '3d-frog': {
      anchor: 'head',
      hideOccluder: true,
      create: (rt) => buildFrogHead3D(rt.THREE)
    },
    '3d-duck': {
      anchor: 'head',
      hideOccluder: true,
      create: (rt) => buildDuckHead3D(rt.THREE)
    },
    '3d-cat': {
      anchor: 'head',
      hideOccluder: true,
      create: (rt) => buildCatHead3D(rt.THREE)
    }
  };

  function getModel(rt, id) {
    if (!rt.models.has(id)) {
      const def = SPEC[id];
      if (!def) return null;
      const built = def.create(rt);
      // Samme objekt, ikke en kopi: loadGltfModel sætter først `ready`, når filen er hentet.
      rt.models.set(
        id,
        Object.assign(built, {
          anchor: def.anchor,
          occluderOffset: def.occluderOffset || [0, 0, -45],
          hideOccluder: Boolean(def.hideOccluder)
        })
      );
    }
    return rt.models.get(id);
  }

  /** Styrer ARKit 52-blendshapes direkte på enhver GLTF/GLB-model med morph targets. */
  function applyBlendshapes(record, shapes, fx, k) {
    if (!record.morphMeshes || !record.morphMeshes.length) return;
    fx.smoothShapes ||= {};
    for (const mesh of record.morphMeshes) {
      const dict = mesh.morphTargetDictionary;
      const inf = mesh.morphTargetInfluences;
      for (const [name, idx] of Object.entries(dict)) {
        const boost = (record.boostShapes && record.boostShapes[name]) || 1;
        const target = Math.min(1, (shapes[name] || 0) * boost);
        const prev = fx.smoothShapes[name] ?? target;
        const next = prev + (target - prev) * k;
        fx.smoothShapes[name] = next;
        inf[idx] = next;
      }
    }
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

      const { renderer, scene, camera, root, occluder, modelHost, canvas, tmpMat, tmpPos, tmpQuat, tmpScale, tmpEuler } = runtime;
      const { width, height, u, pose, matrix, shapes, now, elapsed, fx } = h;
      if (width < 2 || height < 2) return;

      const scale = Math.min(1, 1024 / Math.max(width, height));
      const rw = Math.max(2, Math.round(width * scale));
      const rh = Math.max(2, Math.round(height * scale));
      if (canvas.width !== rw || canvas.height !== rh) {
        renderer.setSize(rw, rh, false);
      }

      camera.aspect = width / height;
      camera.position.set(0, 0, (height / 2) / TAN_HALF_FOV);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();

      if (matrix && matrix.length === 16) {
        tmpMat.fromArray(matrix);
        tmpMat.decompose(tmpPos, tmpQuat, tmpScale);
      } else {
        tmpEuler.set(0, 0, -pose.roll);
        tmpQuat.setFromEuler(tmpEuler);
      }

      const k = Math.min(1, 1 - Math.exp(-elapsed / 45));
      if (!fx.quat) fx.quat = tmpQuat.clone();
      else fx.quat.slerp(tmpQuat, k);

      const anchorPx = h.anchorPx(record.anchor);
      root.position.set(anchorPx.x - width / 2, height / 2 - anchorPx.y, 0);
      root.quaternion.copy(fx.quat);
      root.scale.setScalar(u);

      occluder.visible = !record.hideOccluder;
      if (occluder.visible) {
        const [ox, oy, oz] = record.occluderOffset;
        occluder.position.set(ox, oy, oz);
      }

      if (modelHost.children[0] !== record.group) {
        modelHost.clear();
        modelHost.add(record.group);
      }

      applyBlendshapes(record, shapes || {}, fx, Math.min(1, 1 - Math.exp(-elapsed / 35)));
      if (record.animate) record.animate(now, shapes || {}, pose);

      renderer.render(scene, camera);
      ctx.drawImage(canvas, 0, 0, width, height);
    }
  };
})();
