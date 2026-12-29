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
