const API = "https://api.github.com";
const LOGIN = "https://github.com/login";

/**
 * auth: the token no longer works. rate: wait until retryAt. missing: not found, or this user can't see it.
 * down: GitHub failed or can't be reached.
 */
export class GitHubError extends Error {
  kind: "auth" | "rate" | "missing" | "down";
  retryAt: number | undefined;
  /** The HTTP status, if GitHub answered. */
  status: number | undefined;
  constructor(kind: GitHubError["kind"], detail: string, retryAt?: number, status?: number) {
    super(`GitHub: ${detail}`);
    this.kind = kind;
    this.retryAt = retryAt;
    this.status = status;
  }
}

export type GitHub = {
  rest: (path: string) => Promise<any>;
  text: (path: string) => Promise<string>;
  /** Changes something on GitHub. Only call this after the user tapped to approve it. */
  post: (path: string, body: object) => Promise<any>;
  graphql: (query: string, variables?: Record<string, unknown>) => Promise<any>;
};

async function call(fetchFn: typeof fetch, url: string, init: RequestInit) {
  let response: Response;
  try {
    response = await fetchFn(url, { ...init, signal: AbortSignal.timeout(20_000) });
  } catch (error) {
    throw new GitHubError("down", error instanceof Error ? error.name : "unknown");
  }
  if (response.ok) return response;

  const { status, headers } = response;
  const limited = headers.get("retry-after") !== null || headers.get("x-ratelimit-remaining") === "0";
  if (status === 429 || (status === 403 && limited)) throw new GitHubError("rate", `HTTP ${status}`, retryAt(headers));
  if (status === 401) throw new GitHubError("auth", "HTTP 401");
  if ([403, 404, 410, 451].includes(status)) throw new GitHubError("missing", `HTTP ${status}`, undefined, status);
  throw new GitHubError("down", `HTTP ${status}`, undefined, status);
}

function retryAt(headers: Headers) {
  const after = Number(headers.get("retry-after"));
  const reset = Number(headers.get("x-ratelimit-reset"));
  return after ? Date.now() + after * 1000 : reset ? reset * 1000 : Date.now() + 60_000;
}

async function read<T>(body: Promise<T>): Promise<T> {
  return body.catch(() => {
    throw new GitHubError("down", "unreadable response");
  });
}

export function createGitHub(token: string, fetchFn: typeof fetch = fetch): GitHub {
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "ver-agent",
  };
  return {
    rest: async (path) => read((await call(fetchFn, API + path, { headers })).json()),
    text: async (path) => read((await call(fetchFn, API + path, { headers })).text()),
    post: async (path, body) => read((await call(fetchFn, API + path, { method: "POST", headers, body: JSON.stringify(body) })).json()),
    async graphql(query, variables = {}) {
      const response = await call(fetchFn, `${API}/graphql`, { method: "POST", headers, body: JSON.stringify({ query, variables }) });
      const { data, errors } = await read<any>(response.json());
      // Missing items come back as null next to the ones that were found.
      const serious = (errors ?? []).filter((error: any) => !["NOT_FOUND", "FORBIDDEN"].includes(error.type));
      if (serious.some((error: any) => /^RATE_LIMIT/.test(error.type))) throw new GitHubError("rate", "rate limited", retryAt(response.headers));
      if (serious.length || !data) throw new GitHubError("down", `GraphQL ${serious[0]?.type ?? "error"}`);
      return data;
    },
  };
}

export type Tokens = { accessToken: string; refreshToken?: string; expiresAt?: number };
export type DeviceCode = { deviceCode: string; userCode: string; url: string; intervalMs: number };

/** Sign-in by typing a code on GitHub, which needs no public address and no client secret. */
export function createSignIn(clientId: string, fetchFn: typeof fetch = fetch) {
  const post = async (path: string, params: Record<string, string>) => {
    const response = await call(fetchFn, LOGIN + path, {
      method: "POST",
      headers: { Accept: "application/json", "User-Agent": "ver-agent" },
      body: new URLSearchParams({ client_id: clientId, ...params }),
    });
    return read<any>(response.json());
  };
  const toTokens = (body: any): Tokens => ({
    accessToken: body.access_token,
    ...(body.refresh_token && { refreshToken: body.refresh_token }),
    ...(body.expires_in && { expiresAt: Date.now() + body.expires_in * 1000 }),
  });
  return {
    async start(): Promise<DeviceCode> {
      const body = await post("/device/code", {});
      if (!body.device_code) throw new GitHubError("down", `sign-in: ${body.error ?? "no code"}`);
      return { deviceCode: body.device_code, userCode: body.user_code, url: body.verification_uri, intervalMs: (body.interval ?? 5) * 1000 };
    },
    async poll(deviceCode: string): Promise<Tokens | "pending" | "slower" | "ended"> {
      const body = await post("/oauth/access_token", { device_code: deviceCode, grant_type: "urn:ietf:params:oauth:grant-type:device_code" });
      if (body.access_token) return toTokens(body);
      return body.error === "authorization_pending" ? "pending" : body.error === "slow_down" ? "slower" : "ended";
    },
    async refresh(refreshToken: string): Promise<Tokens> {
      const body = await post("/oauth/access_token", { refresh_token: refreshToken, grant_type: "refresh_token" });
      if (!body.access_token) throw new GitHubError("auth", `refresh: ${body.error ?? "no token"}`);
      return toTokens(body);
    },
  };
}
export type SignIn = ReturnType<typeof createSignIn>;
