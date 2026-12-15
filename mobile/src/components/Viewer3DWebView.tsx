import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { Colors } from '../theme/tokens';

// React 19.3 + TS 6 compatibility shim for react-native-webview class component typing
const SafeWebView = WebView as unknown as React.ComponentType<
  Record<string, unknown> & { ref?: React.Ref<{ injectJavaScript: (js: string) => void }> }
>;

export interface ViewerStatsEvent {
  x: number;
  y: number;
  z: number;
  triangles: number;
  volumeCm3: number;
  overhangPercent: number;
}

interface Viewer3DWebViewProps {
  modelBase64: string | null;
  format: 'glb' | 'stl' | null;
  bedSizeMm: number;
  wireframe: boolean;
  overhangMode: boolean;
  commandNonce?: { cmd: 'rotateX' | 'rotateY' | 'rotateZ' | 'fit' | 'scale'; value?: number; ts: number } | null;
  onStats?: (stats: ViewerStatsEvent) => void;
  onError?: (message: string) => void;
}

const VIEWER_HTML = `<!DOCTYPE html>
<html lang="it">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body, #canvas-wrap { width: 100%; height: 100%; overflow: hidden; background: #070A0F; touch-action: none; }
</style>
<script type="importmap">
{
  "imports": {
    "three": "https://cdn.jsdelivr.net/npm/three@0.173.0/build/three.module.js",
    "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.173.0/examples/jsm/"
  }
}
</script>
</head>
<body>
<div id="canvas-wrap"></div>
<script type="module">
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const wrap = document.getElementById('canvas-wrap');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070A0F);

const camera = new THREE.PerspectiveCamera(42, window.innerWidth / window.innerHeight, 0.1, 6000);
camera.up.set(0, 0, 1);
camera.position.set(165, -195, 145);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
wrap.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.target.set(0, 0, 20);
controls.update();

scene.add(new THREE.HemisphereLight(0xf1f5f9, 0x1e293b, 0.9));
const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
keyLight.position.set(160, -180, 260);
scene.add(keyLight);
const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.55);
fillLight.position.set(-180, 160, 120);
scene.add(fillLight);

let bedGroup = null;
let currentGeom = null;
let modelMesh = null;
let wireMesh = null;
let wireframeOn = false;
let overhangOn = false;

function buildPlate(sizeMm) {
  if (bedGroup) scene.remove(bedGroup);
  const g = new THREE.Group();
  const h = sizeMm / 2;

  const plane = new THREE.Mesh(
    new THREE.PlaneGeometry(sizeMm, sizeMm),
    new THREE.MeshBasicMaterial({ color: 0x101826, transparent: true, opacity: 0.85, side: THREE.DoubleSide })
  );
  plane.position.z = -0.06;
  g.add(plane);

  const minor = [], major = [];
  const lim = Math.floor(h / 10) * 10;
  for (let i = -lim; i <= lim; i += 10) {
    if (i === 0) continue;
    const dst = i % 50 === 0 ? major : minor;
    dst.push(i, -h, 0, i, h, 0, -h, i, 0, h, i, 0);
  }
  const addLines = (pts, col, op) => {
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    g.add(new THREE.LineSegments(bg, new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: op })));
  };
  addLines(minor, 0x1e293b, 0.65);
  addLines(major, 0x334155, 0.95);
  addLines([-h,-h,0.03, h,-h,0.03, h,-h,0.03, h,h,0.03, h,h,0.03, -h,h,0.03, -h,h,0.03, -h,-h,0.03], 0x38bdf8, 0.55);
  addLines([-h,0,0.04, h,0,0.04], 0xef4444, 0.8);
  addLines([0,-h,0.04, 0,h,0.04], 0x22c55e, 0.8);

  scene.add(g);
  bedGroup = g;
}

buildPlate(180);

function postRN(payload) {
  if (window.ReactNativeWebView) {
    window.ReactNativeWebView.postMessage(JSON.stringify(payload));
  }
}

function centerOnBed(geom) {
  geom.computeBoundingBox();
  const b = geom.boundingBox;
  if (!b) return;
  geom.translate(-(b.min.x + b.max.x) / 2, -(b.min.y + b.max.y) / 2, -b.min.z);
  geom.computeBoundingBox();
  geom.computeVertexNormals();
}

function fitCamera() {
  if (!currentGeom || !currentGeom.boundingBox) return;
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  currentGeom.boundingBox.getCenter(center);
  currentGeom.boundingBox.getSize(size);
  const maxD = Math.max(size.x, size.y, size.z, 35);
  const dist = maxD * 1.95;
  controls.target.copy(center);
  camera.position.set(center.x + dist * 0.85, center.y - dist * 0.95, center.z + dist * 0.72);
  controls.update();
}

function rebuildMeshAndStats() {
  if (!currentGeom) return;
  if (modelMesh) { scene.remove(modelMesh); modelMesh.material.dispose(); }
  if (wireMesh) { scene.remove(wireMesh); wireMesh.material.dispose(); }

  const pos = currentGeom.getAttribute('position');
  const colors = new Float32Array(pos.count * 3);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const ab = new THREE.Vector3(), ac = new THREE.Vector3(), cr = new THREE.Vector3();
  let totalArea = 0, ovArea = 0, volMm3 = 0;

  for (let i = 0; i < pos.count; i += 3) {
    a.fromBufferAttribute(pos, i);
    b.fromBufferAttribute(pos, i + 1);
    c.fromBufferAttribute(pos, i + 2);
    ab.subVectors(b, a); ac.subVectors(c, a); cr.crossVectors(ab, ac);
    const len = cr.length();
    const area = 0.5 * len;
    totalArea += area;
    const bc = new THREE.Vector3().crossVectors(b, c);
    volMm3 += a.dot(bc) / 6;

    const nz = len > 1e-8 ? cr.z / len : 0;
    const maxZ = Math.max(a.z, b.z, c.z);
    const minZ = Math.min(a.z, b.z, c.z);
    let rgb = [0.22, 0.74, 0.97];
    if (maxZ <= 0.45 && nz < -0.5) rgb = [0.14, 0.78, 0.4];
    else if (minZ > 0.35 && nz < -0.866) { rgb = [0.95, 0.25, 0.28]; ovArea += area; }
    else if (minZ > 0.35 && nz < -0.707) { rgb = [0.96, 0.62, 0.08]; }

    for (let k = 0; k < 3; k++) {
      colors[(i + k) * 3] = rgb[0];
      colors[(i + k) * 3 + 1] = rgb[1];
      colors[(i + k) * 3 + 2] = rgb[2];
    }
  }
  currentGeom.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const mat = new THREE.MeshStandardMaterial({
    color: overhangOn ? 0xffffff : 0x38bdf8,
    vertexColors: overhangOn,
    roughness: 0.38,
    metalness: 0.14,
    side: THREE.DoubleSide,
    transparent: wireframeOn,
    opacity: wireframeOn ? 0.34 : 1,
  });
  modelMesh = new THREE.Mesh(currentGeom, mat);
  scene.add(modelMesh);

  wireMesh = new THREE.Mesh(currentGeom, new THREE.MeshBasicMaterial({
    color: 0x0ea5e9,
    wireframe: true,
    transparent: true,
    opacity: 0.5,
    visible: wireframeOn,
  }));
  scene.add(wireMesh);

  const sz = new THREE.Vector3();
  currentGeom.boundingBox.getSize(sz);
  postRN({
    type: 'stats',
    x: Number(sz.x.toFixed(1)),
    y: Number(sz.y.toFixed(1)),
    z: Number(sz.z.toFixed(1)),
    triangles: Math.floor(pos.count / 3),
    volumeCm3: Number((Math.abs(volMm3) / 1000).toFixed(1)),
    overhangPercent: Number(((ovArea / Math.max(totalArea, 1)) * 100).toFixed(1)),
  });
}

function normalizeGeom(raw) {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  const clean = new THREE.BufferGeometry();
  clean.setAttribute('position', g.getAttribute('position').clone());
  clean.computeVertexNormals();
  return clean;
}

function b64ToBuf(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes.buffer;
}

async function loadModel(b64, fmt) {
  try {
    const buf = b64ToBuf(b64);
    let geom = null;
    if (fmt === 'stl') {
      geom = normalizeGeom(new STLLoader().parse(buf));
    } else {
      const loader = new GLTFLoader();
      const gltf = await new Promise((res, rej) => loader.parse(buf, '', res, rej));
      gltf.scene.updateMatrixWorld(true);
      const parts = [];
      gltf.scene.traverse((ch) => {
        if (ch.isMesh && ch.geometry) {
          const g = normalizeGeom(ch.geometry);
          g.applyMatrix4(ch.matrixWorld);
          parts.push(g);
        }
      });
      if (!parts.length) throw new Error('Mesh vuota nel file GLB.');
      geom = parts.length === 1 ? parts[0] : mergeGeometries(parts, false);
      geom.rotateX(Math.PI / 2);
      geom.computeBoundingBox();
      const s = new THREE.Vector3();
      geom.boundingBox.getSize(s);
      const maxD = Math.max(s.x, s.y, s.z);
      if (maxD > 0 && maxD < 5) {
        const f = 80 / maxD;
        geom.scale(f, f, f);
      }
    }
    if (currentGeom) currentGeom.dispose();
    currentGeom = geom;
    centerOnBed(currentGeom);
    rebuildMeshAndStats();
    fitCamera();
  } catch (err) {
    postRN({ type: 'error', message: String(err && err.message ? err.message : err) });
  }
}

window.__handleRNMsg = (msg) => {
  if (msg.type === 'load') {
    loadModel(msg.base64, msg.format);
  } else if (msg.type === 'bed') {
    buildPlate(msg.sizeMm || 180);
  } else if (msg.type === 'flags') {
    wireframeOn = !!msg.wireframe;
    overhangOn = !!msg.overhangMode;
    rebuildMeshAndStats();
  } else if (msg.type === 'cmd' && currentGeom) {
    if (msg.cmd === 'rotateX') { currentGeom.rotateX(Math.PI / 2); centerOnBed(currentGeom); rebuildMeshAndStats(); }
    else if (msg.cmd === 'rotateY') { currentGeom.rotateY(Math.PI / 2); centerOnBed(currentGeom); rebuildMeshAndStats(); }
    else if (msg.cmd === 'rotateZ') { currentGeom.rotateZ(Math.PI / 2); centerOnBed(currentGeom); rebuildMeshAndStats(); }
    else if (msg.cmd === 'fit') { fitCamera(); }
    else if (msg.cmd === 'scale' && msg.value > 1) {
      const sz = new THREE.Vector3();
      currentGeom.boundingBox.getSize(sz);
      const cur = Math.max(sz.x, sz.y, sz.z);
      if (cur > 0.01) {
        const f = msg.value / cur;
        currentGeom.scale(f, f, f);
        centerOnBed(currentGeom);
        rebuildMeshAndStats();
        fitCamera();
      }
    }
  }
};

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function animate() {
  requestAnimationFrame(animate);
  controls.update();
  renderer.render(scene, camera);
}
animate();
postRN({ type: 'ready' });
</script>
</body>
</html>`;

