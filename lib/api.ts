import * as sdk from "@superhuman/plugins-sdk";

export const API = "https://automatio.ai";
export const KEYS_PAGE = "https://automatio.ai/integrations?tab=api-keys";

/** The text shown when the answer carries no text of ours. */
const STATUS_TEXT: Record<number, string> = {
  400: "Automatio could not use this input. Check the values and try again.",
  401: `Automatio does not accept this API key. Make a new one at ${KEYS_PAGE} and connect the account again.`,
  402: "The Automatio account, or this key's budget, is out of credits.",
  403: `This API key may not do this. Tick the right box for the key at ${KEYS_PAGE}: "Agent runs" for tasks, "Data tools" for search, pages and screenshots.`,
  404: "Automatio found nothing with this ID for the connected account.",
  409: "This task key was already used for another goal, or the earlier task is still running.",
  429: "Too many requests at once. Wait a minute and try again.",
};

interface ApiFailure {
  statusCode?: number;
  body?: unknown;
}

function asFailure(error: unknown): ApiFailure {
  return error && typeof error === "object" ? (error as ApiFailure) : {};
}

export function statusOf(error: unknown): number | undefined {
  const { statusCode } = asFailure(error);
  return typeof statusCode === "number" ? statusCode : undefined;
}

/** Our API's own words for a failure, or undefined when the answer is not ours. */
function ownWords(body: unknown): string | undefined {
  if (!body || typeof body !== "object") {
    return;
  }
  const { error, remedy } = body as {
    error?: unknown;
    remedy?: { action?: unknown };
  };
  const parts = [error, remedy?.action].filter(
    (part): part is string => typeof part === "string" && part.trim() !== ""
  );
  return parts.length > 0 ? parts.join(" ") : undefined;
}

/** The SDK warns that `instanceof` may not work across its sandbox, so its own mark counts too. */
export function isOwnMessage(error: unknown): error is Error {
  return (
    error instanceof sdk.UserVisibleError ||
    (error as { isUserVisible?: unknown } | undefined)?.isUserVisible === true
  );
}

export function failureText(error: unknown): string {
  if (isOwnMessage(error)) {
    return error.message;
  }
  const status = statusOf(error);
  if (status === undefined) {
    return "The connection to Automatio was lost. Try again.";
  }
  return (
    ownWords(asFailure(error).body) ??
    STATUS_TEXT[status] ??
    "Automatio could not finish this request. Try again in a minute."
  );
}

/** Errors that say something about the account, so trying another page cannot help. */
export function isAccountFailure(error: unknown): boolean {
  return [401, 402, 403, 429].includes(statusOf(error) ?? 0);
}

/** The shared `onError`: a person or an agent always gets a sentence it can act on. */
export function onError(error: Error): never {
  if (isOwnMessage(error)) {
    throw error;
  }
  throw new sdk.UserVisibleError(failureText(error));
}

export async function get<T>(
  context: sdk.ExecutionContext,
  path: string
): Promise<T> {
  const response = await context.fetcher.fetch<T>({
    method: "GET",
    url: `${API}${path}`,
    headers: { Accept: "application/json" },
    cacheTtlSecs: 0,
  });
  return readJson<T>(response.body);
}

export async function post<T>(
  context: sdk.ExecutionContext,
  path: string,
  payload: Record<string, unknown>
): Promise<T> {
  const response = await context.fetcher.fetch<T>({
    method: "POST",
    url: `${API}${path}`,
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return readJson<T>(response.body);
}

function readJson<T>(body: unknown): T {
  if (!body || typeof body !== "object") {
    throw new sdk.UserVisibleError(
      "Automatio gave an answer this connector cannot read. Try again in a minute."
    );
  }
  return body as T;
}

/** Calls one of the data tools and returns its `data`. */
export async function tool<T>(
  context: sdk.ExecutionContext,
  name: "web_search" | "web_read_url" | "web_screenshot",
  payload: Record<string, unknown>
): Promise<T> {
  const answer = await post<{ success?: boolean; data?: T; error?: string }>(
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

export function webAddress(value: string): string {
  const text = value.trim();
  const url = /^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`;
  if (!/^https?:\/\/[^\s/]+\.[^\s/]+/i.test(url)) {
    throw new sdk.UserVisibleError(
      `"${text}" is not a web address. Use one like https://example.com.`
    );
  }
  return url;
}
