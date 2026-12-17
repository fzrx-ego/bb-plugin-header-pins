import { useCallback } from "react";

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

function capture(element: HTMLElement, id: string) {
  if (!element.offsetWidth) return;
  // If interrupted, keep only the content that is actually visible.
  const mask = element.querySelector<HTMLElement>(":scope > [data-header-pins-snapshot]");
  const old = mask?.firstElementChild;
  const opacity = old ? Number(getComputedStyle(old).opacity) : mask ? 1 - Number(getComputedStyle(mask).opacity) : 1;
  const copy = opacity > 0 ? (old ?? element).cloneNode(true) as HTMLElement : null;
  if (copy) {
    copy.querySelector("[data-header-pins-snapshot]")?.remove();
    copy.removeAttribute("id");
    copy.querySelectorAll("[id]").forEach(node => node.removeAttribute("id"));
    Object.assign(copy.style, {
      position: "absolute", inset: "-1px", width: "auto", margin: "0",
      pointerEvents: "none", backdropFilter: "none", overflow: "hidden",
      background: "transparent", boxShadow: "none", borderColor: "transparent",
    });
  }
  return { id, width: element.offsetWidth, copy, opacity };
}

type Pill = NonNullable<ReturnType<typeof capture>>;

function transition(next: HTMLElement, pill: Pill, done: () => void) {
  // Header Pins' glass (backdrop-filter) contains the opaque mask. Keep the
  // live children in layout so late model/status updates determine the width.
  const mask = document.createElement("div");
  mask.dataset.headerPinsSnapshot = "";
  mask.inert = true;
  mask.setAttribute("aria-hidden", "true");
  Object.assign(mask.style, {
    position: "absolute", inset: "0", zIndex: "2", borderRadius: "inherit",
    background: "color-mix(in srgb, var(--header-pins-surface) var(--header-pins-opacity), var(--background, #fff))",
    pointerEvents: "none",
  });
  const overflow = next.style.overflow;
  next.style.overflow = "hidden";
  next.append(mask);

  let outgoing: Animation | undefined;
  let size: Animation | undefined;
  let incoming: Animation | undefined;
  let subtitleUpdates: MutationObserver | undefined;
  const stop = (animation?: Animation) => {
    if (!animation) return;
    animation.onfinish = null;
    animation.cancel();
  };
  function cleanup() {
    subtitleUpdates?.disconnect();
    stop(outgoing);
    stop(size);
    stop(incoming);
    mask.remove();
    next.style.overflow = overflow;
    done();
  }
  function reveal() {
    subtitleUpdates?.disconnect();
    stop(size);
    size = undefined;
    if (outgoing) return;
    incoming = mask.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 90, easing: "ease-out", fill: "both",
    });
    incoming.onfinish = cleanup;
  }
  function resize(from: number, delay: number) {
    stop(size);
    size = undefined;
    const end = next.offsetWidth;
    if (end === from || !end) {
      if (!outgoing) reveal();
      return;
    }
    size = next.animate([{ width: from + "px" }, { width: end + "px" }], {
      delay, duration: 105, easing: "ease-in-out", fill: "both",
    });
    size.onfinish = reveal;
  }

  if (pill.copy) {
    // Freeze the old text at its original width. Only the capsule edge
    // starts moving during the last, faint part of the fade.
    pill.copy.style.width = pill.width + "px";
    mask.append(pill.copy);
    outgoing = pill.copy.animate([{ opacity: pill.opacity }, { opacity: 0 }], {
      duration: 65 * pill.opacity, easing: "ease-out", fill: "both",
    });
    outgoing.onfinish = () => {
      stop(outgoing);
      outgoing = undefined;
      mask.replaceChildren();
      if (!size) reveal();
    };
    pill.copy = null;
  }
  // If the model label arrives during the transition, retarget once from
  // the current width. No observer remains after the reveal starts.
  const subtitle = next.querySelector(".header-pins-current-sub");
  if (subtitle) {
    subtitleUpdates = new MutationObserver(() => {
      subtitleUpdates?.disconnect();
      resize(next.offsetWidth, 0);
    });
    subtitleUpdates.observe(subtitle, { childList: true, subtree: true, characterData: true });
  }
  resize(pill.width, 35 * pill.opacity);
  return cleanup;
}

// The pane survives navigation, the title bar does not. Hand off one
// snapshot to the next mount in that same pane, never to a neighbouring pane.
const pending = new WeakMap<Element, { pill: Pill; timer: number }>();

export function mountTitle(bar: HTMLElement, id: string) {
  const pane = bar.closest("[data-split-pane-id]");
  const title = bar.querySelector<HTMLElement>(".header-pins-current-main");
  if (!pane || !title || typeof title.animate !== "function") return;
  const previous = pending.get(pane);
  let cancel: (() => void) | undefined;
  if (previous) {
    window.clearTimeout(previous.timer);
    pending.delete(pane);
    if (previous.pill.id !== id && !reducedMotion()) {
      cancel = transition(title, previous.pill, () => { cancel = undefined; });
    }
  }
  return () => {
    const pill = reducedMotion() ? undefined : capture(title, id);
    cancel?.();
    if (!pill) return;
    const timer = window.setTimeout(() => pending.delete(pane), 250);
    pending.set(pane, { pill, timer });
  };
}

export function useTitleMotion(threadId: string) {
  return useCallback((bar: HTMLDivElement | null) => {
    if (bar) return mountTitle(bar, threadId);
  }, [threadId]);
}
