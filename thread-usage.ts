import { useEffect, useRef, useState } from "react";
import { useRpc, useSdk, type PluginSidebarThread } from "@get-bb/plugin-sdk/app";
import type { rpcContract } from "./rpc";
import { startAccountQuotaRefresh } from "./account-quota-refresh";
import { createUsageWindowReader } from "./usage-window-cache";
import { accountQuota, selectWindow, type AccountQuota, type WindowKind, type WindowReading } from "./usage-window";

// An estimate of how much of the provider's usage window the open thread
// took: its tokens, weighted roughly by API prices so cache reads count for
// little, divided by the tokens one percent of the window holds. Reads only
// the open thread: its provider's session logs through the server (Claude
// Code with subagents, Codex), else bb's latest usage event, and the window.
// Antigravity instead reports its selected model family's account quota.

export type { WindowKind } from "./usage-window";

export interface ThreadUsage {
  scope: "thread-estimate";
  /**
   * Estimated share of the scale, in percent; may pass 100. The scale is the
   * five-hour window, or a day's share (a seventh) of a weekly window, where a
   * single thread would barely show.
   */
  percent: number;
  kind: WindowKind;
  rawTokens: number;
  weightedTokens: number;
  /** Weighted tokens one percent of the window holds, as used for `percent`. */
  perPercent: number;
  calibrated: boolean;
}

interface Totals {
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  cacheReadInputTokens?: number;
  cacheWriteInputTokens?: number;
  outputTokens: number;
}

// Output weight against an uncached input token, from API list prices.
const OUTPUT_WEIGHT: Readonly<Record<string, number>> = { "claude-code": 5, codex: 8 };
const DEFAULT_OUTPUT_WEIGHT = 5;

// Weighted tokens in one percent of a window, measured on real accounts:
// Claude Team's five-hour session and Codex's week.
export const DEFAULT_PER_PERCENT: Readonly<Record<string, number>> = {
  "claude-code:session": 80_000,
  "codex:week": 3_400_000,
};

const DAYS_PER_WEEK = 7;
const REFRESH_MS = 15_000;
const LIMITS_TTL_MS = 60_000;
// v2: readings before 1.2.1 undercounted threads, so their refinements are dropped.
const CALIBRATION_KEY = "header-pins:usage-calibration-v2";
const CALIBRATION_EVENT = "header-pins:usage-calibration-change";

function weigh(totals: Totals, providerId: string): number {
  // Codex counts cached tokens inside input, Claude Code apart from it; the
  // total minus cached and output is the uncached input either way.
  const uncached = Math.max(0, totals.totalTokens - totals.cachedInputTokens - totals.outputTokens);
  const cacheRead = totals.cacheReadInputTokens ?? totals.cachedInputTokens;
  const cacheWrite = totals.cacheWriteInputTokens ?? 0;
  const output = OUTPUT_WEIGHT[providerId] ?? DEFAULT_OUTPUT_WEIGHT;
  return uncached + cacheRead * 0.1 + cacheWrite * 1.25 + totals.outputTokens * output;
}

type Sdk = ReturnType<typeof useSdk>;

// Cache the raw windows, then select by the current model on every read.
const readWindows = createUsageWindowReader(LIMITS_TTL_MS);

// Calibration: while only the open thread of a provider works, the window's
// growth belongs to it, so its weighted tokens over that growth give the size
// of one percent. Kept in this browser's storage per provider and window.
interface Baseline {
  threadId: string;
  weighted: number;
  usedPercent: number;
  resetsAt: string | null;
  at: number;
}

interface CalibrationEntry {
  perPercent: number;
  samples: number;
  baseline: Baseline | null;
}

type Calibration = Record<string, CalibrationEntry>;

function loadCalibration(): Calibration {
  try {
    const raw = localStorage.getItem(CALIBRATION_KEY);
    const value: unknown = raw === null ? null : JSON.parse(raw);
    return value !== null && typeof value === "object" ? (value as Calibration) : {};
  } catch {
    return {};
  }
}

function saveCalibration(calibration: Calibration) {
  try {
    localStorage.setItem(CALIBRATION_KEY, JSON.stringify(calibration));
  } catch {
    // Not remembered; the defaults stand.
  }
  window.dispatchEvent(new Event(CALIBRATION_EVENT));
}

export function readCalibration(): Readonly<Record<string, { perPercent: number; samples: number }>> {
  const calibration = loadCalibration();
  const result: Record<string, { perPercent: number; samples: number }> = {};
  for (const [key, entry] of Object.entries(calibration)) {
    if (entry.samples > 0) result[key] = { perPercent: entry.perPercent, samples: entry.samples };
  }
  return result;
}

export function resetCalibration() {
  saveCalibration({});
}

export const CALIBRATION_CHANGE_EVENT = CALIBRATION_EVENT;

const MIN_GROWTH = 2;
const SMOOTHING = 0.3;

function calibrate(
  key: string,
  fallback: number,
  thread: PluginSidebarThread,
  weighted: number,
  reading: WindowReading,
  others: readonly PluginSidebarThread[],
): CalibrationEntry {
  const calibration = loadCalibration();
  const entry: CalibrationEntry = calibration[key] ?? { perPercent: fallback, samples: 0, baseline: null };
  const now = Date.now();
  const current: Baseline = { threadId: thread.id, weighted, usedPercent: reading.usedPercent, resetsAt: reading.resetsAt, at: now };
  const base = entry.baseline;
  const alone =
    base !== null &&
    !others.some((other) => other.id !== thread.id && other.providerId === thread.providerId && other.updatedAt > base.at);
  if (base === null || base.threadId !== thread.id || base.resetsAt !== reading.resetsAt || !alone) {
    entry.baseline = current;
  } else {
    const growth = reading.usedPercent - base.usedPercent;
    const spent = weighted - base.weighted;
    if (growth < 0 || spent < 0) {
      entry.baseline = current;
    } else if (growth >= MIN_GROWTH && spent > 0) {
      const sample = Math.min(Math.max(spent / growth, fallback / 5), fallback * 5);
      entry.perPercent = entry.samples === 0 ? (fallback + sample) / 2 : entry.perPercent * (1 - SMOOTHING) + sample * SMOOTHING;
      entry.samples += 1;
      entry.baseline = current;
    }
  }
  calibration[key] = entry;
  saveCalibration(calibration);
  return entry;
}

