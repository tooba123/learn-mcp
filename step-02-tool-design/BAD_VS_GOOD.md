# Bad tool vs. good tool: why `create_note` gets called correctly

This is a teaching comparison. The bad tool lives in `src/bad-tool.ts` and is **not**
registered on the server — it is the "before" you are comparing against the real
`create_note` in `src/index.ts`.

## The two versions

**Bad (`src/bad-tool.ts`)**

```ts
server.registerTool(
  "add",
  { inputSchema: z.object({ value: z.any() }) },
  async ({ value }) => ({ content: [{ type: "text", text: JSON.stringify(value) }] }),
);
```

**Good (`src/index.ts`)**

```ts
server.registerTool(
  "create_note",
  {
    title: "Create note",
    description:
      "Create a new note for a sales call or customer and store it. Use it when the user " +
      "wants to record or save information. Returns the created note, including its id, " +
      "which you need for get_note or delete_note.",
    inputSchema: z.object({
      title: z.string().min(1).max(200).describe("Short summary, e.g. \"Ali at Karachi Foods…\"."),
      body: z.string().min(1).max(10000).describe("Full text of the note."),
      priority: z.enum(["low", "normal", "high"]).default("normal").describe("Importance."),
    }),
    outputSchema: noteSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  async ({ title, body, priority }) => { /* …stores and returns the note… */ },
);
```

## Why the good version wins

| | Bad `add` | Good `create_note` |
| --- | --- | --- |
| **Name** | "add" — vague, matches many unrelated requests | "create_note" — says what it makes, uses the user's words |
| **Description** | none — the model has no contract to read | says what it does, when to use it, and what it returns |
| **Input schema** | `value: any` — anything passes, nothing is required | required `title`/`body`, length caps, `priority` enum with a default |
| **Bad calls** | accepted, then fail later or store garbage | rejected early with a clear, field-named message |
| **Output** | raw JSON, no schema | `outputSchema` + `structuredContent` + short text summary |
| **Safety hints** | none — host assumes the worst | annotations let the host set permissions |
| **Errors** | opaque | recoverable, with a next step |

**In short:** the model chooses a tool from its **name, description and schema** — it never
reads your code. A vague name and no description give it nothing to match on, and a loose
schema lets bad calls through. The good version names the action, describes when to use it,
and constrains the input so invalid calls fail early and clearly. That is why it is picked
correctly more often.

> This file is a comparison, not a step deliverable to ship. Keep it in the step folder for
> your write-up; it is not imported by the server.