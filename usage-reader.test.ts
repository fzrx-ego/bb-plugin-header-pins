import { afterAll, expect, mock, test } from "bun:test";
import { appendFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = await mkdtemp(join(tmpdir(), "header-pins-usage-test-"));
const originalConfig = process.env.CLAUDE_CONFIG_DIR;
process.env.CLAUDE_CONFIG_DIR = join(root, ".claude");
mock.module("node:os", () => ({ homedir: () => root, tmpdir }));
const { readSessionTotals } = await import("./usage-reader");
afterAll(async () => {
  if (originalConfig === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = originalConfig;
  await rm(root, { recursive: true, force: true });
});

test("Claude log updates deduplicate messages, include subagents and read appended output", async () => {
  const project = join(root, ".claude/projects/test");
  await mkdir(join(project, "session/subagents"), { recursive: true });
  const line = (id: string, output: number) => JSON.stringify({ message: { id, usage: { input_tokens: 10, cache_read_input_tokens: 20, cache_creation_input_tokens: 5, output_tokens: output } } }) + "\n";
  const main = join(project, "session.jsonl");
  await writeFile(main, line("m1", 1) + line("m1", 3));
  await writeFile(join(project, "session/subagents/agent.jsonl"), line("m2", 2));
  const totals = await readSessionTotals("claude-code", ["session"]);
  expect(totals?.map((total) => total.totalTokens)).toEqual([38, 37]);
  await appendFile(main, line("m1", 7));
  expect((await readSessionTotals("claude-code", ["session"]))?.[0]?.outputTokens).toBe(7);
});

test("Codex cumulative counters preserve earlier runs on restart and ignore malformed lines", async () => {
  const day = join(root, ".bb/codex-home/sessions/2026/12/02");
  await mkdir(day, { recursive: true });
  const line = (total: number) => JSON.stringify({ payload: { type: "token_count", info: { total_token_usage: { total_tokens: total, input_tokens: total - 10, cached_input_tokens: 20, output_tokens: 10 } } } }) + "\n";
  const log = join(day, "rollout-codex-session.jsonl");
  await writeFile(log, "invalid\n" + line(100) + line(150));
  expect((await readSessionTotals("codex", ["codex-session"]))?.[0]?.totalTokens).toBe(150);
  await appendFile(log, line(50));
  expect((await readSessionTotals("codex", ["codex-session"]))?.[0]).toMatchObject({ totalTokens: 200, cachedInputTokens: 40, outputTokens: 20 });
});

test("missing logs and Antigravity do not fabricate session tokens", async () => {
  expect(await readSessionTotals("claude-code", ["missing"])).toBeNull();
  expect(await readSessionTotals("codex", ["missing"])).toBeNull();
  expect(await readSessionTotals("antigravity-plus", ["session"])).toBeNull();
});
