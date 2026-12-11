// One lifecycle per mounted open-thread capsule. Account quota can change
// while its thread is idle, so it refreshes independently of thread events.
export function startAccountQuotaRefresh<T>(
  load: (signal: AbortSignal) => Promise<T | null>,
  publish: (value: T | null) => void,
  intervalMs: number,
  page: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener"> = document,
  timers: Pick<Window, "setInterval" | "clearInterval"> = window,
): () => void {
  let disposed = false;
  let timer: number | undefined;
  let pending: AbortController | null = null;

  const refresh = async () => {
    if (disposed || page.visibilityState === "hidden" || pending !== null) return;
    const controller = new AbortController();
    pending = controller;
    try {
      const value = await load(controller.signal);
      if (!disposed && !controller.signal.aborted) publish(value);
    } catch {
      if (!disposed && !controller.signal.aborted) publish(null);
    } finally {
      if (pending === controller) pending = null;
    }
  };

  const stop = () => {
    if (timer !== undefined) timers.clearInterval(timer);
    timer = undefined;
    pending?.abort();
    pending = null;
  };
  const onVisibility = () => {
    stop();
    if (disposed || page.visibilityState === "hidden") return;
    void refresh();
    timer = timers.setInterval(() => void refresh(), intervalMs);
  };

  page.addEventListener("visibilitychange", onVisibility);
  onVisibility();
  return () => {
    disposed = true;
    stop();
    page.removeEventListener("visibilitychange", onVisibility);
  };
}
