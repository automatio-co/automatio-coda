// @ts-nocheck
// One file for the Plugin Studio editor, made from index.ts and lib/ (npm run studio).

// index.ts
import * as sdk4 from "@superhuman/plugins-sdk";

// lib/api.ts
import * as sdk from "@superhuman/plugins-sdk";
var API = "https://automatio.ai";
var KEYS_PAGE = "https://automatio.ai/integrations?tab=api-keys";
var STATUS_TEXT = {
  400: "Automatio could not use this input. Check the values and try again.",
  401: `Automatio does not accept this API key. Make a new one at ${KEYS_PAGE} and connect the account again.`,
  402: "The Automatio account, or this key's budget, is out of credits.",
  403: `This API key may not do this. Tick the right box for the key at ${KEYS_PAGE}: "Agent runs" for tasks, "Data tools" for search, pages and screenshots.`,
  404: "Automatio found nothing with this ID for the connected account.",
  409: "This task key was already used for another goal, or the earlier task is still running.",
  429: "Too many requests at once. Wait a minute and try again."
};
function asFailure(error) {
  return error && typeof error === "object" ? error : {};
}
function statusOf(error) {
  const { statusCode } = asFailure(error);
  return typeof statusCode === "number" ? statusCode : void 0;
}
function ownWords(body) {
  if (!body || typeof body !== "object") {
    return;
  }
  const { error, remedy } = body;
  const parts = [error, remedy?.action].filter(
    (part) => typeof part === "string" && part.trim() !== ""
  );
  return parts.length > 0 ? parts.join(" ") : void 0;
}
function isOwnMessage(error) {
  return error instanceof sdk.UserVisibleError || error?.isUserVisible === true;
}
function failureText(error) {
  if (isOwnMessage(error)) {
    return error.message;
  }
  const status = statusOf(error);
  if (status === void 0) {
    return "The connection to Automatio was lost. Try again.";
  }
  return ownWords(asFailure(error).body) ?? STATUS_TEXT[status] ?? "Automatio could not finish this request. Try again in a minute.";
}
function isAccountFailure(error) {
  return [401, 402, 403, 429].includes(statusOf(error) ?? 0);
}
function onError(error) {
  if (isOwnMessage(error)) {
    throw error;
  }
  throw new sdk.UserVisibleError(failureText(error));
}
async function get(context, path) {
  const response = await context.fetcher.fetch({
    method: "GET",
    url: `${API}${path}`,
    headers: { Accept: "application/json" },
    cacheTtlSecs: 0
  });
  return readJson(response.body);
}
async function post(context, path, payload) {
  const response = await context.fetcher.fetch({
    method: "POST",
    url: `${API}${path}`,
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });
  return readJson(response.body);
}
function readJson(body) {
  if (!body || typeof body !== "object") {
    throw new sdk.UserVisibleError(
      "Automatio gave an answer this connector cannot read. Try again in a minute."
    );
  }
  return body;
}
async function tool(context, name, payload) {
  const answer = await post(
    context,
    `/api/v1/tools/${name}`,
    payload
  );
  if (answer.success === false || !answer.data) {
    throw new sdk.UserVisibleError(
      answer.error ?? "Automatio could not get this. Try again in a minute."
    );
  }
  return answer.data;
}
function webAddress(value) {
  const text = value.trim();
  const url = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) {
    throw new sdk.UserVisibleError(
      `"${text}" is not a web address. Use one like https://example.com.`
    );
  }
  return url;
}

