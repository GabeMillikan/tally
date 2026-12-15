import {
  AUTH_KEY_PATTERN,
  ID_PATTERN,
  MAX_CHANGES_PER_SYNC,
  MAX_KEY_BLOB_SIZE,
  MAX_RECORD_SIZE,
  type AuthResponse,
  type RecordChange,
  type SignInRequest,
  type SignUpRequest,
  type SyncRequest,
  type SyncResponse,
} from "../shared/api";

const SESSION_COOKIE = "__Host-sid";
const SESSION_DAYS = 365;

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        const origin = request.headers.get("Origin");
        if (origin !== null && origin !== url.origin) throw new HttpError(403, "Bad origin");
      }
      const response = await route(request, env, url);
      response.headers.set("Cache-Control", "no-store");
      return response;
    } catch (err) {
      if (err instanceof HttpError) return Response.json({ error: err.message }, { status: err.status });
      console.error(err);
      return Response.json({ error: "Internal error" }, { status: 500 });
    }
  },
} satisfies ExportedHandler<Env>;

async function route(request: Request, env: Env, url: URL): Promise<Response> {
  const { pathname } = url;
  const method = request.method;

  if (pathname === "/auth/signup" && method === "POST") return signUp(request, env);
  if (pathname === "/auth/signin" && method === "POST") return signIn(request, env);
  if (pathname === "/auth/signout" && method === "POST") return signOut(request, env);

  if (pathname.startsWith("/api/")) {
    const session = await requireUser(request, env);
    if (pathname === "/api/sync" && method === "POST") return withCookies(await sync(request, env, session.userId), ...session.cookies);
    if (pathname === "/api/account" && method === "DELETE") return deleteAccount(env, session.userId);
  }

  const meta = PAGE_META[pathname];
  if (meta && (method === "GET" || method === "HEAD")) return page(request, env, url, meta);
  throw new HttpError(404, "Not found");
}

// ---------------------------------------------------------------------------------------------
// Pages about Tally (see `run_worker_first` in wrangler.jsonc). Each is the app's page, as the asset
// server would serve it, with that page's own title and description, for search results and link
// previews, which don't run the app's script.

const PAGE_META: Record<string, { title: string; description: string }> = {
  "/about": {
    title: "Tally: keep count, change at your own pace",
    description: "Track usage, set limits and goals, and change at your own pace. End-to-end encrypted.",
  },
  "/tech": {
    title: "How Tally is built",
    description:
      "A local-first, end-to-end encrypted PWA: TypeScript and Preact on the device, Cloudflare Workers and D1 at the edge, on the free tier.",
  },
};

async function page(request: Request, env: Env, url: URL, meta: { title: string; description: string }): Promise<Response> {
  const app = await env.ASSETS.fetch(new Request(new URL("/", url), { method: request.method }));
  const content = (value: string) => ({ element: (el: Element) => void el.setAttribute("content", value) });
  const rewritten = new HTMLRewriter()
    .on("title", { element: (el) => void el.setInnerContent(meta.title) })
    .on('meta[name="description"]', content(meta.description))
    .on('meta[property="og:title"]', content(meta.title))
    .on('meta[property="og:description"]', content(meta.description))
    .on('meta[property="og:url"]', content(url.origin + url.pathname))
    .transform(app);
  return new Response(rewritten.body, rewritten); // A copy, whose headers can be changed.
}

// ---------------------------------------------------------------------------------------------
// Accounts. The only credential is the account key, which never leaves the device. The client
// sends an "auth key" derived from it, and the key that decrypts the data is derived separately
// on the device (see client/crypto.ts). Accounts are looked up by the hash of the auth key.

async function signUp(request: Request, env: Env): Promise<Response> {
  const { authKey, keyBlob } = await readJson<SignUpRequest>(request);
  checkAuthKey(authKey);
  checkKeyBlob(keyBlob);
  const userId = crypto.randomUUID();
  const result = await env.DB.prepare(
    "INSERT INTO users (id, auth_hash, key_blob, created_at) VALUES (?, ?, ?, ?) ON CONFLICT (auth_hash) DO NOTHING",
  )
    .bind(userId, await sha256(authKey), keyBlob, Date.now())
    .run();
  if (result.meta.changes === 0) throw new HttpError(409, "Account already exists");
  const body: AuthResponse = { userId, keyBlob };
  return withCookies(Response.json(body), await createSession(env, userId));
}

async function signIn(request: Request, env: Env): Promise<Response> {
  const { authKey } = await readJson<SignInRequest>(request);
  checkAuthKey(authKey);
  const user = await env.DB.prepare("SELECT id, key_blob FROM users WHERE auth_hash = ?")
    .bind(await sha256(authKey))
    .first<{ id: string; key_blob: string }>();
  if (!user) throw new HttpError(401, "No account with that key");
  const body: AuthResponse = { userId: user.id, keyBlob: user.key_blob };
  return withCookies(Response.json(body), await createSession(env, user.id));
}

