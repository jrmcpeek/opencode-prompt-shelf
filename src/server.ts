import type { Plugin } from "@opencode/plugin"
import { randomUUID } from "node:crypto"
import { readLibrary, saveLibrary, type Snapshot } from "./library.js"

const snapshot = {
  type: "object",
  required: ["revision", "prompts"],
  additionalProperties: false,
  properties: {
    revision: { type: "integer", minimum: 0 },
    prompts: {
      type: "array",
      items: {
        type: "object",
        required: ["id", "label", "text"],
        additionalProperties: false,
        properties: { id: { type: "string" }, label: { type: "string" }, text: { type: "string" } },
      },
    },
  },
} as const

const rpc = {
  id: "opencode-prompt-shelf",
  methods: {
    load: { input: { type: "object", additionalProperties: false }, output: snapshot },
    save: { input: snapshot, output: snapshot },
  },
  events: {},
} as const

function load() {
  const { revision, prompts } = readLibrary()
  return { revision, prompts }
}

export default {
  id: rpc.id,
  async setup(ctx) {
    await ctx.rpc.register(rpc, {
      load: async () => load(),
      save: async input => {
        const { revision, prompts } = input as Snapshot
        const saved = saveLibrary({
          revision,
          prompts: prompts.map(({ id, label, text }) => ({ id: id || randomUUID(), label: label.trim(), text })),
        })
        return { revision: saved.revision, prompts: saved.prompts }
      },
    })
  },
} satisfies Plugin.Plugin