// lib/tasks.ts
import * as sdk2 from "@superhuman/plugins-sdk";
var STATUS_LABEL = {
  queued: "Running",
  running: "Running",
  awaiting_input: "Needs your answer",
  completed: "Done",
  failed: "Failed",
  cancelled: "Stopped"
};
function asText(value) {
  if (value === null || value === void 0 || value === "") {
    return;
  }
  return typeof value === "string" ? value : JSON.stringify(value);
}
function questionText(value) {
  if (value && typeof value === "object") {
    const { question, message, prompt } = value;
    const words = [question, message, prompt].find(
      (part) => typeof part === "string"
    );
    if (words) {
      return words;
    }
  }
  return asText(value);
}
function toTaskRow(answer, taskId) {
  const id = answer.jobId ?? taskId;
  if (!id) {
    throw new sdk2.UserVisibleError(
      "Automatio did not return a task ID. Look at your chats on automatio.ai before you start the task again."
    );
  }
  const status = answer.status ?? "running";
  return {
    taskId: id,
    status: STATUS_LABEL[status] ?? status,
    done: ["completed", "failed", "cancelled"].includes(status),
    result: asText(answer.result),
    question: questionText(answer.awaitingInput),
    creditsSpent: answer.creditsSpent
  };
}
async function readTask(context, taskId) {
  const id = taskId.trim();
  if (!id) {
    throw new sdk2.UserVisibleError("Give the ID of a task.");
  }
  const answer = await get(
    context,
    `/api/v1/agent/${encodeURIComponent(id)}`
  );
  return toTaskRow(answer, id);
}
function outcomeUnknown(error) {
  if (isOwnMessage(error)) {
    return false;
  }
  const status = statusOf(error);
  return status === void 0 || status >= 500;
}
async function startTask(context, input) {
  const goal = input.goal.trim();
  if (!goal) {
    throw new sdk2.UserVisibleError("Say what the task should do.");
  }
  const onceKey = input.onceKey?.trim();
  const payload = {
    goal,
    idempotencyKey: onceKey ? `docs-key-${onceKey}` : `docs-run-${context.invocationToken}`
  };
  const continueFrom = input.continueFrom?.trim();
  if (continueFrom) {
    payload.conversationId = continueFrom;
  }
  try {
    return toTaskRow(await post(context, "/api/v1/agent", payload));
  } catch (error) {
    if (!outcomeUnknown(error)) {
      throw error;
    }
  }
  try {
    return toTaskRow(await post(context, "/api/v1/agent", payload));
  } catch (error) {
    if (!outcomeUnknown(error)) {
      throw error;
    }
    throw new sdk2.UserVisibleError(
      onceKey ? `${failureText(error)} The task may be running already. Pressing the button again with the same task key is safe: it never starts a second task.` : "The connection to Automatio was lost, and the task may be running already. Look at your chats on automatio.ai before you start it again."
    );
  }
}

