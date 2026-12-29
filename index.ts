import * as sdk from "@superhuman/plugins-sdk";
import { get, KEYS_PAGE, onError } from "./lib/api";
import { readTask, startTask } from "./lib/tasks";
import {
  cut,
  MAX_SOURCES,
  MAX_WATCHED_PAGES,
  PAGE_TEXT_LIMIT,
  readPage,
  screenshot,
  search,
  snapshotPages,
  sources,
} from "./lib/web";

export const connector = sdk.newConnector();

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

connector.addNetworkDomain("automatio.ai");

connector.setUserAuthentication({
  type: sdk.AuthenticationType.HeaderBearerToken,
  instructionsUrl: KEYS_PAGE,
  getConnectionName: async (context) => {
    const me = await get<{ key?: { name?: string } }>(context, "/api/v1/me");
    return me.key?.name ? `Automatio: ${me.key.name}` : "Automatio";
  },
});

// Parameters used more than once.

const urlParam = sdk.makeParameter({
  type: sdk.ParameterType.String,
  name: "url",
  description: "The address of a public web page.",
  suggestedValue: "https://example.com",
});

const deviceParam = sdk.makeParameter({
  type: sdk.ParameterType.String,
  name: "device",
  description:
    'The screen to use: "desktop", "tablet" or "mobile". Desktop when empty.',
  autocomplete: ["desktop", "tablet", "mobile"],
  optional: true,
});

const taskIdParam = sdk.makeParameter({
  type: sdk.ParameterType.String,
  name: "taskId",
  description: "The Task ID that StartTask returned.",
});

// Schemas.

const WebResultSchema = sdk.makeObjectSchema({
  properties: {
    title: { type: sdk.ValueType.String, description: "Title of the page." },
    url: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Url,
      description: "Address of the page.",
    },
    description: {
      type: sdk.ValueType.String,
      description: "Short preview of the page from the search.",
    },
    date: {
      type: sdk.ValueType.String,
      description:
        'Date of the page as the search shows it, for example "May 10, 2023" or "1 year ago". Often empty.',
    },
  },
  displayProperty: "title",
  idProperty: "url",
  linkProperty: "url",
  snippetProperty: "description",
  featuredProperties: ["url", "description", "date"],
});

const PageSchema = sdk.makeObjectSchema({
  properties: {
    title: { type: sdk.ValueType.String, description: "Title of the page." },
    url: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Url,
      description: "Address of the page.",
    },
    text: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Markdown,
      description: "Main text of the page.",
    },
    length: {
      type: sdk.ValueType.Number,
      description: "Number of characters in the whole text.",
    },
  },
  displayProperty: "title",
  idProperty: "url",
  linkProperty: "url",
  snippetProperty: "text",
  featuredProperties: ["url", "text"],
});

const SourceSchema = sdk.makeObjectSchema({
  properties: {
    title: { type: sdk.ValueType.String, description: "Title of the source." },
    url: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Url,
      description: "Address of the source.",
    },
    date: {
      type: sdk.ValueType.String,
      description: "Date of the source as the search shows it. Often empty.",
    },
    text: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Markdown,
      description:
        "Text of the page, or the search preview when the page could not be read.",
    },
    wholePage: {
      type: sdk.ValueType.Boolean,
      description:
        "True when the text is the whole page. False when it is cut or only a preview.",
    },
  },
  displayProperty: "title",
  idProperty: "url",
  linkProperty: "url",
  snippetProperty: "text",
  featuredProperties: ["url", "text"],
});

const TaskSchema = sdk.makeObjectSchema({
  properties: {
    taskId: {
      type: sdk.ValueType.String,
      description: "ID of the task. Use it with Task or CheckTask.",
      required: true,
    },
    status: {
      type: sdk.ValueType.String,
      description: "Running, Needs your answer, Done, Failed or Stopped.",
      required: true,
    },
    done: {
      type: sdk.ValueType.Boolean,
      description: "True when the task has ended.",
    },
    result: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Markdown,
      description: "What the task brought back. Empty while it runs.",
    },
    question: {
      type: sdk.ValueType.String,
      description:
        "What the agent asks when it needs an answer. Answer it in the chat on automatio.ai.",
    },
    creditsSpent: {
      type: sdk.ValueType.Number,
      description: "Credits the task has used so far.",
    },
  },
  displayProperty: "status",
  idProperty: "taskId",
  featuredProperties: ["status", "result"],
});

