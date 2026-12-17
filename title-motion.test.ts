import { afterEach, beforeEach, expect, it, mock } from "bun:test";
import { JSDOM } from "jsdom";
import { mountTitle } from "./title-motion";

let window: JSDOM["window"];
let document: Document;
let pane: HTMLElement;
let reduced = false;
const snapshot = "[data-header-pins-snapshot]";
const animations: { target: HTMLElement; frames: Keyframe[]; timing: KeyframeAnimationOptions; cancel: () => void; onfinish?: () => void }[] = [];


function bar(text: string, width: number) {
  const parent = document.createElement("div");
  parent.className = "header-pins-current-bar";
  const pill = document.createElement("div");
  pill.className = "header-pins-current-main";
  pill.innerHTML = `<span id="title">${text}</span>`;
  Object.defineProperty(pill, "offsetWidth", { get: () => parseFloat(pill.style.width) || width });
  const actions = document.createElement("div");
  actions.className = "header-pins-current-actions";
  Object.defineProperty(actions, "offsetWidth", { value: 150 });
  parent.append(pill, actions);
  pane.append(parent);
  return pill;
}

beforeEach(() => {
  window = new JSDOM("<div data-split-pane-id='pane'></div>").window;
  document = window.document;
  pane = document.body.firstElementChild as HTMLElement;
  reduced = false;
  Object.assign(window, { matchMedia: () => ({ matches: reduced }) });
  Object.assign(globalThis, { window, document, getComputedStyle: window.getComputedStyle.bind(window) });
  Object.defineProperty(window.HTMLElement.prototype, "animate", {
    configurable: true,
    value(this: HTMLElement, frames: Keyframe[], timing: KeyframeAnimationOptions) {
      const animation = { target: this, frames, timing, cancel: mock(() => {}) };
      animations.push(animation);
      return animation;
    },
  });
});

afterEach(() => {
  window.close();
  for (const key of ["window", "document", "getComputedStyle"]) Reflect.deleteProperty(globalThis, key);
  animations.length = 0;
});

function switchTo(width: number, otherPane = false) {
  const first = bar("A", 200);
  const close = mountTitle(first.parentElement!, "a");
  close?.();
  first.parentElement!.remove();
  if (otherPane) {
    pane = document.createElement("div");
    pane.dataset.splitPaneId = "second";
    document.body.append(pane);
  }
  const next = bar("B", width);
  const unmount = mountTitle(next.parentElement!, "b")!;
  return { next, unmount };
}

it("holds the old text still, overlaps fade and resize, and only reveals at final width", () => {
  const { next } = switchTo(320);
  const mask = next.querySelector<HTMLElement>(snapshot)!;
  expect(mask.inert).toBe(true);
  expect(mask.querySelector("[id]")).toBeNull();
  expect(mask.textContent).toBe("A");
  expect(mask.firstElementChild?.getAttribute("style")).toContain("width: 200px");
  expect(next.nextElementSibling!.querySelector(snapshot)).toBeNull();
  expect(animations).toHaveLength(2);
  expect(animations[1]!.timing.delay).toBeLessThan(Number(animations[0]!.timing.duration));
  animations[0]!.onfinish!();
  expect(mask.childElementCount).toBe(0);
  expect(animations[1]!.target).toBe(next);
  expect(animations[1]!.frames).toEqual([{ width: "200px" }, { width: "320px" }]);
  animations[1]!.onfinish!();
  expect(animations[2]!.target).toBe(mask);
  expect(next.offsetWidth).toBe(320);
  animations[2]!.onfinish!();
  expect(next.querySelector(snapshot)).toBeNull();
  expect(next.style.overflow).toBe("");
  for (const animation of animations) expect(animation.cancel).toHaveBeenCalledTimes(1);
});

it("skips the resize phase at equal width and cleans up on unmount", () => {
  const { next, unmount } = switchTo(200);
  animations[0]!.onfinish!();
  expect(animations[1]!.target).toBe(next.querySelector(snapshot));
  unmount();
  expect(animations[1]!.cancel).toHaveBeenCalledTimes(1);
  expect(next.querySelector(snapshot)).toBeNull();
});

it("keeps an interrupted resize blank instead of flashing the intermediate chat", () => {
  const { next, unmount } = switchTo(320);
  animations[0]!.onfinish!();
  unmount();
  next.parentElement!.remove();
  const final = bar("C", 240);
  mountTitle(final.parentElement!, "c");
  expect(final.querySelector(snapshot)?.textContent).toBe("");
  expect(animations[1]!.cancel).toHaveBeenCalledTimes(1);
  expect(animations[2]!.target).toBe(final);
});

it("does not animate between split panes", () => {
  switchTo(320, true);
  expect(animations).toHaveLength(0);
});

it("respects reduced motion", () => {
  reduced = true;
  switchTo(320);
  expect(animations).toHaveLength(0);
});
