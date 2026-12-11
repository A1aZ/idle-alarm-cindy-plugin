import * as THREE from 'three';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { drawSideScreen, height, width } from './artwork.js';
import { desktopHeight, desktopScale, desktopWidth, drawDesktop, drawDesktopPointer } from './desktop.js';
import { alarmAt, breathAt, ease, modeAt } from './timeline.js';

const vertexShader = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const alarmShader = `
  uniform float uAlarm;
  uniform float uMode;
  uniform float uTime;
  varying vec2 vUv;

  float roundedBox(vec2 p, vec2 halfSize, float radius) {
    vec2 d = abs(p) - halfSize + radius;
    return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0) - radius;
  }

  void main() {
    vec2 p = (vUv - 0.5) * vec2(1.66667, 1.0);
    // Same rounded-inner-frame falloff and 2.2 exponent as the native overlay.
    float band = 0.103;
    float d = roundedBox(p, vec2(0.83333, 0.5) - band, band * 0.65);
    float edge = pow(clamp(d / band, 0.0, 1.0), 2.2);
    float rim = smoothstep(0.979, 0.998, max(abs(p.x) / 0.83333, abs(p.y) / 0.5));
    float spread = smoothstep(-0.095, 0.102, d) * 0.22;
    float breath = 0.72 + 0.28 * cos((uTime - 5.55) * (6.283185 / 2.2));
    float alpha = mix(min(1.0, edge + rim * 0.20 + spread), 0.26 + edge * 0.095, uMode);
    vec3 red = mix(vec3(0.77, 0.008, 0.026), vec3(1.0, 0.12, 0.13), rim);
    gl_FragColor = vec4(red, alpha * breath * uAlarm);
    #include <colorspace_fragment>
  }
`;

const backdropShader = `
  varying vec2 vUv;
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(41.27, 289.13))) * 43758.5453);
  }
  void main() {
    vec2 p = vUv - vec2(0.44, 0.56);
    float glow = exp(-dot(p * vec2(3.3, 4.2), p * vec2(3.3, 4.2)));
    float wash = exp(-pow((vUv.x - 0.58 + vUv.y * 0.15) * 3.4, 2.0));
    float grain = (hash(gl_FragCoord.xy) - 0.5) * 0.002;
    vec3 color = vec3(0.003, 0.007, 0.011) + glow * vec3(0.019, 0.036, 0.044);
    color += wash * vec3(0.004, 0.011, 0.015) + grain;
    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

const reflectionShader = `
  varying vec2 vUv;
  uniform float uGlow;
  uniform float uMode;
  void main() {
    vec2 p = (vUv - vec2(0.40, 0.36)) * vec2(9.2, 4.4);
    float spread = exp(-p.x * p.x * 0.36 - p.y * p.y * 0.94);
    vec2 q = vec2(p.x, p.y + 0.22);
    float strip = exp(-pow(q.x / 1.95, 4.0) - pow(q.y / 0.26, 2.0));
    float feather = smoothstep(0.0, 0.16, min(vUv.x, 1.0 - vUv.x))
      * smoothstep(0.0, 0.22, min(vUv.y, 1.0 - vUv.y));
    vec3 color = vec3(0.10, 0.29, 0.32) * (0.105 * spread + 0.065 * strip);
    color += vec3(0.64, 0.006, 0.025) * uGlow *
      (0.18 * spread + 0.22 * strip) * (1.0 - uMode * 0.27);
    gl_FragColor = vec4(color, feather);
    #include <colorspace_fragment>
  }
`;

const shadowShader = `
  varying vec2 vUv;
  void main() {
    vec2 p = abs(vUv * 2.0 - 1.0);
    float edge = pow(p.x, 3.2) + pow(p.y, 3.2);
    float shadow = (1.0 - smoothstep(0.17, 1.0, edge)) * 0.66;
    gl_FragColor = vec4(0.008, 0.015, 0.023, shadow);
    #include <colorspace_fragment>
  }
