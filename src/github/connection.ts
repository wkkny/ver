import type { Vault } from "../crypto.ts";
import type { AsUser } from "../db.ts";
import type { Outbox } from "../cards.ts";
import { createGitHub, GitHubError, type GitHub, type SignIn, type Tokens } from "./api.ts";
import { listRepos } from "./items.ts";

const CODE_LIFETIME = 10 * 60 * 1000;

export type Connection = { login: string; github: GitHub };
export type Connections = ReturnType<typeof createConnections>;

type Options = {
  asUser: AsUser;
  vault: Vault;
  signIn: SignIn;
  outbox: Outbox;
  /** Where the user chooses which repos Ver can see. */
  installUrl: string;
  logError: (what: string, error: unknown) => void;
  connect?: (token: string) => GitHub;
  wait?: (ms: number, signal: AbortSignal) => Promise<unknown>;
};

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), resolve()), { once: true });
  });

export function createConnections({ asUser, vault, signIn, outbox, installUrl, logError, connect = createGitHub, wait = sleep }: Options) {
  const signingIn = new Map<string, AbortController>();
  const chooseRepos = { label: "Choose repos", url: installUrl };

  const status = (userId: string) =>
    asUser(userId, async (query): Promise<{ login: string; broken: boolean } | undefined> =>
      (await query("select login, broken from connections where user_id = $1 and service = 'github'", [userId]))[0]);

  /** The user's own GitHub access. Callers must not run this twice at once for one user: a refresh token works once. */
  async function get(userId: string): Promise<Connection | undefined> {
    const [row] = await asUser(userId, (query) =>
      query("select login, secret from connections where user_id = $1 and service = 'github' and not broken", [userId]));
    if (!row) return undefined;
    let tokens: Tokens = JSON.parse(vault.open(userId, row.secret));
    if (tokens.expiresAt && tokens.expiresAt < Date.now() + 5 * 60 * 1000) {
      if (!tokens.refreshToken) throw new GitHubError("auth", "token expired");
      tokens = await signIn.refresh(tokens.refreshToken);
      await asUser(userId, (query) =>
        query("update connections set secret = $2 where user_id = $1 and service = 'github'", [userId, vault.seal(userId, JSON.stringify(tokens))]));
    }
    return { login: row.login, github: connect(tokens.accessToken) };
  }

  /** Pauses GitHub for this user and says so, once. */
  async function markBroken(userId: string) {
    const changed = await asUser(userId, (query) =>
      query("update connections set broken = true where user_id = $1 and service = 'github' and not broken returning 1", [userId]));
    if (changed.length) {
      await outbox.post(userId, {
        title: "GitHub needs you to sign in again",
        lines: ["I've paused your watches. They'll continue from where they stopped."],
        buttons: [{ label: "Reconnect", action: { type: "connect" } }],
      });
    }
  }

  async function finish(userId: string, tokens: Tokens) {
    const github = connect(tokens.accessToken);
    const account = await github.rest("/user");
    const repos = await listRepos(github);
    await asUser(userId, async (query) => {
      const [old] = await query("select account_id from connections where user_id = $1 and service = 'github'", [userId]);
      if (old && old.account_id !== String(account.id)) await query("delete from item_states where user_id = $1", [userId]);
      await query(
        `insert into connections (user_id, service, account_id, login, secret) values ($1, 'github', $2, $3, $4)
         on conflict (user_id, service) do update
         set account_id = excluded.account_id, login = excluded.login, secret = excluded.secret, broken = false`,
        [userId, String(account.id), account.login, vault.seal(userId, JSON.stringify(tokens))],
      );
    });
    await outbox.post(userId, repos.length
      ? { title: `Connected to GitHub as ${account.login}`, lines: [`Try "watch my PRs in ${repos[0]!.split("/")[1]}".`] }
      : { title: `Connected to GitHub as ${account.login}`, lines: ["One more step: choose which repos I can see."], buttons: [chooseRepos] });
  }

  async function waitForCode(userId: string, deviceCode: string, intervalMs: number, signal: AbortSignal) {
    const deadline = Date.now() + CODE_LIFETIME;
    for (let pause = intervalMs; Date.now() < deadline; ) {
      await wait(pause, signal);
      if (signal.aborted) return;
      const result = await signIn.poll(deviceCode).catch((error) => {
        if (error instanceof GitHubError && error.kind === "down") return "pending" as const;
        throw error;
      });
      if (signal.aborted) return;
      if (result === "slower") pause += 5_000;
      else if (result === "ended") break;
      else if (result !== "pending") return finish(userId, result);
    }
    await outbox.post(userId, {
      title: "That GitHub code expired",
      lines: ["Want a new one?"],
      buttons: [{ label: "Connect GitHub", action: { type: "connect" } }],
    });
  }

  /** Sends a sign-in code, or the repo chooser if the user is already signed in. */
  async function begin(userId: string): Promise<string> {
    const current = await get(userId).catch(() => undefined);
    const repos = current && (await listRepos(current.github).catch(() => undefined));
    if (current && repos) {
      await outbox.post(userId, {
        title: `Connected to GitHub as ${current.login}`,
        lines: [repos.length ? `I can see ${repos.length} ${repos.length === 1 ? "repo" : "repos"}. You can change that on GitHub.` : "Choose which repos I can see."],
        buttons: [chooseRepos],
      });
      return "Already connected. A card with a button to choose repos was sent.";
    }
    const code = await signIn.start();
    signingIn.get(userId)?.abort();
    const controller = new AbortController();
    signingIn.set(userId, controller);
    await outbox.post(userId, {
      title: "Connect GitHub",
      lines: [`Open GitHub and enter this code: **${code.userCode}**`, "It works once, for 10 minutes. Don't share it."],
      buttons: [{ label: "Open GitHub", url: code.url }],
    });
    waitForCode(userId, code.deviceCode, code.intervalMs, controller.signal)
      .catch(async (error) => {
        logError("sign-in", error);
        await outbox.post(userId, {
          title: "I couldn't connect to GitHub",
          lines: ["Something went wrong while signing in."],
          buttons: [{ label: "Try again", action: { type: "connect" } }],
        });
      })
      .catch((error) => logError("sign-in", error))
      .finally(() => signingIn.get(userId) === controller && signingIn.delete(userId));
    return "A card with a sign-in code was sent. The user is not connected until they enter it.";
  }

  /** Deletes the tokens and everything that came from GitHub. */
  async function disconnect(userId: string) {
    signingIn.get(userId)?.abort();
    await asUser(userId, async (query) => {
      for (const table of ["connections", "watches", "item_states", "mutes"]) {
        await query(`delete from ${table} where user_id = $1`, [userId]);
      }
      await query("update messages set steps = null where user_id = $1 and steps is not null", [userId]);
      await query("delete from cards where user_id = $1 and card->>'topic' is distinct from 'reminder'", [userId]);
    });
  }

  return { status, get, markBroken, begin, disconnect, installUrl };
}
