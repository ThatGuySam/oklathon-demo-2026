import { posix, win32 } from "node:path";
import type {
  Conditions,
  ProjectorSetup,
  ProjectorSpec,
  Settings,
  TrackingSetup,
} from "../src/shared/types";

export type Checked = { ok: true; settings: Settings } | { ok: false; errors: string[] };

type Check = (value: unknown, at: string, errors: string[]) => void;

const show = (value: unknown): string => {
  const text = JSON.stringify(value);
  return text === undefined ? "nothing" : text.length > 60 ? `${text.slice(0, 57)}...` : text;
};

const number = (min: number, max: number, whole = false): Check => (value, at, errors) => {
  if (typeof value !== "number" || !Number.isFinite(value) || (whole && !Number.isInteger(value))) {
    errors.push(`${at} must be a ${whole ? "whole " : ""}number, not ${show(value)}`);
  } else if (value < min || value > max) {
    errors.push(`${at} must be from ${min} to ${max}, not ${value}`);
  }
};

const yesNo: Check = (value, at, errors) => {
  if (typeof value !== "boolean") errors.push(`${at} must be true or false, not ${show(value)}`);
};

const anyText: Check = (value, at, errors) => {
  if (typeof value !== "string") errors.push(`${at} must be text, not ${show(value)}`);
};

const matching = (test: (text: string) => boolean, wanted: string): Check => (value, at, errors) => {
  if (typeof value !== "string" || !test(value)) errors.push(`${at} must be ${wanted}, not ${show(value)}`);
};

const oneOf = (...allowed: (string | number)[]): Check => (value, at, errors) => {
  if (!allowed.includes(value as string | number)) {
    errors.push(`${at} must be one of ${allowed.join(", ")}, not ${show(value)}`);
  }
};

const orNull = (check: Check): Check => (value, at, errors) => {
  if (value !== null) check(value, at, errors);
};

const list = (item: Check, min: number, max: number): Check => (value, at, errors) => {
  if (!Array.isArray(value)) {
    errors.push(`${at} must be a list, not ${show(value)}`);
    return;
  }
  if (value.length < min || value.length > max) {
    errors.push(`${at} must have ${min === max ? min : `${min} to ${max}`} items, not ${value.length}`);
  }
  value.forEach((entry, index) => item(entry, `${at}.${index}`, errors));
};

const object = (fields: Record<string, Check>, optional: string[] | "all" = []): Check => (value, at, errors) => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    errors.push(`${at || "settings"} must be an object, not ${show(value)}`);
    return;
  }
  const record = value as Record<string, unknown>;
  const prefix = at ? `${at}.` : "";
  for (const key of Object.keys(record)) {
    // A misspelt key would otherwise be ignored in silence, which is the worst answer for a person or an agent.
    if (!Object.hasOwn(fields, key)) errors.push(`${prefix}${key} is not a known setting`);
  }
  for (const [key, check] of Object.entries(fields)) {
    if (Object.hasOwn(record, key)) check(record[key], `${prefix}${key}`, errors);
    else if (optional !== "all" && !optional.includes(key)) errors.push(`${prefix}${key} is missing`);
  }
};

const isDate = (text: string): boolean => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const parsed = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(text);
};

const isVideoSource = (text: string): boolean =>
  text === "built-in" || posix.isAbsolute(text) || win32.isAbsolute(text);

const metres = number(-1000, 1000);
const vec3 = list(metres, 3, 3);
// Corners may sit outside the picture. A steeply aimed projector puts them well past its edges.
const corners = list(list(number(-10, 10), 2, 2), 4, 4);

const specFields: Record<keyof ProjectorSpec, Check> = {
  id: anyText,
  brand: anyText,
  model: anyText,
  lumens: number(1, 200_000),
  lumensBasis: oneOf("ANSI", "ISO 21118", "centre", "unstated", "user"),
  width: number(1, 16_384, true),
  height: number(1, 16_384, true),
  contrast: orNull(number(1, 100_000_000)),
  light: oneOf("laser", "lamp", "led", "unknown"),
  throwMin: number(0.05, 50),
  throwMax: number(0.05, 50),
  shiftV: number(-5, 5),
  shiftH: number(-5, 5),
  outdoorRated: yesNo,
  noiseDb: orNull(number(0, 200)),
  watts: orNull(number(0, 100_000)),
  weightKg: orNull(number(0, 10_000)),
  sources: list(object({ url: anyText, read: anyText }), 0, 100),
  notes: anyText,
};

const projectorFields: Record<keyof ProjectorSetup, Check> = {
  id: matching((text) => /^[A-Za-z0-9_-]{1,64}$/.test(text), "letters, digits, - or _"),
  spec: matching((text) => text.length > 0, "a projector model id or custom"),
  custom: object(specFields, "all"),
  enabled: yesNo,
  wall: oneOf("front", "east"),
  position: vec3,
  target: vec3,
  throwRatio: number(0.05, 50),
  lightLoss: number(0, 1),
  slice: list(number(0, 1), 2, 2),
  overlap: number(0, 1),
  displayId: orNull(number(-Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, true)),
  displayLabel: anyText,
  corners,
};

const conditionFields: Record<keyof Conditions, Check> = {
  date: matching(isDate, "a real date like 2027-04-17"),
  time: matching((text) => /^([01]\d|2[0-3]):[0-5]\d$/.test(text), "a 24-hour time like 21:15"),
  weather: oneOf("clear", "partly", "overcast"),
  streetLux: number(0, 200_000),
  canopyLamps: yesNo,
  wallReflectance: number(0, 1),
  wetGround: yesNo,
};

const trackingFields: Record<keyof TrackingSetup, Check> = {
  enabled: yesNo,
  cameraLabel: anyText,
  mode: oneOf("wall", "elsewhere"),
  wallCorners: corners,
  mirror: yesNo,
  character: oneOf("diver", "star", "fish", "stick"),
  characterScale: number(0.01, 100),
  maxPeople: number(1, 20, true),
};

const settingsFields: Record<keyof Settings, Check> = {
  version: oneOf(1),
  projectors: list(object(projectorFields, ["custom"]), 1, 3),
  conditions: object(conditionFields),
  tracking: object(trackingFields),
  show: object({
    source: matching(isVideoSource, "built-in or the full path of a video file"),
    playing: yesNo,
    volume: number(0, 1),
  }),
  view: object({
    mode: oneOf("preview", "projection"),
    hideControls: yesNo,
    exposure: oneOf("eye", "camera"),
    testPattern: yesNo,
  }),
};

export function checkSettings(value: unknown): Checked {
  const errors: string[] = [];
  object(settingsFields)(value, "", errors);
  if (errors.length > 0) return { ok: false, errors };

  const settings = value as Settings;
  const seen = new Set<string>();
  settings.projectors.forEach((projector, index) => {
    const at = `projectors.${index}`;
    if (seen.has(projector.id)) errors.push(`${at}.id repeats ${projector.id}. Each projector needs its own id`);
    seen.add(projector.id);
    if (projector.slice[0] >= projector.slice[1]) errors.push(`${at}.slice must start before it ends`);
  });
  return errors.length > 0 ? { ok: false, errors } : { ok: true, settings };
}

export function parseSettings(text: string): Checked {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`The file is not valid JSON: ${(error as Error).message}`] };
  }
  return checkSettings(value);
}
