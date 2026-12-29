import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  executeFormulaFromPackDef,
  executeSyncFormula,
  newMockExecutionContext,
  newMockSyncExecutionContext,
} from "@superhuman/plugins-sdk/dist/development";
import { connector } from "../index";
import { FakeApi, GOOD_KEY } from "./fake-api";
import { platformFetcher } from "./fetcher";


let api: FakeApi;

function context(key = GOOD_KEY, invocationToken = crypto.randomUUID()) {
  const made = newMockExecutionContext({ invocationToken });
  made.fetcher.fetch.callsFake(platformFetcher(api.base, key) as never);
  return made;
}

// biome-ignore lint: the SDK types a formula's parameters per name.
const run = (name: string, params: any[], ctx = context()): Promise<any> =>
  executeFormulaFromPackDef(connector as never, name, params as never, ctx);

before(async () => {
  api = new FakeApi();
  await api.start();
});
after(async () => {
  await api.stop();
});
beforeEach(() => {
  api.tasks = [];
  api.calls = [];
  api.mode = "ok";
  api.dropAfterStart = 0;
  api.readsUntilDone = 1;
  api.badPages.clear();
  api.longText = "";
});

describe("web", () => {
  it("returns results once per address", async () => {
    const rows = await run("WebResults", ["heat pumps", "US"]);
    assert.equal(rows.length, 6);
    assert.equal(rows[0].Title, "Result 1");
    assert.deepEqual(api.calls[0]?.body, { query: "heat pumps", country: "us" });
  });

  it("refuses a bad country before it spends anything", async () => {
    await assert.rejects(run("WebResults", ["x", "Germany"]), /two-letter code/);
    assert.equal(api.calls.length, 0);
  });

  it("reads a page, adds https and cuts a long text", async () => {
    api.longText = "a".repeat(40_000);
    const page = await run("Page", ["example.com"]);
    assert.equal(api.calls[0]?.body.url, "https://example.com");
    assert.equal(page.Length, 40_000);
    assert.match(page.Text, /\[Text cut here\]$/);
    assert.ok(page.Text.length < 30_100);
  });

  it("refuses something that is not a web address", async () => {
    await assert.rejects(run("Page", ["javascript:alert(1)"]), /not a web address/);
    await assert.rejects(run("Page", ["hello"]), /not a web address/);
    assert.equal(api.calls.length, 0);
  });

  it("takes a picture", async () => {
    const url = await run("Screenshot", ["https://example.com", "mobile", true]);
    assert.equal(url, "https://files.example/shot.png");
    assert.deepEqual(api.calls[0]?.body, {
      url: "https://example.com",
      device: "mobile",
      fullPage: true,
    });
  });

  it("Sources reads the best pages and keeps going when one fails", async () => {
    api.badPages.add("https://site2.example/page");
    const rows = await run("Sources", ["heat pumps"]);
    assert.equal(rows.length, 3);
    assert.equal(rows[0].Text, "Text of the page.");
    assert.equal(rows[0].WholePage, true);
    assert.equal(rows[1].Text, "Preview 2");
    assert.equal(rows[1].WholePage, false);
    assert.equal(api.calls.length, 4);
  });
});

