// The strip along the bottom: one day at the building, coloured like its sky, with the sun's times marked.
import { sunPosition, sunTimes } from "../light";
import type { Settings } from "../shared/types";
import { clock, h } from "./dom";

const DAY = 1440;
const SKY: [elevation: number, color: [number, number, number]][] = [
  [-18, [10, 15, 34]], [-12, [20, 30, 72]], [-6, [62, 56, 122]], [-2, [206, 104, 88]], [3, [244, 172, 108]], [12, [126, 184, 232]], [45, [172, 218, 250]],
];

const toMinutes = (time: string): number => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return hour * 60 + minute;
};
const toTime = (minutes: number): string =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

function skyColor(elevation: number): string {
  const first = SKY[0]!;
  if (elevation <= first[0]) return `rgb(${first[1].join(" ")})`;
  for (let i = 1; i < SKY.length; i++) {
    const [low, a] = SKY[i - 1]!, [high, b] = SKY[i]!;
    if (elevation <= high) {
      const t = (elevation - low) / (high - low);
      return `rgb(${a.map((v, k) => Math.round(v + (b[k]! - v) * t)).join(" ")})`;
    }
  }
  return `rgb(${SKY[SKY.length - 1]![1].join(" ")})`;
}

export interface DayBar { element: HTMLElement; update(settings: Settings, earliestGood: string | null): void }

export function dayBar(onTime: (time: string) => void): DayBar {
  let date = "";
  const now = h("output", { class: "day-now" });
  const input: HTMLInputElement = h("input", {
    type: "range", min: "0", max: String(DAY - 1), step: "5", key: "day",
    on: { input: () => { now.textContent = clock(toTime(input.valueAsNumber)); onTime(toTime(input.valueAsNumber)); } },
    aria: { label: "Time of day" },
  });
  const strip = h("div", { class: "day-strip" });
  const marks = h("div", { class: "day-marks", aria: { hidden: "true" } });
  const good = h("div", { class: "day-good", aria: { hidden: "true" } });
  const element = h("section", { class: "day", aria: { label: "Time of day" } }, now, h("div", { class: "day-track" }, strip, good, input, marks));

  function paint(next: string): void {
    date = next;
    const stops: string[] = [];
    for (let minute = 0; minute < DAY; minute += 20) {
      try {
        stops.push(`${skyColor(sunPosition(next, toTime(minute)).elevation)} ${((minute / DAY) * 100).toFixed(2)}%`);
      } catch {
        // The hour that daylight saving skips has no sun position.
      }
    }
    strip.style.background = `linear-gradient(90deg, ${stops.join(", ")})`;
    const { sunrise, sunset, civilDusk } = sunTimes(next);
    marks.replaceChildren(...([["Sunrise", sunrise], ["Sunset", sunset], ["Dusk", civilDusk]] as const).map(([name, time]) => {
      const mark = h("span", { class: `mark mark-${name.toLowerCase()}` }, h("b", {}, name), ` ${clock(time)}`);
      mark.style.left = `${(toMinutes(time) / DAY) * 100}%`;
      return mark;
    }));
  }

  return {
    element,
    update({ conditions }, earliestGood) {
      if (conditions.date !== date) paint(conditions.date);
      now.textContent = clock(conditions.time);
      if (document.activeElement !== input || input.value !== String(toMinutes(conditions.time))) input.value = String(toMinutes(conditions.time));
      input.setAttribute("aria-valuetext", clock(conditions.time));
      good.hidden = earliestGood === null;
      if (earliestGood) good.style.left = `${(toMinutes(earliestGood) / DAY) * 100}%`;
    },
  };
}