const PageSnapshotSchema = sdk.makeObjectSchema({
  properties: {
    address: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Url,
      description: "Address of the page, as given.",
      required: true,
    },
    title: {
      type: sdk.ValueType.String,
      description: "Title of the page.",
      required: true,
    },
    text: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.Markdown,
      description: "Main text of the page at that time.",
    },
    length: {
      type: sdk.ValueType.Number,
      description: "Number of characters in the whole text.",
    },
    picture: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.ImageAttachment,
      description: "Screenshot of the page, kept in the doc.",
    },
    checkedAt: {
      type: sdk.ValueType.String,
      codaType: sdk.ValueHintType.DateTime,
      description: "When the page was read.",
    },
    problem: {
      type: sdk.ValueType.String,
      description: "Why the page could not be read. Empty when all went well.",
    },
  },
  displayProperty: "title",
  idProperty: "address",
  linkProperty: "address",
  snippetProperty: "text",
  featuredProperties: ["address", "picture", "text", "checkedAt", "problem"],
});

// Research.

connector.addFormula({
  name: "Sources",
  description:
    "Finds web pages that answer a question and returns the text of the best ones, with their addresses. Costs 1 credit for the search and 1 for each source.",
  instructions:
    "Use this for a question that needs facts from the web. Answer from the returned text and give the addresses of the sources you used. When wholePage is false the text is cut or only a preview.",
  parameters: [
    sdk.makeParameter({
      type: sdk.ParameterType.String,
      name: "question",
      description: "The question or topic, in plain words.",
      suggestedValue: "How do heat pumps work in winter?",
    }),
    sdk.makeParameter({
      type: sdk.ParameterType.Number,
      name: "count",
      description: `How many pages to read, from 1 to ${MAX_SOURCES}. 3 when empty.`,
      optional: true,
    }),
  ],
  resultType: sdk.ValueType.Array,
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
          wholePage: true,
        },
      ],
    },
  ],
  onError,
  execute: async ([question, count], context) =>
    await sources(context, question, count ?? undefined),
});

connector.addFormula({
  name: "WebResults",
  description:
    "Searches the web and returns a list of pages with title, address and a short preview. Costs 1 credit.",
  instructions:
    "Use this to find pages. The preview is short: use Page or Sources to read the text.",
  parameters: [
    sdk.makeParameter({
      type: sdk.ParameterType.String,
      name: "query",
      description: "The words to search for.",
      suggestedValue: "heat pump running costs",
    }),
    sdk.makeParameter({
      type: sdk.ParameterType.String,
      name: "country",
      description:
        'Two-letter country code for local results, for example "us" or "de".',
      optional: true,
    }),
    sdk.makeParameter({
      type: sdk.ParameterType.String,
      name: "language",
      description: 'Two-letter language code, for example "en" or "de".',
      optional: true,
    }),
  ],
  resultType: sdk.ValueType.Array,
  items: WebResultSchema,
  cacheTtlSecs: DAY,
  examples: [
    {
      params: ["heat pump running costs"],
      result: [
        {
          title: "What does a heat pump cost to run?",
          url: "https://example.com/costs",
          description: "The yearly cost depends on the house and the price of power.",
        },
      ],
    },
  ],
  onError,
  execute: async ([query, country, language], context) =>
    await search(context, query, { country, language }),
});

connector.addFormula({
  name: "Page",
  description:
    "Reads a public web page and returns its title and main text. Costs 1 credit.",
  instructions: `Use this when you have the address of a page and need its text. The text is cut after ${PAGE_TEXT_LIMIT} characters; length is the size of the whole text.`,
  parameters: [urlParam],
  resultType: sdk.ValueType.Object,
  schema: PageSchema,
  cacheTtlSecs: DAY,
  examples: [
    {
      params: ["https://example.com"],
      result: {
        title: "Example Domain",
        url: "https://example.com/",
        text: "This domain is for use in documentation examples.",
        length: 49,
      },
    },
  ],
  onError,
  execute: async ([url], context) => {
    const page = await readPage(context, url);
    return {
      title: page.title,
      url: page.url,
      text: cut(page.text, PAGE_TEXT_LIMIT),
      length: page.text.length,
    };
  },
});

