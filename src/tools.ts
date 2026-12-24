import type { ToolDefinition } from "./sarvam.ts";

export type Args = Record<string, any>;

/** Tools the model can call for one area, such as GitHub. */
export type Toolset = {
  definitions: ToolDefinition[];
  /** `userId` comes from Discord, never from the model. */
  run: (userId: string, name: string, args: Args) => Promise<unknown>;
  /** A line for the model about this user's current setup. */
  describe: (userId: string) => Promise<string>;
};

export const defineTool = (name: string, description: string, properties: Record<string, object> = {}, required: string[] = []): ToolDefinition => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
});

export function combineToolsets(...toolsets: Toolset[]): Toolset {
  const owners = new Map(toolsets.flatMap((toolset) => toolset.definitions.map((tool) => [tool.function.name, toolset] as const)));
  return {
    definitions: toolsets.flatMap((toolset) => toolset.definitions),
    run: async (userId, name, args) => owners.get(name)?.run(userId, name, args) ?? { problem: "There is no such tool." },
    describe: async (userId) => (await Promise.all(toolsets.map((toolset) => toolset.describe(userId)))).filter(Boolean).join("\n"),
  };
}
