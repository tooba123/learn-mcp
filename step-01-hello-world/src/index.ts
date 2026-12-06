import { McpServer } from "@modelcontextprotocol/server";
import { createMcpHandler } from "agents/mcp/server";
import { z } from "zod";

// The factory: a brand-new server, with the tools registered, for every request.
// Nothing about a request is created here, so nothing here can leak between requests.
function createServer(): McpServer {
  const server = new McpServer({
    name: "learn-mcp-step-01",
    version: "0.1.0",
  });

  server.registerTool(
    "greet",
    {
      title: "Greet",
      description: "Return a friendly greeting for a person by name.",
      inputSchema: z.object({
        name: z.string().min(1).max(100).describe("Name of the person to greet"),
      }),
      outputSchema: z.object({
        greeting: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ name }) => {
      const result = { greeting: `Hello, ${name}!` };
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result,
      };
    },
  );

  server.registerTool(
    "get_time",
    {
      title: "Get current time",
      description:
        "Return the current date and time. Optionally pass an IANA timezone such as Asia/Karachi; defaults to UTC.",
      inputSchema: z.object({
        timezone: z
          .string()
          .describe("IANA timezone, for example Asia/Karachi or America/New_York")
          .optional(),
      }),
      outputSchema: z.object({
        iso: z.string(),
        timezone: z.string(),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        // The answer changes on every call, so a retry is not the same result.
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    async ({ timezone }) => {
      const tz = timezone ?? "UTC";
      // Validate the zone here, so an unknown name is a recoverable tool error the
      // model can correct, rather than a silently wrong answer.
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz }).format(new Date());
      } catch {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `Unknown timezone "${tz}". Pass an IANA timezone such as Asia/Karachi, or omit it for UTC.`,
            },
          ],
        };
      }
      const result = { iso: new Date().toISOString(), timezone: tz };
      return {
        content: [{ type: "text", text: JSON.stringify(result) }],
        structuredContent: result,
      };
    },
  );

  return server;
}

// Created once, at module level. The handler is stateless and holds no request data,
// so every copy of the Worker can answer any request.
const handler = createMcpHandler(createServer);

export default {
  fetch(request: Request, env: unknown, ctx: ExecutionContext): Promise<Response> {
    return handler(request, env, ctx);
  },
};