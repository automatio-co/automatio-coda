import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export const GOOD_KEY = "aut_test_fake_key";
const HTML_502 = "<!DOCTYPE html><title>502: Bad gateway</title>";

interface Task {
  id: string;
  key: string;
  goal: string;
  reads: number;
}

/** A small copy of our API on localhost. `mode` picks what goes wrong. */
export class FakeApi {
  server: Server;
  base = "";
  tasks: Task[] = [];
  calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  mode = "ok";
  /** How many times to drop the connection AFTER the task was stored. */
  dropAfterStart = 0;
  readsUntilDone = 1;
  badPages = new Set<string>();
  longText = "";

  constructor() {
    this.server = createServer((req, res) => {
      this.handle(req).then(
        (answer) => {
          if (answer === "drop") {
            req.socket.destroy();
            return;
          }
          const html = typeof answer.body === "string";
          res.writeHead(answer.status, {
            "Content-Type": html ? "text/html" : "application/json",
          });
          res.end(html ? answer.body : JSON.stringify(answer.body));
        },
        () => res.destroy()
      );
    });
  }

  async start() {
    await new Promise<void>((done) => {
      this.server.listen(0, "127.0.0.1", done);
    });
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop() {
    this.server.closeAllConnections();
    await new Promise((done) => this.server.close(done));
  }

  private async handle(
    req: IncomingMessage
  ): Promise<{ status: number; body: unknown } | "drop"> {
    let raw = "";
    for await (const part of req) {
      raw += part;
    }
    const body = raw ? JSON.parse(raw) : {};
    const path = req.url ?? "";
    this.calls.push({ method: req.method ?? "", path, body });

    if (req.headers.authorization !== `Bearer ${GOOD_KEY}`) {
      return { status: 401, body: { error: "Invalid API key." } };
    }
    if (this.mode === "402") {
      return {
        status: 402,
        body: {
          error: "This key has no credits left.",
          remedy: { action: "Raise the key's budget." },
        },
      };
    }
    if (this.mode === "429") {
      return { status: 429, body: { error: "Too many requests." } };
    }
    if (this.mode === "403") {
      return { status: 403, body: "" };
    }
    if (this.mode === "502") {
      return { status: 502, body: HTML_502 };
    }
    if (path === "/api/v1/me") {
      return { status: 200, body: { key: { name: "My docs key" } } };
    }
    if (path === "/api/v1/tools/web_search") {
      const results = [1, 2, 2, 3, 4, 5, 6].map((n) => ({
        title: `Result ${n}`,
        url: `https://site${n}.example/page`,
        description: `Preview ${n}`,
        content: "",
      }));
      return {
        status: 200,
        body: { success: true, data: { results, total_results: 7 } },
      };
    }
    if (path === "/api/v1/tools/web_read_url") {
      if (this.badPages.has(body.url)) {
        return { status: 502, body: HTML_502 };
      }
      return {
        status: 200,
        body: {
          success: true,
          data: {
            url: body.url,
            title: `Title of ${body.url}`,
            content: this.longText || "Text of the page.",
          },
        },
      };
    }
    if (path === "/api/v1/tools/web_screenshot") {
      return {
        status: 200,
        body: {
          success: true,
          data: { screenshotUrl: "https://files.example/shot.png" },
        },
      };
    }
    if (path === "/api/v1/agent" && req.method === "POST") {
      let task = this.tasks.find((one) => one.key === body.idempotencyKey);
      if (task && task.goal !== body.goal) {
        return {
          status: 409,
          body: { error: "The idempotency key was used for another goal." },
        };
      }
      if (!task) {
        task = {
          id: `task-${this.tasks.length + 1}`,
          key: body.idempotencyKey,
          goal: body.goal,
          reads: 0,
        };
        this.tasks.push(task);
      }
      if (this.dropAfterStart > 0) {
        this.dropAfterStart -= 1;
        return "drop";
      }
      return { status: 202, body: { jobId: task.id, status: "running" } };
    }
    if (path.startsWith("/api/v1/agent/")) {
      const id = decodeURIComponent(path.slice("/api/v1/agent/".length));
      const task = this.tasks.find((one) => one.id === id);
      if (!task) {
        return { status: 404, body: { error: "No such task." } };
      }
      task.reads += 1;
      if (this.mode === "question") {
        return {
          status: 200,
          body: {
            jobId: id,
            status: "awaiting_input",
            result: null,
            creditsSpent: 5,
            awaitingInput: { question: "Which country?" },
          },
        };
      }
      const done = task.reads >= this.readsUntilDone;
      return {
        status: 200,
        body: {
          jobId: id,
          status: done ? "completed" : "running",
          result: done ? "All done." : null,
          creditsSpent: 12,
        },
      };
    }
    return { status: 404, body: { error: "Not found." } };
  }
}
