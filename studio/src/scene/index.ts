import {
  BackSide, BufferGeometry, CanvasTexture, Color, DepthTexture, DoubleSide, Float32BufferAttribute, FrontSide, HalfFloatType, LinearFilter,
  LinearMipmapLinearFilter, LineBasicMaterial, LineSegments, Matrix4, Mesh, MeshBasicMaterial, NoColorSpace, OrthographicCamera,
  PerspectiveCamera, Scene, ShaderMaterial, SphereGeometry, UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderTarget, WebGLRenderer,
} from "three";
import type { IUniform } from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { projectorLux, skyLight, sunPosition, wallLux } from "../light";
import { siteDefaults } from "../light/site";
import { resolveSpec } from "../projectors";
import type { Settings, Vec3, Wall } from "../shared/types";
import { Batch, KINDS, buildSite, type Kind } from "./building";
import { GROUND, LENGTH, PICTURE_H, STEM_DEPTH, onWall, wallNormal } from "./geometry";
import { beam, blendWeight, exposureFor, lampCandela, paddedSlice, whiteLux, type Beam } from "./optics";
import { skyFragment, skyVertex, surfaceFragment, surfaceVertex } from "./shaders";

export type Overlay = "none" | "lux" | "contrast";
export type ViewName = "front" | "corner" | "east" | "audience" | "overview";

/** Reported to the panel. `ms` is time spent in this function, not on the graphics card. */
export interface SceneStats { fps: number; ms: number; pixelRatio: number }
export interface WallLabel { wall: Wall; x: number; y: number; value: number }

export interface StudioScene {
  update(settings: Settings): void;
  setOverlay(overlay: Overlay): void;
  setThrows(visible: boolean): void;
  setView(view: ViewName): void;
  /** Call when the picture canvases have changed. */
  pictureChanged(): void;
  render(timeMs: number): void;
  /** Numbers to print over the heat map, in CSS pixels. Empty when no overlay is on. */
  labels(): WallLabel[];
  /** Jump to the final exposure instead of adapting over half a second. */
  settle(): void;
  stats: SceneStats;
  dispose(): void;
}

/** One colour per projector, shared with the panel. */
export const PROJECTOR_COLOURS = ["#45e6d3", "#ff9566", "#b9a2ff"] as const;

const VIEWS: Record<ViewName, { eye: Vec3; look: Vec3 }> = {
  front: { eye: [LENGTH / 2, 2.1, 29], look: [LENGTH / 2, 2.05, 0] },
  corner: { eye: [41, 1.8, 18.5], look: [27.9, 2.4, 3.4] },
  east: { eye: [LENGTH + 29, 2.1, -LENGTH / 2], look: [LENGTH, 2.05, -LENGTH / 2] },
  audience: { eye: [LENGTH / 2, 1.5, 14], look: [LENGTH / 2, 3.4, 0] },
  overview: { eye: [58, 20, 56], look: [16, 1, 12] },
};

const NEAR = 1, FAR = 200;
const MAX = 3;

interface Active { beam: Beam; black: number; setup: Settings["projectors"][number] }

