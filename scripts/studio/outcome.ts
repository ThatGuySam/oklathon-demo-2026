import type { Outcome } from "../../studio/electron/self-test";

export type { Outcome };

/** Splits the app options at each --or. Each part is one way to start the app. */
export function waysToStart(words: readonly string[]): string[][] {
  const ways: string[][] = [[]];
  for (const word of words) {
    if (word === "--or") ways.push([]);
    else ways.at(-1)?.push(word);
  }
  return ways;
}

/** The app's own report has to agree with its exit code, which could come from a wrapper. Anything unclear has failed. */
export function readOutcome(code: number, report: unknown): Outcome {
  const said = typeof report === "object" && report !== null && "outcome" in report ? report.outcome : null;
  if (code === 0 && said === "passed") return "passed";
  if (code === 3 && said === "not tested") return "not tested";
  return "failed";
}

/** For several ways to start one package: one that works is enough. "Not tested" only when no way showed a fault. */
export function bestOf(outcomes: readonly Outcome[]): Outcome {
  if (outcomes.includes("passed")) return "passed";
  return outcomes.length > 0 && outcomes.every((outcome) => outcome === "not tested") ? "not tested" : "failed";
}

/** For several packages: every one has to pass. */
export function worstOf(outcomes: readonly Outcome[]): Outcome {
  if (outcomes.length === 0 || outcomes.includes("failed")) return "failed";
  return outcomes.includes("not tested") ? "not tested" : "passed";
}