describe("tasks", () => {
  it("starts a task and reads it until it is done", async () => {
    api.readsUntilDone = 3;
    const started = await run("StartTask", ["Compare three tools"]);
    assert.equal(started.Status, "Running");
    assert.equal(started.Done, false);
    assert.equal((await run("Task", [started.TaskId])).Status, "Running");
    assert.equal((await run("CheckTask", [started.TaskId])).Done, false);
    const done = await run("Task", [started.TaskId]);
    assert.equal(done.Status, "Done");
    assert.equal(done.Result, "All done.");
    assert.equal(done.CreditsSpent, 12);
  });

  it("a slow task comes back at once and never blocks", async () => {
    api.readsUntilDone = 1000;
    const started = await run("StartTask", ["A long job"]);
    const task = await run("Task", [started.TaskId]);
    assert.equal(task.Status, "Running");
    assert.equal(api.calls.length, 2);
  });

  it("a lost connection after the start never makes a second task", async () => {
    api.dropAfterStart = 1;
    const started = await run("StartTask", ["Compare three tools"]);
    assert.equal(started.TaskId, "task-1");
    assert.equal(api.tasks.length, 1);
    assert.equal(api.calls.length, 2);
    assert.equal(
      api.calls[0]?.body.idempotencyKey,
      api.calls[1]?.body.idempotencyKey
    );
  });

  it("two lost connections: says the task may be running", async () => {
    api.dropAfterStart = 2;
    await assert.rejects(
      run("StartTask", ["Compare three tools"]),
      /may be running already/
    );
    assert.equal(api.tasks.length, 1);
  });

  it("the same task key pressed twice is one task; two presses without one are two", async () => {
    await run("StartTask", ["Job", "row-1"]);
    await run("StartTask", ["Job", "row-1"]);
    assert.equal(api.tasks.length, 1);
    await run("StartTask", ["Job"]);
    await run("StartTask", ["Job"]);
    assert.equal(api.tasks.length, 3);
  });

  it("the same task key with another goal is refused in words", async () => {
    await run("StartTask", ["Job", "row-1"]);
    await assert.rejects(
      run("StartTask", ["Other job", "row-1"]),
      /used for another goal/
    );
  });

  it("shows the agent's question", async () => {
    const started = await run("StartTask", ["Job"]);
    api.mode = "question";
    const task = await run("Task", [started.TaskId]);
    assert.equal(task.Status, "Needs your answer");
    assert.equal(task.Question, "Which country?");
    assert.equal(task.Done, false);
  });

  it("goes on from an earlier task", async () => {
    await run("StartTask", ["And in German", "", "task-9"]);
    assert.equal(api.calls[0]?.body.conversationId, "task-9");
  });
});

describe("errors are sentences", () => {
  it("401", async () => {
    await assert.rejects(
      run("Page", ["https://example.com"], context("wrong")),
      /Invalid API key/
    );
  });
  it("402 shows what to do", async () => {
    api.mode = "402";
    await assert.rejects(
      run("StartTask", ["Job"]),
      /no credits left\. Raise the key's budget/
    );
    assert.equal(api.calls.length, 1);
  });
  it("402 stops Sources instead of returning previews", async () => {
    api.mode = "402";
    await assert.rejects(run("Sources", ["x"]), /no credits left/);
  });
  it("429", async () => {
    api.mode = "429";
    await assert.rejects(run("WebResults", ["x"]), /Too many requests/);
  });
  it("403 without a body names the box to tick", async () => {
    api.mode = "403";
    await assert.rejects(run("WebResults", ["x"]), /Data tools/);
  });
  it("404", async () => {
    await assert.rejects(run("Task", ["nope"]), /No such task/);
  });
  it("an HTML 502 page is never shown", async () => {
    api.mode = "502";
    await assert.rejects(run("Page", ["https://example.com"]), (error: Error) => {
      assert.match(error.message, /could not finish this request/);
      assert.doesNotMatch(error.message, /</);
      return true;
    });
  });
});

describe("PageSnapshots", () => {
  // biome-ignore lint: see above.
  const sync = async (params: any[]): Promise<any[]> => {
    const ctx = newMockSyncExecutionContext();
    ctx.fetcher.fetch.callsFake(platformFetcher(api.base, GOOD_KEY) as never);
    const out = await executeSyncFormula(
      connector as never,
      "PageSnapshots",
      params as never,
      ctx
    );
    return out.result;
  };

  it("walks all pages in small steps and keeps a bad one as a row", async () => {
    api.badPages.add("https://p3.example");
    const urls = Array.from({ length: 10 }, (_, n) => `https://p${n}.example`);
    const rows = await sync([[...urls, "https://p0.example", ""], "mobile"]);
    assert.equal(rows.length, 10);
    assert.equal(rows[3].Problem.includes("could not finish"), true);
    assert.equal(rows[3].Picture, "https://files.example/shot.png");
    assert.equal(rows[4].Problem, "");
    assert.equal(rows[4].Text, "Text of the page.");
  });

  it("402 stops the refresh with a sentence", async () => {
    api.mode = "402";
    await assert.rejects(sync([["https://p1.example"]]), /no credits left/);
  });

  it("refuses too many pages before it spends anything", async () => {
    const urls = Array.from({ length: 26 }, (_, n) => `https://p${n}.example`);
    await assert.rejects(sync([urls]), /up to 25 pages/);
    assert.equal(api.calls.length, 0);
  });
});

describe("connecting an account", () => {
  it("names the account after the key", async () => {
    const auth = connector.defaultAuthentication as unknown as {
      getConnectionName: { execute: (p: [], c: unknown) => Promise<string> };
    };
    const name = await auth.getConnectionName.execute([], context());
    assert.equal(name, "Automatio: My docs key");
  });
});
