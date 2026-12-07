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

describe("learn-mcp-step-02 notes toolset", () => {
  it("lists the four notes tools with tight input schemas and annotations", async () => {
    const result = await rpc("tools/list", {});
    const tools = result.result.tools as Array<{
      name: string;
      title?: string;
      inputSchema: { properties: Record<string, unknown>; required?: string[] };
      annotations: { readOnlyHint: boolean; destructiveHint: boolean };
    }>;
    const names = tools.map((tool) => tool.name).sort();
    expect(names).toEqual(["create_note", "delete_note", "get_note", "list_notes"]);

    const create = tools.find((tool) => tool.name === "create_note")!;
    expect(Object.keys(create.inputSchema.properties).sort()).toEqual([
      "body",
      "priority",
      "title",
    ]);
    // title and body are required; priority has a default, so it is not required.
    expect([...create.inputSchema.required!].sort()).toEqual(["body", "title"]);
    // The priority enum is expressed in the JSON Schema the model sees.
    expect(create.inputSchema.properties.priority).toMatchObject({
      enum: ["low", "normal", "high"],
    });

    // Every tool carries a title and the two required annotations.
    for (const tool of tools) {
      expect(tool.title).toBeTruthy();
      expect(typeof tool.annotations.readOnlyHint).toBe("boolean");
      expect(typeof tool.annotations.destructiveHint).toBe("boolean");
    }
  });

  it("creates a note and reads it back in full", async () => {
    const created = await rpc("tools/call", {
      name: "create_note",
      arguments: {
        title: "Ali at Karachi Foods",
        body: "Wants a price list on Friday.",
        priority: "high",
      },
    });
    const note = created.result.structuredContent;
    expect(note.id).toBeTruthy();
    expect(note.priority).toBe("high");
    expect(note.createdAt).toBe(note.updatedAt);

    const got = await rpc("tools/call", { name: "get_note", arguments: { id: note.id } });
    expect(got.result.structuredContent.title).toBe("Ali at Karachi Foods");
    expect(got.result.structuredContent.body).toBe("Wants a price list on Friday.");
  });

  it("lists note summaries without the body", async () => {
    const created = await rpc("tools/call", {
      name: "create_note",
      arguments: { title: "Summary only", body: "SECRET BODY that list must not return." },
    });
    const id = created.result.structuredContent.id as string;

    const listed = await rpc("tools/call", { name: "list_notes", arguments: { limit: 100 } });
    const summary = listed.result.structuredContent.notes.find(
      (note: { id: string }) => note.id === id,
    );
    expect(summary).toBeTruthy();
    expect(Object.keys(summary).sort()).toEqual(["id", "priority", "title", "updatedAt"]);
    // The body never appears in a list result.
    expect(JSON.stringify(listed.result.structuredContent)).not.toContain("SECRET BODY");
  });

  it("deletes a note and then cannot read it", async () => {
    const created = await rpc("tools/call", {
      name: "create_note",
      arguments: { title: "Delete me", body: "Temporary." },
    });
    const id = created.result.structuredContent.id as string;

    const deleted = await rpc("tools/call", { name: "delete_note", arguments: { id } });
    expect(deleted.result.structuredContent).toEqual({ id, deleted: true });

    const got = await rpc("tools/call", { name: "get_note", arguments: { id } });
    expect(got.result.isError).toBe(true);
    expect(got.result.content[0].text).toContain(id);
  });

  it("returns a recoverable error for an unknown note id", async () => {
    const got = await rpc("tools/call", {
      name: "get_note",
      arguments: { id: "does-not-exist" },
    });
    expect(got.result.isError).toBe(true);
    expect(got.result.content[0].text).toMatch(/list_notes/);
  });

  it("returns a clear, recoverable error for invalid input", async () => {
    const cases = [
      { name: "create_note", args: { title: "", body: "x" }, field: "title" },
      { name: "create_note", args: { title: "t", body: "x", priority: "urgent" }, field: "priority" },
      { name: "get_note", args: { id: "" }, field: "id" },
      { name: "list_notes", args: { limit: 0 }, field: "limit" },
    ];
    for (const testCase of cases) {
      const result = await rpc("tools/call", {
        name: testCase.name,
        arguments: testCase.args,
      });
      expect(result.result.isError).toBe(true);
      // The message names the offending field, so the model knows what to fix.
      expect(result.result.content[0].text).toContain(testCase.field);
    }
  });

  it("returns a recoverable error when deleting a note that does not exist", async () => {
    const result = await rpc("tools/call", {
      name: "delete_note",
      arguments: { id: "missing-id" },
    });
    expect(result.result.isError).toBe(true);
    expect(result.result.content[0].text).toContain("missing-id");
    expect(result.result.content[0].text).toMatch(/list_notes/);
  });

  it("returns both a short text summary and structured content for every tool", async () => {
    const created = await rpc("tools/call", {
      name: "create_note",
      arguments: { title: "Both shapes", body: "Body here.", priority: "low" },
    });
    const id = created.result.structuredContent.id as string;

    const calls = [
      await rpc("tools/call", { name: "list_notes", arguments: { limit: 100 } }),
      await rpc("tools/call", { name: "get_note", arguments: { id } }),
      created,
      await rpc("tools/call", { name: "delete_note", arguments: { id } }),
    ];

    for (const response of calls) {
      expect(response.result.content[0].type).toBe("text");
      expect(typeof response.result.content[0].text).toBe("string");
      expect(response.result.content[0].text.length).toBeGreaterThan(0);
      expect(response.result.structuredContent).toBeDefined();
    }

    // The text block is a summary, not a JSON dump of the structured content.
    expect(calls[1].result.content[0].text.startsWith("{")).toBe(false);
    expect(calls[1].result.content[0].text).toContain("Both shapes");
  });

  it("keeps 20 concurrent create_note calls separate", async () => {
    // Each request gets its own McpServer from the factory, and every note is stored
    // under its own KV key. If state were kept in the Worker's memory, concurrent
    // calls could overwrite each other and a read could return another caller's note.
    const titles = Array.from({ length: 20 }, (_, index) => `Concurrent ${index + 1}`);

    const responses = await Promise.all(
      titles.map((title) =>
        rpc("tools/call", { name: "create_note", arguments: { title, body: "x" } }),
      ),
    );

    const ids = responses.map((response) => response.result.structuredContent.id as string);
    expect(new Set(ids).size).toBe(titles.length);

    const reads = await Promise.all(
      ids.map((id) => rpc("tools/call", { name: "get_note", arguments: { id } })),
    );
    const readTitles = reads
      .map((response) => response.result.structuredContent.title as string)
      .sort();
    expect(readTitles).toEqual([...titles].sort());
  });
});