// lib/web.ts
import * as sdk3 from "@superhuman/plugins-sdk";
var PAGE_TEXT_LIMIT = 3e4;
var SOURCE_TEXT_LIMIT = 8e3;
var MAX_SOURCES = 5;
var MAX_WATCHED_PAGES = 25;
var PAGES_PER_RUN = 4;
function cut(text, limit) {
  return text.length > limit ? `${text.slice(0, limit)}

[Text cut here]` : text;
}
function code(value, name) {
  const text = value?.trim().toLowerCase();
  if (!text) {
    return;
  }
  if (!/^[a-z]{2}$/.test(text)) {
    throw new sdk3.UserVisibleError(
      `The ${name} must be a two-letter code, for example "us".`
    );
  }
  return text;
}
async function search(context, query, options = {}) {
  const text = query.trim();
  if (!text) {
    throw new sdk3.UserVisibleError("Give some words to search for.");
  }
  const payload = { query: text };
  const country = code(options.country, "country");
  const language = code(options.language, "language");
  if (country) {
    payload.country = country;
  }
  if (language) {
    payload.language = language;
  }
  const data = await tool(context, "web_search", payload);
  const seen = /* @__PURE__ */ new Set();
  const rows = [];
  for (const result of data.results ?? []) {
    if (!result.url || seen.has(result.url)) {
      continue;
    }
    seen.add(result.url);
    rows.push({
      title: result.title || result.url,
      url: result.url,
      description: result.description || void 0,
      date: result.date || void 0
    });
  }
  return rows;
}
async function readPage(context, url) {
  const address = webAddress(url);
  const data = await tool(context, "web_read_url", { url: address });
  return {
    url: data.url || address,
    title: data.title || address,
    text: data.content ?? ""
  };
}
async function screenshot(context, url, options = {}) {
  const device = options.device?.trim().toLowerCase() || "desktop";
  if (!["desktop", "tablet", "mobile"].includes(device)) {
    throw new sdk3.UserVisibleError(
      'The device must be "desktop", "tablet" or "mobile".'
    );
  }
  const data = await tool(context, "web_screenshot", {
    url: webAddress(url),
    device,
    fullPage: options.fullPage ?? false
  });
  if (!data.screenshotUrl) {
    throw new sdk3.UserVisibleError("Automatio returned no picture for this page.");
  }
  return data.screenshotUrl;
}
async function sources(context, question, count = 3) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SOURCES) {
    throw new sdk3.UserVisibleError(
      `The number of sources must be from 1 to ${MAX_SOURCES}.`
    );
  }
  const found = (await search(context, question)).slice(0, count);
  return await Promise.all(
    found.map(async (row) => {
      try {
        const page = await readPage(context, row.url);
        if (page.text.trim()) {
          return {
            ...row,
            text: cut(page.text, SOURCE_TEXT_LIMIT),
            wholePage: page.text.length <= SOURCE_TEXT_LIMIT
          };
        }
      } catch (error) {
        if (isAccountFailure(error)) {
          throw error;
        }
      }
      return { ...row, text: row.description ?? "", wholePage: false };
    })
  );
}
async function snapshotPages(context, urls, device) {
  const pages = Array.from(
    new Set(
      urls.filter((url) => typeof url === "string" && url.trim() !== "").map(webAddress)
    )
  );
  if (pages.length > MAX_WATCHED_PAGES) {
    throw new sdk3.UserVisibleError(
      `This table takes up to ${MAX_WATCHED_PAGES} pages. You gave ${pages.length}.`
    );
  }
  const start = Number(context.sync.continuation?.next ?? 0);
  const batch = pages.slice(start, start + PAGES_PER_RUN);
  const result = await Promise.all(
    batch.map(async (address) => {
      const checkedAt = (/* @__PURE__ */ new Date()).toISOString();
      const [page, picture] = await Promise.allSettled([
        readPage(context, address),
        screenshot(context, address, { device })
      ]);
      const problems = [];
      for (const [part, outcome] of [
        ["Text", page],
        ["Picture", picture]
      ]) {
        if (outcome.status === "rejected") {
          if (isAccountFailure(outcome.reason)) {
            throw outcome.reason;
          }
          problems.push(`${part}: ${failureText(outcome.reason)}`);
        }
      }
      const read = page.status === "fulfilled" ? page.value : void 0;
      return {
        address,
        title: read?.title ?? address,
        text: read && cut(read.text, PAGE_TEXT_LIMIT),
        length: read?.text.length,
        picture: picture.status === "fulfilled" ? picture.value : void 0,
        checkedAt,
        problem: problems.join(" ")
      };
    })
  );
  const next = start + PAGES_PER_RUN;
  return {
    result,
    continuation: next < pages.length ? { next } : void 0
  };
}

