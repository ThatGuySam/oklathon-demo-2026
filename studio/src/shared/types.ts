// Shared contract for StarSpace Studio. Owned by the coordinator: other modules import it and do not edit it.
// Axes in metres: X east along the front wall, Y up, Z south out of the front wall. See docs/plans/2026-12-22-studio.md.

export type Vec3 = [x: number, y: number, z: number];
export type Wall = "front" | "east";
/** Four corners in output pixels divided by width and height: top left, top right, bottom right, bottom left. */
export type Corners = [[number, number], [number, number], [number, number], [number, number]];

export interface ProjectorSpec {
  id: string;
  brand: string;
  model: string;
  /** Rated centre or ANSI/ISO lumens, and which one the maker states. */
  lumens: number;
  lumensBasis: "ANSI" | "ISO 21118" | "centre" | "unstated" | "user";
  width: number;
  height: number;
  /** Full on/off contrast as rated, for example 10000. Null when the maker gives none. */
  contrast: number | null;
  light: "laser" | "lamp" | "led" | "unknown";
  /** Throw ratio is distance divided by image width. Equal numbers mean a fixed lens. */
  throwMin: number;
  throwMax: number;
  /** Lens shift as a fraction of image height or width from centre. Zero when none. */
  shiftV: number;
  shiftH: number;
  outdoorRated: boolean;
  noiseDb: number | null;
  watts: number | null;
  weightKg: number | null;
  /** Every number above must be supported by these pages. */
  sources: { url: string; read: string }[];
  notes?: string;
}

export interface ProjectorSetup {
  id: string;
  /** A ProjectorSpec id, or "custom" with every value in `custom`. */
  spec: string;
  custom?: Partial<ProjectorSpec>;
  enabled: boolean;
  wall: Wall;
  /** Lens position in world metres and the point on the wall it aims at. */
  position: Vec3;
  target: Vec3;
  throwRatio: number;
  /** Share of rated light that reaches the wall after aging, picture mode and dirty optics. 0 to 1. */
  lightLoss: number;
  /** Part of that wall's picture this projector covers, 0 to 1 from the left, before overlap. */
  slice: [from: number, to: number];
  /** Soft-edge overlap with a neighbour, as a fraction of the wall picture. */
  overlap: number;
  /** Physical output. Display ids change between boots, so the label is the fallback. */
  displayId: number | null;
  displayLabel: string;
  corners: Corners;
}

export type Weather = "clear" | "partly" | "overcast";

export interface Conditions {
  /** Local calendar date and time at the building, for example 2027-04-17 and 21:15. */
  date: string;
  time: string;
  weather: Weather;
  /** Lux from street and parking lights on the wall, and from the building's own canopy lamps. */
  streetLux: number;
  canopyLamps: boolean;
  /** Diffuse reflectance of the wall, 0 to 1. */
  wallReflectance: number;
  wetGround: boolean;
}

export interface TrackingSetup {
  enabled: boolean;
  cameraLabel: string;
  /** "wall": the camera sees the projection and people in front of it. "elsewhere": people stand anywhere. */
  mode: "wall" | "elsewhere";
  /** Where the wall picture's corners appear in the camera image, 0 to 1. Used in wall mode. */
  wallCorners: Corners;
  mirror: boolean;
  character: "diver" | "star" | "fish" | "stick";
  characterScale: number;
  /** 1 follows only the first person to enter. */
  maxPeople: number;
}

export interface Settings {
  version: 1;
  projectors: ProjectorSetup[];
  conditions: Conditions;
  tracking: TrackingSetup;
  show: { source: "built-in" | string; playing: boolean; volume: number };
  view: { mode: "preview" | "projection"; hideControls: boolean; exposure: "eye" | "camera"; testPattern: boolean };
}

/** Light on a wall, in lux, before the wall's reflectance. */
export interface WallLight { sun: number; sky: number; street: number; lamps: number; total: number }

export interface Joint { x: number; y: number; z: number; score: number }
export interface Person {
  /** Stays the same while this person is tracked. */
  id: number;
  /** 33 MediaPipe pose landmarks in camera image coordinates, 0 to 1. */
  joints: Joint[];
  /** Same joints placed on the wall picture, 0 to 1 across the front wall. */
  wall: Joint[];
  seenMs: number;
}

export interface DisplayInfo { id: number; label: string; width: number; height: number; scale: number; primary: boolean; internal: boolean }

/** Exposed by the Electron preload script as window.studio. The page must still open in a browser without it. */
export interface StudioBridge {
  platform: "win32" | "darwin" | "linux";
  version: string;
  getSettings(): Promise<Settings | null>;
  saveSettings(settings: Settings): Promise<void>;
  onSettings(listener: (settings: Settings) => void): () => void;
  settingsPath(): Promise<string>;
  displays(): Promise<DisplayInfo[]>;
  onDisplays(listener: (displays: DisplayInfo[]) => void): () => void;
  openOutputs(): Promise<{ projectorId: string; displayId: number }[]>;
  closeOutputs(): Promise<void>;
  chooseVideo(): Promise<string | null>;
  /** Low-latency messages between the control window and output windows. */
  send(channel: "frame" | "people" | "clock", data: unknown): void;
  on(channel: "frame" | "people" | "clock", listener: (data: unknown) => void): () => void;
}
