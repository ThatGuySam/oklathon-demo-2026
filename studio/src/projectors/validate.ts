import type { ProjectorSpec } from "../shared/types";

// These limits catch typing and unit mistakes. They are our own wide guesses, not figures from a maker.
const LIMITS = {
  lumens: [1, 200_000],
  pixels: [320, 16_384],
  contrast: [1, 100_000_000],
  throwRatio: [0.05, 30],
  shift: [0, 3],
  noiseDb: [1, 120],
  watts: [1, 50_000],
  weightKg: [0.05, 2_000],
} as const;

const BASES: readonly unknown[] = ["ANSI", "ISO 21118", "centre", "unstated", "user"];
const LIGHTS: readonly unknown[] = ["laser", "lamp", "led", "unknown"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isRealDate(value: unknown): boolean {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  // Date rolls 2026-02-30 over to March, so compare it with the original text.
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

/** Returns one plain sentence for each problem. An empty list means the spec can be used. */
export function specProblems(value: unknown): string[] {
  if (!isRecord(value)) return ["The projector must be an object with named values."];
  const spec = value;
  const problems: string[] = [];

  const checkNumber = (key: keyof ProjectorSpec, label: string, [min, max]: readonly [number, number], hint = "") => {
    const n = spec[key];
    if (typeof n !== "number" || !Number.isFinite(n)) {
      problems.push(`${label} must be a number.`);
    } else if (n < min || n > max) {
      problems.push(`${label} is ${n}. It must be from ${min} to ${max}.${hint}`);
    }
  };
  const checkOptional = (key: keyof ProjectorSpec, label: string, limits: readonly [number, number]) => {
    if (spec[key] !== null) checkNumber(key, `${label}, when known,`, limits);
  };

  for (const key of ["id", "brand", "model"] as const) {
    const text = spec[key];
    if (typeof text !== "string" || text.trim() === "") problems.push(`The ${key} is missing.`);
  }

  checkNumber("lumens", "Brightness in lumens", LIMITS.lumens);
  if (!BASES.includes(spec.lumensBasis)) problems.push(`The lumens basis must be one of: ${BASES.join(", ")}.`);
  if (!LIGHTS.includes(spec.light)) problems.push(`The light source must be one of: ${LIGHTS.join(", ")}.`);

  for (const key of ["width", "height"] as const) {
    checkNumber(key, `Picture ${key} in pixels`, LIMITS.pixels);
    const n = spec[key];
    if (typeof n === "number" && Number.isFinite(n) && !Number.isInteger(n)) {
      problems.push(`Picture ${key} in pixels must be a whole number.`);
    }
  }

  checkNumber("throwMin", "The shortest throw ratio", LIMITS.throwRatio);
  checkNumber("throwMax", "The longest throw ratio", LIMITS.throwRatio);
  if (typeof spec.throwMin === "number" && typeof spec.throwMax === "number" && spec.throwMin > spec.throwMax) {
    problems.push(`The shortest throw ratio (${spec.throwMin}) is larger than the longest (${spec.throwMax}).`);
  }

  const percentHint = " Enter a fraction from the centre, so 50% of the full picture is 0.5.";
  checkNumber("shiftV", "Vertical lens shift", LIMITS.shift, percentHint);
  checkNumber("shiftH", "Horizontal lens shift", LIMITS.shift, percentHint);

  checkOptional("contrast", "Contrast", LIMITS.contrast);
  checkOptional("noiseDb", "Noise in decibels", LIMITS.noiseDb);
  checkOptional("watts", "Power in watts", LIMITS.watts);
  checkOptional("weightKg", "Weight in kilograms", LIMITS.weightKg);

  if (typeof spec.outdoorRated !== "boolean") problems.push("Outdoor rated must be true or false.");
  if (spec.notes !== undefined && typeof spec.notes !== "string") problems.push("Notes must be text.");

  if (!Array.isArray(spec.sources)) {
    problems.push("Sources must be a list. It may be empty for a custom projector.");
  } else {
    spec.sources.forEach((source: unknown, index) => {
      const n = index + 1;
      if (!isRecord(source)) {
        problems.push(`Source ${n} must have a web address and a date.`);
        return;
      }
      if (typeof source.url !== "string" || !/^https?:\/\/\S+$/.test(source.url)) {
        problems.push(`Source ${n} needs a full web address.`);
      }
      if (!isRealDate(source.read)) problems.push(`Source ${n} needs the date it was read, as YYYY-MM-DD.`);
    });
  }
  return problems;
}

/** Throws an error that lists every problem. */
export function assertSpec(value: unknown): asserts value is ProjectorSpec {
  const problems = specProblems(value);
  if (problems.length === 0) return;
  const name = isRecord(value) && typeof value.id === "string" && value.id ? `"${value.id}"` : "without an id";
  throw new Error(`Projector ${name} cannot be used. ${problems.join(" ")}`);
}

/** Checks the built-in list. Real models also need a source, and ids must not repeat. */
export function parseCatalogue(data: unknown): ProjectorSpec[] {
  if (!Array.isArray(data)) throw new Error("The projector list must be a list.");
  const seen = new Set<string>();
  return data.map((entry: unknown) => {
    assertSpec(entry);
    if (entry.id === "custom") throw new Error('The id "custom" is reserved for hand-entered projectors.');
    if (seen.has(entry.id)) throw new Error(`The projector id "${entry.id}" is used twice.`);
    if (entry.sources.length === 0) throw new Error(`Projector "${entry.id}" has no source for its numbers.`);
    seen.add(entry.id);
    return entry;
  });
}
