// A made-up dancer for checking the interaction without a camera. The panel labels it as pretend.
import type { Joint, Person } from "../shared/types";

/** Landmarks in the order MediaPipe uses, in body heights from the feet, facing the viewer. */
export function pretendDancer(timeMs: number): Person {
  const t = timeMs / 1000;
  const centre = 0.5 + 0.22 * Math.sin(t * 0.45);
  const hop = Math.max(0, Math.sin(t * 4.2)) * 0.09;
  const reach = Math.sin(t * 2.1), kick = Math.sin(t * 4.2);
  const joints: Joint[] = Array.from({ length: 33 }, (_, i) => at(0, i <= 10 ? 0.92 : 0.5));

  function at(x: number, up: number): Joint {
    // 0.42 is the body's share of the picture height. The picture is 3.5 times as wide as it is high.
    return { x: centre + (x * 0.42) / 3.5, y: 0.93 - (up + hop) * 0.42, z: 0, score: 1 };
  }
  const put = (index: number, x: number, up: number) => { joints[index] = at(x, up); };

  put(0, 0, 0.9);
  put(7, 0.05, 0.92); put(8, -0.05, 0.92);
  put(11, 0.12, 0.78); put(12, -0.12, 0.78);
  put(13, 0.26, 0.8 + reach * 0.14); put(14, -0.26, 0.8 - reach * 0.14);
  const hands = [[15, 0.36, 0.86 + reach * 0.26], [16, -0.36, 0.86 - reach * 0.26]] as const;
  for (const [index, x, up] of hands) for (const finger of [0, 2, 4, 6]) put(index + finger, x, up);
  put(23, 0.08, 0.48); put(24, -0.08, 0.48);
  put(25, 0.1 + kick * 0.03, 0.26); put(26, -0.1 + kick * 0.03, 0.26);
  const feet = [[27, 0.12 + Math.max(0, kick) * 0.1], [28, -0.12 - Math.max(0, -kick) * 0.1]] as const;
  for (const [index, x] of feet) for (const part of [0, 2, 4]) put(index + part, x, part === 0 ? 0.04 : 0);
  return { id: 1, joints, wall: joints, seenMs: timeMs };
}
