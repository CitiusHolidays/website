import {
  AddEquation,
  BufferAttribute,
  BufferGeometry,
  CustomBlending,
  DataTexture,
  DataUtils,
  DynamicDrawUsage,
  HalfFloatType,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  NoColorSpace,
  NormalBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OneMinusSrcColorFactor,
  OrthographicCamera,
  PerspectiveCamera,
  RedFormat,
  RepeatWrapping,
  RGFormat,
  Scene,
  ShaderMaterial,
  type ShaderMaterialParameters,
  Texture,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { clamp, eyeOf, FIELD_OF_VIEW, pixelsPerUnit } from "./camera";
import { readLampModel } from "./lampModel";
import {
  CLAY_LAMP,
  FLAG,
  FLAME,
  HALO,
  LIGHT_ON_WATER,
  MIRRORED_FLAME,
  RING,
  ROUTE,
  SHADOW,
  WATER,
  WAVE_SLOPE,
} from "./shaders";
import type { DrawingTrouble, LampDrawing, LampFrame } from "./types";

const NIGHT_WATER = 0x03_1a_45;
const FOG_COLOUR = [0.012, 0.05, 0.19] as const;
const WAVE_SIZE = 256;
const LIGHT_MAP_SIZE = 512;
/** Lamps farther than this many radii (squared) lend each other no light. */
const NEIGHBOUR_REACH = 90;
const SHARPEST = 2;
/** A frame slower than this counts as slow. Twenty-five in a row ask for something lighter. */
const SLOW_FRAME_MS = 27;
const SLOW_FRAMES = 24;

const LAMP_FILE = new URL("./assets/lamp.glb", import.meta.url);
const WAVE_FILE = new URL("./assets/waves.bin", import.meta.url);
const MOON_FILE = new URL("./assets/lamp-moon.webp", import.meta.url);
const FLAME_FILE = new URL("./assets/lamp-flame.webp", import.meta.url);

async function readBytes(url: URL) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error("Part of the map did not arrive");
  }
  return await response.arrayBuffer();
}

async function readPicture(url: URL) {
  const picture = new Image();
  picture.src = url.href;
  await picture.decode();
  return picture;
}

/** The files the scene is made of. They are fetched once and then kept by the browser. */
export async function loadSceneParts() {
  const [lamp, waves, moon, flame] = await Promise.all([
    readBytes(LAMP_FILE),
    readBytes(WAVE_FILE),
    readPicture(MOON_FILE),
    readPicture(FLAME_FILE),
  ]);
  return { flame, model: readLampModel(lamp), moon, waves: new Int8Array(waves) };
}

export type SceneParts = Awaited<ReturnType<typeof loadSceneParts>>;