type Rpc = ReturnType<typeof useRpc<typeof rpcContract>>;

async function readThreadTotals(
  sdk: Sdk,
  rpc: Rpc,
  threadId: string,
  providerId: string,
  signal: AbortSignal,
): Promise<Totals[]> {
  // bb's own event counts only since the provider process started and leaves
  // subagents out; the session logs hold the whole thread.
  try {
    const logged = await rpc.call("thread_usage", { threadId, providerId });
    if (logged !== null && logged.sessions.length > 0) return logged.sessions;
  } catch {
    // Without the server part, bb's event still gives a reading.
  }
  const events = await sdk.threads.events.list({
    threadId,
    types: ["thread/tokenUsage/updated"],
    order: "desc",
    limit: "100",
    signal,
  });
  // Totals are cumulative per provider session; the newest one per session counts.
  const sessions = new Map<string, Totals>();
  for (const event of events) {
    const data = event.data as { providerThreadId?: unknown; tokenUsage?: { total?: Totals } } | null;
    const session = typeof data?.providerThreadId === "string" ? data.providerThreadId : "";
    const total = data?.tokenUsage?.total;
    if (total === undefined || sessions.has(session)) continue;
    sessions.set(session, total);
  }
  return [...sessions.values()];
}

/** A supported thread estimate or Antigravity account quota; null without data. */
export function useThreadUsage(
  thread: PluginSidebarThread | undefined,
  threads: readonly PluginSidebarThread[],
  enabled: boolean,
  manualPerPercent: Readonly<Record<string, number>>,
): ThreadUsage | AccountQuota | null {
  const sdk = useSdk();
  const rpc = useRpc<typeof rpcContract>();
  const [usage, setUsage] = useState<ThreadUsage | AccountQuota | null>(null);
  const lastRun = useRef(0);
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const threadRef = useRef(thread);
  threadRef.current = thread;

  const threadId = thread?.id;
  const providerId = thread?.providerId;
  const hostId = thread?.host?.id;
  const hostName = thread?.host?.name;
  // Token estimates follow thread events; account quotas also refresh on a timer.
  const updatedAt = thread?.updatedAt;
  const status = thread?.status;
  const manual = providerId === undefined ? undefined : manualPerPercent[providerId];

  useEffect(() => {
    setUsage(null);
    lastRun.current = 0;
  }, [threadId, providerId, hostId]);

  useEffect(() => {
    if (providerId !== "antigravity-plus") return;
    setUsage(null);
    if (!enabled || threadId === undefined || hostId === undefined || hostName === undefined) return;
    // The shared raw-window request stays cached by provider+host. Cancelling
    // this consumer aborts its options request and prevents stale publication.
    return startAccountQuotaRefresh(async (signal) => {
      const [options, windows] = await Promise.all([
        sdk.threads.defaultExecutionOptions({ threadId, signal }),
        readWindows(sdk, providerId, hostId),
      ]);
      return options === null || windows === null ? null : accountQuota(windows, options.model, hostName);
    }, setUsage, LIMITS_TTL_MS);
  }, [sdk, enabled, threadId, providerId, hostId, hostName, status]);

  useEffect(() => {
    if (providerId === "antigravity-plus") return;
    if (!enabled || threadId === undefined || providerId === undefined) {
      setUsage(null);
      return;
    }
    const controller = new AbortController();
    const run = async () => {
      lastRun.current = Date.now();
      try {
        const [totals, reading] = await Promise.all([
          readThreadTotals(sdk, rpc, threadId, providerId, controller.signal),
          readWindows(sdk, providerId).then((windows) => windows === null ? null : selectWindow(windows, providerId)),
        ]);
        if (controller.signal.aborted) return;
        const current = threadRef.current;
        if (totals.length === 0 || reading === null || current === undefined) {
          setUsage(null);
          return;
        }
        const weighted = totals.reduce((sum, item) => sum + weigh(item, providerId), 0);
        const rawTokens = totals.reduce((sum, item) => sum + item.totalTokens, 0);
        const key = `${providerId}:${reading.kind}`;
        const fallback = DEFAULT_PER_PERCENT[key];
        let perPercent: number | undefined;
        let calibrated = false;
        if (manual !== undefined && manual > 0) {
          perPercent = manual;
        } else if (fallback !== undefined) {
          const entry = calibrate(key, fallback, current, weighted, reading, threadsRef.current);
          perPercent = entry.perPercent;
          calibrated = entry.samples > 0;
        }
        if (perPercent === undefined) {
          setUsage(null);
          return;
        }
        const share = weighted / perPercent;
        setUsage({ scope: "thread-estimate", percent: reading.kind === "week" ? share * DAYS_PER_WEEK : share, kind: reading.kind, rawTokens, weightedTokens: weighted, perPercent, calibrated });
      } catch {
        // Keeps the last reading; the next change tries again.
      }
    };
    const wait = Math.max(0, lastRun.current + REFRESH_MS - Date.now());
    const timer = window.setTimeout(() => void run(), wait);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [sdk, rpc, enabled, threadId, providerId, hostId, hostName, updatedAt, status, manual]);

  return usage;
}
