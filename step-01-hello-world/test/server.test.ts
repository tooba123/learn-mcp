import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";

// A tiny JSON-RPC client over the Worker's own fetch handler, so the test exercises
// the same /mcp path a real client uses. The 2026-07-28 spec is strict about the
// per-request envelope: the _meta keys and the Mcp-Method header must match the body.
const PROTOCOL_VERSION = "2026-07-28";

async function rpc<TParams extends object>(method: string, params: TParams): Promise<any> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    // Streamable HTTP requires both content types.
    accept: "application/json, text/event-stream",
    "mcp-protocol-version": PROTOCOL_VERSION,
    "mcp-method": method,
  };
  // A tools/call must also name its tool in a header, matching the body.
  if (method === "tools/call") {
    headers["mcp-name"] = (params as { name: string }).name;
  }

  const response = await exports.default.fetch(
    new Request("https://example.com/mcp", {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": PROTOCOL_VERSION,
            "io.modelcontextprotocol/clientCapabilities": {},
          },
        },
      }),
    }),
  );
  expect(response.status).toBe(200);
  return response.json();
}

describe("learn-mcp-step-01", () => {
  it("lists both tools with their input schemas", async () => {
    const result = await rpc("tools/list", {});
    const names = result.result.tools.map((tool: { name: string }) => tool.name).sort();
    expect(names).toEqual(["get_time", "greet"]);

    const greet = result.result.tools.find((tool: { name: string }) => tool.name === "greet");
    expect(Object.keys(greet.inputSchema.properties)).toEqual(["name"]);
    expect(greet.inputSchema.required).toEqual(["name"]);
  });

  it("keeps 20 concurrent greet calls separate", async () => {
    // Each request gets its own McpServer from the factory. If the server were built
    // once at module level and shared, concurrent calls could overwrite each other's
    // state and a response could come back with another caller's name.
    const names = Array.from({ length: 20 }, (_, index) => `Student ${index + 1}`);

    const responses = await Promise.all(
      names.map((name) => rpc("tools/call", { name: "greet", arguments: { name } })),
    );

    const greetings = responses.map(
      (response) => response.result.structuredContent.greeting as string,
    );

    // Every response carries its own caller's name, and no name appears twice.
    names.forEach((name) => {
      expect(greetings).toContain(`Hello, ${name}!`);
    });
    expect(new Set(greetings).size).toBe(names.length);
  });

  it("returns the current time, defaulting to UTC", async () => {
    const result = await rpc("tools/call", { name: "get_time", arguments: {} });
    expect(result.result.structuredContent.timezone).toBe("UTC");
    expect(Number.isNaN(Date.parse(result.result.structuredContent.iso))).toBe(false);
  });

  it("returns a recoverable error for an unknown timezone", async () => {
    const result = await rpc("tools/call", {
      name: "get_time",
      arguments: { timezone: "Mars/Olympus" },
    });
    expect(result.result.isError).toBe(true);
    expect(result.result.content[0].text).toContain("Mars/Olympus");
  });
});