export function createScene(options: { canvas: HTMLCanvasElement; front: HTMLCanvasElement; east: HTMLCanvasElement }): StudioScene {
  const { canvas } = options;
  const renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  const scene = new Scene();
  const camera = new PerspectiveCamera(40, 16 / 9, 0.1, 900);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.minDistance = 3;
  controls.maxDistance = 110;
  controls.maxPolarAngle = Math.PI * 0.56;

  const picture = (source: HTMLCanvasElement): CanvasTexture => {
    const texture = new CanvasTexture(source);
    // The shader decodes the picture itself, so the canvas values must arrive untouched.
    texture.colorSpace = NoColorSpace;
    texture.minFilter = LinearMipmapLinearFilter;
    texture.magFilter = LinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    return texture;
  };
  const front = picture(options.front), east = picture(options.east);

  const depthTarget = (size: number): WebGLRenderTarget =>
    new WebGLRenderTarget(size, size, { depthTexture: new DepthTexture(size, size, UnsignedIntType) });
  const shadows = [depthTarget(2048), depthTarget(2048), depthTarget(2048)] as const;
  const sunShadow = depthTarget(2048);
  const reflection = new WebGLRenderTarget(960, 540, {
    type: HalfFloatType, generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter,
  });

  const vectors = () => Array.from({ length: MAX }, () => new Vector3());
  const u = {
    uExposure: { value: 0.1 }, uSkyExposure: { value: 0.1 }, uLinear: { value: 0 },
    uSkyLux: { value: 0 }, uZenith: { value: new Vector3(1, 1, 1) }, uHorizon: { value: new Vector3(1, 1, 1) },
    uSkyColor: { value: new Vector3(1, 1, 1) }, uSunDir: { value: new Vector3(0, 1, 0) }, uSunLux: { value: 0 },
    uSunColor: { value: new Vector3(1, 1, 1) }, uGlow: { value: 0 }, uCityGlow: { value: 0 }, uStars: { value: 0 },
    uSunShadow: { value: sunShadow.depthTexture }, uSunMatrix: { value: new Matrix4() },
    uMoonDir: { value: new Vector3(0, 1, 0) }, uMoonLux: { value: 0 },
    uGroundRho: { value: 0.2 }, uWallRho: { value: 0.3 }, uStreet: { value: 0 }, uLamp: { value: 0 }, uWet: { value: 0 }, uHeat: { value: 0 },
    uFront: { value: front }, uEast: { value: east },
    uShadow0: { value: shadows[0].depthTexture }, uShadow1: { value: shadows[1].depthTexture }, uShadow2: { value: shadows[2].depthTexture },
    uCount: { value: 0 }, uPos: { value: vectors() }, uFwd: { value: vectors() }, uRight: { value: vectors() }, uUp: { value: vectors() },
    uRaster: { value: Array.from({ length: MAX }, () => new Vector4()) }, uSlice: { value: Array.from({ length: MAX }, () => new Vector4()) },
    uFlux: { value: [0, 0, 0] }, uBlack: { value: [0, 0, 0] }, uIsEast: { value: [0, 0, 0] },
    uMatrix: { value: Array.from({ length: MAX }, () => new Matrix4()) }, uWallWhite: { value: new Vector2() },
    uReflection: { value: reflection.texture }, uReflectionMatrix: { value: new Matrix4() },
  } satisfies Record<string, IUniform>;

  // Every surface shares the same uniform objects, so one write reaches them all.
  const surface = (kind: Kind): ShaderMaterial => new ShaderMaterial({
    uniforms: u, vertexShader: surfaceVertex, fragmentShader: surfaceFragment, defines: { KIND: KINDS.indexOf(kind) },
    side: kind === "leaf" ? DoubleSide : FrontSide,
  });

  const site = buildSite();
  const meshes = new Map<Kind, Mesh>();
  for (const kind of KINDS) {
    const mesh = new Mesh(site[kind].build(), surface(kind));
    mesh.frustumCulled = false;
    if (!["asphalt", "paint", "citylight"].includes(kind)) mesh.layers.enable(1);
    scene.add(mesh);
    meshes.set(kind, mesh);
  }
  const lot = meshes.get("asphalt")!;

  const dome = new Mesh(new SphereGeometry(600, 32, 16), new ShaderMaterial({
    uniforms: u, vertexShader: skyVertex, fragmentShader: skyFragment, side: BackSide, depthWrite: false,
  }));
  dome.frustumCulled = false;
  dome.renderOrder = -1;
  scene.add(dome);

  const bodies = new Mesh(new BufferGeometry(), surface("trim"));
  bodies.frustumCulled = false;
  const throws = new LineSegments(new BufferGeometry(), new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.8 }));
  throws.frustumCulled = false;
  scene.add(bodies, throws);

  const depthOnly = new MeshBasicMaterial({ side: DoubleSide });
  const lensCamera = new PerspectiveCamera();
  lensCamera.matrixAutoUpdate = false;
  lensCamera.layers.set(1);
  const sunCamera = new OrthographicCamera(-36, 36, 36, -36, 1, 180);
  sunCamera.layers.set(1);
  const mirrorCamera = new PerspectiveCamera();

  let active: Active[] = [];
  let ambient: Record<Wall, number> = { front: 0, east: 0 };
  let overlay: Overlay = "none";
  let showThrows = true;
  let target = { ground: 0.1, sky: 0.1 };
  let shadowKey = "";
  let sunKey = "";
  let cssSize = { width: 0, height: 0 };
  let last = 0;
  let quality = 1;
  const stats: SceneStats = { fps: 0, ms: 0, pixelRatio: 1 };
  const recent: number[] = [];

  function drawDepth(view: PerspectiveCamera | OrthographicCamera, into: WebGLRenderTarget): void {
    scene.overrideMaterial = depthOnly;
    renderer.setRenderTarget(into);
    renderer.render(scene, view);
    renderer.setRenderTarget(null);
    scene.overrideMaterial = null;
  }

  function placeLens(b: Beam): Matrix4 {
    const [x, y, z] = [new Vector3(...b.right), new Vector3(...b.up), new Vector3(...b.forward).negate()];
    lensCamera.matrix.makeBasis(x, y, z).setPosition(...b.position);
    lensCamera.updateMatrixWorld(true);
    lensCamera.projectionMatrix.set(
      b.scale[0], 0, b.shift[0], 0,
      0, b.scale[1], b.shift[1], 0,
      0, 0, -(FAR + NEAR) / (FAR - NEAR), (-2 * FAR * NEAR) / (FAR - NEAR),
      0, 0, -1, 0,
    );
    lensCamera.projectionMatrixInverse.copy(lensCamera.projectionMatrix).invert();
    return new Matrix4().multiplyMatrices(lensCamera.projectionMatrix, lensCamera.matrixWorldInverse);
  }

  function readProjectors(settings: Settings): void {
    active = settings.projectors.slice(0, MAX).flatMap((setup): Active[] => {
      if (!setup.enabled) return [];
      try {
        const spec = resolveSpec(setup);
        const lux = projectorLux(spec, setup);
        if (lux.white <= 0) return [];
        return [{ beam: beam(spec, setup), black: lux.black / lux.white, setup }];
      } catch {
        // Someone may be halfway through typing a value. The panel shows the reason.
        return [];
      }
    });
    u.uCount.value = active.length;
    active.forEach(({ beam: b, black, setup }, i) => {
      u.uPos.value[i]!.set(...b.position);
      u.uFwd.value[i]!.set(...b.forward);
      u.uRight.value[i]!.set(...b.right);
      u.uUp.value[i]!.set(...b.up);
      u.uRaster.value[i]!.set(...b.scale, ...b.shift);
      u.uFlux.value[i] = b.luxAt1m;
      u.uBlack.value[i] = black;
      u.uIsEast.value[i] = setup.wall === "east" ? 1 : 0;
      u.uSlice.value[i]!.set(...setup.slice, Math.max(0, setup.overlap), 0);
    });
    const key = JSON.stringify(active.map((a) => a.beam));
    if (key !== shadowKey) {
      shadowKey = key;
      active.forEach(({ beam: b }, i) => {
        u.uMatrix.value[i]!.copy(placeLens(b));
        drawDepth(lensCamera, shadows[i]!);
      });
      drawProjectors();
    }
    u.uWallWhite.value.set(meanWhite("front"), meanWhite("east"));
  }

  function pictureLux(wall: Wall, along: number, height: number): { white: number; black: number } {
    const point = onWall(wall, along * LENGTH, STEM_DEPTH, height), normal = wallNormal(wall);
    let white = 0, black = 0;
    for (const a of active) {
      if (a.setup.wall !== wall) continue;
      const lux = whiteLux(a.beam, point, normal);
      white += lux * (a.black + (1 - a.black) * blendWeight(a.setup, along));
      black += lux * a.black;
    }
    return { white, black };
  }

  function meanWhite(wall: Wall): number {
    let sum = 0;
    for (let i = 0; i < 24; i++) for (let j = 0; j < 6; j++) sum += pictureLux(wall, (i + 0.5) / 24, ((j + 0.5) / 6) * PICTURE_H).white;
    return sum / 144;
  }

  function drawProjectors(): void {
    const body = new Batch();
    const points: number[] = [], colours: number[] = [];
    active.forEach(({ beam: b, setup }, i) => {
      const [x, y, z] = b.position;
      const turned = setup.wall === "east";
      const box = (across: number, y0: number, y1: number, back: number, ahead: number) => turned
        ? body.box([x - ahead, y0, z - across], [x + back, y1, z + across])
        : body.box([x - across, y0, z - ahead], [x + across, y1, z + back]);
      box(0.45, y - 0.25, y + 0.25, 1.1, -0.05);
      box(0.12, y - 0.12, y + 0.12, 0.05, 0);
      box(0.6, y - 0.32, y - 0.25, 1.25, 0.05);
      for (const side of [-0.5, 0.5]) for (const away of [0.15, 1.05]) {
        const px = turned ? x + away : x + side, pz = turned ? z + side : z + away;
        body.box([px - 0.03, GROUND, pz - 0.03], [px + 0.03, y - 0.32, pz + 0.03]);
      }

      const tint = new Color(PROJECTOR_COLOURS[i % PROJECTOR_COLOURS.length]);
      const line = (a: Vec3, c: Vec3) => {
        points.push(...a, ...c);
        colours.push(tint.r, tint.g, tint.b, tint.r, tint.g, tint.b);
      };
      const out = turned ? x - LENGTH : z;
      const corner = (rx: number, ry: number): Vec3 => {
        const sx = ((rx + b.shift[0]) / b.scale[0]) * out, sy = ((ry + b.shift[1]) / b.scale[1]) * out;
        return [0, 1, 2].map((k) => b.position[k]! + b.forward[k]! * out + b.right[k]! * sx + b.up[k]! * sy) as Vec3;
      };
      const raster = [corner(-1, 1), corner(1, 1), corner(1, -1), corner(-1, -1)];
      const [from, to] = paddedSlice(setup);
      const covered = ([[from, PICTURE_H], [to, PICTURE_H], [to, 0], [from, 0]] as const)
        .map(([at, height]) => onWall(setup.wall, at * LENGTH, STEM_DEPTH + 0.05, height));
      raster.forEach((p, k) => { line(b.position, p); line(p, raster[(k + 1) % 4]!); });
      covered.forEach((p, k) => line(p, covered[(k + 1) % 4]!));
    });
    bodies.geometry.dispose();
    bodies.geometry = body.build();
    throws.geometry.dispose();
    throws.geometry = new BufferGeometry();
    throws.geometry.setAttribute("position", new Float32BufferAttribute(points, 3));
    throws.geometry.setAttribute("color", new Float32BufferAttribute(colours, 3));
  }

  function update(settings: Settings): void {
    const { conditions, view } = settings;
    const light = skyLight(conditions);
    const sun = sunPosition(conditions.date, conditions.time);
    const walls = { front: wallLux(conditions, "front"), east: wallLux(conditions, "east") };
    ambient = { front: walls.front.total, east: walls.east.total };
    const clear = conditions.weather === "clear";

    u.uSkyLux.value = light.sky.horizontalLux;
    u.uSkyColor.value.set(...light.sky.color);
    u.uZenith.value.set(...light.sky.zenith);
    u.uHorizon.value.set(...light.sky.horizon);
    u.uSunDir.value.set(...sun.direction);
    u.uSunLux.value = light.sun.lux;
    u.uSunColor.value.set(...light.sun.color);
    u.uMoonDir.value.set(...light.moon.direction);
    u.uMoonLux.value = light.moon.lux;
    u.uGlow.value = conditions.weather === "overcast" ? 0 : 2.2 * Math.max(0, 1 - Math.abs(sun.elevation + 2) / 14);
    u.uCityGlow.value = 0.002 * conditions.streetLux * (conditions.weather === "overcast" ? 2 : 1);
    u.uStars.value = clear && sun.elevation < -9 ? 0.05 : 0;
    u.uGroundRho.value = conditions.wetGround ? siteDefaults.wetGroundReflectance : siteDefaults.groundReflectance;
    u.uWallRho.value = conditions.wallReflectance;
    u.uStreet.value = Math.max(0, conditions.streetLux);
    u.uLamp.value = walls.front.lamps > 0 ? lampCandela(walls.front.lamps) : 0;
    u.uWet.value = conditions.wetGround ? 1 : 0;

    const key = light.sun.lux > 0 ? sun.direction.map((n) => n.toFixed(4)).join() : "";
    if (key && key !== sunKey) {
      const centre = new Vector3(LENGTH / 2, 3, -8);
      sunCamera.position.copy(centre).addScaledVector(u.uSunDir.value, 90);
      sunCamera.up.set(0, 1, 0);
      if (Math.abs(sun.direction[1]) > 0.99) sunCamera.up.set(0, 0, -1);
      sunCamera.lookAt(centre);
      sunCamera.updateMatrixWorld(true);
      drawDepth(sunCamera, sunShadow);
      u.uSunMatrix.value.multiplyMatrices(sunCamera.projectionMatrix, sunCamera.matrixWorldInverse);
    }
    sunKey = key;

    readProjectors(settings);

    // What an eye looking at the front wall would adapt to. A picture averages about a fifth of full white.
    const wallL = ((ambient.front + 0.2 * u.uWallWhite.value.x) * conditions.wallReflectance) / Math.PI;
    const groundLux = light.sky.horizontalLux + light.sun.lux * Math.max(0, sun.direction[1]) + conditions.streetLux;
    const skyL = light.sky.horizontalLux / Math.PI;
    const exposure = exposureFor(view.exposure, 0.6 * wallL + 0.2 * skyL + (0.2 * groundLux * 0.1) / Math.PI);
    // At night the eye adapts to the dark sky separately, so the skyline stays visible beside a lit wall.
    const local = 0.06 / Math.max(skyL + u.uCityGlow.value, 1e-3);
    target = { ground: exposure, sky: view.exposure === "eye" && local > exposure ? Math.sqrt(exposure * local) : exposure };
  }

  function resize(): void {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const ratio = Math.min(globalThis.devicePixelRatio || 1, 1.5) * quality;
    if (width === 0 || height === 0) return;
    if (width === cssSize.width && height === cssSize.height && ratio === stats.pixelRatio) return;
    cssSize = { width, height };
    stats.pixelRatio = ratio;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Hold the width of the view, so the building fits whatever shape the window has.
    camera.fov = Math.min(75, Math.max(28, (2 * Math.atan(0.605 / camera.aspect) * 180) / Math.PI));
    camera.updateProjectionMatrix();
    const half = Math.min(960, Math.round((width * ratio) / 2));
    reflection.setSize(half, Math.max(1, Math.round((half * height) / width)));
  }

  function drawReflection(): void {
    mirrorCamera.projectionMatrix.copy(camera.projectionMatrix);
    mirrorCamera.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    mirrorCamera.position.set(camera.position.x, 2 * GROUND - camera.position.y, camera.position.z);
    const ahead = camera.getWorldDirection(new Vector3());
    ahead.y *= -1;
    mirrorCamera.lookAt(ahead.add(mirrorCamera.position));
    mirrorCamera.updateMatrixWorld(true);
    u.uReflectionMatrix.value.multiplyMatrices(mirrorCamera.projectionMatrix, mirrorCamera.matrixWorldInverse);
    dome.position.copy(mirrorCamera.position);
    lot.visible = false;
    throws.visible = false;
    u.uLinear.value = 1;
    renderer.setRenderTarget(reflection);
    renderer.render(scene, mirrorCamera);
    renderer.setRenderTarget(null);
    u.uLinear.value = 0;
    lot.visible = true;
  }

  function watchSpeed(timeMs: number): void {
    recent.push(timeMs);
    while (recent.length > 0 && timeMs - recent[0]! > 2000) recent.shift();
    const span = timeMs - recent[0]!;
    if (span < 1800) return;
    stats.fps = ((recent.length - 1) * 1000) / span;
    // Give up sharpness before smoothness. Never climb back, so the picture does not pump.
    if (stats.fps < 48 && quality > 0.5) {
      quality = Math.max(0.5, quality - 0.15);
      recent.length = 0;
    }
  }

  function render(timeMs: number): void {
    const started = performance.now();
    resize();
    controls.update();
    camera.position.y = Math.max(0.3, camera.position.y);
    const blend = 1 - Math.exp(-Math.min(100, timeMs - last) / 180);
    last = timeMs;
    u.uExposure.value *= (target.ground / u.uExposure.value) ** blend;
    u.uSkyExposure.value *= (target.sky / u.uSkyExposure.value) ** blend;
    if (u.uWet.value > 0) drawReflection();
    dome.position.copy(camera.position);
    throws.visible = showThrows;
    renderer.render(scene, camera);
    stats.ms = performance.now() - started;
    watchSpeed(timeMs);
  }

  function labels(): WallLabel[] {
    if (overlay === "none") return [];
    const out: WallLabel[] = [];
    for (const wall of ["front", "east"] as const) {
      const [nx, , nz] = wallNormal(wall);
      for (const along of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const spot = onWall(wall, along * LENGTH, STEM_DEPTH, 3.25);
        const away = [camera.position.x - spot[0], camera.position.z - spot[2]] as const;
        if (away[0] * nx + away[1] * nz <= 0) continue;
        const at = new Vector3(...spot).project(camera);
        if (Math.abs(at.x) > 0.97 || Math.abs(at.y) > 0.97 || at.z > 1) continue;
        const { white, black } = pictureLux(wall, along, 3.25);
        const value = overlay === "lux" ? ambient[wall] + white : (ambient[wall] + white) / Math.max(ambient[wall] + black, 1e-6);
        out.push({ wall, x: ((at.x + 1) / 2) * cssSize.width, y: ((1 - at.y) / 2) * cssSize.height, value });
      }
    }
    return out;
  }

  function setView(name: ViewName): void {
    const { eye, look } = VIEWS[name];
    camera.position.set(...eye);
    controls.target.set(...look);
    controls.update();
  }
  setView("front");

  return {
    update,
    setOverlay(next) {
      overlay = next;
      u.uHeat.value = next === "lux" ? 1 : next === "contrast" ? 2 : 0;
    },
    setThrows(visible) { showThrows = visible; },
    setView,
    pictureChanged() {
      front.needsUpdate = true;
      if (active.some((a) => a.setup.wall === "east")) east.needsUpdate = true;
    },
    render,
    labels,
    settle() {
      u.uExposure.value = target.ground;
      u.uSkyExposure.value = target.sky;
    },
    stats,
    dispose() {
      controls.dispose();
      for (const t of [...shadows, sunShadow, reflection]) t.dispose();
      renderer.dispose();
    },
  };
}
