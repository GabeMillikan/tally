import {
  ID_PATTERN,
  MAX_CHANGES_PER_SYNC,
  MAX_RECORD_SIZE,
  type KeyResponse,
  type PutKeyRequest,
  type RecordChange,
  type SyncRequest,
  type SyncResponse,
} from "../shared/api";

interface AppEnv extends Env {
  GOOGLE_CLIENT_SECRET?: string;
  /** Set to "1" in .dev.vars to enable /auth/dev-login on localhost. */
  DEV_LOGIN?: string;
}

const SESSION_COOKIE = "__Host-sid";
const STATE_COOKIE = "__Host-oauth_state";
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
  async fetch(request: Request, env: AppEnv): Promise<Response> {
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
} satisfies ExportedHandler<AppEnv>;

async function route(request: Request, env: AppEnv, url: URL): Promise<Response> {
  const { pathname } = url;
  const method = request.method;

  if (pathname === "/auth/login" && method === "GET") return login(env, url);
  if (pathname === "/auth/callback" && method === "GET") return callback(request, env, url);
  if (pathname === "/auth/dev-login" && method === "GET") return devLogin(env, url);
  if (pathname === "/auth/logout" && method === "POST") return logout(request, env);

  if (pathname.startsWith("/api/")) {
    const userId = await requireUser(request, env);
    if (pathname === "/api/me" && method === "GET") return Response.json({ ok: true });
    if (pathname === "/api/key" && method === "GET") return getKey(env, userId);
    if (pathname === "/api/key" && method === "PUT") return putKey(request, env, userId);
    if (pathname === "/api/sync" && method === "POST") return sync(request, env, userId);
    if (pathname === "/api/reset" && method === "POST") return reset(env, userId);
    if (pathname === "/api/account" && method === "DELETE") return deleteAccount(env, userId);
  }
  throw new HttpError(404, "Not found");
}

// ---------------------------------------------------------------------------------------------
// Auth: Google OAuth (authorization code flow). Only the `openid` scope is requested, so Google
// tells us nothing but an opaque, stable account ID (`sub`).

function login(env: AppEnv, url: URL): Response {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
    return new Response("Google sign-in is not configured on this server yet.", { status: 503 });
  }
  const state = randomToken();
  const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  google.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}/auth/callback`,
    response_type: "code",
    scope: "openid",
    state,
    prompt: "select_account",
  }).toString();
  return redirect(google.toString(), cookie(STATE_COOKIE, state, 600));
}

async function callback(request: Request, env: AppEnv, url: URL): Promise<Response> {
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code");
  if (!state || !code || state !== getCookie(request, STATE_COOKIE)) {
    return redirect("/?login=failed", cookie(STATE_COOKIE, "", 0));
  }
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) throw new HttpError(503, "Not configured");

  const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/auth/callback`,
      grant_type: "authorization_code",
    }),
  });
  if (!tokenResponse.ok) {
    console.error("Token exchange failed", tokenResponse.status, await tokenResponse.text());
    return redirect("/?login=failed", cookie(STATE_COOKIE, "", 0));
  }
  const { id_token } = await tokenResponse.json<{ id_token?: string }>();
  // The ID token came straight from Google's token endpoint over TLS, authenticated with our
  // client secret, so its signature doesn't need to be re-verified; check the claims we rely on.
  const claims = id_token ? decodeJwtPayload(id_token) : null;
  const validIssuer = claims?.iss === "https://accounts.google.com" || claims?.iss === "accounts.google.com";
  if (!claims || !validIssuer || claims.aud !== env.GOOGLE_CLIENT_ID || typeof claims.sub !== "string") {
    return redirect("/?login=failed", cookie(STATE_COOKIE, "", 0));
  }

  const sessionCookie = await createSession(env, claims.sub);
  return redirect("/", cookie(STATE_COOKIE, "", 0), sessionCookie);
}

/** Local development only: sign in as an arbitrary fake account without Google. */
async function devLogin(env: AppEnv, url: URL): Promise<Response> {
  const isLocal = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (env.DEV_LOGIN !== "1" || !isLocal) throw new HttpError(404, "Not found");
  const sub = `dev-${url.searchParams.get("user") ?? "user"}`;
  return redirect("/", await createSession(env, sub));
}

