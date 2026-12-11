import { expect, test } from "bun:test";
import { startAccountQuotaRefresh } from "./account-quota-refresh";
import { accountQuota, type AccountQuota } from "./usage-window";

class Page extends EventTarget {
  visibilityState: DocumentVisibilityState = "visible";
  show(visible: boolean) {
    this.visibilityState = visible ? "visible" : "hidden";
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

function clock() {
  let nextId = 0;
  const callbacks = new Map<number, () => void>();
  return {
    callbacks,
    timers: {
      setInterval: (callback: () => void, ms: number) => {
        expect(ms).toBe(60_000);
        callbacks.set(++nextId, callback);
        return nextId;
      },
      clearInterval: (id: number) => callbacks.delete(id),
    } as unknown as Pick<Window, "setInterval" | "clearInterval">,
    tick: async () => {
      for (const callback of [...callbacks.values()]) callback();
      await Promise.resolve();
      await Promise.resolve();
    },
  };
}
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

test("idle thread sees external SDK percent change on the account TTL without thread events", async () => {
  const page = new Page();
  const timer = clock();
  const readings: (AccountQuota | null)[] = [];
  let sdkPercent = 4;
  let calls = 0;
  const dispose = startAccountQuotaRefresh(async () => {
    calls++;
    return accountQuota([{ label: "Gemini 5h", usedPercent: sdkPercent, resetsAt: null }], "gemini-4-neon", "host A");
  }, (value) => readings.push(value), 60_000, page, timer.timers);
  await flush();
  expect(readings.at(-1)?.percent).toBe(4);
  sdkPercent = 3;
  await timer.tick();
  expect(calls).toBe(2);
  expect(readings.at(-1)?.percent).toBe(3);
  expect(timer.callbacks.size).toBe(1);
  dispose();
  expect(timer.callbacks.size).toBe(0);
});

test("hidden page does not poll; visibility resumes with an immediate read and one timer", async () => {
  const page = new Page();
  page.visibilityState = "hidden";
  const timer = clock();
  let calls = 0;
  const dispose = startAccountQuotaRefresh(async () => ++calls, () => {}, 60_000, page, timer.timers);
  await timer.tick();
  expect(calls).toBe(0);
  expect(timer.callbacks.size).toBe(0);
  page.show(true);
  await flush();
  expect(calls).toBe(1);
  expect(timer.callbacks.size).toBe(1);
  page.show(false);
  await timer.tick();
  expect(calls).toBe(1);
  expect(timer.callbacks.size).toBe(0);
  page.show(true);
  await flush();
  expect(calls).toBe(2);
  expect(timer.callbacks.size).toBe(1);
  dispose();
  page.show(true);
  await timer.tick();
  expect(calls).toBe(2);
  expect(timer.callbacks.size).toBe(0);
});

test.each(["thread", "host"])("scope change (%s) aborts old consumer and cannot publish its late result", async () => {
  const page = new Page();
  const timer = clock();
  const values: string[] = [];
  let oldSignal: AbortSignal | undefined;
  let resolveOld!: (value: string) => void;
  const disposeOld = startAccountQuotaRefresh((signal) => {
    oldSignal = signal;
    return new Promise<string>((resolve) => { resolveOld = resolve; });
  }, (value) => { if (value) values.push(value); }, 60_000, page, timer.timers);
  disposeOld();
  expect(oldSignal?.aborted).toBe(true);
  const disposeNew = startAccountQuotaRefresh(async () => "new scope", (value) => { if (value) values.push(value); }, 60_000, page, timer.timers);
  await flush();
  resolveOld("stale old scope");
  await flush();
  expect(values).toEqual(["new scope"]);
  expect(timer.callbacks.size).toBe(1);
  disposeNew();
  expect(timer.callbacks.size).toBe(0);
});

test("hiding aborts in-flight work, drops its late result and never overlaps reads", async () => {
  const page = new Page();
  const timer = clock();
  let signal: AbortSignal | undefined;
  let complete!: (value: number) => void;
  let calls = 0;
  const values: (number | null)[] = [];
  const dispose = startAccountQuotaRefresh((nextSignal) => {
    signal = nextSignal;
    calls++;
    return new Promise<number>((resolve) => { complete = resolve; });
  }, (value) => values.push(value), 60_000, page, timer.timers);
  await timer.tick();
  expect(calls).toBe(1);
  page.show(false);
  expect(signal?.aborted).toBe(true);
  complete(99);
  await flush();
  expect(values).toEqual([]);
  dispose();
});

test("failed read hides unavailable quota and does not introduce retries", async () => {
  const page = new Page();
  const timer = clock();
  const values: (number | null)[] = [];
  let calls = 0;
  const dispose = startAccountQuotaRefresh(async () => { calls++; throw new Error("unavailable"); }, (value) => values.push(value), 60_000, page, timer.timers);
  await flush();
  expect(calls).toBe(1);
  expect(values).toEqual([null]);
  dispose();
});
