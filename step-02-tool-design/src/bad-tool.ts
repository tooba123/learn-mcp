import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

/**
 * DELIBERATELY BAD tool — the "before" in BAD_VS_GOOD.md.
 *
 * This file is NOT imported by src/index.ts, so the bad tool is never registered
 * on the real server. It exists only so you can read the two versions side by side.
 */
export function registerBadTool(server: McpServer): void {
  server.registerTool(
    "add", // Vague: add a note? add a user? add to a cart? The name matches nothing.
    {
      // No title and no description: the model has nothing to choose on or to read.
      inputSchema: z.object({
        // Loose: any value, no required fields, no length limits, no enum.
        value: z.any(),
      }),
      // No outputSchema and no annotations.
    },
    async ({ value }) => ({
      content: [{ type: "text", text: JSON.stringify(value) }],
    }),
  );
}