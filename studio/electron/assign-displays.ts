import type { DisplayInfo, ProjectorSetup } from "../src/shared/types";

/** A display and the place of its top left corner on the desktop. Two identical projectors differ only in this. */
export type PlacedDisplay = DisplayInfo & { x?: number; y?: number };

export type Placement = { projectorId: string; displayId: number };
type Wanted = Pick<ProjectorSetup, "id" | "enabled" | "displayId" | "displayLabel">;

export interface AssignInput {
  projectors: Wanted[];
  displays: PlacedDisplay[];
  /** The display the control window is on. */
  controlDisplayId: number | null;
  /** Outputs already running that must not move. */
  pinned?: ReadonlyMap<string, number>;
  /** The display each projector used last, when known. It adds the size and place that ProjectorSetup cannot hold. */
  lastUsed?: ReadonlyMap<string, PlacedDisplay>;
}

const sameSize = (a: DisplayInfo, b: DisplayInfo) => a.width === b.width && a.height === b.height;
const apart = (a: PlacedDisplay, b: PlacedDisplay) => Math.abs((a.x ?? 0) - (b.x ?? 0)) + Math.abs((a.y ?? 0) - (b.y ?? 0));

/** The display this projector asks for, or null when it asks for none or that display is not connected. */
function chosen(projector: Wanted, displays: PlacedDisplay[], last: PlacedDisplay | undefined, taken: Set<number>) {
  const label = projector.displayLabel.trim();
  const named = label ? displays.filter((display) => display.label === label) : [];
  const byId = displays.find((display) => display.id === projector.displayId);
  // Ids can be handed to another display after a restart. Trust the id unless the saved name is on a different display.
  if (byId && (named.length === 0 || named.includes(byId))) return byId;
  // With nothing else to go by, the first projector gets the one furthest left.
  const free = named
    .filter((display) => !taken.has(display.id))
    .sort((a, b) => (last ? apart(a, last) - apart(b, last) : 0) || (a.x ?? 0) - (b.x ?? 0) || (a.y ?? 0) - (b.y ?? 0));
  return (last && free.find((display) => sameSize(display, last))) ?? free[0] ?? named[0] ?? null;
}

/**
 * One display per enabled projector. Order of preference: the chosen display, a free external display, any free
 * display, the control window's display, and only then a display that already has a projector.
 */
export function assignDisplays(input: AssignInput): Placement[] {
  const { displays, controlDisplayId, pinned, lastUsed } = input;
  const enabled = input.projectors.filter((projector) => projector.enabled);
  if (displays.length === 0) return [];

  const load = new Map<number, number>(displays.map((display) => [display.id, 0]));
  const placed = new Map<string, number>();
  const taken = new Set<number>();
  const place = (projectorId: string, displayId: number) => {
    placed.set(projectorId, displayId);
    taken.add(displayId);
    load.set(displayId, (load.get(displayId) ?? 0) + 1);
  };

  for (const projector of enabled) {
    const displayId = pinned?.get(projector.id);
    if (displayId !== undefined && load.has(displayId)) place(projector.id, displayId);
  }

  const wantsControl: Wanted[] = [];
  const unplaced: Wanted[] = [];
  for (const projector of enabled) {
    if (placed.has(projector.id)) continue;
    const display = chosen(projector, displays, lastUsed?.get(projector.id), taken);
    if (display && display.id === controlDisplayId) wantsControl.push(projector);
    else if (display && !taken.has(display.id)) place(projector.id, display.id);
    else unplaced.push(projector);
  }

  const rank = (display: DisplayInfo): number[] => [
    load.get(display.id) ?? 0,
    display.id === controlDisplayId ? 1 : 0,
    display.internal ? 1 : 0,
    display.primary ? 1 : 0,
    display.id,
  ];
  const before = (a: DisplayInfo, b: DisplayInfo) => {
    const left = rank(a);
    const right = rank(b);
    for (let index = 0; index < left.length; index++) {
      const difference = (left[index] ?? 0) - (right[index] ?? 0);
      if (difference !== 0) return difference;
    }
    return 0;
  };
  // Projectors that asked for the control display go last, so they are the ones to get it if someone must.
  for (const projector of [...unplaced, ...wantsControl]) {
    const best = [...displays].sort(before)[0];
    if (best) place(projector.id, best.id);
  }

  return enabled.flatMap((projector) => {
    const displayId = placed.get(projector.id);
    return displayId === undefined ? [] : [{ projectorId: projector.id, displayId }];
  });
}

interface Missing {
  projectorId: string;
  /** The display it had, with the place it had before anything was unplugged. */
  display: PlacedDisplay;
}

/**
 * Finds displays that went away and came back, by id, then by name and size. Never guesses a different one.
 * Identical projectors differ only in where they stand, so each output takes the look-alike nearest its old place.
 */
export function findReturned(
  missing: readonly Missing[],
  displays: readonly PlacedDisplay[],
  inUse: ReadonlySet<number>,
): Map<string, PlacedDisplay> {
  const found = new Map<string, PlacedDisplay>();
  const free = new Set(displays.filter((display) => !inUse.has(display.id)));
  const waiting = missing.filter(({ projectorId, display: lost }) => {
    const back = [...free].find((display) => display.id === lost.id && display.label === lost.label);
    if (!back) return true;
    found.set(projectorId, back);
    free.delete(back);
    return false;
  });

  // Tries every pairing. There are at most three projectors, so there are few.
  let best: { count: number; distance: number; pairs: [string, PlacedDisplay][] } = { count: 0, distance: 0, pairs: [] };
  const search = (index: number, left: ReadonlySet<PlacedDisplay>, pairs: [string, PlacedDisplay][], distance: number) => {
    const next = waiting[index];
    if (!next) {
      if (pairs.length > best.count || (pairs.length === best.count && distance < best.distance)) {
        best = { count: pairs.length, distance, pairs };
      }
      return;
    }
    for (const display of left) {
      if (display.label !== next.display.label || !sameSize(display, next.display)) continue;
      const rest = new Set(left);
      rest.delete(display);
      search(index + 1, rest, [...pairs, [next.projectorId, display]], distance + apart(display, next.display));
    }
    search(index + 1, left, pairs, distance);
  };
  search(0, free, [], 0);
  for (const [projectorId, display] of best.pairs) found.set(projectorId, display);
  return found;
}