export const Viewer3DWebView: React.FC<Viewer3DWebViewProps> = ({
  modelBase64,
  format,
  bedSizeMm,
  wireframe,
  overhangMode,
  commandNonce,
  onStats,
  onError,
}) => {
  const webRef = useRef<{ injectJavaScript: (js: string) => void } | null>(null);
  const readyRef = useRef<boolean>(false);

  const sendToWeb = (payload: Record<string, unknown>) => {
    if (!webRef.current || !readyRef.current) return;
    const js = `window.__handleRNMsg && window.__handleRNMsg(${JSON.stringify(payload)}); true;`;
    webRef.current.injectJavaScript(js);
  };

  useEffect(() => {
    if (modelBase64 && format) {
      sendToWeb({ type: 'load', base64: modelBase64, format });
    }
  }, [modelBase64, format]);

  useEffect(() => {
    sendToWeb({ type: 'bed', sizeMm: bedSizeMm });
  }, [bedSizeMm]);

  useEffect(() => {
    sendToWeb({ type: 'flags', wireframe, overhangMode });
  }, [wireframe, overhangMode]);

  useEffect(() => {
    if (commandNonce) {
      sendToWeb({ type: 'cmd', cmd: commandNonce.cmd, value: commandNonce.value });
    }
  }, [commandNonce]);

  const source = useMemo(() => ({ html: VIEWER_HTML }), []);

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const msg = JSON.parse(event.nativeEvent.data);
      if (msg.type === 'ready') {
        readyRef.current = true;
        sendToWeb({ type: 'bed', sizeMm: bedSizeMm });
        sendToWeb({ type: 'flags', wireframe, overhangMode });
        if (modelBase64 && format) {
          sendToWeb({ type: 'load', base64: modelBase64, format });
        }
      } else if (msg.type === 'stats' && onStats) {
        onStats({
          x: msg.x,
          y: msg.y,
          z: msg.z,
          triangles: msg.triangles,
          volumeCm3: msg.volumeCm3,
          overhangPercent: msg.overhangPercent,
        });
      } else if (msg.type === 'error' && onError) {
        onError(msg.message || 'Errore rendering 3D');
      }
    } catch {
      // ignore non-json message
    }
  };

  return (
    <View style={styles.wrap}>
      <SafeWebView
        ref={webRef}
        source={source}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        scrollEnabled={false}
        bounces={false}
        onMessage={handleMessage}
        style={styles.webview}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
  webview: {
    flex: 1,
    backgroundColor: Colors.bg,
  },
});
