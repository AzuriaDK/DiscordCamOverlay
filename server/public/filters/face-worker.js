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
    numFaces: 1,
    outputFaceBlendshapes: true,
    outputFacialTransformationMatrixes: true
  });
  self.postMessage({ type: 'ready' });
})().catch((err) => self.postMessage({ type: 'error', message: String((err && err.message) || err) }));

self.onmessage = ({ data }) => {
  const { id, bitmap } = data;
  let points = null;
  let matrix = null;
  let shapes = null;
  try {
    const result = landmarker.detect(bitmap);
    const face = result.faceLandmarks && result.faceLandmarks[0];
    if (face) {
      points = new Float32Array(face.length * 3);
      face.forEach((p, i) => points.set([p.x, p.y, p.z], i * 3));
      const rawMatrix = result.facialTransformationMatrixes && result.facialTransformationMatrixes[0];
      if (rawMatrix && rawMatrix.data && rawMatrix.data.length === 16) {
        matrix = new Float32Array(rawMatrix.data);
      }
      const rawShapes = result.faceBlendshapes && result.faceBlendshapes[0] && result.faceBlendshapes[0].categories;
      if (rawShapes) {
        shapes = {};
        for (const cat of rawShapes) {
          if (cat.score > 0.01) shapes[cat.categoryName] = cat.score;
        }
      }
    }
  } catch (err) {
    self.postMessage({ type: 'error', message: String((err && err.message) || err) });
  }
  bitmap.close();
  const transfer = [];
  if (points) transfer.push(points.buffer);
  if (matrix) transfer.push(matrix.buffer);
  self.postMessage({ type: 'face', id, points, matrix, shapes }, transfer);
};
