type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<Omit<HTMLElementTagNameMap[K], "style" | "dataset">> & {
  class?: string;
  /** Finds the same control again after the panel is rebuilt. */
  key?: string;
  aria?: Record<string, string>;
  on?: { [E in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[E]) => void };
};

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props<K> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const { class: name, key, aria, on, ...rest } = props;
  const made = document.createElement(tag);
  if (name) made.className = name;
  if (key) made.dataset.key = key;
  for (const [k, v] of Object.entries(aria ?? {})) made.setAttribute(k === "role" ? k : `aria-${k}`, v);
  for (const [k, v] of Object.entries(on ?? {})) made.addEventListener(k, v as EventListener);
  made.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  // After the children, so a select can take its value.
  Object.assign(made, rest);
  return made;
}

let count = 0;
const nextId = (): string => `field-${++count}`;

export function numberField(o: {
  key: string; label: string; unit?: string; value: number | null; min?: number; max?: number; step?: number;
  /** Lets the box be left empty for "not known". */
  optional?: boolean;
  /** Refuses fractions. */
  whole?: boolean;
  onChange(value: number | null): void;
}): HTMLElement {
  const id = nextId();
  const write = (n: number): string => n.toLocaleString("en-US", { maximumFractionDigits: 3 });
  let used = o.value;
  const said = h("p", { id: `${id}-said`, class: "field-problem", hidden: true, aria: { role: "status" } });
  /** Says what is allowed and which number is still in use, because the box now shows a different one. */
  const explain = (good: boolean): void => {
    input.setAttribute("aria-invalid", String(!good));
    said.hidden = good;
    const range = o.min !== undefined && o.max !== undefined ? ` from ${write(o.min)} to ${write(o.max)}` : "";
    said.textContent = good ? "" : `Use a ${o.whole ? "whole " : ""}number${range}. ${used === null ? "Nothing is set yet." : `Still using ${write(used)}.`}`;
  };
  const input: HTMLInputElement = h("input", {
    id, key: o.key, type: "number", inputMode: "decimal", aria: { describedby: `${id}-said` }, step: String(o.step ?? "any"),
    ...(o.min === undefined ? {} : { min: String(o.min) }), ...(o.max === undefined ? {} : { max: String(o.max) }),
    value: o.value === null ? "" : String(Math.round(o.value * 1000) / 1000),
    on: {
      input: () => {
        // A browser also gives an empty value for text that is not a number.
        const empty = input.value === "" && !input.validity.badInput;
        const value = empty && o.optional ? null : input.valueAsNumber;
        const good = value === null
          || (Number.isFinite(value) && value >= (o.min ?? -Infinity) && value <= (o.max ?? Infinity) && (!o.whole || Number.isInteger(value)));
        if (good) used = value;
        explain(good);
        if (good) o.onChange(value);
      },
    },
  });
  return h("div", { class: "field" }, h("label", { htmlFor: id }, o.label), h("span", { class: "with-unit" }, input, o.unit ? h("span", { class: "unit" }, o.unit) : null), said);
}

export function slider(o: {
  key: string; label: string; value: number; min: number; max: number; step: number; show(value: number): string; onChange(value: number): void;
}): HTMLElement {
  const id = nextId();
  const readout = h("output", { class: "readout" }, o.show(o.value));
  const input: HTMLInputElement = h("input", {
    id, key: o.key, type: "range", min: String(o.min), max: String(o.max), step: String(o.step), value: String(o.value),
    on: {
      input: () => {
        readout.textContent = o.show(input.valueAsNumber);
        input.setAttribute("aria-valuetext", o.show(input.valueAsNumber));
        o.onChange(input.valueAsNumber);
      },
    },
    aria: { valuetext: o.show(o.value) },
  });
  // A range clamps its value to min and max, which are only set by now.
  input.value = String(o.value);
  return h("div", { class: "field wide" }, h("span", { class: "row" }, h("label", { htmlFor: id }, o.label), readout), input);
}

export function selectField<T extends string>(o: {
  key: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChange(value: T): void;
}): HTMLElement {
  const id = nextId();
  const select: HTMLSelectElement = h("select", {
    id, key: o.key,
    on: {
      change: () => {
        const chosen = o.options[select.selectedIndex];
        if (chosen) o.onChange(chosen[0]);
      },
    },
  }, ...o.options.map(([value, label]) => h("option", { value }, label)));
  select.value = o.value;
  return h("div", { class: "field wide" }, h("label", { htmlFor: id }, o.label), select);
}

/** A row of large buttons where one is chosen. */
export function choice<T extends string>(o: {
  key: string; label: string; value: T; options: readonly (readonly [T, string])[]; onChange(value: T): void;
}): HTMLElement {
  const name = nextId();
  return h("fieldset", { class: "choice" }, h("legend", {}, o.label),
    h("div", { class: "segments" }, ...o.options.map(([value, label]) => {
      const input = h("input", { type: "radio", name, value, key: `${o.key}.${value}`, checked: value === o.value, on: { change: () => o.onChange(value) } });
      return h("label", {}, input, h("span", {}, label));
    })));
}

export function toggle(o: { key: string; label: string; note?: string; value: boolean; onChange(value: boolean): void }): HTMLElement {
  const input: HTMLInputElement = h("input", { type: "checkbox", key: o.key, checked: o.value, on: { change: () => o.onChange(input.checked) }, aria: { role: "switch" } });
  return h("label", { class: "toggle" }, h("span", {}, o.label, o.note ? h("small", {}, o.note) : null), input);
}

export function button(label: string, onClick: () => void, extra: { class?: string; key?: string } = {}): HTMLButtonElement {
  return h("button", { type: "button", class: extra.class ?? "", ...(extra.key ? { key: extra.key } : {}), on: { click: onClick } }, label);
}

/** "20:52" becomes "8:52 pm", with a space that never breaks across lines. */
export function clock(time: string): string {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return `${hour % 12 || 12}:${String(minute).padStart(2, "0")}\u00a0${hour < 12 ? "am" : "pm"}`;
}
