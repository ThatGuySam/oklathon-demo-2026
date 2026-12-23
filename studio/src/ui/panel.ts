import { projectorLux, shownContrast, usualShare, wallLux, type Verdict } from "../light";
import { customProjector, findProjector, projectors, resolveSpec } from "../projectors";
import { ASSUMED_DATE, calculatedCorners, cornersMovedByHand, keepHandCorners, layoutOf, placeForSlice, withCount, type Layout } from "../renderer/defaults";
import type { Store } from "../renderer/store";
import { PROJECTOR_COLOURS } from "../scene";
import { LENGTH, onWall } from "../scene/geometry";
import type { DisplayInfo, ProjectorSetup, ProjectorSpec, Settings, Wall } from "../shared/types";
import { button, choice, clock, h, numberField, selectField, slider, toggle } from "./dom";

export interface TrackingView { message: string; fps: number; state: string; cameras: string[]; pretend: boolean }

export interface PanelActions {
  openOutputs(): Promise<string>;
  closeOutputs(): Promise<void>;
  openWindow(projectorId: string): void;
  chooseVideo(): Promise<void>;
  findCameras(): Promise<void>;
  markWall(): void;
  pretend(on: boolean): void;
  hide(): void;
}

export interface Panel {
  element: HTMLElement;
  rebuild(): void;
  /** `broken` holds a sentence for each projector that is on but has numbers that cannot be used. */
  result(verdicts: { wall: Wall; verdict: Verdict }[], problem: string | null, broken?: string[]): void;
  tracking(view: TrackingView): void;
  displays(list: DisplayInfo[]): void;
  /** One notice for each subject, so news about one cannot hide or remove another. Null takes it away. */
  notice(about: NoticeAbout, text: string | null): void;
}

export type NoticeAbout = "video" | "camera" | "screens" | "graphics" | `output ${string}`;

const WALLS = [["front", "Front wall"], ["east", "East wall"]] as const;
const SLICES = {
  whole: ["Whole wall", [0, 1]], left: ["Left half", [0, 0.5]], right: ["Right half", [0.5, 1]],
  third1: ["Left third", [0, 1 / 3]], third2: ["Middle third", [1 / 3, 2 / 3]], third3: ["Right third", [2 / 3, 1]],
} as const;
type SliceName = keyof typeof SLICES;

