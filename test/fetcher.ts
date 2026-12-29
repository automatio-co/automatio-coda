import * as sdk from "@superhuman/plugins-sdk";

/** What the platform's fetcher does: adds the key, sends the request, throws StatusCodeError. */
export function platformFetcher(base: string, key: string) {
  return async (request: sdk.FetchRequest) => {
    const response = await fetch(
      request.url.replace("https://automatio.ai", base),
      {
        method: request.method,
        headers: { ...request.headers, Authorization: `Bearer ${key}` },
        body: request.body as string | undefined,
      }
    );
    const text = await response.text();
    let body: unknown = text;
    if (response.headers.get("content-type")?.includes("application/json")) {
      body = JSON.parse(text);
    }
    const answer = {
      status: response.status,
      headers: Object.fromEntries(response.headers),
      body,
    };
    if (response.status >= 400) {
      throw new sdk.StatusCodeError(
        response.status,
        body,
        request as never,
        answer as never
      );
    }
    return answer;
  };
}