connector.addColumnFormat({
  name: "Page Text",
  instructions:
    "Put a web address in this column and see the page's title and text. Each address costs 1 credit.",
  formulaName: "Page",
});

connector.addFormula({
  name: "Screenshot",
  description:
    "Takes a picture of a public web page. The picture link works for 30 days. Costs 2 credits.",
  instructions:
    "Use this when the look of a page matters. To keep pictures in a doc for longer, use the PageSnapshots table.",
  parameters: [
    urlParam,
    deviceParam,
    sdk.makeParameter({
      type: sdk.ParameterType.Boolean,
      name: "fullPage",
      description:
        "True for the whole page from top to bottom, false for the first screen. False when empty.",
      optional: true,
    }),
  ],
  resultType: sdk.ValueType.String,
  codaType: sdk.ValueHintType.ImageReference,
  cacheTtlSecs: DAY,
  examples: [
    {
      params: ["https://example.com", "mobile"],
      result: "https://example.com/screenshot.png",
    },
  ],
  onError,
  execute: async ([url, device, fullPage], context) =>
    await screenshot(context, url, { device, fullPage }),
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
      sdk.makeParameter({
        type: sdk.ParameterType.SparseStringArray,
        name: "urls",
        description: `The addresses of the pages, up to ${MAX_WATCHED_PAGES}. A column of a table works too.`,
        suggestedValue: ["https://example.com"],
      }),
      deviceParam,
    ],
    onError,
    execute: async ([urls, device], context) =>
      await snapshotPages(context, urls as string[], device),
  },
});

// Tasks.

connector.addFormula({
  name: "StartTask",
  description:
    "Gives the Automatio agent a job in plain words. It opens a real browser, does research, writes and runs code, and brings back the result. Returns a Task ID at once; the job goes on for seconds to many minutes and uses credits.",
  instructions:
    "Use this for work that needs several steps. It returns before the work is done. Read the result later with Task and the returned taskId. Never start the same job twice to get a faster answer.",
  isAction: true,
  parameters: [
    sdk.makeParameter({
      type: sdk.ParameterType.String,
      name: "goal",
      description: "What the agent should do and what it should bring back.",
      suggestedValue:
        "Compare three project management tools for a team of five and give me a short table.",
    }),
    sdk.makeParameter({
      type: sdk.ParameterType.String,
      name: "taskKey",
      description:
        "Your own text that names this job, for example a row's ID. The same key and goal never start a second task, even when the button is pressed twice.",
      optional: true,
    }),
    sdk.makeParameter({
      type: sdk.ParameterType.String,
      name: "continueFrom",
      description:
        "The Task ID of an earlier finished task, to go on in the same conversation.",
      optional: true,
    }),
  ],
  resultType: sdk.ValueType.Object,
  schema: TaskSchema,
  examples: [
    {
      params: ["Compare three project management tools for a team of five."],
      result: {
        taskId: "2f6c1c1e-0000-4000-8000-000000000000",
        status: "Running",
        done: false,
      },
    },
  ],
  onError,
  execute: async ([goal, taskKey, continueFrom], context) =>
    await startTask(context, { goal, onceKey: taskKey, continueFrom }),
});

const taskExample = {
  params: ["2f6c1c1e-0000-4000-8000-000000000000"] as [string],
  result: {
    taskId: "2f6c1c1e-0000-4000-8000-000000000000",
    status: "Done",
    done: true,
    result: "Here is the comparison.",
    creditsSpent: 120,
  },
};

connector.addFormula({
  name: "Task",
  description:
    "Shows the status and the result of a task that StartTask began. Free.",
  instructions:
    "Use this to read a task. While status is Running, wait and read it again later. When status is Needs your answer, tell the person the question.",
  parameters: [taskIdParam],
  resultType: sdk.ValueType.Object,
  schema: TaskSchema,
  cacheTtlSecs: 0,
  examples: [taskExample],
  onError,
  execute: async ([taskId], context) => await readTask(context, taskId),
});

connector.addFormula({
  name: "CheckTask",
  description:
    "Reads a task again right now, for a button or an automation in a doc. Free.",
  isAction: true,
  parameters: [taskIdParam],
  resultType: sdk.ValueType.Object,
  schema: TaskSchema,
  examples: [taskExample],
  onError,
  execute: async ([taskId], context) => await readTask(context, taskId),
});
