import type { ProjectorSetup, ProjectorSpec } from "../shared/types";
import catalogue from "../../data/projectors.json";
import { assertSpec, parseCatalogue } from "./validate";

export { assertSpec, parseCatalogue, specProblems } from "./validate";

export const projectors: ProjectorSpec[] = parseCatalogue(catalogue);

export function findProjector(id: string): ProjectorSpec | undefined {
  return projectors.find((spec) => spec.id === id);
}

/** Example values to edit. They do not describe a real product. */
const CUSTOM_START: ProjectorSpec = {
  id: "custom",
  brand: "Custom",
  model: "Projector",
  lumens: 20_000,
  lumensBasis: "user",
  width: 1920,
  height: 1200,
  contrast: null,
  light: "unknown",
  throwMin: 1,
  throwMax: 2,
  shiftV: 0,
  shiftH: 0,
  outdoorRated: false,
  noiseDb: null,
  watts: null,
  weightKg: null,
  sources: [],
  notes: "Example values, not a real product. Replace them with numbers from the spec sheet.",
};

function withChanges(base: ProjectorSpec, changes: Partial<ProjectorSpec>): ProjectorSpec {
  // A key set to undefined means "not filled in", so it must not erase the base value.
  const given = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== undefined));
  const spec: ProjectorSpec = { ...base, ...given };
  // A hand-entered brightness no longer has the maker's basis.
  if (changes.lumens !== undefined && changes.lumens !== base.lumens && changes.lumensBasis === undefined) {
    spec.lumensBasis = "user";
  }
  assertSpec(spec);
  return spec;
}

/** A complete hand-entered projector. Values left out come from the example above. Throws if a value is impossible. */
export function customProjector(values: Partial<ProjectorSpec> = {}): ProjectorSpec {
  return withChanges(CUSTOM_START, values);
}

/** The spec to simulate, with any custom values applied. Throws a readable error for an unknown id or an impossible value. */
export function resolveSpec(setup: ProjectorSetup): ProjectorSpec {
  if (setup.spec === "custom") return customProjector(setup.custom);
  const base = findProjector(setup.spec);
  if (!base) throw new Error(`No projector has the id "${setup.spec}". Choose one from the list, or use "custom".`);
  return withChanges(base, setup.custom ?? {});
}
