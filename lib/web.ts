import * as sdk from "@superhuman/plugins-sdk";
import { failureText, isAccountFailure, tool, webAddress } from "./api";

export const PAGE_TEXT_LIMIT = 30_000;
export const SOURCE_TEXT_LIMIT = 8000;
export const MAX_SOURCES = 5;
export const MAX_WATCHED_PAGES = 25;
const PAGES_PER_RUN = 4;

export interface WebResultRow {
  title: string;
  url: string;
  description?: string;
  date?: string;
}

interface SearchData {
  results?: Partial<WebResultRow>[];
}
interface PageData {
  url?: string;
  title?: string;
  content?: string;
}
interface ScreenshotData {
  screenshotUrl?: string;
}

export function cut(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit)}\n\n[Text cut here]` : text;
}

function code(value: string | undefined, name: string): string | undefined {
  const text = value?.trim().toLowerCase();
  if (!text) {
    return;
  }
  if (!/^[a-z]{2}$/.test(text)) {
    throw new sdk.UserVisibleError(
      `The ${name} must be a two-letter code, for example "us".`
    );
  }
  return text;
}

export async function search(
  context: sdk.ExecutionContext,
  query: string,
  options: { country?: string; language?: string } = {}
): Promise<WebResultRow[]> {
  const text = query.trim();
  if (!text) {
    throw new sdk.UserVisibleError("Give some words to search for.");
  }
  const payload: Record<string, unknown> = { query: text };
  const country = code(options.country, "country");
  const language = code(options.language, "language");
  if (country) {
    payload.country = country;
  }
  if (language) {
    payload.language = language;
  }
  const data = await tool<SearchData>(context, "web_search", payload);
  const seen = new Set<string>();
  const rows: WebResultRow[] = [];
  for (const result of data.results ?? []) {
    if (!result.url || seen.has(result.url)) {
      continue;
    }
    seen.add(result.url);
    rows.push({
      title: result.title || result.url,
      url: result.url,
      description: result.description || undefined,
      date: result.date || undefined,
    });
  }
  return rows;
}

export async function readPage(context: sdk.ExecutionContext, url: string) {
  const address = webAddress(url);
  const data = await tool<PageData>(context, "web_read_url", { url: address });
  return {
    url: data.url || address,
    title: data.title || address,
    text: data.content ?? "",
  };
}

export async function screenshot(
  context: sdk.ExecutionContext,
  url: string,
  options: { device?: string; fullPage?: boolean } = {}
): Promise<string> {
  const device = options.device?.trim().toLowerCase() || "desktop";
  if (!["desktop", "tablet", "mobile"].includes(device)) {
    throw new sdk.UserVisibleError(
      'The device must be "desktop", "tablet" or "mobile".'
    );
  }
  const data = await tool<ScreenshotData>(context, "web_screenshot", {
    url: webAddress(url),
    device,
    fullPage: options.fullPage ?? false,
  });
  if (!data.screenshotUrl) {
    throw new sdk.UserVisibleError("Automatio returned no picture for this page.");
  }
  return data.screenshotUrl;
}

/** Searches, then reads the best pages at the same time. One bad page never loses the others. */
export async function sources(
  context: sdk.ExecutionContext,
  question: string,
  count = 3
) {
  if (!Number.isInteger(count) || count < 1 || count > MAX_SOURCES) {
    throw new sdk.UserVisibleError(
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
            wholePage: page.text.length <= SOURCE_TEXT_LIMIT,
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

/** One run of the PageSnapshots sync: a few pages, then a place to go on from. */
export async function snapshotPages(
  context: sdk.SyncExecutionContext,
  urls: string[],
  device?: string
) {
  const pages = Array.from(
    new Set(
      urls
        .filter((url) => typeof url === "string" && url.trim() !== "")
        .map(webAddress)
    ),
  );
  if (pages.length > MAX_WATCHED_PAGES) {
    throw new sdk.UserVisibleError(
      `This table takes up to ${MAX_WATCHED_PAGES} pages. You gave ${pages.length}.`
    );
  }
  const start = Number(context.sync.continuation?.next ?? 0);
  const batch = pages.slice(start, start + PAGES_PER_RUN);
  const result = await Promise.all(
    batch.map(async (address) => {
      const checkedAt = new Date().toISOString();
      const [page, picture] = await Promise.allSettled([
        readPage(context, address),
        screenshot(context, address, { device }),
      ]);
      // One of the two can fail alone: what did arrive is paid for, so it is kept.
      const problems: string[] = [];
      for (const [part, outcome] of [
        ["Text", page],
        ["Picture", picture],
      ] as const) {
        if (outcome.status === "rejected") {
          if (isAccountFailure(outcome.reason)) {
            throw outcome.reason;
          }
          problems.push(`${part}: ${failureText(outcome.reason)}`);
        }
      }
      const read = page.status === "fulfilled" ? page.value : undefined;
      return {
        address,
        title: read?.title ?? address,
        text: read && cut(read.text, PAGE_TEXT_LIMIT),
        length: read?.text.length,
        picture: picture.status === "fulfilled" ? picture.value : undefined,
        checkedAt,
        problem: problems.join(" "),
      };
    })
  );
  const next = start + PAGES_PER_RUN;
  return {
    result,
    continuation: next < pages.length ? { next } : undefined,
  };
}
