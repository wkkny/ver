import type { Controls } from "./cards.ts";
import type { ToolDefinition } from "./sarvam.ts";

export type Args = Record<string, any>;

/** A tool result with buttons or menus for the reply. The model sees only the result. */
export class ResultWithControls {
  result: unknown;
  controls: ReplyControls;
  constructor(result: unknown, controls: ReplyControls) {
    this.result = result;
    this.controls = controls;
  }
}
/** `topic` says whose data the labels hold, as on a card. */
export type ReplyControls = Controls & { topic?: "reminder" };

/** Tools the model can call for one area, such as GitHub. */
export type Toolset = {
  definitions: ToolDefinition[];
  /** `userId` comes from Discord, never from the model. */
  run: (userId: string, name: string, args: Args) => Promise<unknown>;
  /** A line for the model about this user's current setup. */
  describe: (userId: string) => Promise<string>;
  /** Something the user's next message is probably about. The model sees it last, until a tool runs. */
  expect?: (userId: string) => Promise<string>;
  /** Controls for a reply that came without any, such as a Connect button when it says something isn't connected. */
  suggest?: (userId: string, reply: string) => Promise<ReplyControls | undefined>;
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
    expect: async (userId) => (await Promise.all(toolsets.map((toolset) => toolset.expect?.(userId)))).filter(Boolean).join("\n"),
    async suggest(userId, reply) {
      for (const toolset of toolsets) {
        const controls = await toolset.suggest?.(userId, reply);
        if (controls) return controls;
      }
      return undefined;
    },
  };
}
