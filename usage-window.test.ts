import { describe, expect, test } from "bun:test";
import { accountQuota, antigravityFamily, quotaTooltip, selectWindow, validReset, type UsageWindow } from "./usage-window";

const windows: UsageWindow[] = [
  { label: "Claude/GPT 5h", usedPercent: 42, resetsAt: "1970-01-01T00:00:00Z", kind: "custom" },
  { label: "Gemini 7d", usedPercent: 73, resetsAt: null, kind: "custom" },
  { label: "Gemini 5h", usedPercent: 12, resetsAt: "2026-12-03T12:00:00Z", kind: "custom" },
  { label: "Argon 5h", usedPercent: 27, resetsAt: null, kind: "custom" },
];

describe("Antigravity account quota", () => {
  test.each(["gemini-4-neon", "gemini-4-carbon", "gemini-4-hydrogen", "gemini-pro-orchestrator-neon", "gemini-pro-orchestrator"])("selects Gemini for catalog ID %s", (model) => {
    expect(accountQuota(windows, model, "test host")).toMatchObject({ scope: "account", family: "Gemini", percent: 12, kind: "session", hostName: "test host" });
  });
  test.each(["claude-opus-5-5", "claude-sonnet-5-5", "gpt-oss-120b", "gpt-6.2-sol"])("selects Claude/GPT for %s despite window order", (model) => {
    expect(accountQuota([...windows].reverse(), model, "test host")).toMatchObject({ family: "Claude/GPT", percent: 42, resetsAt: null });
  });
  test("keeps the separate Argon quota separate from Gemini", () => {
    expect(accountQuota(windows, "gemini-pro-orchestrator-argon", "test host")?.percent).toBe(27);
    expect(accountQuota(windows.filter((w) => !w.label.startsWith("Argon")), "gemini-pro-orchestrator-argon", "test host")).toBeNull();
  });
  test("uses actual weekly percent without multiplying by seven", () => {
    expect(accountQuota(windows.filter((w) => w.label !== "Gemini 5h"), "gemini-4-neon", "test host")).toMatchObject({ percent: 73, kind: "week" });
  });
  test("accepts full CLI group labels and period tags", () => {
    expect(accountQuota([{ label: "Claude and GPT models five-hour", usedPercent: 10, resetsAt: null }], "claude-opus-5-5", "host")?.percent).toBe(10);
    expect(accountQuota([{ label: "Gemini models weekly", usedPercent: 20, resetsAt: null }], "gemini-4-neon", "host")?.percent).toBe(20);
  });
  test.each(["", "unknown", "neon", "foo-gemini-4", "opus-5-5"])("hides unknown model %s", (model) => {
    expect(antigravityFamily(model)).toBeNull();
    expect(accountQuota(windows, model, "host")).toBeNull();
  });
  test("hides missing, wrong-family, generic and ambiguous windows", () => {
    for (const reading of [[], windows.filter((w) => w.label.startsWith("Claude")), [{ label: "5h", usedPercent: 10, resetsAt: null }], [windows[2]!, windows[2]!]]) {
      expect(accountQuota(reading, "gemini-4-neon", "host")).toBeNull();
    }
  });
  test.each([NaN, Infinity, -1, 101, undefined, null])("hides malformed percent %s", (value) => {
    expect(accountQuota([{ ...windows[2]!, usedPercent: value as number }], "gemini-4-neon", "host")).toBeNull();
  });
  test("shows measured zero and one hundred", () => {
    for (const percent of [0, 100]) expect(accountQuota([{ ...windows[2]!, usedPercent: percent }], "gemini-4-neon", "host")?.percent).toBe(percent);
  });
  test("tooltip states provider, family, host, account scope and unknown thread share", () => {
    const quota = accountQuota(windows, "claude-opus-5-5", "Test Mac")!;
    const ru = quotaTooltip(quota, "Antigravity Provider +", true);
    expect(ru).toContain("42% квоты аккаунта");
    expect(ru).toContain("Claude/GPT 5h · Test Mac");
    expect(ru).toContain("Доля этого треда неизвестна");
    expect(ru).not.toContain("1970");
    expect(quotaTooltip(quota, "Antigravity Provider +", false)).toContain("This thread's share is unknown");
    expect(quotaTooltip(accountQuota(windows, "gemini-4-neon", "host")!, "Antigravity", true)).toContain("Сброс:");
  });
});

test("Claude/Codex preserve shortest-window selection and valid dates", () => {
  const readings = [{ label: "Weekly", usedPercent: 3, resetsAt: null }, { label: "Session", usedPercent: 2, resetsAt: "2026-12-03T12:00:00Z" }];
  expect(selectWindow(readings, "claude-code")).toMatchObject({ kind: "session", usedPercent: 2 });
  expect(selectWindow(readings.slice(0, 1), "codex")).toMatchObject({ kind: "week", usedPercent: 3 });
  expect(selectWindow([], "codex")).toBeNull();
  expect(validReset("invalid")).toBeNull();
  expect(validReset("1970-01-01T01:00:00Z")).toBeNull();
  expect(validReset(null)).toBeNull();
  expect(validReset("2026-12-03T12:00:00Z")).toBe("2026-12-03T12:00:00.000Z");
});
