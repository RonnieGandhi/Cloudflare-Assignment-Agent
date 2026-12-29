const COOKIE = "scribe_key";

async function sha256(value: string) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string) {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  return left.byteLength === right.byteLength && crypto.subtle.timingSafeEqual(left, right);
}

/** Browsers send cookies on cross-site WebSocket upgrades, so the Origin must be checked. */
export function isSameOrigin(request: Request) {
  const origin = request.headers.get("Origin");
  if (!origin) return true;
  return URL.canParse(origin) && new URL(origin).host === new URL(request.url).host;
}

/** Open when no ACCESS_KEY secret is set; otherwise requires the login cookie. */
export async function isAuthorized(request: Request, env: Env) {
  if (!env.ACCESS_KEY) return true;
  const cookie = request.headers
    .get("Cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(`${COOKIE}=`))
    ?.slice(COOKIE.length + 1);
  return !!cookie && safeEqual(cookie, await sha256(env.ACCESS_KEY));
}

export async function login(request: Request, env: Env) {
  const body = (await request.json().catch(() => null)) as { key?: unknown } | null;
  const expected = await sha256(env.ACCESS_KEY ?? "");
  if (!env.ACCESS_KEY || typeof body?.key !== "string" || !safeEqual(await sha256(body.key), expected)) {
    return new Response("Wrong access key", { status: 401 });
  }
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return new Response(null, {
    status: 204,
    headers: { "Set-Cookie": `${COOKIE}=${expected}; HttpOnly; SameSite=Strict; Path=/; Max-Age=86400${secure}` }
  });
}
