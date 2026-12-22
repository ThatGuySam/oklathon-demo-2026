// Legend and wall numbers for the heat map. The colours and steps match band() in scene/shaders.ts.
import type { Overlay, WallLabel } from "../scene";
import { h } from "./dom";

const COLOURS = ["#440154", "#46327e", "#365c8d", "#277f8e", "#1fa187", "#4ac16d", "#9fda3a", "#fde725"] as const;
const STEPS = {
  lux: ["under 3", "3", "10", "30", "100", "300", "1,000", "10,000 and up"],
  contrast: ["under 1.5", "1.5", "2", "4", "7", "15", "30", "50 and up"],
} as const;
const TITLES = {
  lux: "Lux on the wall, white picture plus all other light",
  contrast: "Contrast, white against black. 7 is usable and 15 is good",
} as const;

export interface HeatLayer { element: HTMLElement; legend: HTMLElement; show(overlay: Overlay): void; place(labels: WallLabel[]): void }

export function heatLayer(): HeatLayer {
  const element = h("div", { class: "heat-labels", aria: { hidden: "true" } });
  const legend = h("div", { class: "legend", hidden: true });
  let overlay: Overlay = "none";
  let signature = "";
  return {
    element,
    legend,
    show(next) {
      overlay = next;
      legend.hidden = next === "none";
      if (next === "none") return;
      legend.replaceChildren(h("strong", {}, TITLES[next]), h("ol", {}, ...STEPS[next].map((step, i) => {
        const swatch = h("i", {});
        swatch.style.background = COLOURS[i] ?? "";
        return h("li", {}, swatch, step);
      })));
    },
    place(labels) {
      const next = labels.map((l) => `${l.x.toFixed(0)},${l.y.toFixed(0)},${l.value.toPrecision(3)}`).join(";");
      if (next === signature) return;
      signature = next;
      element.replaceChildren(...labels.map((label) => {
        const digits = label.value < 10 ? 1 : 0;
        const text = label.value.toLocaleString("en-US", { maximumFractionDigits: digits });
        const tag = h("span", {}, overlay === "lux" ? `${text} lux` : `${text} : 1`);
        tag.style.transform = `translate(${label.x}px, ${label.y}px) translate(-50%, -50%)`;
        return tag;
      }));
    },
  };
}
