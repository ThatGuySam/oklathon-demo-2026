// One lighting model for every surface. Light adds up in lux, turns into cd/m², and a single exposure makes the screen.
// The projector and lamp formulas repeat optics.ts, which is where they are tested.
import { BEAM_BOTTOM, CANOPY, GROUND, LENGTH, PANELS, PICTURE_H, PITCH, ROOF, STEM_DEPTH, STEM_ROOT } from "./geometry";

const f = (n: number): string => (Number.isInteger(n) ? `${n}.0` : `${n}`);

const constants = /* glsl */ `
#define PI 3.14159265
#define LENGTH ${f(LENGTH)}
#define PICTURE_H ${f(PICTURE_H)}
#define STEM_DEPTH ${f(STEM_DEPTH)}
#define STEM_ROOT ${f(STEM_ROOT)}
#define BEAM_BOTTOM ${f(BEAM_BOTTOM)}
#define CANOPY ${f(CANOPY)}
#define ROOF ${f(ROOF)}
#define GROUND ${f(GROUND)}
#define HALF_PITCH ${f(PITCH / 2)}
#define LAMPS ${PANELS}
`;

const display = /* glsl */ `
uniform float uExposure;
uniform float uSkyExposure;
uniform float uLinear; // 1 while drawing the reflection, which must stay in cd/m²

vec3 toScreen(vec3 luminance, float exposure, float toe) {
  if (uLinear > 0.5) return luminance;
  vec3 x = luminance * exposure;
  // A dark scene looks flat on a lit screen, so shadows get a film-like toe. The curve is the same at every hour.
  float grey = dot(x, vec3(0.2126, 0.7152, 0.0722));
  x *= pow(clamp(grey / 0.3, 0.001, 1.0), toe);
  // Straight up to 0.7, then a soft shoulder, so bright picture areas keep their colour a little longer.
  vec3 y = mix(x, 0.7 + 0.3 * (1.0 - exp(-(x - 0.7) / 0.3)), step(0.7, x));
  vec3 s = mix(12.92 * y, 1.055 * pow(max(y, 0.0), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, y));
  float dither = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5;
  return s + dither / 255.0;
}
`;

const noise = /* glsl */ `
float hash(vec3 p) {
  p = fract(p * 0.3183099 + 0.1);
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float value(vec3 p) {
  vec3 i = floor(p), t = fract(p);
  t = t * t * (3.0 - 2.0 * t);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), t.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), t.x), t.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), t.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), t.x), t.y), t.z);
}
float fbm(vec3 p) { return 0.55 * value(p) + 0.3 * value(p * 2.1 + 7.3) + 0.15 * value(p * 4.3 + 3.1); }
`;

const sky = /* glsl */ `
uniform float uSkyLux;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uSunDir;
uniform float uSunLux;
uniform vec3 uSunColor;
uniform float uGlow;      // scenery only: how strongly the horizon brightens toward a low sun
uniform float uCityGlow;  // scenery only, cd/m². It adds no light to the wall
uniform float uStars;

vec3 skyLuminance(vec3 dir) {
  float h = clamp(dir.y, 0.0, 1.0);
  vec3 base = mix(uHorizon * 1.25, uZenith * 0.8, pow(h, 0.45));
  vec2 flat_ = normalize(dir.xz + 1e-5), sun = normalize(uSunDir.xz + 1e-5);
  float toward = pow(max(dot(flat_, sun), 0.0), 3.0) * exp(-h * 5.0);
  vec3 c = uSkyLux / PI * base * (1.0 + uGlow * toward);
  c += uCityGlow * vec3(0.55, 0.78, 2.1) * (0.35 + 0.65 * exp(-h * 2.5));
  c += uCityGlow * vec3(1.5, 0.75, 0.5) * exp(-h * 9.0);
  return c;
}
`;

export const surfaceVertex = /* glsl */ `
varying vec3 vP;
varying vec3 vN;
void main() {
  vP = position;
  vN = normal;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const surfaceFragment = /* glsl */ `
