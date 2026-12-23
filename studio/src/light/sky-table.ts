import type { Weather } from "../shared/types";

/**
 * Lux on level ground by sun elevation: [elevation, clear total, clear sun, partly total, partly sun, overcast total].
 * Copied from docs/research/lighting/facts.md, section 1, which names the source of each column.
 * Below 0 degrees it covers sky light only. Cloudy values below -8 degrees are weak: no source covers them.
 */
export const SKY_TABLE: readonly (readonly [number, number, number, number, number, number])[] = [
  [-18, 0.000645, 0, 0.000409, 0, 0.000198],
  [-17, 0.00100, 0, 0.000635, 0, 0.000308],
  [-16, 0.00144, 0, 0.000914, 0, 0.000443],
  [-15, 0.00202, 0, 0.00128, 0, 0.000622],
  [-14, 0.00292, 0, 0.00185, 0, 0.000898],
  [-13, 0.00456, 0, 0.00289, 0, 0.00140],
  [-12, 0.00806, 0, 0.00511, 0, 0.00248],
  [-11, 0.0171, 0, 0.0109, 0, 0.00526],
  [-10, 0.0421, 0, 0.0267, 0, 0.0130],
  [-9, 0.116, 0, 0.0736, 0, 0.0357],
  [-8, 0.348, 0, 0.221, 0, 0.107],
  [-7, 1.09, 0, 0.691, 0, 0.332],
  [-6, 3.41, 0, 2.16, 0, 1.04],
  [-5, 10.4, 0, 6.57, 0, 3.19],
  [-4, 29.9, 0, 18.9, 0, 9.16],
  [-3, 79.1, 0, 48, 0, 25.1],
  [-2, 189, 0, 115, 0, 63],
  [-1, 405, 0, 251, 0, 150],
  [0, 759, 0, 527, 0, 325],
  [1, 1270, 0, 799, 0, 473],
  [2, 1920, 6, 1210, 0, 689],
  [3, 2690, 73, 1840, 0, 1000],
  [4, 3550, 292, 2780, 0, 1460],
  [5, 4540, 711, 4220, 1, 2130],
  [6, 5620, 1320, 5010, 6, 2500],
  [8, 8170, 3050, 6620, 57, 3220],
  [10, 11100, 5290, 8340, 221, 3950],
  [15, 19200, 12100, 13400, 1500, 5740],
  [20, 27400, 19300, 19900, 4200, 7480],
  [25, 36300, 27300, 27400, 8120, 9170],
  [30, 46300, 36200, 35700, 12900, 10800],
  [35, 56900, 45600, 44200, 18100, 12300],
  [40, 67500, 55200, 52800, 23600, 13800],
  [45, 77800, 64500, 61200, 29100, 15100],
  [50, 87400, 73200, 69100, 34400, 16400],
  [60, 103000, 87600, 83100, 43800, 18500],
  [70, 114000, 97800, 93700, 51100, 20000],
  [80, 122000, 105000, 100000, 55700, 21000],
  [90, 129000, 111000, 103000, 57300, 21300],
];

const COLUMNS: Record<Weather, { total: 1 | 3 | 5; sun: 2 | 4 | null }> = {
  clear: { total: 1, sun: 2 },
  partly: { total: 3, sun: 4 },
  overcast: { total: 5, sun: null },
};

/** Total and direct-sun lux on level ground. The total is read on a log scale, the sun on a straight one because it reaches zero. */
export function daylight(elevation: number, weather: Weather): { total: number; sun: number } {
  const { total, sun } = COLUMNS[weather];
  const lowest = SKY_TABLE[0]![0];
  const h = Math.min(90, Math.max(lowest, elevation));
  const i = Math.max(1, SKY_TABLE.findIndex(([at]) => h <= at));
  const low = SKY_TABLE[i - 1]!;
  const high = SKY_TABLE[i]!;
  const t = (h - low[0]) / (high[0] - low[0]);
  return {
    total: low[total] * (high[total] / low[total]) ** t,
    sun: sun === null ? 0 : low[sun] + (high[sun] - low[sun]) * t,
  };
}
