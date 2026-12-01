interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/count") {
      if (request.method === "POST") {
        const row = await env.DB.prepare(
          "UPDATE counter SET value = value + 1 WHERE id = 1 RETURNING value"
        ).first<{ value: number }>();
        return Response.json({ message: "Hello, world!", count: row?.value ?? 0 });
      }
      if (request.method === "GET") {
        const row = await env.DB.prepare("SELECT value FROM counter WHERE id = 1").first<{ value: number }>();
        return Response.json({ message: "Hello, world!", count: row?.value ?? 0 });
      }
      return new Response("Method Not Allowed", { status: 405 });
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