// index.ts
var connector = sdk4.newConnector();
var HOUR = 60 * 60;
var DAY = 24 * HOUR;
connector.addNetworkDomain("automatio.ai");
connector.setUserAuthentication({
  type: sdk4.AuthenticationType.HeaderBearerToken,
  instructionsUrl: KEYS_PAGE,
  getConnectionName: async (context) => {
    const me = await get(context, "/api/v1/me");
    return me.key?.name ? `Automatio: ${me.key.name}` : "Automatio";
  }
});
var urlParam = sdk4.makeParameter({
  type: sdk4.ParameterType.String,
  name: "url",
  description: "The address of a public web page.",
  suggestedValue: "https://example.com"
});
var deviceParam = sdk4.makeParameter({
  type: sdk4.ParameterType.String,
  name: "device",
  description: 'The screen to use: "desktop", "tablet" or "mobile". Desktop when empty.',
  autocomplete: ["desktop", "tablet", "mobile"],
  optional: true
});
var taskIdParam = sdk4.makeParameter({
  type: sdk4.ParameterType.String,
  name: "taskId",
  description: "The Task ID that StartTask returned."
});
var WebResultSchema = sdk4.makeObjectSchema({
  properties: {
    title: { type: sdk4.ValueType.String, description: "Title of the page." },
    url: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Url,
      description: "Address of the page."
    },
    description: {
      type: sdk4.ValueType.String,
      description: "Short preview of the page from the search."
    },
    date: {
      type: sdk4.ValueType.String,
      description: 'Date of the page as the search shows it, for example "May 10, 2023" or "1 year ago". Often empty.'
    }
  },
  displayProperty: "title",
  idProperty: "url",
  linkProperty: "url",
  snippetProperty: "description",
  featuredProperties: ["url", "description", "date"]
});
var PageSchema = sdk4.makeObjectSchema({
  properties: {
    title: { type: sdk4.ValueType.String, description: "Title of the page." },
    url: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Url,
      description: "Address of the page."
    },
    text: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Markdown,
      description: "Main text of the page."
    },
    length: {
      type: sdk4.ValueType.Number,
      description: "Number of characters in the whole text."
    }
  },
  displayProperty: "title",
  idProperty: "url",
  linkProperty: "url",
  snippetProperty: "text",
  featuredProperties: ["url", "text"]
});
var SourceSchema = sdk4.makeObjectSchema({
  properties: {
    title: { type: sdk4.ValueType.String, description: "Title of the source." },
    url: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Url,
      description: "Address of the source."
    },
    date: {
      type: sdk4.ValueType.String,
      description: "Date of the source as the search shows it. Often empty."
    },
    text: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Markdown,
      description: "Text of the page, or the search preview when the page could not be read."
    },
    wholePage: {
      type: sdk4.ValueType.Boolean,
      description: "True when the text is the whole page. False when it is cut or only a preview."
    }
  },
  displayProperty: "title",
  idProperty: "url",
  linkProperty: "url",
  snippetProperty: "text",
  featuredProperties: ["url", "text"]
});
var TaskSchema = sdk4.makeObjectSchema({
  properties: {
    taskId: {
      type: sdk4.ValueType.String,
      description: "ID of the task. Use it with Task or CheckTask.",
      required: true
    },
    status: {
      type: sdk4.ValueType.String,
      description: "Running, Needs your answer, Done, Failed or Stopped.",
      required: true
    },
    done: {
      type: sdk4.ValueType.Boolean,
      description: "True when the task has ended."
    },
    result: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Markdown,
      description: "What the task brought back. Empty while it runs."
    },
    question: {
      type: sdk4.ValueType.String,
      description: "What the agent asks when it needs an answer. Answer it in the chat on automatio.ai."
    },
    creditsSpent: {
      type: sdk4.ValueType.Number,
      description: "Credits the task has used so far."
    }
  },
  displayProperty: "status",
  idProperty: "taskId",
  featuredProperties: ["status", "result"]
});
var PageSnapshotSchema = sdk4.makeObjectSchema({
  properties: {
    address: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Url,
      description: "Address of the page, as given.",
      required: true
    },
    title: {
      type: sdk4.ValueType.String,
      description: "Title of the page.",
      required: true
    },
    text: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.Markdown,
      description: "Main text of the page at that time."
    },
    length: {
      type: sdk4.ValueType.Number,
      description: "Number of characters in the whole text."
    },
    picture: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.ImageAttachment,
      description: "Screenshot of the page, kept in the doc."
    },
    checkedAt: {
      type: sdk4.ValueType.String,
      codaType: sdk4.ValueHintType.DateTime,
      description: "When the page was read."
    },
    problem: {
      type: sdk4.ValueType.String,
      description: "Why the page could not be read. Empty when all went well."
    }
  },
  displayProperty: "title",
  idProperty: "address",
  linkProperty: "address",
  snippetProperty: "text",
  featuredProperties: ["address", "picture", "text", "checkedAt", "problem"]
});
connector.addFormula({
  name: "Sources",
  description: "Finds web pages that answer a question and returns the text of the best ones, with their addresses. Costs 1 credit for the search and 1 for each source.",
  instructions: "Use this for a question that needs facts from the web. Answer from the returned text and give the addresses of the sources you used. When wholePage is false the text is cut or only a preview.",
  parameters: [
    sdk4.makeParameter({
      type: sdk4.ParameterType.String,
      name: "question",
      description: "The question or topic, in plain words.",
      suggestedValue: "How do heat pumps work in winter?"
    }),
    sdk4.makeParameter({
      type: sdk4.ParameterType.Number,
      name: "count",
      description: `How many pages to read, from 1 to ${MAX_SOURCES}. 3 when empty.`,
      optional: true
    })
  ],
  resultType: sdk4.ValueType.Array,
  items: SourceSchema,
  cacheTtlSecs: DAY,
  examples: [
    {
      params: ["How do heat pumps work in winter?", 1],
      result: [
        {
          title: "How does a heat pump work in winter?",
          url: "https://example.com/heat-pumps",
          date: "May 10, 2023",
          text: "In winter a heat pump takes heat from the air outside and moves it indoors.",
          wholePage: true
        }
      ]
    }
  ],
  onError,
  execute: async ([question, count], context) => await sources(context, question, count ?? void 0)
});
connector.addFormula({
  name: "WebResults",
  description: "Searches the web and returns a list of pages with title, address and a short preview. Costs 1 credit.",
  instructions: "Use this to find pages. The preview is short: use Page or Sources to read the text.",
  parameters: [
    sdk4.makeParameter({
      type: sdk4.ParameterType.String,
      name: "query",
      description: "The words to search for.",
      suggestedValue: "heat pump running costs"
    }),
    sdk4.makeParameter({
      type: sdk4.ParameterType.String,
      name: "country",
      description: 'Two-letter country code for local results, for example "us" or "de".',
      optional: true
    }),
    sdk4.makeParameter({
      type: sdk4.ParameterType.String,
      name: "language",
      description: 'Two-letter language code, for example "en" or "de".',
      optional: true
    })
  ],
  resultType: sdk4.ValueType.Array,
  items: WebResultSchema,
  cacheTtlSecs: DAY,
  examples: [
    {
      params: ["heat pump running costs"],
      result: [
        {
          title: "What does a heat pump cost to run?",
          url: "https://example.com/costs",
          description: "The yearly cost depends on the house and the price of power."
        }
      ]
    }
  ],
  onError,
  execute: async ([query, country, language], context) => await search(context, query, { country, language })
});
connector.addFormula({
  name: "Page",
  description: "Reads a public web page and returns its title and main text. Costs 1 credit.",
  instructions: `Use this when you have the address of a page and need its text. The text is cut after ${PAGE_TEXT_LIMIT} characters; length is the size of the whole text.`,
  parameters: [urlParam],
  resultType: sdk4.ValueType.Object,
  schema: PageSchema,
  cacheTtlSecs: DAY,
  examples: [
    {
      params: ["https://example.com"],
      result: {
        title: "Example Domain",
        url: "https://example.com/",
        text: "This domain is for use in documentation examples.",
        length: 49
      }
    }
  ],
  onError,
  execute: async ([url], context) => {
    const page = await readPage(context, url);
    return {
      title: page.title,
      url: page.url,
      text: cut(page.text, PAGE_TEXT_LIMIT),
      length: page.text.length
    };
  }
});
connector.addColumnFormat({
  name: "Page Text",
  instructions: "Put a web address in this column and see the page's title and text. Each address costs 1 credit.",
  formulaName: "Page"
});
connector.addFormula({
  name: "Screenshot",
  description: "Takes a picture of a public web page. The picture link works for 30 days. Costs 2 credits.",
  instructions: "Use this when the look of a page matters. To keep pictures in a doc for longer, use the PageSnapshots table.",
  parameters: [
    urlParam,
    deviceParam,
    sdk4.makeParameter({
      type: sdk4.ParameterType.Boolean,
      name: "fullPage",
      description: "True for the whole page from top to bottom, false for the first screen. False when empty.",
      optional: true
    })
  ],
  resultType: sdk4.ValueType.String,
  codaType: sdk4.ValueHintType.ImageReference,
  cacheTtlSecs: DAY,
  examples: [
    {
      params: ["https://example.com", "mobile"],
      result: "https://example.com/screenshot.png"
    }
  ],
  onError,
  execute: async ([url, device, fullPage], context) => await screenshot(context, url, { device, fullPage })
});
connector.addSyncTable({
  name: "PageSnapshots",
  description: `Keeps the text and a picture of up to ${MAX_WATCHED_PAGES} web pages and refreshes them on the table's schedule. Each page costs 3 credits at every refresh.`,
  identityName: "PageSnapshot",
  schema: PageSnapshotSchema,
  formula: {
    name: "SyncPageSnapshots",
    description: "Reads each page and takes a picture of it.",
    parameters: [
      sdk4.makeParameter({
        type: sdk4.ParameterType.SparseStringArray,
        name: "urls",
        description: `The addresses of the pages, up to ${MAX_WATCHED_PAGES}. A column of a table works too.`,
        suggestedValue: ["https://example.com"]
      }),
      deviceParam
    ],
    onError,
    execute: async ([urls, device], context) => await snapshotPages(context, urls, device)
  }
});
connector.addFormula({
  name: "StartTask",
  description: "Gives the Automatio agent a job in plain words. It opens a real browser, does research, writes and runs code, and brings back the result. Returns a Task ID at once; the job goes on for seconds to many minutes and uses credits.",
  instructions: "Use this for work that needs several steps. It returns before the work is done. Read the result later with Task and the returned taskId. Never start the same job twice to get a faster answer.",
  isAction: true,
  parameters: [
    sdk4.makeParameter({
      type: sdk4.ParameterType.String,
      name: "goal",
      description: "What the agent should do and what it should bring back.",
      suggestedValue: "Compare three project management tools for a team of five and give me a short table."
    }),
    sdk4.makeParameter({
      type: sdk4.ParameterType.String,
      name: "taskKey",
      description: "Your own text that names this job, for example a row's ID. The same key and goal never start a second task, even when the button is pressed twice.",
      optional: true
    }),
    sdk4.makeParameter({
      type: sdk4.ParameterType.String,
      name: "continueFrom",
      description: "The Task ID of an earlier finished task, to go on in the same conversation.",
      optional: true
    })
  ],
  resultType: sdk4.ValueType.Object,
  schema: TaskSchema,
  examples: [
    {
      params: ["Compare three project management tools for a team of five."],
      result: {
        taskId: "2f6c1c1e-0000-4000-8000-000000000000",
        status: "Running",
        done: false
      }
    }
  ],
  onError,
  execute: async ([goal, taskKey, continueFrom], context) => await startTask(context, { goal, onceKey: taskKey, continueFrom })
});
var taskExample = {
  params: ["2f6c1c1e-0000-4000-8000-000000000000"],
  result: {
    taskId: "2f6c1c1e-0000-4000-8000-000000000000",
    status: "Done",
    done: true,
    result: "Here is the comparison.",
    creditsSpent: 120
  }
};
connector.addFormula({
  name: "Task",
  description: "Shows the status and the result of a task that StartTask began. Free.",
  instructions: "Use this to read a task. While status is Running, wait and read it again later. When status is Needs your answer, tell the person the question.",
  parameters: [taskIdParam],
  resultType: sdk4.ValueType.Object,
  schema: TaskSchema,
  cacheTtlSecs: 0,
  examples: [taskExample],
  onError,
  execute: async ([taskId], context) => await readTask(context, taskId)
});
connector.addFormula({
  name: "CheckTask",
  description: "Reads a task again right now, for a button or an automation in a doc. Free.",
  isAction: true,
  parameters: [taskIdParam],
  resultType: sdk4.ValueType.Object,
  schema: TaskSchema,
  examples: [taskExample],
  onError,
  execute: async ([taskId], context) => await readTask(context, taskId)
});
export {
  connector
};
