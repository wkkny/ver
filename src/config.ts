export function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}. See .env.example.`);
  return value;
}

/** The people who may use Ver: the owner plus anyone in INVITED_DISCORD_IDS. */
export function loadInvited(env: NodeJS.ProcessEnv): ReadonlySet<string> {
  const ids = [required(env, "OWNER_DISCORD_ID"), ...(env.INVITED_DISCORD_IDS ?? "").split(",")]
    .map((id) => id.trim())
    .filter(Boolean);
  if (ids.some((id) => !/^\d{17,20}$/.test(id))) {
    throw new Error("OWNER_DISCORD_ID and INVITED_DISCORD_IDS must be Discord user IDs.");
  }
  return new Set(ids);
}