async function createSession(env: AppEnv, googleSub: string): Promise<string> {
  await env.DB.prepare("INSERT INTO users (id, google_sub, created_at) VALUES (?, ?, ?) ON CONFLICT (google_sub) DO NOTHING")
    .bind(crypto.randomUUID(), googleSub, Date.now())
    .run();
  const user = await env.DB.prepare("SELECT id FROM users WHERE google_sub = ?").bind(googleSub).first<{ id: string }>();
  if (!user) throw new Error("User upsert failed");

  const token = randomToken();
  const maxAge = SESSION_DAYS * 86400;
  await env.DB.batch([
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ? AND expires_at < ?").bind(user.id, Date.now()),
    env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").bind(
      await sha256(token),
      user.id,
      Date.now() + maxAge * 1000,
    ),
  ]);
  return cookie(SESSION_COOKIE, token, maxAge);
}

async function logout(request: Request, env: AppEnv): Promise<Response> {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256(token)).run();
  return withCookies(Response.json({ ok: true }), cookie(SESSION_COOKIE, "", 0));
}

async function requireUser(request: Request, env: AppEnv): Promise<string> {
  const token = getCookie(request, SESSION_COOKIE);
  if (token) {
    const row = await env.DB.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?")
      .bind(await sha256(token), Date.now())
      .first<{ user_id: string }>();
    if (row) return row.user_id;
  }
  throw new HttpError(401, "Not signed in");
}

// ---------------------------------------------------------------------------------------------
// Data API. Everything stored here is opaque ciphertext produced by the client.

async function getKey(env: AppEnv, userId: string): Promise<Response> {
  const row = await env.DB.prepare("SELECT key_id, key_blob FROM users WHERE id = ?")
    .bind(userId)
    .first<{ key_id: string | null; key_blob: string | null }>();
  const body: KeyResponse = { key: row?.key_id && row.key_blob ? { id: row.key_id, blob: row.key_blob } : null };
  return Response.json(body);
}

async function putKey(request: Request, env: AppEnv, userId: string): Promise<Response> {
  const body = await readJson<PutKeyRequest>(request);
  const { key, expectedId } = body;
  if (!key || typeof key.id !== "string" || !ID_PATTERN.test(key.id) || typeof key.blob !== "string" || key.blob.length > 4096) {
    throw new HttpError(400, "Invalid key");
  }
  // Create the first key, or re-wrap the existing one (password change). Never silently replace a
  // different key: that would make the data on other devices undecryptable.
  const result =
    expectedId === null
      ? await env.DB.prepare("UPDATE users SET key_id = ?, key_blob = ? WHERE id = ? AND key_id IS NULL")
          .bind(key.id, key.blob, userId)
          .run()
      : await env.DB.prepare("UPDATE users SET key_blob = ? WHERE id = ? AND key_id = ? AND key_id = ?")
          .bind(key.blob, userId, expectedId, key.id)
          .run();
  if (result.meta.changes === 0) {
    const current = await getKey(env, userId);
    return new Response(current.body, { status: 409, headers: current.headers });
  }
  return Response.json({ ok: true });
}

async function sync(request: Request, env: AppEnv, userId: string): Promise<Response> {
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

  const user = await env.DB.prepare("SELECT key_id FROM users WHERE id = ?").bind(userId).first<{ key_id: string | null }>();
  if (!user?.key_id || user.key_id !== body.keyId) throw new HttpError(409, "Key changed");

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

/** Erase all stored data and the key, keeping the account (used when a password is forgotten). */
async function reset(env: AppEnv, userId: string): Promise<Response> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM records WHERE user_id = ?").bind(userId),
    env.DB.prepare("UPDATE users SET key_id = NULL, key_blob = NULL WHERE id = ?").bind(userId),
  ]);
  return Response.json({ ok: true });
}

async function deleteAccount(env: AppEnv, userId: string): Promise<Response> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM records WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId),
    env.DB.prepare("DELETE FROM users WHERE id = ?").bind(userId),
  ]);
  return withCookies(Response.json({ ok: true }), cookie(SESSION_COOKIE, "", 0));
}

// ---------------------------------------------------------------------------------------------
// Helpers

async function readJson<T>(request: Request): Promise<T> {
  try {
    return await request.json<T>();
  } catch {
    throw new HttpError(400, "Invalid JSON");
  }
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function decodeJwtPayload(jwt: string): Record<string, unknown> | null {
  try {
    const payload = jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return JSON.parse(atob(payload.padEnd(Math.ceil(payload.length / 4) * 4, "=")));
  } catch {
    return null;
  }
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

function redirect(location: string, ...cookies: string[]): Response {
  return withCookies(new Response(null, { status: 302, headers: { Location: location } }), ...cookies);
}

function withCookies(response: Response, ...cookies: string[]): Response {
  for (const c of cookies) response.headers.append("Set-Cookie", c);
  return response;
}