precision highp float;
varying vec3 vP;
varying vec3 vN;
${constants}
${display}
${noise}
${sky}
uniform sampler2D uSunShadow;
uniform mat4 uSunMatrix;
uniform vec3 uMoonDir;
uniform float uMoonLux;
uniform vec3 uSkyColor;
uniform float uGroundRho;
uniform float uWallRho;
uniform float uStreet;
uniform float uLamp; // candela each
uniform float uWet;
uniform float uHeat; // 0 off, 1 lux, 2 contrast, 3 raw lux for measuring

uniform sampler2D uFront;
uniform sampler2D uEast;
uniform sampler2D uShadow0;
uniform sampler2D uShadow1;
uniform sampler2D uShadow2;
uniform int uCount;
uniform vec3 uPos[3];
uniform vec3 uFwd[3];
uniform vec3 uRight[3];
uniform vec3 uUp[3];
uniform vec4 uRaster[3];  // scale xy, shift xy
uniform float uFlux[3];
uniform float uBlack[3];  // black light as a share of white
uniform float uIsEast[3];
uniform vec4 uSlice[3];   // slice from, to, overlap, unused
uniform mat4 uMatrix[3];
uniform vec2 uWallWhite;  // average projected white on each wall, for bounced light

float unshadowed(sampler2D map, mat4 matrix, vec3 p, float bias) {
  vec4 q = matrix * vec4(p, 1.0);
  vec3 c = q.xyz / q.w * 0.5 + 0.5;
  if (any(lessThan(c, vec3(0.0))) || any(greaterThan(c, vec3(1.0)))) return 1.0;
  vec2 size = vec2(textureSize(map, 0));
  vec2 at = c.xy * size - 0.5, cell = floor(at), t = at - cell;
  vec4 lit;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(float(i & 1), float(i >> 1));
    lit[i] = step(c.z - bias, textureLod(map, (cell + o + 0.5) / size, 0.0).r);
  }
  return mix(mix(lit.x, lit.y, t.x), mix(lit.z, lit.w, t.x), t.y);
}

float ramp(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }

/** Adds one projector's light. levels.x is its lux with a white picture, levels.y with a black one. */
vec3 projector(int i, sampler2D shadow, vec3 p, vec3 n, inout vec2 levels) {
  vec3 d = p - uPos[i];
  float depth = dot(d, uFwd[i]);
  if (depth < 0.5) return vec3(0.0);
  vec2 r = vec2(dot(d, uRight[i]), dot(d, uUp[i])) / depth * uRaster[i].xy - uRaster[i].zw;
  if (max(abs(r.x), abs(r.y)) > 1.0) return vec3(0.0);
  float lux = uFlux[i] / (depth * depth) * max(-dot(d, n), 0.0) / depth;
  if (lux <= 0.0) return vec3(0.0);
  lux *= unshadowed(shadow, uMatrix[i], p + n * 0.02, 0.00002);
  if (lux <= 0.0) return vec3(0.0);

  // The corners are taken as lined up on the wall. So follow the ray to the stem faces and read the picture there.
  bool east = uIsEast[i] > 0.5;
  float reach = east ? (LENGTH + STEM_DEPTH - uPos[i].x) / d.x : (STEM_DEPTH - uPos[i].z) / d.z;
  vec3 q = uPos[i] + d * reach;
  vec2 uv = vec2((east ? -q.z : q.x) / LENGTH, q.y / PICTURE_H);
  vec4 s = uSlice[i];
  float half_ = s.z * 0.5;
  float from = s.x > 0.0 ? s.x - half_ : 0.0, to = s.y < 1.0 ? s.y + half_ : 1.0;
  float share = 0.0;
  vec3 picture = vec3(0.0);
  if (uv.x >= from && uv.x <= to && uv.y >= 0.0 && uv.y <= 1.0) {
    share = 1.0;
    if (s.z > 0.0) {
      if (s.x > 0.0) share *= ramp((uv.x - from) / s.z);
      if (s.y < 1.0) share *= ramp((to - uv.x) / s.z);
    }
    picture = pow(east ? texture2D(uEast, uv).rgb : texture2D(uFront, uv).rgb, vec3(2.2));
  }
  levels += lux * vec2(uBlack[i] + (1.0 - uBlack[i]) * share, uBlack[i]);
  return lux * (uBlack[i] + (1.0 - uBlack[i]) * share * picture);
}

