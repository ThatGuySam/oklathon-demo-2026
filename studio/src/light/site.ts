import data from "../../data/site.json";
import type { Wall } from "../shared/types";

export interface WallSite {
  /** Direction the wall faces, degrees clockwise from north. */
  azimuth: number;
  width: number;
  pictureHeight: number;
  canopy: { depth: number; underside: number } | null;
}

export interface Site {
  latitude: number;
  longitude: number;
  timezone: string;
  walls: Record<Wall, WallSite>;
}

const { front, east } = data.walls;

export const defaultSite: Site = {
  latitude: data.position.latitude,
  longitude: data.position.longitude,
  timezone: data.timezone.value,
  walls: {
    front: {
      azimuth: front.azimuth.value,
      width: front.width.value,
      pictureHeight: front.pictureHeight.value,
      canopy: { depth: front.canopy.depth.value, underside: front.canopy.underside.value },
    },
    east: {
      azimuth: east.azimuth.value,
      width: east.width.value,
      pictureHeight: east.pictureHeight.value,
      canopy: null,
    },
  },
};

export const siteDefaults = {
  streetLux: data.defaults.streetLux.value,
  canopyLampLux: data.defaults.canopyLampLux.value,
  wallReflectance: data.defaults.wallReflectance.value,
  groundReflectance: data.defaults.groundReflectance.value,
  wetGroundReflectance: data.defaults.wetGroundReflectance.value,
  wetWallFactor: data.defaults.wetWallFactor.value,
  cityGlowClearLux: data.defaults.cityGlowClearLux.value,
  cityGlowOvercastLux: data.defaults.cityGlowOvercastLux.value,
};
