import { Command, ComposerPill, Plugin, Slot, Store, createKeyed } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { insertDraft } from "./draft"
import { draftShelf, panel, type Actions } from "./shelf"

const files = import.meta.glob<string>("../prompts/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
})
const examples = Object.entries(files).map(([path, body]) => {
  const id = path.slice("../prompts/".length, -3)
  const label = id.charAt(0).toUpperCase() + id.slice(1).replaceAll("-", " ")
  return { id, label, text: body.replace(/\r\n/g, "\n").trimEnd() }
})

const Prompt = Schema.Struct({
  id: Schema.String, label: Schema.String, text: Schema.String,
})
const Library = Schema.Struct({ prompts: Schema.Array(Prompt) })

export default Plugin.define({
  stores: { library: Store.global(Library, { prompts: examples }) },
  setup(ctx) {
    const library = ctx.stores.library
    const actions: Actions = {
      prompts: () => library.value.prompts,
      remove(id) {
        library.update(draft => {
          draft.prompts = draft.prompts.filter(p => p.id !== id)
        })
      },
      save(prompt) {
        library.update(draft => {
          const index = draft.prompts.findIndex(item => item.id === prompt.id)
          if (index < 0) draft.prompts.unshift(prompt)
          else Object.assign(draft.prompts[index], prompt)
        })
      },
      reorder(ids) {
        library.update(draft => {
          // Only replace visible slots so a filtered drag leaves hidden prompts in place.
          const byId = new Map(draft.prompts.map(prompt => [prompt.id, prompt]))
          const visible = new Set(ids)
          if (visible.size !== ids.length || ids.some(id => !byId.has(id))) return
          let next = 0
          draft.prompts = draft.prompts.map(prompt =>
            visible.has(prompt.id) ? byId.get(ids[next++])! : prompt)
        })
      },
      pick(text) {
        if (ctx.router.routing()) return
        const composer = ctx.screen.current()?.composer
        if (composer) {
          composer.insert(text)
          composer.focus()
        } else if (!insertDraft(text)) {
          ctx.toast.show({ title: "Open a writable chat draft to insert a prompt." })
        }
      },
    }

    ctx.add(Slot, {
      at: "window.bottom",
      render: () => draftShelf(actions, () => !ctx.screen.current()),
    })
    ctx.add(ComposerPill, {
      id: "shelf",
      show: () => ({ label: "Prompt Shelf", icon: "bullet-list" as const }),
      menu: input => panel(actions, () => input.close()),
    })
    createKeyed(() => [...actions.prompts()], prompts => {
      for (const prompt of prompts) {
        ctx.add(Command, {
          id: "insert-" + prompt.id,
          get title() { return "Prompt Shelf · " + prompt.label },
          section: "prompt",
          run: () => actions.pick(prompt.text),
        })
      }
    })
  },
})
