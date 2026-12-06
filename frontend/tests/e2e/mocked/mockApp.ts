import type { Page, Route } from "@playwright/test";

/**
 * A signed-in app with a made-up backend (spec 054). The session is a fake
 * one in localStorage (supabase-js reads it without asking the server); the
 * API is answered by `handlers`, first match wins, everything else gets an
 * empty list. Every person, company and file here is invented.
 */
export interface MockApi {
  /** Every API call, "METHOD /path". */
  calls: string[];
  /** Answer `method path` (a regex on the path) with `answer`. */
  on(method: string, path: RegExp, answer: (route: Route) => Promise<void> | void): void;
}

export async function mockApp(page: Page): Promise<MockApi> {
  const handlers: { method: string; path: RegExp; answer: (route: Route) => Promise<void> | void }[] = [];
  const calls: string[] = [];
  await page.route("http://sb.test/**", (route) => route.fulfill({ status: 200, json: {} }));
  await page.route("http://api.test/**", async (route) => {
    const req = route.request();
    const { pathname } = new URL(req.url());
    calls.push(`${req.method()} ${pathname}`);
    const h = handlers.find((x) => x.method === req.method() && x.path.test(pathname));
    if (h) return h.answer(route);
    return route.fulfill({ json: [] });
  });
  await page.addInitScript(() => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    localStorage.setItem(
      "sb-sb-auth-token",
      JSON.stringify({
        access_token: "test.token.value",
        refresh_token: "test-refresh",
        expires_at: exp,
        expires_in: 3600,
        token_type: "bearer",
        user: {
          id: "00000000-0000-4000-8000-000000000001",
          email: "pat.example@example.com",
          aud: "authenticated",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-01-01T00:00:00Z",
        },
      }),
    );
  });
  return {
    calls,
    on: (method, path, answer) => handlers.push({ method, path, answer }),
  };
}

/** A small, valid two-page PDF, made here (no real résumé). */
export function twoPagePdf(): Buffer {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (const off of offsets) out += `${String(off).padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}
