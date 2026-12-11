import type { UsageWindow } from "./usage-window";

interface WindowSdk {
  system: {
    usageLimits(args: { providerId: string; hostId?: string }): Promise<Record<string, {
      status: string;
      windows?: UsageWindow[];
    } | undefined>>;
  };
}

// Consumer cancellation does not cancel this shared account/host request.
// Pending requests coalesce regardless of age; TTL only applies once settled.
export function createUsageWindowReader(ttlMs: number, now: () => number = Date.now) {
  const limits = new Map<string, { at: number; pending: boolean; request: Promise<UsageWindow[] | null> }>();
  return (sdk: WindowSdk, providerId: string, hostId?: string): Promise<UsageWindow[] | null> => {
    const key = `${providerId}:${hostId ?? "default"}`;
    const cached = limits.get(key);
    if (cached !== undefined && (cached.pending || now() - cached.at < ttlMs)) return cached.request;
    const entry: { at: number; pending: boolean; request: Promise<UsageWindow[] | null> } = {
      at: now(),
      pending: true,
      request: sdk.system.usageLimits({ providerId, ...(hostId === undefined ? {} : { hostId }) })
        .then((result) => {
          const usage = result[providerId];
          return usage?.status === "ok" ? usage.windows ?? null : null;
        })
        .catch(() => null)
        .finally(() => { entry.pending = false; }),
    };
    limits.set(key, entry);
    return entry.request;
  };
}
