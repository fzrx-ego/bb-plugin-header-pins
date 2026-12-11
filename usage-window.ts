// Provider quotas are account measurements. Keep family selection separate
// from the token-based estimates supported by Claude Code and Codex.
export type WindowKind = "session" | "week";
export type AntigravityFamily = "Gemini" | "Claude/GPT" | "Argon";

export interface UsageWindow {
  label: string;
  usedPercent: number;
  resetsAt: string | null;
  kind?: unknown;
}

export interface WindowReading {
  kind: WindowKind;
  usedPercent: number;
  resetsAt: string | null;
  label: string;
}

export interface AccountQuota extends WindowReading {
  scope: "account";
  family: AntigravityFamily;
  hostName: string;
  percent: number;
}

export function antigravityFamily(modelId: string): AntigravityFamily | null {
  if (/^gemini(?:-|$)/iu.test(modelId)) {
    return /(?:^|-)argon(?:-|$)/iu.test(modelId) ? "Argon" : "Gemini";
  }
  if (/^(?:claude|gpt)(?:-|$)/iu.test(modelId)) return "Claude/GPT";
  return null;
}

function labelFamily(label: string): AntigravityFamily | null {
  if (/^argon\b|^gemini\s+4\s+argon\b/iu.test(label)) return "Argon";
  if (/^gemini(?:\s+models)?\s+(?:5\s*h|7\s*d|weekly|five[ -]hour)\b/iu.test(label)) return "Gemini";
  if (/^claude\s*(?:\/|and)\s*gpt(?:\s+models)?\b/iu.test(label)) return "Claude/GPT";
  return null;
}

function windowKind(kind: unknown, label: string): WindowKind | null {
  if (kind === "five-hour") return "session";
  if (kind === "weekly") return "week";
  if (/week|\b7\s*d\b/iu.test(label)) return "week";
  if (/session|\b5\s*h\b|hour/iu.test(label)) return "session";
  return null;
}

export function validReset(value: string | null): string | null {
  if (value === null) return null;
  const at = Date.parse(value);
  // CLI uses the Unix epoch for an unknown reset time.
  return Number.isFinite(at) && at > Date.UTC(1970, 11, 31) ? new Date(at).toISOString() : null;
}

export function selectWindow(
  windows: readonly UsageWindow[],
  providerId: string,
  modelId: string | null = null,
): WindowReading | null {
  const agy = providerId === "antigravity-plus";
  const family = agy && modelId !== null ? antigravityFamily(modelId) : null;
  if (agy && family === null) return null;
  const readings: WindowReading[] = [];
  for (const window of windows) {
    if (agy && labelFamily(window.label.trim()) !== family) continue;
    if (!Number.isFinite(window.usedPercent) || window.usedPercent < 0 || (agy && window.usedPercent > 100)) continue;
    const kind = windowKind(window.kind, window.label);
    if (kind === null) continue;
    readings.push({ kind, usedPercent: window.usedPercent, resetsAt: validReset(window.resetsAt), label: window.label });
  }
  const shortest = readings.filter((window) => window.kind === "session");
  const selected = shortest.length > 0 ? shortest : readings.filter((window) => window.kind === "week");
  // A family with multiple same-period buckets has no unambiguous quota.
  if (agy && selected.length !== 1) return null;
  return selected[0] ?? null;
}

export function accountQuota(windows: readonly UsageWindow[], modelId: string, hostName: string): AccountQuota | null {
  const family = antigravityFamily(modelId);
  const reading = selectWindow(windows, "antigravity-plus", modelId);
  return family === null || reading === null ? null : { ...reading, scope: "account", family, hostName, percent: reading.usedPercent };
}

export function quotaTooltip(quota: AccountQuota, providerName: string, russian: boolean): string {
  const percent = `${Math.round(quota.percent * 10) / 10}%`;
  const reset = quota.resetsAt === null ? "" : russian
    ? ` Сброс: ${new Date(quota.resetsAt).toLocaleString("ru")}.`
    : ` Resets: ${new Date(quota.resetsAt).toLocaleString("en")}.`;
  return russian
    ? `${providerName}: использовано ${percent} квоты аккаунта · ${quota.label} · ${quota.hostName}. Общий расход семейства ${quota.family} во всех тредах и других запусках аккаунта. Доля этого треда неизвестна.${reset}`
    : `${providerName}: ${percent} of account quota used · ${quota.label} · ${quota.hostName}. Shared ${quota.family} usage across all threads and other account activity. This thread's share is unknown.${reset}`;
}
