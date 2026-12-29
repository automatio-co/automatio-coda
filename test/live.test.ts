import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { it } from "node:test";
import {
  executeFormulaFromPackDef,
  newMockExecutionContext,
} from "@superhuman/plugins-sdk/dist/development";
import { connector } from "../index";
import { platformFetcher } from "./fetcher";

const keyFile = process.env.AUTOMATIO_KEY_FILE;
assert.ok(keyFile, "Set AUTOMATIO_KEY_FILE to a file that holds an API key.");
const context = newMockExecutionContext();
context.fetcher.fetch.callsFake(
  platformFetcher("https://automatio.ai", readFileSync(keyFile, "utf8").trim()) as never
);

it("names the account from the real API", async () => {
  const auth = connector.defaultAuthentication as unknown as {
    getConnectionName: { execute: (p: [], c: unknown) => Promise<string> };
  };
  assert.match(await auth.getConnectionName.execute([], context), /^Automatio/);
});

it("reads a real page", async () => {
  const page = await executeFormulaFromPackDef(
    connector as never,
    "Page",
    ["https://example.com"] as never,
    context
  );
  assert.equal(page.Title, "Example Domain");
  assert.ok(page.Length > 50);
});

const run = async (name: string, params: unknown[]) =>
  (await executeFormulaFromPackDef(
    connector as never,
    name,
    params as never,
    context
  )) as never as Record<string, unknown>;

it("answers a question with real sources", async () => {
  const text = JSON.stringify(await run("Sources", ["How do heat pumps work in winter?", 1]));
  assert.match(text, /https?:\/\//);
});

it("takes a real screenshot", async () => {
  assert.match(JSON.stringify(await run("Screenshot", ["https://example.com"])), /https:\/\//);
});

it("starts a small task and reads its result", { timeout: 200_000 }, async () => {
  const started = await run("StartTask", [
    "Answer with one word and use no tools: what is the capital of Estonia?",
    `live-test-${Date.now()}`,
  ]);
  const id = String(started.TaskId);
  assert.ok(id.length > 8, JSON.stringify(started));
  let task: Record<string, unknown> = {};
  for (let i = 0; i < 18; i++) {
    task = await run("Task", [id]);
    if (/tallinn/i.test(JSON.stringify(task))) return;
    await new Promise((r) => setTimeout(r, 8000));
  }
  assert.fail(JSON.stringify(task));
});
