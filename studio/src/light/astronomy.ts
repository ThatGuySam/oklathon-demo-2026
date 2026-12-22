import type { Vec3 } from "../shared/types";
import { defaultSite, type Site } from "./site";
import { localToUtc, utcToTime } from "./time";

const RAD = Math.PI / 180;
const sin = (deg: number) => Math.sin(deg * RAD);
const cos = (deg: number) => Math.cos(deg * RAD);
const tan = (deg: number) => Math.tan(deg * RAD);
const asin = (x: number) => Math.asin(Math.max(-1, Math.min(1, x))) / RAD;
const wrap360 = (deg: number) => ((deg % 360) + 360) % 360;

const julianDay = (utcMs: number) => utcMs / 86_400_000 + 2_440_587.5;
const centuries = (utcMs: number) => (julianDay(utcMs) - 2_451_545) / 36_525;

/** World axes: X east, Y up, Z south. The vector points from the ground to the sky object. */
export function directionOf(azimuth: number, elevation: number): Vec3 {
  return [sin(azimuth) * cos(elevation), sin(elevation), -cos(azimuth) * cos(elevation)];
}

/** Low-precision solar coordinates, the form used by the NOAA solar calculator. */
function sunCoordinates(utcMs: number) {
  const T = centuries(utcMs);
  const L0 = wrap360(280.46646 + T * (36000.76983 + T * 0.0003032));
  const M = 357.52911 + T * (35999.05029 - 0.0001537 * T);
  const e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const centre =
    sin(M) * (1.914602 - T * (0.004817 + 0.000014 * T)) + sin(2 * M) * (0.019993 - 0.000101 * T) + sin(3 * M) * 0.000289;
  const node = 125.04 - 1934.136 * T;
  const longitude = L0 + centre - 0.00569 - 0.00478 * sin(node);
  const obliquity =
    23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * cos(node);
  const declination = asin(sin(obliquity) * sin(longitude));
  const y = tan(obliquity / 2) ** 2;
  const equationOfTime =
    (4 / RAD) *
    (y * sin(2 * L0) -
      2 * e * sin(M) +
      4 * e * y * sin(M) * cos(2 * L0) -
      0.5 * y * y * sin(4 * L0) -
      1.25 * e * e * sin(2 * M));
  return { longitude, obliquity, declination, equationOfTime };
}

function horizontal(hourAngle: number, declination: number, latitude: number) {
  const elevation = asin(sin(latitude) * sin(declination) + cos(latitude) * cos(declination) * cos(hourAngle));
  const azimuth = wrap360(
    Math.atan2(sin(hourAngle), cos(hourAngle) * sin(latitude) - tan(declination) * cos(latitude)) / RAD + 180,
  );
  return { azimuth, elevation };
}

/** Sun position before refraction. */
function geometricSun(utcMs: number, site: Site) {
  const { declination, equationOfTime } = sunCoordinates(utcMs);
  const utcMinutes = (utcMs % 86_400_000) / 60_000;
  const hourAngle = (utcMinutes + equationOfTime + 4 * site.longitude) / 4 - 180;
  return horizontal(hourAngle, declination, site.latitude);
}

/** Degrees that the air lifts an object, given its elevation without air. */
function refraction(elevation: number): number {
  if (elevation > 85) return 0;
  const t = tan(elevation);
  let arcseconds: number;
  if (elevation > 5) arcseconds = 58.1 / t - 0.07 / t ** 3 + 0.000086 / t ** 5;
  else if (elevation > -0.575) {
    arcseconds = 1735 + elevation * (-518.2 + elevation * (103.4 + elevation * (-12.79 + elevation * 0.711)));
  } else arcseconds = -20.772 / t;
  return arcseconds / 3600;
}

export function sunPosition(
  date: string,
  time: string,
  site: Site = defaultSite,
): { azimuth: number; elevation: number; direction: Vec3 } {
  const { azimuth, elevation: raw } = geometricSun(localToUtc(date, time, site.timezone), site);
  const elevation = raw + refraction(raw);
  return { azimuth, elevation, direction: directionOf(azimuth, elevation) };
}

/** Half the sun's width plus the lift from the air at the horizon. */
const SUNRISE_ELEVATION = -0.833;

export function sunTimes(
  date: string,
  site: Site = defaultSite,
): { sunrise: string; sunset: string; civilDusk: string; nauticalDusk: string } {
  const midday = localToUtc(date, "12:00", site.timezone);
  const { equationOfTime } = sunCoordinates(midday);
  const utcMidnight = Math.floor(midday / 86_400_000) * 86_400_000;
  const solarNoon = utcMidnight + (720 - 4 * site.longitude - equationOfTime) * 60_000;
  const halfDay = 43_200_000;

  const crossing = (elevation: number, side: -1 | 1): string => {
    let high = solarNoon;
    let low = solarNoon + side * halfDay;
    if (geometricSun(high, site).elevation < elevation || geometricSun(low, site).elevation > elevation) {
      throw new RangeError(`The sun does not cross ${elevation} degrees on ${date} at this place.`);
    }
    for (let i = 0; i < 30; i++) {
      const middle = (high + low) / 2;
      if (geometricSun(middle, site).elevation > elevation) high = middle;
      else low = middle;
    }
    return utcToTime(low, site.timezone);
  };

  return {
    sunrise: crossing(SUNRISE_ELEVATION, -1),
    sunset: crossing(SUNRISE_ELEVATION, 1),
    civilDusk: crossing(-6, 1),
    nauticalDusk: crossing(-12, 1),
  };
}

/** Low-precision moon, good to a fraction of a degree. phaseAngle is 0 at full moon and 180 at new moon. */
export function moonPosition(
  date: string,
  time: string,
  site: Site = defaultSite,
): { azimuth: number; elevation: number; direction: Vec3; phaseAngle: number } {
  const utcMs = localToUtc(date, time, site.timezone);
  const T = centuries(utcMs);
  const longitude =
    218.32 +
    481267.881 * T +
    6.29 * sin(135.0 + 477198.87 * T) -
    1.27 * sin(259.3 - 413335.36 * T) +
    0.66 * sin(235.7 + 890534.22 * T) +
    0.21 * sin(269.9 + 954397.74 * T) -
    0.19 * sin(357.5 + 35999.05 * T) -
    0.11 * sin(186.5 + 966404.03 * T);
  const latitude =
    5.13 * sin(93.3 + 483202.02 * T) +
    0.28 * sin(228.2 + 960400.89 * T) -
    0.28 * sin(318.3 + 6003.15 * T) -
    0.17 * sin(217.6 - 407332.21 * T);
  const sun = sunCoordinates(utcMs);
  const eps = sun.obliquity;
  const declination = asin(sin(latitude) * cos(eps) + cos(latitude) * sin(eps) * sin(longitude));
  const rightAscension = Math.atan2(sin(longitude) * cos(eps) - tan(latitude) * sin(eps), cos(longitude)) / RAD;
  const siderealTime = 280.46061837 + 360.98564736629 * (julianDay(utcMs) - 2_451_545);
  const { azimuth, elevation: raw } = horizontal(
    wrap360(siderealTime + site.longitude - rightAscension),
    declination,
    site.latitude,
  );
  // The moon is close enough that it looks about a degree lower from the ground than from Earth's centre.
  const seen = raw - 0.95 * cos(raw);
  const elevation = seen + refraction(seen);
  const elongation = Math.acos(cos(latitude) * cos(longitude - sun.longitude)) / RAD;
  return { azimuth, elevation, direction: directionOf(azimuth, elevation), phaseAngle: 180 - elongation };
}
