export type Config = {
  discordToken: string;
  sarvamKey: string;
  invited: ReadonlySet<string>;
};

export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const required = (name: string) => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`Missing ${name}. See .env.example.`);
    return value;
  };
  const ids = [required("OWNER_DISCORD_ID"), ...(env.INVITED_DISCORD_IDS ?? "").split(",")]
    .map((id) => id.trim())
    .filter(Boolean);
  const invalid = ids.filter((id) => !/^\d{17,20}$/.test(id));
  if (invalid.length) throw new Error("OWNER_DISCORD_ID and INVITED_DISCORD_IDS must be Discord user IDs.");
  return {
    discordToken: required("DISCORD_BOT_TOKEN"),
    sarvamKey: required("SARVAM_API_KEY"),
    invited: new Set(ids),
  };
}
