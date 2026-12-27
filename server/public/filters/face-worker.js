'use strict';

/**
 * Finder ansigtspunkter i én billedramme ad gangen, uden for overlayets hovedtråd.
 * Alt hentes fra den lokale server; intet billede forlader maskinen.
 */
const BASE = '/vendor/mediapipe';
let landmarker = null;

// Biblioteket er pakket som CommonJS; en klassisk worker giver det blot et `exports`.
self.exports = {};
self.module = { exports: self.exports };
importScripts(`${BASE}/vision_bundle.cjs`);
const { FaceLandmarker, FilesetResolver } = self.module.exports;

(async () => {
  const files = await FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  landmarker = await FaceLandmarker.createFromOptions(files, {
    baseOptions: { modelAssetPath: '/vendor/face_landmarker.task', delegate: 'CPU' },
    runningMode: 'IMAGE',
    numFaces: 1
  });
  self.postMessage({ type: 'ready' });
})().catch((err) => self.postMessage({ type: 'error', message: String((err && err.message) || err) }));

self.onmessage = ({ data }) => {
  const { id, bitmap } = data;
  let points = null;
  try {
    const face = landmarker.detect(bitmap).faceLandmarks[0];
    if (face) {
      points = new Float32Array(face.length * 3);
      face.forEach((p, i) => points.set([p.x, p.y, p.z], i * 3));
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
  bitmap.close();
  self.postMessage({ type: 'face', id, points }, points ? [points.buffer] : []);
};