async function createSession(env: Env, userId: string): Promise<string> {
  const token = randomToken();
  const maxAge = SESSION_DAYS * 86400;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(userId, Date.now()),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(
      await sha256(token),
      userId,
      Date.now() + maxAge * 1000,
    ),
  ]);
  return cookie(SESSION_COOKIE, token, maxAge);
}

async function signOut(request: Request, env: Env): Promise<Response> {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return withCookies(Response.json({ ok: true }), cookie(SESSION_COOKIE, "", 0));
}

/**
 * The signed-in user. A session in use is extended (at most once a day), so a device that keeps
 * syncing stays signed in; `cookies` then holds the renewed cookie, for the response.
 */
async function requireUser(request: Request, env: Env): Promise<{ userId: string; cookies: string[] }> {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) {
    const tokenHash = await sha256(token);
    const now = Date.now();
    const row = await env.DB.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ? AND expires_at > ?")
      .bind(tokenHash, now)
      .first<{ user_id: string; expires_at: number }>();
    if (row) {
      const maxAge = SESSION_DAYS * 86400;
      const expiresAt = now + maxAge * 1000;
      if (expiresAt - row.expires_at < 86_400_000) return { userId: row.user_id, cookies: [] };
      await env.DB.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").bind(expiresAt, tokenHash).run();
      return { userId: row.user_id, cookies: [cookie(SESSION_COOKIE, token, maxAge)] };
    }
  }
  throw new HttpError(401, "Not signed in");
}

async function deleteAccount(env: Env, userId: string): Promise<Response> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM records WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
  return withCookies(Response.json({ ok: true }), cookie(SESSION_COOKIE, "", 0));
}

function checkAuthKey(value: unknown): void {
  if (typeof value !== "string" || !AUTH_KEY_PATTERN.test(value)) throw new HttpError(400, "Invalid auth key");
}

function checkKeyBlob(value: unknown): void {
  if (typeof value !== "string" || value.length > MAX_KEY_BLOB_SIZE) throw new HttpError(400, "Invalid key");
}

// ---------------------------------------------------------------------------------------------
// Sync. Everything stored here is opaque ciphertext produced by the client.

async function sync(request: Request, env: Env, userId: string): Promise<Response> {
  const body = await readJson<SyncRequest>(request);
  const cursor = Number(body.cursor);
  const changes: RecordChange[] = Array.isArray(body.changes) ? body.changes : [];
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw new HttpError(400, "Invalid cursor");
  if (changes.length > MAX_CHANGES_PER_SYNC) throw new HttpError(400, "Too many changes");
  for (const change of changes) {
    const validId = typeof change?.id === "string" && ID_PATTERN.test(change.id);
    const validData = change?.data === null || (typeof change?.data === "string" && change.data.length <= MAX_RECORD_SIZE);
    if (!validId || !validData) throw new HttpError(400, "Invalid change");
  }

  if (changes.length > 0) {
    // One transaction: reserve `n` versions, then write each change with its own version.
    const n = changes.length;
    const statements = [env.DB.prepare("UPDATE users SET seq = seq + ? WHERE id = ?").bind(n, userId)];
    changes.forEach((change, i) => {
      statements.push(
        env.DB.prepare(
          `INSERT INTO records (user_id, id, version, data)
           VALUES (?1, ?2, (SELECT seq FROM users WHERE id = ?1) - ?3, ?4)
           ON CONFLICT (user_id, id) DO UPDATE SET version = excluded.version, data = excluded.data`,
        ).bind(userId, change.id, n - 1 - i, change.data),
      );
    });
    await env.DB.batch(statements);
  }

  const { results } = await env.DB.prepare(
    "SELECT id, version, data FROM records WHERE user_id = ? AND version > ? ORDER BY version LIMIT ?",
  )
    .bind(userId, cursor, MAX_CHANGES_PER_SYNC + 1)
    .all<{ id: string; version: number; data: string | null }>();

  const page = results.slice(0, MAX_CHANGES_PER_SYNC);
  const response: SyncResponse = {
    cursor: page.length > 0 ? page[page.length - 1].version : cursor,
    changes: page.map(({ id, data }) => ({ id, data })),
    more: results.length > MAX_CHANGES_PER_SYNC,
  };
  return Response.json(response);
}

// ---------------------------------------------------------------------------------------------
// Helpers

async function readJson<T>(request: Request): Promise<T> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
  if (typeof body !== "object" || body === null) throw new HttpError(400, "Invalid JSON");
  return body as T;
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function getCookie(request: Request, name: string): string | null {
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return null;
}

function cookie(name: string, value: string, maxAge: number): string {
  return `${name}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

function withCookies(response: Response, ...cookies: string[]): Response {
  for (const c of cookies) response.headers.append("Set-Cookie", c);
  return response;
}
