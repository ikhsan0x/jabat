import type { BrowserContext } from "@playwright/test";

const TOKEN = "a-token-for-tests";
const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "*",
};

/** A Google account with an empty Drive. */
export class GoogleAccount {
  /** The files in the hidden folder of the app, by id. */
  readonly files = new Map<string, { readonly name: string; content: string }>();
  /** The address that each sign-in led back to. */
  readonly redirects: string[] = [];

  async answerFor(context: BrowserContext): Promise<void> {
    await context.route("https://accounts.google.com/**", (route) => {
      const { searchParams } = new URL(route.request().url());
      const redirect = searchParams.get("redirect_uri") ?? "";
      this.redirects.push(redirect);
      const answer = new URLSearchParams({
        state: searchParams.get("state") ?? "",
        scope: searchParams.get("scope") ?? "",
        access_token: TOKEN,
        token_type: "Bearer",
        expires_in: "3599",
      });
      return route.fulfill({
        contentType: "text/html",
        // Google cuts the tie to the window that opened it.
        headers: { "cross-origin-opener-policy": "same-origin" },
        body: `<script>location.replace(${JSON.stringify(`${redirect}#${answer}`)})</script>`,
      });
    });

    await context.route("https://www.googleapis.com/**", (route) => {
      const request = route.request();
      const method = request.method();
      if (method === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
      if (request.headers().authorization !== `Bearer ${TOKEN}`) {
        return route.fulfill({ status: 401, headers: CORS });
      }
      const id = new URL(request.url()).pathname.split("/files/")[1];
      const file = this.files.get(id ?? "");
      const body = request.postData() ?? "";
      if (method === "POST") {
        const created = `file-${this.files.size + 1}`;
        this.files.set(created, readParts(body));
        return route.fulfill({ json: { id: created }, headers: CORS });
      }
      if (!id) {
        const files = [...this.files].map(([id, { name }]) => ({ id, name }));
        return route.fulfill({ json: { files }, headers: CORS });
      }
      if (!file) return route.fulfill({ status: 404, headers: CORS });
      if (method === "PATCH") file.content = body;
      return method === "PATCH"
        ? route.fulfill({ json: { id }, headers: CORS })
        : route.fulfill({ body: file.content, headers: CORS });
    });
  }
}

/** Reads an upload, which has the name of the file and its content in two parts. */
function readParts(body: string): { name: string; content: string } {
  const [, details = "", content = ""] = body
    .split(/--[0-9a-f]{32}(?:--)?\r?\n?/)
    .map((part) => part.split("\r\n\r\n")[1]?.trim() ?? "");
  return { name: (JSON.parse(details) as { name: string }).name, content };
}
