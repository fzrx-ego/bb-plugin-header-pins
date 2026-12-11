import { expect, test } from "bun:test";
import { createUsageWindowReader } from "./usage-window-cache";
import { startAccountQuotaRefresh } from "./account-quota-refresh";
import type { UsageWindow } from "./usage-window";

const windows: UsageWindow[] = [{ label: "Gemini 5h", usedPercent: 7, resetsAt: null }];
const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };

test("deferred shared request outlives TTL and an aborted consumer without overlapping SDK calls", async () => {
  let now = 0;
  let calls = 0;
  let complete!: (value: Record<string, { status: string; windows: UsageWindow[] }>) => void;
  const sdk = { system: { usageLimits: () => {
    calls++;
    return new Promise<Record<string, { status: string; windows: UsageWindow[] }>>((resolve) => { complete = resolve; });
  } } };
  const read = createUsageWindowReader(60_000, () => now);
  const page = new EventTarget() as EventTarget & { visibilityState: DocumentVisibilityState };
  page.visibilityState = "visible";
  const intervals = new Set<number>();
  let nextId = 0;
  const timers = {
    setInterval: () => { intervals.add(++nextId); return nextId; },
    clearInterval: (id: number) => { intervals.delete(id); },
  } as unknown as Pick<Window, "setInterval" | "clearInterval">;
  const values: string[] = [];
  let oldSignal!: AbortSignal;
  const firstRequest = read(sdk, "antigravity-plus", "host-A");
  const stopOld = startAccountQuotaRefresh((signal) => {
    oldSignal = signal;
    return read(sdk, "antigravity-plus", "host-A");
  }, () => values.push("old thread"), 60_000, page, timers);
  now = 120_000;
  stopOld();
  expect(oldSignal.aborted).toBe(true);
  const stopNew = startAccountQuotaRefresh(() => read(sdk, "antigravity-plus", "host-A"), () => values.push("new thread"), 60_000, page, timers);
  expect(read(sdk, "antigravity-plus", "host-A")).toBe(firstRequest);
  page.dispatchEvent(new Event("visibilitychange"));
  expect(calls).toBe(1);
  expect(intervals.size).toBe(1);
  complete({ "antigravity-plus": { status: "ok", windows } });
  await flush();
  expect(values).toEqual(["new thread"]);
  expect(await firstRequest).toEqual(windows);
  stopNew();
  expect(intervals.size).toBe(0);
  // Once settled, its original TTL has elapsed and a fresh request is allowed.
  expect(read(sdk, "antigravity-plus", "host-A")).not.toBe(firstRequest);
  expect(calls).toBe(2);
  complete({ "antigravity-plus": { status: "ok", windows } });
  await flush();
});

test("settled data keeps the existing TTL and refreshes at its boundary", async () => {
  let now = 0;
  let calls = 0;
  const read = createUsageWindowReader(60_000, () => now);
  const sdk = { system: { usageLimits: async () => { calls++; return { "antigravity-plus": { status: "ok", windows } }; } } };
  const first = read(sdk, "antigravity-plus", "host-A");
  await first;
  now = 59_999;
  expect(read(sdk, "antigravity-plus", "host-A")).toBe(first);
  now = 60_000;
  expect(read(sdk, "antigravity-plus", "host-A")).not.toBe(first);
  expect(calls).toBe(2);
  await flush();
});

test("different provider or host never shares an in-flight request", async () => {
  let calls = 0;
  const read = createUsageWindowReader(60_000);
  const sdk = { system: { usageLimits: async ({ providerId }: { providerId: string }) => { calls++; return { [providerId]: { status: "ok", windows } }; } } };
  await Promise.all([read(sdk, "antigravity-plus", "host-A"), read(sdk, "antigravity-plus", "host-B"), read(sdk, "codex", "host-A")]);
  expect(calls).toBe(3);
});

test("failed request settles and expires without retry or a permanently pending cache", async () => {
  let now = 0;
  let calls = 0;
  const read = createUsageWindowReader(60_000, () => now);
  const sdk = { system: { usageLimits: async () => { calls++; throw new Error("unavailable"); } } };
  expect(await read(sdk, "antigravity-plus", "host-A")).toBeNull();
  expect(await read(sdk, "antigravity-plus", "host-A")).toBeNull();
  expect(calls).toBe(1);
  now = 60_000;
  expect(await read(sdk, "antigravity-plus", "host-A")).toBeNull();
  expect(calls).toBe(2);
});