`;

function texture(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  return { ctx, map };
}

function standard(color, metalness, roughness) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness });
}

function mesh(parent, geometry, material, x, y, z) {
  const object = new THREE.Mesh(geometry, material);
  object.position.set(x, y, z);
  parent.add(object);
  return object;
}

function roundedShape(w, h, r) {
  const x = -w / 2;
  const y = -h / 2;
  const shape = new THREE.Shape();
  shape.moveTo(x + r, y);
  shape.lineTo(x + w - r, y);
  shape.quadraticCurveTo(x + w, y, x + w, y + r);
  shape.lineTo(x + w, y + h - r);
  shape.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  shape.lineTo(x + r, y + h);
  shape.quadraticCurveTo(x, y + h, x, y + h - r);
  shape.lineTo(x, y + r);
  shape.quadraticCurveTo(x, y, x + r, y);
  return shape;
}

function slab(parent, material, w, h, depth, radius, bevel, x, y, z) {
  const geometry = new THREE.ExtrudeGeometry(roundedShape(w, h, radius), {
    depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 3, curveSegments: 8,
  });
  geometry.translate(0, 0, -depth / 2);
  return mesh(parent, geometry, material, x, y, z);
}

function panel(parent, material, w, h, x, y, z) {
  return mesh(parent, new THREE.PlaneGeometry(w, h), material, x, y, z);
}

function addLights(scene) {
  RectAreaLightUniformsLib.init();
  scene.add(new THREE.HemisphereLight(0xc7eaff, 0x354050, 1.57));
  const key = new THREE.DirectionalLight(0xd4edfb, 2.45);
  key.position.set(-1, 5.8, 3);
  scene.add(key);
  const edge = new THREE.DirectionalLight(0x7aa9ca, 2.2);
  edge.position.set(4, 3, -5);
  scene.add(edge);
  const strip = new THREE.RectAreaLight(0xb7dbf5, 4.4, 7, 1.6);
  strip.position.set(-1.5, 5.2, .7);
  strip.lookAt(-.8, .2, .6);
  scene.add(strip);
  const alarm = new THREE.RectAreaLight(0xff1027, 0, 4.05, 1.7);
  alarm.position.set(-.94, 1.95, .20);
  alarm.lookAt(-.94, .03, 2.38);
  scene.add(alarm);
  const bezelGlow = new THREE.PointLight(0xff243b, 0, 4.6, 2);
  bezelGlow.position.set(-.98, .78, .62);
  scene.add(bezelGlow);
  return { alarm, bezelGlow };
}

function addDesk(scene, metal, darkMetal, accentMetal) {
  const desktop = slab(scene, standard(0x273641, .40, .47), 9.16, 4.39, .19, .19, .032, 0, -.10, .68);
  desktop.rotation.x = -Math.PI / 2;
  const rail = slab(scene, darkMetal, 8.91, .145, .07, .04, .013, 0, -.238, 2.80);
  rail.rotation.x = -.09;

  for (const x of [-3.64, 3.64]) slab(scene, darkMetal, .31, 2.4, .35, .11, .014, x, -1.46, .28);

  const keyboard = new THREE.Group();
  keyboard.position.set(-.51, .079, 1.46);
  keyboard.rotation.y = -.045;
  scene.add(keyboard);
  const keyboardShell = slab(keyboard, metal, 2.74, .73, .061, .12, .018, 0, 0, 0);
  keyboardShell.rotation.x = -Math.PI / 2;
  const keyMat = standard(0x22313b, .18, .59);
  const keyGeo = new THREE.BoxGeometry(.132, .032, .115);
  const keycaps = new THREE.InstancedMesh(keyGeo, keyMat, 56);
  const transform = new THREE.Matrix4();
  let cap = 0;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 12; col++) {
      if (row === 4 && col >= 4 && col <= 7) continue;
      transform.makeTranslation((col - 5.5) * .202, .058, (row - 2) * .126);
      keycaps.setMatrixAt(cap++, transform);
    }
  }
  keyboard.add(keycaps);
  mesh(keyboard, new THREE.BoxGeometry(.737, .032, .115), keyMat, 0, .058, .252);
  const mouse = mesh(scene, new THREE.SphereGeometry(.24, 24, 12), accentMetal, 1.5, .061, 1.48);
  mouse.scale.set(.91, .46, 1.45);
  const scroll = mesh(scene, new THREE.BoxGeometry(.035, .022, .075), darkMetal, 1.5, .167, 1.42);
  scroll.rotation.x = .16;

  const mat = new THREE.ShaderMaterial({
    vertexShader, fragmentShader: reflectionShader,
    uniforms: { uGlow: { value: 0 }, uMode: { value: 0 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const reflection = panel(scene, mat, 9.13, 4.36, 0, .032, .68);
  reflection.rotation.x = -Math.PI / 2;
  const shadow = new THREE.ShaderMaterial({
    vertexShader, fragmentShader: shadowShader, transparent: true, depthWrite: false,
  });
  for (const [w, h, x, z] of [[2.29, 1.02, -.88, -.12], [1.2, .76, 2.55, -.66],
    [2.96, 1.01, -.48, 1.49], [.62, .88, 1.53, 1.51]]) {
    const contact = panel(scene, shadow, w, h, x, .035, z);
    contact.rotation.x = -Math.PI / 2;
    contact.renderOrder = 1;
  }
  return mat.uniforms;
}

function addMonitor(scene, materials, display) {
  const { metal, darkMetal, accentMetal } = materials;
  const { x, y, z, w, h, turn, map } = display;
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = turn;
  scene.add(group);

  const foot = slab(group, accentMetal, w * .42, h * .33, .065, .11, .018, 0, .062, -.105);
  foot.rotation.x = -Math.PI / 2;
  const arm = slab(group, metal, w * .105, y - .15, .17, .08, .018, 0, y * .52, -.22);
  arm.rotation.x = -.067;
  slab(group, metal, w + .086, h + .106, .12, .075, .026, 0, y, 0);
  slab(group, darkMetal, w + .039, h + .057, .033, .041, .010, 0, y, .075);
  panel(group, new THREE.MeshBasicMaterial({ map, toneMapped: false }), w, h, 0, y, .105);

  mesh(group, new THREE.SphereGeometry(.011, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0x9bd5c8 }), w * .43, y - h * .5 - .019, .1);
  return group;
}

export function createStudio() {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setSize(width, height, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x111c25);
  const camera = new THREE.PerspectiveCamera(39, width / height, .08, 40);

  const lights = addLights(scene);
  const room = new THREE.ShaderMaterial({ vertexShader, fragmentShader: backdropShader });
  panel(scene, room, 40, 18, 0, 2.5, -6.8);
  const metal = standard(0x7b919d, .68, .31);
  const accentMetal = standard(0x596d7e, .57, .35);
  const darkMetal = standard(0x1c2b35, .45, .43);
  const reflection = addDesk(scene, metal, darkMetal, accentMetal);

  const main = texture(desktopWidth * desktopScale, desktopHeight * desktopScale);
  const side = texture(640, 500);
  const pointer = texture(desktopWidth * desktopScale, desktopHeight * desktopScale);
  const materials = { metal, darkMetal, accentMetal };
  const display = { x: -.91, y: 1.97, z: -.05, w: 4.25, h: 2.55, turn: .035 };
  const monitor = addMonitor(scene, materials, { ...display, map: main.map });
  addMonitor(scene, materials, { x: 2.55, y: 1.72, z: -.57, w: 2.04, h: 1.60, turn: -.24, map: side.map });

  const glowMaterial = new THREE.ShaderMaterial({
    vertexShader, fragmentShader: alarmShader,
    uniforms: { uAlarm: { value: 0 }, uMode: { value: 0 }, uTime: { value: 0 } },
    transparent: true, depthWrite: false,
  });
  const glow = panel(monitor, glowMaterial, display.w, display.h, 0, display.y, .113);
  glow.renderOrder = 2;
  const pointerLayer = panel(monitor, new THREE.MeshBasicMaterial({
    map: pointer.map, transparent: true, depthWrite: false, toneMapped: false,
  }), display.w, display.h, 0, display.y, .123);
  pointerLayer.renderOrder = 3;

  let previousTick = -1;
  let previousLanguage;
  return {
    canvas: renderer.domElement,
    draw(time, mode, language) {
      const angle = time / 16 * Math.PI * 2;
      const reveal = ease(13.23, 14.38, time) * (1 - ease(15.24, 16, time));
      camera.position.set(2.34 + .37 * Math.sin(angle) + reveal * .65,
        2.7 + .14 * (1 - Math.cos(angle)) + reveal * .36, 8.74 + 1.73 * reveal);
      camera.lookAt(.06, 1.28, .1);
      camera.filmOffset = -7.5 * reveal;
      camera.updateProjectionMatrix();

      const intensity = alarmAt(time);
      const breath = intensity * breathAt(time);
      const modeBlend = modeAt(time, mode);
      glowMaterial.uniforms.uAlarm.value = intensity;
      glowMaterial.uniforms.uTime.value = time;
      glowMaterial.uniforms.uMode.value = modeBlend;
      glow.visible = intensity > 0;
      lights.alarm.intensity = 21 * breath * (1 - .3 * modeBlend);
      lights.bezelGlow.intensity = 1.40 * breath * (1 - .3 * modeBlend);
      reflection.uGlow.value = breath;
      reflection.uMode.value = modeBlend;

      const tick = Math.floor(time * 30);
      const languageChanged = language !== previousLanguage;
      if (languageChanged) {
        drawSideScreen(side.ctx, language);
        side.map.needsUpdate = true;
        previousLanguage = language;
      }
      if (tick !== previousTick || languageChanged) {
        previousTick = tick;
        drawDesktop(main.ctx, time, language);
        main.map.needsUpdate = true;
      }
      pointerLayer.visible = time >= 8.72 && time < 10.76;
      if (pointerLayer.visible) {
        drawDesktopPointer(pointer.ctx, time);
        pointer.map.needsUpdate = true;
      }
      renderer.render(scene, camera);
    },
  };
}
