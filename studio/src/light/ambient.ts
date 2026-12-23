// Sources for every lighting number here are in docs/research/lighting/facts.md.
import type { Conditions, Vec3, Wall, WallLight, Weather } from "../shared/types";
import { directionOf, moonPosition, sunPosition } from "./astronomy";
import { defaultSite, siteDefaults, type WallSite } from "./site";
import { daylight } from "./sky-table";

type Curve<T> = [at: number, value: T][];

/**
 * How fast air and cloud dim the moon: lux * exp(-c / sin(elevation)). The clear and partly cloudy values are the IESNA
 * direct-sun constants in facts.md, source B. Null means none gets through.
 */
const DIMMING: Record<Weather, number | null> = { clear: 0.21, partly: 0.8, overcast: null };

/**
 * Lux facing an average full moon, above the air. Derived: it gives 0.19 lux on level ground with the moon at 50 degrees.
 * Kyba, Mohar and Posch 2017 give 0.05 to 0.2 lux for most full moons at their highest.
 */
const FULL_MOON_ABOVE_AIR = 0.32;

function interpolate(curve: Curve<number>, x: number): number {
  const first = curve[0]!;
  if (x <= first[0]) return first[1];
  for (let i = 1; i < curve.length; i++) {
    const [x1, y1] = curve[i]!;
    const [x0, y0] = curve[i - 1]!;
    if (x <= x1) return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return curve[curve.length - 1]![1];
}

function unitLuminance(color: Vec3): Vec3 {
  const y = 0.2126 * color[0] + 0.7152 * color[1] + 0.0722 * color[2];
  return [color[0] / y, color[1] / y, color[2] / y];
}

function colorAt(curve: Curve<Vec3>, x: number): Vec3 {
  const channel = (i: 0 | 1 | 2) => interpolate(curve.map(([at, color]) => [at, color[i]]), x);
  return unitLuminance([channel(0), channel(1), channel(2)]);
}

// Chosen by eye for the picture. They do not affect any lux figure.
const SUN_COLOR: Curve<Vec3> = [
  [0, [1, 0.45, 0.15]],
  [10, [1, 0.75, 0.5]],
  [40, [1, 0.95, 0.87]],
];
const ZENITH_COLOR: Curve<Vec3> = [
  [-18, [0.6, 0.7, 1]],
  [-6, [0.25, 0.4, 1]],
  [5, [0.35, 0.55, 1]],
];
const HORIZON_COLOR: Curve<Vec3> = [
  [-18, [0.8, 0.8, 1]],
  [-8, [0.7, 0.65, 1]],
  [-2, [1, 0.55, 0.3]],
  [12, [0.8, 0.92, 1]],
];
const CLOUD_COLOR: Curve<Vec3> = [
  [-8, [0.75, 0.85, 1]],
  [5, [0.97, 1, 1.03]],
];

function throughAir(luxAbove: number, elevation: number, weather: Weather): number {
  const dimming = DIMMING[weather];
  if (dimming === null || elevation <= 0) return 0;
  return luxAbove * Math.exp(-dimming / Math.sin((elevation * Math.PI) / 180));
}

/** The table gives sun on level ground. A surface facing the sun gets more, by 1 / sin(elevation). */
function sunFacing(onGround: number, elevation: number): number {
  return onGround > 0 ? onGround / Math.sin((elevation * Math.PI) / 180) : 0;
}

export function skyLight(conditions: Conditions): {
  sun: { lux: number; color: Vec3 };
  sky: { horizontalLux: number; color: Vec3; zenith: Vec3; horizon: Vec3 };
  moon: { lux: number; direction: Vec3 };
} {
  const { date, time, weather } = conditions;
  const { elevation } = sunPosition(date, time);
  const day = daylight(elevation, weather);
  const moon = moonPosition(date, time);
  const cloudy = weather === "overcast";
  const zenith = colorAt(cloudy ? CLOUD_COLOR : ZENITH_COLOR, elevation);
  const horizon = colorAt(cloudy ? CLOUD_COLOR : HORIZON_COLOR, elevation);
  const color = unitLuminance([zenith[0] + horizon[0], zenith[1] + horizon[1], zenith[2] + horizon[2]]);
  // Astronomers' fit for how the moon fades away from full, in magnitudes.
  const fade = 0.026 * moon.phaseAngle + 4e-9 * moon.phaseAngle ** 4;
  return {
    sun: { lux: sunFacing(day.sun, elevation), color: colorAt(SUN_COLOR, elevation) },
    sky: { horizontalLux: day.total - day.sun, color, zenith, horizon },
    moon: {
      lux: throughAir(FULL_MOON_ABOVE_AIR * 10 ** (-0.4 * fade), moon.elevation, weather),
      direction: moon.direction,
    },
  };
}

/**
 * Average direct light on the wall, per lux on a surface facing the source. Zero when the source is behind the wall.
 * With a canopy, the average covers the wall from the ground to the underside, and ignores light slipping in at the ends.
 */
export function directFactor(direction: Vec3, wall: WallSite): number {
  const [nx, , nz] = directionOf(wall.azimuth, 0);
  const facing = direction[0] * nx + direction[2] * nz;
  if (facing <= 1e-9 || direction[1] <= 0) return 0;
  if (!wall.canopy) return facing;
  const { depth, underside } = wall.canopy;
  const shadow = (depth * direction[1]) / facing;
  return facing * Math.max(0, 1 - shadow / underside);
}

/** Share of an evenly bright sky that reaches a wall. An open wall sees half the sky. */
function skyFactor(wall: WallSite): number {
  if (!wall.canopy) return 0.5;
  const { depth, underside } = wall.canopy;
  return (0.5 * (Math.hypot(underside, depth) - depth)) / underside;
}

/** How far the building's own shadow reaches across the ground, in metres out from the wall. The building is taken as endless. */
export function shadowReach(direction: Vec3, wall: WallSite): number {
  if (direction[1] <= 0) return 0;
  const [nx, , nz] = directionOf(wall.azimuth, 0);
  const facing = direction[0] * nx + direction[2] * nz;
  // The canopy's front edge, or the top of the wall, throws the shadow. The sun in front of the wall moves it inward.
  return Math.max(0, (wall.canopy?.depth ?? 0) - (wall.pictureHeight * facing) / direction[1]);
}

/**
 * Share of the light from sunny ground that still reaches the wall when a strip beside it is in the building's shadow.
 * 1 when no ground is shaded. It is an average from the ground to the top of the wall.
 */
export function sunlitGroundShare(direction: Vec3, wall: WallSite): number {
  if (direction[1] <= 0) return 0;
  const reach = shadowReach(direction, wall), height = wall.pictureHeight;
  return (Math.hypot(height, reach) - reach) / height;
}

/** The wall's diffuse reflectance now. Rain about halves it. `wetGround` is the only sign of rain in the settings. */
export function wallReflectance(conditions: Conditions): number {
  return conditions.wallReflectance * (conditions.wetGround ? siteDefaults.wetWallFactor : 1);
}

/**
 * `sky` also holds moonlight, city glow and daylight bounced off the ground, because WallLight has no field for them.
 * City glow is left out of skyLight because the scene draws its own.
 */
export function wallLux(conditions: Conditions, wall: Wall): WallLight {
  const site = defaultSite.walls[wall];
  const light = skyLight(conditions);
  const sunDirection = sunPosition(conditions.date, conditions.time).direction;
  const sun = light.sun.lux * directFactor(sunDirection, site);
  const moon = light.moon.lux * directFactor(light.moon.direction, site);

  const sunOnGround = light.sun.lux * Math.max(0, sunDirection[1]) * sunlitGroundShare(sunDirection, site);
  const groundLux = light.sky.horizontalLux + sunOnGround;
  const groundReflectance = conditions.wetGround ? siteDefaults.wetGroundReflectance : siteDefaults.groundReflectance;

  const glow = conditions.weather === "overcast" ? siteDefaults.cityGlowOvercastLux : siteDefaults.cityGlowClearLux;
  const sky = (light.sky.horizontalLux + glow) * skyFactor(site) + 0.5 * groundReflectance * groundLux + moon;
  const street = Math.max(0, conditions.streetLux);
  const lamps = conditions.canopyLamps && site.canopy ? siteDefaults.canopyLampLux : 0;
  return { sun, sky, street, lamps, total: sun + sky + street + lamps };
}
