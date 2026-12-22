// Four corner handles over any box. Used for lining up an output and for marking the wall in the camera picture.
import { usableCorners } from "../scene/optics";
import type { Corners } from "../shared/types";

const NAMES = ["Top left", "Top right", "Bottom right", "Bottom left"] as const;
const LOW = -1, HIGH = 2;

export interface CornerHandles {
  set(corners: Corners): void;
  select(index: number): void;
  show(visible: boolean): void;
  /** Handles 1 to 4, Tab and arrow keys. Returns true when it used the key. */
  key(event: KeyboardEvent): boolean;
}

export function cornerHandles(options: {
  box: HTMLElement;
  corners: Corners;
  onChange(corners: Corners): void;
}): CornerHandles {
  const { box } = options;
  let corners = options.corners;
  let selected = 0;

  const outline = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  outline.setAttribute("class", "corner-outline");
  outline.setAttribute("viewBox", "0 0 1 1");
  outline.setAttribute("preserveAspectRatio", "none");
  outline.setAttribute("aria-hidden", "true");
  const shape = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  outline.append(shape);

  const handles = NAMES.map((name, index) => {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "corner";
    handle.textContent = String(index + 1);
    handle.addEventListener("focus", () => select(index));
    handle.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
      handle.focus();
      const size = box.getBoundingClientRect();
      const start = corners[index]!;
      const from = { x: event.clientX, y: event.clientY };
      const move = (e: PointerEvent) =>
        put(index, start[0] + (e.clientX - from.x) / size.width, start[1] + (e.clientY - from.y) / size.height);
      const end = () => {
        handle.removeEventListener("pointermove", move);
        handle.removeEventListener("pointerup", end);
        handle.removeEventListener("pointercancel", end);
      };
      handle.addEventListener("pointermove", move);
      handle.addEventListener("pointerup", end);
      handle.addEventListener("pointercancel", end);
    });
    handle.setAttribute("aria-label", `${name} corner. Move it with the arrow keys.`);
    return handle;
  });
  box.append(outline, ...handles);

  function put(index: number, x: number, y: number): void {
    const limit = (n: number) => Math.min(HIGH, Math.max(LOW, n));
    const next = corners.map((c, i): [number, number] => (i === index ? [limit(x), limit(y)] : [c[0], c[1]])) as Corners;
    // A crossed or folded shape cannot be warped, so the handle stops there.
    if (!usableCorners(next)) return;
    corners = next;
    draw();
    options.onChange(next);
  }

  function select(index: number): void {
    selected = index;
    draw();
  }

  function draw(): void {
    shape.setAttribute("points", corners.map((c) => c.join(",")).join(" "));
    handles.forEach((handle, i) => {
      const [x, y] = corners[i]!;
      // A corner outside the screen still needs a handle someone can reach.
      handle.style.left = `clamp(24px, ${x * 100}%, calc(100% - 24px))`;
      handle.style.top = `clamp(24px, ${y * 100}%, calc(100% - 24px))`;
      handle.classList.toggle("selected", i === selected);
      handle.classList.toggle("outside", x < 0 || x > 1 || y < 0 || y > 1);
    });
  }
  draw();

  return {
    set(next) { corners = next; draw(); },
    select,
    show(visible) { for (const part of [outline, ...handles]) part.style.display = visible ? "" : "none"; },
    key(event) {
      if (/^[1-4]$/.test(event.key)) {
        handles[Number(event.key) - 1]!.focus();
        return true;
      }
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!step) return false;
      const size = box.getBoundingClientRect();
      const pixels = event.shiftKey ? 10 : event.altKey ? 0.25 : 1;
      const [x, y] = corners[selected]!;
      put(selected, x + ((step[0] ?? 0) * pixels) / size.width, y + ((step[1] ?? 0) * pixels) / size.height);
      return true;
    },
  };
}