float lamps(vec3 p, vec3 n) {
  float sum = 0.0;
  for (int k = 0; k < LAMPS; k++) {
    vec3 lamp = vec3((float(k) * 4.0 + 2.0) * HALF_PITCH, 7.42, 0.96);
    vec3 d = lamp - p;
    float facing = dot(d, n);
    if (facing <= 0.0) continue;
    float across = abs(d.x);
    if (across > HALF_PITCH) {
      vec3 at = mix(lamp, p, HALF_PITCH / across);
      if ((at.y > BEAM_BOTTOM && at.z < CANOPY) || at.z < STEM_DEPTH) continue;
    }
    float r2 = dot(d, d);
    sum += facing / (r2 * sqrt(r2));
  }
  return sum * uLamp;
}

/** Share of the sky dome that reaches a surface. The canopy and the building hide the rest. */
float openSky(vec3 p, vec3 n) {
  float open = 0.5 + 0.5 * n.y;
  bool along = p.x > -0.2 && p.x < LENGTH + 0.3;
  if (along && p.z > -0.3 && p.z < CANOPY && p.y < ROOF - 0.05) {
    float rise = max(BEAM_BOTTOM - p.y, 0.0), run = CANOPY - max(p.z, 0.0);
    float under = rise / sqrt(rise * rise + CANOPY * CANOPY);
    if (n.y > 0.5) return 0.5 * (1.0 - run / sqrt(run * run + BEAM_BOTTOM * BEAM_BOTTOM));
    return open * under * (abs(n.x) > 0.5 ? 0.55 : 1.0);
  }
  if (n.y > 0.5 && along && p.z >= CANOPY) {
    float run = p.z - CANOPY;
    return 0.5 * (1.0 + run / sqrt(run * run + ROOF * ROOF));
  }
  return open;
}

/** Projected light that leaves the walls and lands on the ground, the canopy and the stem sides. */
vec3 bounced(vec3 p, vec3 n) {
  vec3 sum = vec3(0.0);
  float ground = max(n.y, 0.0), under = max(-n.y, 0.0), side = 1.0 - abs(n.y);
  if (uWallWhite.x > 0.0 && p.z > -0.05) {
    float z = max(p.z, 0.0);
    float seen = 0.5 * (1.0 - z / sqrt(z * z + 60.0)) * smoothstep(-6.0, 4.0, p.x) * smoothstep(LENGTH + 6.0, LENGTH - 4.0, p.x);
    vec3 mean = pow(textureLod(uFront, vec2(clamp(p.x / LENGTH, 0.02, 0.98), n.y < -0.5 ? 0.75 : 0.35), 8.0).rgb, vec3(2.2));
    sum += uWallWhite.x * uWallRho * mean * seen * (ground + 0.6 * under + 0.35 * side * abs(n.x));
  }
  if (uWallWhite.y > 0.0 && p.x > LENGTH - 0.05) {
    float x = p.x - LENGTH;
    float seen = 0.5 * (1.0 - x / sqrt(x * x + 60.0)) * smoothstep(6.0, -4.0, p.z) * smoothstep(-LENGTH - 6.0, -LENGTH + 4.0, p.z);
    vec3 mean = pow(textureLod(uEast, vec2(clamp(-p.z / LENGTH, 0.02, 0.98), 0.35), 8.0).rgb, vec3(2.2));
    sum += uWallWhite.y * uWallRho * mean * seen * (ground + 0.35 * side * abs(n.z));
  }
  return sum;
}

vec3 band(float v, vec4 low, vec3 high) {
  // Eight steps from dark violet to pale yellow. The legend in ui/heatmap.ts lists the same colours.
  if (v < low.x) return vec3(0.267, 0.005, 0.329);
  if (v < low.y) return vec3(0.275, 0.197, 0.496);
  if (v < low.z) return vec3(0.213, 0.359, 0.552);
  if (v < low.w) return vec3(0.153, 0.497, 0.558);
  if (v < high.x) return vec3(0.122, 0.632, 0.531);
  if (v < high.y) return vec3(0.290, 0.759, 0.428);
  if (v < high.z) return vec3(0.623, 0.854, 0.227);
  return vec3(0.993, 0.906, 0.144);
}

#if KIND == 2
uniform sampler2D uReflection;
uniform mat4 uReflectionMatrix;
#endif

