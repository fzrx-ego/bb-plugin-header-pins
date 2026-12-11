import { describe, expect, mock, test } from "bun:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { accountQuota, type AccountQuota } from "./usage-window";

let usage: AccountQuota | null = null;
Object.defineProperty(globalThis, "navigator", { value: { language: "en" }, configurable: true });
const thread = {
  id: "test-thread", providerId: "antigravity-plus", projectId: "test-project", displayTitle: "Quota test",
  parentThreadId: null, parentNotifications: "auto", archivedAt: null, pinnedAt: null, sectionId: null,
  isUnread: false, status: "idle", runtimeStatus: "idle", environment: null, isHidden: false,
  activity: { workflows: 0, backgroundAgents: 0, backgroundCommands: 0, planMode: 0 },
  indicator: "none", queuedWork: "none", updatedAt: Date.now(), isPinned: false,
};
const provider = { id: "antigravity-plus", displayName: "Provider from metadata", logoUrl: "/test-provider.svg", strings: { iconTint: { light: "#123456", dark: "#abcdef" } } };

mock.module("@get-bb/plugin-sdk/app", () => ({
  experimental_Icon: () => null,
  experimental_ProviderIcon: ({ provider: info }: { provider: typeof provider }) => <img src={info.logoUrl} alt={info.displayName} />,
  experimental_ThreadActionsContextMenu: ({ children }: { children: ReactNode }) => children,
  experimental_ThreadActionsMenu: () => null,
  experimental_useProviders: () => ({ providers: [provider] }),
  experimental_useSidebarThreads: () => ({ threads: [thread], projects: [] }),
  experimental_useThreadActionRegistrations: () => [],
  experimental_useThreadActions: () => [],
  useSdk: () => ({}),
}));
mock.module("./capsule-settings", () => ({
  MENU_KEY: "menu", PIN_KEY: "pin",
  useCapsuleSettings: () => ({ buttons: [], model: false, usage: true, perPercent: {}, usageWarn: 80, usageAlert: 95, status: false }),
}));
mock.module("./thread-model", () => ({ useThreadModel: () => null }));
mock.module("./thread-usage", () => ({ useThreadUsage: () => usage }));
const { CurrentThreadPill } = await import("./current-pill");

describe("capsule rendering", () => {
  test("renders real account percent, scope tooltip and provider metadata", () => {
    usage = accountQuota([{ label: "Gemini 5h", usedPercent: 12, resetsAt: null }], "gemini-4-neon", "Test host");
    const html = renderToStaticMarkup(<CurrentThreadPill threadId={thread.id} />);
    expect(html).toContain("12%");
    expect(html).toContain("account quota");
    expect(html).toContain("Provider from metadata");
    expect(html).toContain("/test-provider.svg");
    expect(html).toContain("light-dark(#123456, #abcdef)");
    expect(html).toContain("conic-gradient(");
  });
  test("missing quota renders no usage ring or percent tooltip", () => {
    usage = null;
    const html = renderToStaticMarkup(<CurrentThreadPill threadId={thread.id} />);
    expect(html).not.toContain("conic-gradient(");
    expect(html).not.toContain("account quota");
  });
  test("measured zero has no fictional four-percent arc", () => {
    usage = accountQuota([{ label: "Gemini 5h", usedPercent: 0, resetsAt: null }], "gemini-4-neon", "Test host");
    const html = renderToStaticMarkup(<CurrentThreadPill threadId={thread.id} />);
    expect(html).toContain(" 0 0%,");
    expect(html).not.toContain(" 0 4%,");
  });
});