export function createPanel(store: Store, actions: PanelActions): Panel {
  const body = h("div", { class: "panel-body" });
  const result = h("div", { class: "result", aria: { live: "polite", atomic: "true" } });
  const noticeBox = h("div", { class: "notice", hidden: true, aria: { role: "status" } });
  const notices = new Map<NoticeAbout, string>();
  const trackingText = h("p", { class: "note", aria: { role: "status" } });
  const problemBoxes = new Map<string, HTMLElement>();
  /** Brings a card's headings and zoom range up to date while someone types, without replacing the box they type in. */
  const refresh = new Map<string, () => void>();
  const openDetails = new Set<string>();
  /** Projectors taken away by choosing a smaller number, so choosing a larger one brings back their model and corners. */
  let parked: ProjectorSetup[] = [];
  let displays: DisplayInfo[] = [];
  let track: TrackingView = { message: "Tracking is off.", fps: 0, state: "off", cameras: [], pretend: false };

  const element = h("aside", { class: "panel", aria: { label: "Controls" } },
    h("header", {}, h("h1", {}, "StarSpace Studio"), button("Hide controls", actions.hide, { class: "quiet" })),
    // Both stay in view while the rest scrolls, because a notice often answers a button far down the panel.
    h("div", { class: "status" }, result, noticeBox), body);

  const change = store.change.bind(store);
  /** For edits that change which controls exist. */
  const reshape = (edit: (draft: Settings) => void): void => { change(edit); rebuild(); };
  const editProjector = (id: string, edit: (p: ProjectorSetup) => ProjectorSetup | void, redraw = false, keepCorners = true): void => {
    change((draft) => {
      const index = draft.projectors.findIndex((p) => p.id === id);
      const mine = draft.projectors[index];
      if (!mine) return;
      const before = structuredClone(mine), after = edit(mine) ?? mine;
      draft.projectors[index] = keepCorners ? keepHandCorners(before, after) : after;
    });
    if (redraw) rebuild();
    else refresh.get(id)?.();
  };

  function projectorSection(settings: Settings): HTMLElement {
    const count = String(Math.min(3, settings.projectors.length)) as "1" | "2" | "3";
    const arrange = (n: 1 | 2 | 3, layout: Layout) => reshape((d) => {
      const all = [...d.projectors, ...parked.filter((p) => !d.projectors.some((q) => q.id === p.id))].slice(0, 3);
      d.projectors = withCount(all, n, layout);
      parked = all.slice(n);
    });
    return h("section", {}, h("h2", {}, "Projectors"),
      choice({
        key: "count", label: "How many", value: count, options: [["1", "One"], ["2", "Two"], ["3", "Three"]],
        onChange: (n) => arrange(Number(n) as 1 | 2 | 3, "front"),
      }),
      count === "3" && choice<Layout>({
        key: "layout", label: "Where the three go", value: layoutOf(settings.projectors), options: [["front", "All on the front"], ["side", "Two front, one side"]],
        onChange: (layout) => arrange(3, layout),
      }),
      h("p", { class: "note" }, "Three on the front give its brightest picture. Choosing here places them again. Corners you moved by hand stay."),
      ...settings.projectors.map(projectorCard));
  }

  function projectorCard(setup: ProjectorSetup, index: number): HTMLElement {
    const { id } = setup;
    const k = (name: string) => `${id}.${name}`;
    let spec: ProjectorSpec | null = null;
    try { spec = resolveSpec(setup); } catch { /* The problem list below says what is wrong. */ }
    const dot = h("i", { class: "dot" });
    dot.style.background = PROJECTOR_COLOURS[index % PROJECTOR_COLOURS.length] ?? "";
    const problems = h("ul", { class: "problems" });
    problemBoxes.set(id, problems);
    const byHand = h("div", { class: "by-hand", hidden: !cornersMovedByHand(setup) },
      h("p", { class: "note" }, "Output corners were lined up by hand. They stay as they are when you change other settings, so check them on the wall."),
      button("Go back to the calculated corners", () => editProjector(id, (p) => {
        p.corners = calculatedCorners(p) ?? p.corners;
      }, true, false), { key: k("corners") }));

    const models: [string, string][] = projectors.map((p) => [p.id, `${p.brand} ${p.model}, ${p.lumens.toLocaleString("en-US")} lm`]);
    models.push(["custom", "Custom, type the numbers yourself"]);
    if (!models.some(([value]) => value === setup.spec)) models.unshift([setup.spec, `Unknown model: ${setup.spec}`]);

    const slice = (Object.keys(SLICES) as SliceName[]).find((name) => {
      const [from, to] = SLICES[name][1];
      return Math.abs(from - setup.slice[0]) < 0.002 && Math.abs(to - setup.slice[1]) < 0.002;
    });
    const out = setup.wall === "east" ? setup.position[0] - LENGTH : setup.position[2];
    const along = (p: ProjectorSetup["position"]) => (setup.wall === "east" ? -p[2] : p[0]);

    const place = (what: "position" | "target", part: "along" | "up" | "out", value: number | null) => {
      if (value === null) return;
      editProjector(id, (p) => {
        const now = p[what];
        const east = p.wall === "east";
        const next = { along: east ? -now[2] : now[0], up: now[1], out: east ? now[0] - LENGTH : now[2], [part]: value };
        p[what] = onWall(p.wall, next.along, next.out, next.up);
      });
    };

    const throwMin = spec?.throwMin ?? 0.1, throwMax = spec?.throwMax ?? 10;
    return h("article", { class: "card" },
      h("div", { class: "row" }, h("h3", {}, dot, `Projector ${index + 1}`),
        toggle({ key: k("enabled"), label: "On", value: setup.enabled, onChange: (on) => editProjector(id, (p) => { p.enabled = on; }) })),
      selectField({
        key: k("spec"), label: "Model", value: setup.spec, options: models,
        onChange: (value) => editProjector(id, (p) => {
          const { custom: _old, ...rest } = p;
          const next: ProjectorSetup = { ...rest, spec: value };
          if (value === "custom") next.custom = spec ? starting(spec) : {};
          // Used lamps are dimmer than lasers. A share that someone chose stays.
          const model = findProjector(value);
          if (model && (!spec || p.lightLoss === usualShare(spec))) next.lightLoss = usualShare(model);
          try { return placeForSlice(next); } catch { return next; }
        }, true),
      }),
      projectors.length === 0 && h("p", { class: "note" }, "No checked models are in the list yet. Type the numbers from the maker's spec sheet below."),
      specDetails(setup, spec),
      problems,
      byHand,
      details(k("place"), "Position and aim",
        selectField({
          key: k("wall"), label: "Wall", value: setup.wall, options: WALLS,
          onChange: (wall) => editProjector(id, (p) => tryPlace({ ...p, wall }), true),
        }),
        selectField<SliceName | "own">({
          key: k("slice"), label: "Part of the wall", value: slice ?? "own",
          options: [...(Object.keys(SLICES) as SliceName[]).map((s) => [s, SLICES[s][0]] as const), ...(slice ? [] : [["own", "Own values"] as const])],
          onChange: (name) => {
            if (name !== "own") editProjector(id, (p) => tryPlace({ ...p, slice: [...SLICES[name][1]] }), true);
          },
        }),
        slider({
          key: k("overlap"), label: "Soft edge with the neighbour", value: setup.overlap, min: 0, max: 0.4, step: 0.01, show: percent,
          onChange: (value) => editProjector(id, (p) => { p.overlap = value; }),
        }),
        h("p", { class: "note" }, "Give both neighbours the same soft edge, or the join will show."),
        h("div", { class: "grid" },
          numberField({ key: k("x"), label: "Along the wall", unit: "m", value: along(setup.position), min: -60, max: 90, step: 0.1, onChange: (v) => place("position", "along", v) }),
          numberField({ key: k("z"), label: "Away from wall", unit: "m", value: out, min: 1, max: 150, step: 0.1, onChange: (v) => place("position", "out", v) }),
          numberField({ key: k("y"), label: "Lens height", unit: "m", value: setup.position[1], min: 0, max: 30, step: 0.1, onChange: (v) => place("position", "up", v) }),
          numberField({ key: k("ax"), label: "Aim along", unit: "m", value: along(setup.target), min: -10, max: 40, step: 0.1, onChange: (v) => place("target", "along", v) }),
          numberField({ key: k("ay"), label: "Aim height", unit: "m", value: setup.target[1], min: -5, max: 20, step: 0.1, onChange: (v) => place("target", "up", v) })),
        slider({
          key: k("throw"), label: "Zoom, as a throw ratio", value: setup.throwRatio, min: throwMin, max: throwMax, step: 0.01,
          show: (v) => v.toFixed(2), onChange: (v) => editProjector(id, (p) => { p.throwRatio = v; }),
        }),
        h("p", { class: "note", hidden: true }),
        h("div", { class: "buttons" },
          button("Move it to fit", () => editProjector(id, tryPlace, true), { key: k("fit") }))));
  }

  function specDetails(setup: ProjectorSetup, known: ProjectorSpec | null): HTMLElement {
    const { id } = setup;
    // A bad value in the settings file must not take away the boxes that can mend it.
    const spec: ProjectorSpec = known ?? { ...(findProjector(setup.spec) ?? customProjector()), ...setup.custom };
    const set = <K extends keyof ProjectorSpec>(name: K, value: ProjectorSpec[K]) =>
      editProjector(id, (p) => { p.custom = { ...p.custom, [name]: value }; });
    const number = (name: "lumens" | "width" | "height" | "throwMin" | "throwMax" | "shiftV" | "shiftH", label: string, min: number, max: number, step: number, unit?: string) =>
      numberField({ key: `${id}.${name}`, label, value: spec[name], min, max, step, whole: name === "width" || name === "height", ...(unit ? { unit } : {}), onChange: (v) => { if (v !== null) set(name, v); } });
    const optional = (name: "contrast" | "noiseDb" | "watts" | "weightKg", label: string, min: number, max: number, unit?: string) =>
      numberField({ key: `${id}.${name}`, label, value: spec[name], min, max, optional: true, ...(unit ? { unit } : {}), onChange: (v) => set(name, v) });
    const heading = h("span", {});
    const reset = button("Go back to the maker's numbers", () => editProjector(id, ({ custom: _gone, ...p }) => p, true));
    const update = () => {
      const now = store.current.projectors.find((p) => p.id === id);
      if (!now) return;
      const changed = now.spec !== "custom" && Object.keys(now.custom ?? {}).length > 0;
      reset.hidden = !changed;
      const byHand = body.querySelector<HTMLElement>(`[data-key="${CSS.escape(`${id}.corners`)}"]`)?.parentElement;
      if (byHand) byHand.hidden = !cornersMovedByHand(now);
      try {
        const next = resolveSpec(now);
        heading.textContent = `${next.lumens.toLocaleString("en-US")} lumens, ${next.width} x ${next.height}${changed ? ", changed" : ""}`;
        const zoom = body.querySelector<HTMLInputElement>(`[data-key="${CSS.escape(`${id}.throw`)}"]`);
        if (zoom) {
          zoom.min = String(next.throwMin);
          zoom.max = String(next.throwMax);
          const fixed = isFixed(next), field = zoom.closest<HTMLElement>(".field"), note = field?.nextElementSibling;
          if (field) field.hidden = fixed;
          if (note instanceof HTMLElement) {
            note.hidden = !fixed;
            note.textContent = `Fixed lens. Throw ratio ${next.throwMin}.`;
          }
        }
      } catch { /* The problem list says what is wrong. */ }
    };
    refresh.set(id, update);
    return details(`${id}.values`, heading,
      h("div", { class: "grid" },
        number("lumens", "Brightness", 1, 200_000, 100, "lm"),
        optional("contrast", "Contrast", 1, 100_000_000, ": 1"),
        number("width", "Pixels across", 320, 16_384, 1),
        number("height", "Pixels down", 320, 16_384, 1),
        number("throwMin", "Shortest throw", 0.05, 30, 0.01),
        number("throwMax", "Longest throw", 0.05, 30, 0.01),
        number("shiftV", "Lens shift up", 0, 3, 0.01),
        number("shiftH", "Lens shift sideways", 0, 3, 0.01),
        optional("watts", "Power", 1, 50_000, "W"),
        optional("noiseDb", "Noise", 1, 120, "dB"),
        optional("weightKg", "Weight", 0.05, 2000, "kg")),
      slider({
        key: `${id}.loss`, label: "Rated light that reaches the wall", value: setup.lightLoss, min: 0.1, max: 1, step: 0.01, show: percent,
        onChange: (v) => editProjector(id, (p) => { p.lightLoss = v; }),
      }),
      h("p", { class: "note" }, "Lamps age, lenses gather dust and colour modes dim the picture. We guess 65% for lasers and 50% for used lamps."),
      toggle({ key: `${id}.outdoor`, label: "Rated for outdoors", value: spec.outdoorRated, onChange: (v) => set("outdoorRated", v) }),
      h("p", { class: "note" }, "Leave a box empty when the maker does not state it. Lens shift is a fraction: 0.5 means half the picture."),
      spec.notes ? h("p", { class: "note" }, spec.notes) : null,
      ...spec.sources.map((s) => h("p", { class: "note source" }, `Source, read ${s.read}: ${s.url}`)),
      reset);
  }

  function whenSection({ conditions: c }: Settings): HTMLElement {
    const assumed = h("p", { class: "note assumed", hidden: c.date !== ASSUMED_DATE }, "Assumed date. Nobody has confirmed one yet.");
    const id = "event-date";
    return h("section", {}, h("h2", {}, "Day and light"),
      h("div", { class: "field wide" }, h("label", { htmlFor: id }, "Date"),
        h("input", {
          id, key: "date", type: "date", value: c.date, required: true,
          on: { change: (event) => {
            const { value } = event.currentTarget as HTMLInputElement;
            if (!value) return;
            assumed.hidden = value !== ASSUMED_DATE;
            change((d) => { d.conditions.date = value; });
          } },
        })),
      assumed,
      choice({
        key: "weather", label: "Sky", value: c.weather, options: [["clear", "Clear"], ["partly", "Part cloud"], ["overcast", "Cloudy"]],
        onChange: (v) => change((d) => { d.conditions.weather = v; }),
      }),
      toggle({ key: "lamps", label: "Building's canopy lamps", note: "Turn these off for the show.", value: c.canopyLamps, onChange: (v) => change((d) => { d.conditions.canopyLamps = v; }) }),
      toggle({ key: "wet", label: "Wet wall and ground", value: c.wetGround, onChange: (v) => change((d) => { d.conditions.wetGround = v; }) }),
      slider({
        key: "street", label: "Street light on the wall", value: c.streetLux, min: 0, max: 50, step: 0.5, show: (v) => `${v} lux`,
        onChange: (v) => change((d) => { d.conditions.streetLux = v; }),
      }),
      h("p", { class: "note" }, "This number matters most after dark. Measure it at the wall with a light meter."),
      slider({
        key: "wall", label: "How much light the wall reflects", value: c.wallReflectance, min: 0.05, max: 0.95, step: 0.01, show: percent,
        onChange: (v) => change((d) => { d.conditions.wallReflectance = v; }),
      }));
  }

  function showSection({ show, view }: Settings): HTMLElement {
    return h("section", {}, h("h2", {}, "Show"),
      toggle({ key: "playing", label: "Play", value: show.playing, onChange: (v) => change((d) => { d.show.playing = v; }) }),
      toggle({
        key: "test", label: "Test picture", note: "Lines for the stems, windows and canopy.", value: view.testPattern,
        onChange: (v) => change((d) => { d.view.testPattern = v; }),
      }),
      h("p", { class: "note" }, show.source === "built-in" ? "Playing the built-in ocean show." : "Playing your own video."),
      h("div", { class: "buttons" },
        button("Choose a video", () => void actions.chooseVideo().then(rebuild), { key: "video" }),
        show.source !== "built-in" && button("Use the built-in show", () => reshape((d) => { d.show.source = "built-in"; }))),
      slider({ key: "volume", label: "Sound", value: show.volume, min: 0, max: 1, step: 0.01, show: percent, onChange: (v) => change((d) => { d.show.volume = v; }) }),
      choice({
        key: "exposure", label: "Look through", value: view.exposure, options: [["eye", "Your eyes"], ["camera", "A camera"]],
        onChange: (v) => change((d) => { d.view.exposure = v; }),
      }),
      h("p", { class: "note" }, "Eyes adapt to the light. The camera is set for night: f/2.8, 1/15 second, ISO 1600."));
  }

  function screensSection({ projectors: list }: Settings): HTMLElement {
    const app = window.studio !== undefined;
    return h("section", {}, h("h2", {}, "Screens"),
      ...list.filter((p) => p.enabled).map((p) => {
        const name = `Projector ${list.indexOf(p) + 1}`;
        if (!app) return button(`Open ${name.toLowerCase()} in a window`, () => actions.openWindow(p.id));
        const gone = p.displayId !== null && !displays.some((d) => d.id === p.displayId);
        return selectField({
          key: `${p.id}.display`, label: name, value: p.displayId === null ? "auto" : String(p.displayId),
          options: [
            ["auto", "Choose for me"],
            ...displays.map((d) => [String(d.id), `${d.label || "Screen"}, ${d.width} x ${d.height}${d.primary ? ", main" : ""}`] as const),
            ...(gone ? [[String(p.displayId), `${p.displayLabel || "Chosen screen"}, not connected`] as const] : []),
          ],
          onChange: (value) => editProjector(p.id, (q) => {
            const chosen = displays.find((d) => String(d.id) === value);
            q.displayId = chosen?.id ?? null;
            q.displayLabel = chosen?.label ?? "";
          }),
        });
      }),
      app && h("div", { class: "buttons" },
        button("Send to projectors", () => void actions.openOutputs().then((text) => notice("screens", text), (e: unknown) => notice("screens", e instanceof Error ? e.message : String(e))), { class: "primary", key: "open" }),
        button("Stop sending", () => void actions.closeOutputs(), { key: "close" })),
      h("p", { class: "note" }, "To line up a projector, click its picture and press C. Then drag the corners, or use 1 to 4 and the arrow keys. Escape stops sending."));
  }

  function peopleSection({ tracking: t }: Settings): HTMLElement {
    const cameras = [...new Set([...track.cameras, ...(t.cameraLabel ? [t.cameraLabel] : [])])];
    return h("section", {}, h("h2", {}, "People"),
      toggle({
        key: "tracking", label: "Follow a person with a camera", note: "The video stays in this computer's memory. Nothing is recorded.", value: t.enabled,
        onChange: (v) => reshape((d) => { d.tracking.enabled = v; }),
      }),
      trackingText,
      toggle({ key: "pretend", label: "Pretend dancer", note: "Try it without a camera.", value: track.pretend, onChange: actions.pretend }),
      selectField({
        key: "camera", label: "Camera", value: t.cameraLabel, options: [["", "First camera found"], ...cameras.map((c) => [c, c] as const)],
        onChange: (v) => change((d) => { d.tracking.cameraLabel = v; }),
      }),
      cameras.length === 0 && button("Find cameras", () => void actions.findCameras(), { key: "find" }),
      choice({
        key: "mode", label: "The camera sees", value: t.mode, options: [["wall", "The wall"], ["elsewhere", "People elsewhere"]],
        onChange: (v) => reshape((d) => { d.tracking.mode = v; }),
      }),
      t.mode === "wall"
        ? button("Mark the wall in the camera picture", actions.markWall, { key: "mark" })
        : toggle({ key: "mirror", label: "Mirror left and right", value: t.mirror, onChange: (v) => change((d) => { d.tracking.mirror = v; }) }),
      choice({
        key: "character", label: "Character", value: t.character, options: [["diver", "Diver"], ["star", "Star"], ["fish", "Fish"], ["stick", "Stick"]],
        onChange: (v) => change((d) => { d.tracking.character = v; }),
      }),
      slider({ key: "size", label: "Character size", value: t.characterScale, min: 0.4, max: 1.7, step: 0.05, show: percent, onChange: (v) => change((d) => { d.tracking.characterScale = v; }) }),
      choice({
        key: "people", label: "Follow", value: t.maxPeople > 1 ? "more" : "one", options: [["one", "First person only"], ["more", "Up to four"]],
        onChange: (v) => change((d) => { d.tracking.maxPeople = v === "one" ? 1 : 4; }),
      }));
  }

  function details(key: string, summary: string | HTMLElement, ...children: Parameters<typeof h>[2][]): HTMLElement {
    const box: HTMLDetailsElement = h("details", { open: openDetails.has(key), on: { toggle: () => { if (box.open) openDetails.add(key); else openDetails.delete(key); } } },
      h("summary", { key }, summary), h("div", { class: "details-body" }, ...children));
    return box;
  }

  function rebuild(): void {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.key : undefined;
    const scroll = element.scrollTop;
    problemBoxes.clear();
    refresh.clear();
    const s = store.current;
    body.replaceChildren(projectorSection(s), whenSection(s), showSection(s), screensSection(s), peopleSection(s));
    element.scrollTop = scroll;
    if (focused) body.querySelector<HTMLElement>(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
    for (const update of refresh.values()) update();
    showProblems();
    tracking(track);
  }

  function showProblems(): void {
    for (const setup of store.current.projectors) {
      const box = problemBoxes.get(setup.id);
      if (!box) continue;
      let list: string[];
      try {
        list = setup.enabled ? projectorLux(resolveSpec(setup), setup).problems : [];
      } catch (error) {
        list = [error instanceof Error ? error.message : "These numbers do not work together."];
      }
      box.replaceChildren(...list.map((text) => h("li", {}, text)));
    }
  }

  function tracking(view: TrackingView): void {
    const reshaped = view.cameras.join() !== track.cameras.join() || view.pretend !== track.pretend;
    track = view;
    trackingText.textContent = view.fps > 0 ? `${view.message} ${view.fps.toFixed(0)} pictures a second.` : view.message;
    trackingText.classList.toggle("bad", view.state === "error");
    if (reshaped) rebuild();
  }

  function notice(about: NoticeAbout, text: string | null): void {
    if ((notices.get(about) ?? null) === text) return;
    if (text) notices.set(about, text);
    else notices.delete(about);
    noticeBox.hidden = notices.size === 0;
    noticeBox.replaceChildren(...[...notices.values()].map((said) => h("p", {}, said)));
  }

  return {
    element,
    rebuild,
    tracking,
    notice,
    displays(list) { displays = list; rebuild(); },
    result(verdicts, problem, broken = []) {
      showProblems();
      if (problem) {
        result.replaceChildren(h("p", { class: "result-text" }, problem));
        result.dataset.rating = "poor";
        return;
      }
      const first = verdicts[0];
      const wrong = broken.map((text) => h("p", { class: "result-text warning" }, text));
      if (!first) {
        result.replaceChildren(...(wrong.length > 0 ? wrong : [h("p", { class: "result-text" }, "Every projector is off.")]));
        result.dataset.rating = "poor";
        return;
      }
      result.dataset.rating = first.verdict.partlyDark || wrong.length > 0 ? "poor" : first.verdict.rating;
      const { conditions } = store.current;
      result.replaceChildren(...wrong, ...verdicts.map(({ wall, verdict: v }, i) => {
        const ambient = wallLux(conditions, wall).total;
        const good = v.earliestGood === null ? "Not before midnight" : clock(v.earliestGood);
        const word = v.partlyDark ? (v.contrast > 1 ? "Partly dark" : "Dark") : v.rating[0]!.toUpperCase() + v.rating.slice(1);
        const times = (text: string) => text.replace(/\b\d\d:\d\d\b/g, clock);
        return h("div", { class: i === 0 ? "verdict" : "verdict second" },
          verdicts.length > 1 ? h("p", { class: "verdict-wall" }, wall === "front" ? "Front wall" : "East wall") : null,
          h("p", { class: "verdict-word" }, word),
          ...v.warnings.map((text) => h("p", { class: "result-text warning" }, text)),
          h("p", { class: "result-text" }, times(v.summary)),
          h("dl", {},
            h("div", {}, h("dt", {}, v.partlyDark ? "Contrast, lit part" : v.warnings.length > 0 ? "Contrast, faintest" : "Contrast"), h("dd", {}, `${shownContrast(v.contrast)} to 1`)),
            h("div", {}, h("dt", {}, "Other light"), h("dd", {}, `${amount(ambient)} lux`)),
            h("div", {}, h("dt", {}, v.partlyDark ? "Lit part good from" : "Good from"), h("dd", {}, good))));
      }));
    },
  };
}

const isFixed = (spec: ProjectorSpec): boolean => spec.throwMax - spec.throwMin < 0.005;
const percent = (value: number): string => `${Math.round(value * 100)}%`;
const amount = (value: number): string => value.toLocaleString("en-US", { maximumFractionDigits: value < 10 ? 1 : 0 });

const tryPlace = (setup: ProjectorSetup): ProjectorSetup => {
  try { return placeForSlice(setup); } catch { return setup; }
};

/** Copies the numbers of the model being replaced, so nobody starts from a blank form. */
function starting(spec: ProjectorSpec): Partial<ProjectorSpec> {
  const { lumens, width, height, contrast, throwMin, throwMax, shiftV, shiftH, outdoorRated, noiseDb, watts, weightKg } = spec;
  return { lumens, lumensBasis: "user", width, height, contrast, throwMin, throwMax, shiftV, shiftH, outdoorRated, noiseDb, watts, weightKg };
}