void main() {
  vec3 p = vP, n = normalize(vN);
#if KIND == 8
  if (!gl_FrontFacing) n = -n;
#endif
  vec3 eye = normalize(cameraPosition - p);

#if KIND == 5
  // The visible lamp, 0.18 m square.
  gl_FragColor = vec4(toScreen(vec3(1.10, 0.98, 0.72) * (uLamp / 0.0324 + 0.02 * uSkyLux), uExposure, 0.0), 1.0);
  return;
#elif KIND == 9
  gl_FragColor = vec4(toScreen(vec3(9.0, 6.6, 3.6), uExposure, 0.0), 1.0);
  return;
#else

  float sun = 0.0;
  if (uSunLux > 0.0) {
    float facing = max(dot(n, uSunDir), 0.0);
    if (facing > 0.0) sun = uSunLux * facing * unshadowed(uSunShadow, uSunMatrix, p + n * 0.06, 0.0004);
  }
  float open = openSky(p, n);
  float level = uSkyLux + uSunLux * max(uSunDir.y, 0.0);
  // Ground close to a wall can be in the building's own shadow, as in shadowReach() and sunlitGroundShare() in src/light/ambient.ts.
  float ahead = level;
  if (abs(n.y) <= 0.5 && uSunDir.y > 0.0) {
    float reach = max(0.0, (n.z > 0.5 ? CANOPY : 0.0) - PICTURE_H * dot(n.xz, uSunDir.xz) / uSunDir.y), height = max(p.y, 0.05);
    ahead = uSkyLux + uSunLux * uSunDir.y * height / sqrt(height * height + reach * reach);
  }
  float bounce = uGroundRho * ahead * (0.5 - 0.5 * n.y);
  float moon = uMoonLux * max(dot(n, uMoonDir), 0.0);
  float street = uStreet * (n.y < -0.5 ? 0.12 : n.y > 0.5 ? 1.0 : (n.z > 0.5 || n.x > 0.5) ? 1.0 : 0.55);
#if KIND == 6 || KIND == 8
  street *= 0.25; // The lamps light this lot, not the town.
#endif
  float house = uLamp > 0.0 && p.z > -0.05 && p.z < 16.0 ? lamps(p, n) : 0.0;

  vec3 lux = sun * uSunColor + uSkyLux * open * uSkyColor + bounce * mix(uSkyColor, uSunColor, 0.4)
    + moon * vec3(0.92, 1.0, 1.15) + street * vec3(1.09, 0.98, 0.90) + house * vec3(1.13, 0.99, 0.72);
  float ambient = sun + uSkyLux * open + bounce + moon + street + house;

  vec2 levels = vec2(0.0);
  if (uCount > 0) lux += projector(0, uShadow0, p, n, levels);
  if (uCount > 1) lux += projector(1, uShadow1, p, n, levels);
  if (uCount > 2) lux += projector(2, uShadow2, p, n, levels);
#if KIND != 6 && KIND != 8
  lux += bounced(p, n);
#endif

  vec3 rho;
#if KIND == 0
  float streak = fbm(p * vec3(6.6, 0.66, 6.6)) * 0.65 + fbm(p * 0.55 + 11.0) * 0.35;
  rho = uWallRho * vec3(1.04, 1.0, 0.95) * mix(0.80, 1.20, smoothstep(0.28, 0.72, streak));
  rho *= 0.96 + 0.08 * hash(floor(p * 90.0));
#elif KIND == 1
  rho = vec3(0.30, 0.29, 0.275) * mix(0.8, 1.15, fbm(p * 2.2)) * mix(1.0, 0.6, uWet);
#elif KIND == 2
  float grain = mix(0.75, 1.25, fbm(p * 9.0));
  float pool = smoothstep(0.30, 0.72, fbm(vec3(p.x * 0.34, 3.0, p.z * 0.34)));
  rho = vec3(0.105, 0.107, 0.112) * grain * mix(1.0, mix(0.55, 0.38, pool), uWet);
#elif KIND == 3
  rho = vec3(0.045, 0.038, 0.033);
#elif KIND == 4
  rho = vec3(0.006, 0.008, 0.010);
#elif KIND == 6
  rho = vec3(0.16, 0.15, 0.14);
#elif KIND == 7
  rho = vec3(0.52, 0.52, 0.49);
#elif KIND == 8
  rho = vec3(0.07, 0.11, 0.045);
#endif

  vec3 luminance = lux * rho / PI;

#if KIND == 4
  vec3 mirror = reflect(-eye, n);
  float fresnel = 0.05 + 0.95 * pow(1.0 - max(dot(eye, n), 0.0), 5.0);
  vec3 seen = mirror.y > 0.0 ? skyLuminance(mirror) : vec3(level * uGroundRho / PI);
  luminance += fresnel * seen * (p.z > -0.3 ? 0.8 : 1.0);
#endif

#if KIND == 2
  if (uWet > 0.0) {
    vec4 at = uReflectionMatrix * vec4(p, 1.0);
    vec2 uv = at.xy / at.w * 0.5 + 0.5;
    float fresnel = 0.03 + 0.97 * pow(1.0 - max(dot(eye, n), 0.0), 5.0);
    float rough = mix(1.0, 0.5, pool);
    // Wet asphalt smears reflections toward the viewer much more than sideways.
    vec3 sum = vec3(0.0);
    float total = 0.0;
    vec2 wobble = (vec2(value(p * 14.0), hash(floor(p * 60.0))) - 0.5) * vec2(0.012, 0.03);
    for (int i = -6; i <= 6; i++) {
      float w = exp(-float(i * i) * 0.06);
      vec2 o = (vec2(0.0, float(i) * 0.03) + wobble) * rough;
      sum += w * textureLod(uReflection, clamp(uv + o, 0.002, 0.998), 2.0 + 2.0 * rough).rgb;
      total += w;
    }
    luminance += sum / total * fresnel * mix(0.35, 1.0, pool) * uWet;
  }
#endif

#if KIND == 0
  if (uHeat > 2.5) {
    // The strip of wall inside each stem is not seen, so it does not count.
    float along = (n.x > 0.5 ? -p.z : p.x) / (2.0 * HALF_PITCH);
    gl_FragColor = vec4(ambient, levels, abs(fract(along) - 0.5) * 2.0 * HALF_PITCH > STEM_ROOT ? 1.0 : 0.0);
    return;
  }
  if (uHeat > 0.5 && uLinear < 0.5 && (n.z > 0.5 || n.x > 0.5) && p.y < PICTURE_H) {
    float v = uHeat < 1.5 ? ambient + levels.x : (ambient + levels.x) / max(ambient + levels.y, 1e-6);
    vec3 c = uHeat < 1.5 ? band(v, vec4(3.0, 10.0, 30.0, 100.0), vec3(300.0, 1000.0, 10000.0))
                         : band(v, vec4(1.5, 2.0, 4.0, 7.0), vec3(15.0, 30.0, 50.0));
    gl_FragColor = vec4(c, 1.0);
    return;
  }
#endif

  // Far scenery fades into the horizon.
  float away = distance(cameraPosition, p);
  vec3 air = skyLuminance(normalize(vec3(p.x - cameraPosition.x, 0.4, p.z - cameraPosition.z)));
  luminance = mix(luminance, air, 0.4 * (1.0 - exp(-max(away - 45.0, 0.0) / 160.0)));
  gl_FragColor = vec4(toScreen(luminance, uExposure, 0.32), 1.0);
#endif
}
`;

export const skyVertex = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

export const skyFragment = /* glsl */ `
precision highp float;
varying vec3 vDir;
#define PI 3.14159265
${display}
${noise}
${sky}
void main() {
  vec3 dir = normalize(vDir);
  vec3 c = skyLuminance(dir);
  float exposure = uSkyExposure;
  if (uSunLux > 0.0) {
    float at = dot(dir, uSunDir);
    c += uSunLux * uSunColor * (smoothstep(0.99996, 0.99999, at) * 40.0 + 0.10 * pow(max(at, 0.0), 900.0));
  }
  if (uStars > 0.0 && dir.y > 0.02) {
    vec3 cell = floor(dir * 190.0);
    float pick = hash(cell);
    float spot = length(fract(dir * 190.0) - 0.5);
    c += uStars * step(0.9965, pick) * smoothstep(0.32, 0.05, spot) * smoothstep(0.02, 0.35, dir.y) * vec3(0.9, 1.0, 1.15);
  }
  gl_FragColor = vec4(toScreen(c, exposure, 0.0), 1.0);
}
`;
