import type { Conditions, ProjectorSpec } from "../shared/types";
import type { Projector } from "./projector";
import { defaultSite, siteDefaults } from "./site";

/** A made-up 20,000-lumen projector for the tests and the table. It is not a real model. */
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

/** Projectors side by side, 30 m from the front wall, each zoomed as tight as its slice and the wall height allow. */
export function exampleRow(count: number, lightLoss = 0.7): Projector[] {
  const { width, pictureHeight } = defaultSite.walls.front;
  const overlap = count > 1 ? 0.05 : 0;
  const distance = 30;
  const imageWidth = Math.max(width * (1 / count + overlap), (pictureHeight * exampleSpec.width) / exampleSpec.height);
  return Array.from({ length: count }, (_, i) => {
    const centre = (width * (i + 0.5)) / count;
    return {
      spec: exampleSpec,
      setup: {
        id: `example-${i + 1}`,
        spec: "custom",
        enabled: true,
        wall: "front",
        position: [centre, 2, distance],
        target: [centre, pictureHeight / 2, 0],
        throwRatio: distance / imageWidth,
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
