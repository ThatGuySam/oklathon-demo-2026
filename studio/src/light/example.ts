import type { Conditions, ProjectorSpec } from "../shared/types";
import type { Projector } from "./projector";
import { defaultSite, siteDefaults } from "./site";

/** A made-up 20,000-lumen projector for the tests. It is not a real model. */
export const exampleSpec: ProjectorSpec = {
  id: "example-20000",
  brand: "Example",
  model: "20,000 lumens",
  lumens: 20_000,
  lumensBasis: "user",
  width: 1920,
  height: 1200,
  contrast: 2000,
  light: "unknown",
  throwMin: 0.8,
  throwMax: 4,
  shiftV: 0.5,
  shiftH: 0.5,
  outdoorRated: false,
  noiseDb: null,
  watts: null,
  weightKg: null,
  sources: [],
};

export const exampleConditions: Conditions = {
  date: "2027-04-17",
  time: "21:00",
  weather: "clear",
  streetLux: siteDefaults.streetLux,
  canopyLamps: false,
  wallReflectance: siteDefaults.wallReflectance,
  wetGround: false,
};

/** Shares of rated light that reach the wall in a good-colour mode. Assumptions, from facts.md section 6. */
export const LIGHT_SHARE = { newerLaser: 0.65, usedLamp: 0.5 } as const;

/** The share to start from for a kind of light source. */
export const usualShare = (spec: Pick<ProjectorSpec, "light">): number => (spec.light === "lamp" ? LIGHT_SHARE.usedLamp : LIGHT_SHARE.newerLaser);

/** Projectors side by side on the front wall, each as close as its lens allows while its image still covers its slice and the wall height. */
export function rowOf(spec: ProjectorSpec, count: number, lightLoss: number): Projector[] {
  const { width, pictureHeight } = defaultSite.walls.front;
  const overlap = count > 1 ? 0.05 : 0;
  const imageWidth = Math.max(width * (1 / count + overlap), (pictureHeight * spec.width) / spec.height);
  const distance = imageWidth * spec.throwMin;
  return Array.from({ length: count }, (_, i) => {
    const centre = (width * (i + 0.5)) / count;
    return {
      spec,
      setup: {
        id: `example-${i + 1}`,
        spec: spec.id,
        enabled: true,
        wall: "front",
        position: [centre, 2, distance],
        target: [centre, pictureHeight / 2, 0],
        throwRatio: spec.throwMin,
        lightLoss,
        slice: [i / count, (i + 1) / count],
        overlap,
        displayId: null,
        displayLabel: "",
        corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
      },
    };
  });
}

export const exampleRow = (count: number, lightLoss = 0.7): Projector[] => rowOf(exampleSpec, count, lightLoss);