function bakedTexture(picture: HTMLImageElement) {
  const texture = new Texture(picture);
  texture.colorSpace = NoColorSpace;
  texture.flipY = false;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

function waveTexture(waves: Int8Array) {
  const slopes = Uint16Array.from(waves, (slope) => DataUtils.toHalfFloat(slope / 127));
  const texture = new DataTexture(slopes, WAVE_SIZE, WAVE_SIZE, RGFormat, HalfFloatType);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

const LAYER = { depthWrite: false, transparent: true } as const;
/** Adds light the way a second exposure would, without burning out. */
const SCREEN = {
  ...LAYER,
  blendDst: OneMinusSrcColorFactor,
  blendEquation: AddEquation,
  blending: CustomBlending,
  blendSrc: OneFactor,
} as const;

function squareGeometry(geometry: BufferGeometry) {
  const corners = new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]);
  geometry.setAttribute("position", new BufferAttribute(corners, 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

const changing = (length: number) => {
  const attribute = new InstancedBufferAttribute(new Float32Array(length * 4), 4);
  attribute.setUsage(DynamicDrawUsage);
  return attribute;
};

/** The scene: every lamp is drawn in one call, and so is each kind of light. */
function buildScene({ flame, model, moon, waves }: SceneParts, lampCount: number) {
  const lightMap = new WebGLRenderTarget(LIGHT_MAP_SIZE, LIGHT_MAP_SIZE, {
    depthBuffer: false,
    format: RedFormat,
    magFilter: LinearFilter,
    minFilter: LinearFilter,
    type: HalfFloatType,
  });
  const uniforms = {
    uBoost: { value: 1 },
    uCam: { value: new Vector3() },
    uField: { value: lightMap.texture },
    uFlame: { value: bakedTexture(flame) },
    uFog: { value: new Vector4(...FOG_COLOUR, 30) },
    uFwd: { value: new Vector2(0, 1) },
    uLive: { value: 0 },
    uMoon: { value: bakedTexture(moon) },
    uPx: { value: 0.05 },
    uRect: { value: new Vector4(0, 0, 30, 1) },
    uRight: { value: new Vector3(1, 0, 0) },
    uSlope: { value: WAVE_SLOPE },
    uTime: { value: 0 },
    uUp: { value: new Vector3() },
    uW: { value: 0.05 },
    uWave: { value: waveTexture(waves) },
  };
  const placed = changing(lampCount);
  const lights = changing(lampCount);
  const rings = changing(lampCount + 1);
  const ways = changing(lampCount);
  const geometries: BufferGeometry[] = [];
  const materials: ShaderMaterial[] = [];
  const main = new Scene();
  const fromAbove = new Scene();

  const add = (
    geometry: BufferGeometry,
    look: ShaderMaterialParameters,
    order: number,
    scene = main
  ) => {
    const material = new ShaderMaterial({ ...look, uniforms });
    const mesh = new Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = order;
    geometries.push(geometry);
    materials.push(material);
    scene.add(mesh);
  };
  const perLamp = (geometry: InstancedBufferGeometry) => {
    geometry.setAttribute("iA", placed);
    geometry.setAttribute("iB", lights);
    geometry.instanceCount = lampCount;
    return geometry;
  };
  const lampSquare = () => {
    const geometry = new InstancedBufferGeometry();
    squareGeometry(geometry);
    return perLamp(geometry);
  };
  const markSquare = (name: string, marks: InstancedBufferAttribute) => {
    const geometry = new InstancedBufferGeometry();
    squareGeometry(geometry);
    geometry.setAttribute(name, marks);
    geometry.instanceCount = 0;
    return geometry;
  };

  const lampGeometry = perLamp(new InstancedBufferGeometry());
  lampGeometry.setAttribute("position", new BufferAttribute(model.positions, 3));
  lampGeometry.setAttribute("normal", new BufferAttribute(model.normals, 3));
  lampGeometry.setAttribute("uv", new BufferAttribute(model.uvs, 2));
  lampGeometry.setIndex(new BufferAttribute(model.indices, 1));
  const ringGeometry = markSquare("iR", rings);
  const flagGeometry = markSquare("iR", rings);
  const wayGeometry = markSquare("iS", ways);

  const sum = { ...SCREEN, blendDst: OneFactor, depthTest: false } as const;
  add(lampSquare(), { ...LIGHT_ON_WATER, ...sum }, 0, fromAbove);
  add(squareGeometry(new BufferGeometry()), WATER, -10);
  add(lampGeometry, CLAY_LAMP, 0);
  add(lampSquare(), { ...SHADOW, ...LAYER, blending: NormalBlending }, 1);
  add(lampSquare(), { ...MIRRORED_FLAME, ...SCREEN }, 2);
  add(wayGeometry, { ...ROUTE, ...LAYER }, 3);
  add(ringGeometry, { ...RING, ...LAYER }, 4);
  add(lampSquare(), { ...HALO, ...SCREEN, depthTest: false }, 6);
  add(lampSquare(), { ...FLAME, ...SCREEN, blendDst: OneMinusSrcAlphaFactor }, 7);
  add(flagGeometry, { ...FLAG, ...LAYER, depthTest: false }, 8);

  return {
    dispose() {
      for (const item of [...geometries, ...materials]) {
        item.dispose();
      }
      for (const texture of [uniforms.uFlame, uniforms.uMoon, uniforms.uWave]) {
        texture.value.dispose();
      }
      lightMap.dispose();
    },
    flagGeometry,
    fromAbove,
    lightMap,
    lights,
    main,
    placed,
    ringGeometry,
    rings,
    uniforms,
    wayGeometry,
    ways,
  };
}

type LampScene = ReturnType<typeof buildScene>;

/** Light that lamps throw on each other. It is worked out for lit lamps only. */
function neighbourLight({ lamps, radius, x, z }: LampFrame, index: number, burning: number[]) {
  let light = 0;
  for (const other of burning) {
    if (other !== index) {
      const apart = ((x[index] - x[other]) ** 2 + (z[index] - z[other]) ** 2) / radius ** 2;
      if (apart < NEIGHBOUR_REACH) {
        light += lamps[other].glow / (1 + apart * 0.32);
      }
    }
  }
  return light;
}

function placeLamps(scene: LampScene, frame: LampFrame) {
  const { lamps, radius, x, z } = frame;
  const burning = lamps.flatMap((lamp, index) => (lamp.glow > 0.01 ? [index] : []));
  for (const [index, lamp] of lamps.entries()) {
    scene.placed.setXYZW(index, x[index], z[index], lamp.yaw, radius);
    scene.lights.setXYZW(
      index,
      lamp.glow,
      neighbourLight(frame, index, burning),
      lamp.dimmed ? 0 : 1,
      lamp.seed
    );
  }
  scene.placed.needsUpdate = true;
  scene.lights.needsUpdate = true;
}

function placeMarks(scene: LampScene, { chosen, planned, radius, route, x, z }: LampFrame) {
  let marks = 0;
  for (const index of planned) {
    scene.rings.setXYZW(marks, x[index], z[index], radius, 0);
    marks += 1;
  }
  if (chosen !== null) {
    scene.rings.setXYZW(marks, x[chosen], z[chosen], radius, 1);
    marks += 1;
  }
  scene.rings.needsUpdate = true;
  scene.ringGeometry.instanceCount = marks;
  scene.flagGeometry.instanceCount = marks;

  let ways = 0;
  const gap = radius * 2.1;
  for (const [from, to] of route) {
    const across = x[to] - x[from];
    const along = z[to] - z[from];
    const length = Math.hypot(across, along);
    if (length > gap * 2.4) {
      const [stepX, stepZ] = [(across / length) * gap, (along / length) * gap];
      scene.ways.setXYZW(ways, x[from] + stepX, z[from] + stepZ, x[to] - stepX, z[to] - stepZ);
      ways += 1;
    }
  }
  scene.ways.needsUpdate = true;
  scene.wayGeometry.instanceCount = ways;
}

/** Whether this browser can draw the scene well. A software-drawn or very small one cannot. */
export function canDraw3d() {
  const memory = "deviceMemory" in navigator ? Number(navigator.deviceMemory) : Number.NaN;
  if (memory < 2) {
    return false;
  }
  const context = document
    .createElement("canvas")
    .getContext("webgl2", { failIfMajorPerformanceCaveat: true });
  const canGlow = Boolean(
    context?.getExtension("EXT_color_buffer_float") ??
      context?.getExtension("EXT_color_buffer_half_float")
  );
  context?.getExtension("WEBGL_lose_context")?.loseContext();
  return canGlow;
}

export interface LiveDrawing extends LampDrawing {
  /** Gets the graphics card ready in the background, so that the first frame does not stall. */
  warmUp: () => Promise<void>;
}

export function createDrawing3d(
  parts: SceneParts,
  lampCount: number,
  onTrouble: (trouble: DrawingTrouble) => void
): LiveDrawing {
  const canvas = document.createElement("canvas");
  const renderer = new WebGLRenderer({
    antialias: true,
    canvas,
    failIfMajorPerformanceCaveat: true,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = LinearSRGBColorSpace;
  renderer.autoClear = false;
  const scene = buildScene(parts, lampCount);
  const { uniforms } = scene;
  const above = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.1, 500);
  const target = new Vector3();
  let sharpness = Math.min(window.devicePixelRatio || 1, SHARPEST);
  let size = { height: 0, width: 0 };
  let slowFrames = 0;
  let calmer = false;

  const onLost = (event: Event) => {
    event.preventDefault();
    onTrouble("lost");
  };
  canvas.addEventListener("webglcontextlost", onLost);

  const applySize = () => {
    renderer.setPixelRatio(sharpness);
    renderer.setSize(size.width, size.height, false);
  };

  const aim = ({ camera: view }: LampFrame) => {
    const eye = eyeOf(view);
    camera.aspect = view.width / view.height;
    camera.near = eye.away * 0.15;
    camera.far = eye.away * 6;
    camera.position.set(eye.x, eye.y, eye.z);
    camera.lookAt(target.set(view.x, 0, view.z));
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    camera.projectionMatrix.elements[8] = -view.shiftX;
    camera.projectionMatrix.elements[9] = -view.shiftY;
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();

    const unit = pixelsPerUnit(view.height, eye.away);
    const closeness = clamp(0, 1 - Math.log(view.zoom) / Math.log(5), 1);
    uniforms.uBoost.value = 1 + 0.45 * closeness;
    uniforms.uCam.value.copy(camera.position);
    uniforms.uFog.value.w = eye.away;
    uniforms.uPx.value = 1 / unit / sharpness;
    uniforms.uRect.value.set(view.x, view.z, Math.min(26, 30 / view.zoom + 3), 1);
    uniforms.uUp.value.set(0, Math.cos(eye.pitch), -Math.sin(eye.pitch));
    uniforms.uW.value = 1.3 / unit;
  };

  /** A slower device gets fewer pixels first, then still water, then the still picture. */
  const watchPace = (elapsed: number) => {
    if (elapsed === 0) {
      return;
    }
    slowFrames = elapsed > SLOW_FRAME_MS ? slowFrames + 1 : Math.max(0, slowFrames - 0.5);
    if (slowFrames <= SLOW_FRAMES) {
      return;
    }
    slowFrames = 0;
    if (sharpness > 1) {
      sharpness = Math.max(1, sharpness - 0.5);
      applySize();
    } else {
      onTrouble(calmer ? "too-slow" : "slow");
      calmer = true;
    }
  };

  return {
    canvas,
    dispose() {
      canvas.removeEventListener("webglcontextlost", onLost);
      scene.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
    draw(frame) {
      if (size.width === 0) {
        return;
      }
      aim(frame);
      uniforms.uLive.value = frame.motion;
      uniforms.uTime.value = frame.time;
      if (frame.moved || frame.lightChanged) {
        placeLamps(scene, frame);
        placeMarks(scene, frame);
      }
      if (frame.moved || frame.lightChanged || frame.motion > 0) {
        renderer.setRenderTarget(scene.lightMap);
        renderer.setClearColor(0, 1);
        renderer.clear();
        renderer.render(scene.fromAbove, above);
        renderer.setRenderTarget(null);
      }
      renderer.setClearColor(NIGHT_WATER, 1);
      renderer.clear();
      renderer.render(scene.main, camera);
      watchPace(frame.elapsed);
    },
    kind: "3d",
    resize(width, height) {
      size = { height, width };
      applySize();
    },
    async warmUp() {
      await renderer.compileAsync(scene.main, camera);
      await renderer.compileAsync(scene.fromAbove, above);
    },
  };
}
