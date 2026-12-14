import { Command, ComposerPill, Ipc, Plugin, Slot, Store, createKeyed } from "@opencode/plugin/gui"
import { Schema } from "effect"
import { createSignal } from "solid-js"
import { draftEditor, insertDraft } from "./draft"
import { loadDesktop, saveLibrary, type Snapshot, type Template } from "./library.js"
import { draftShelf, panel, type Actions } from "./shelf"

const Prompt = Schema.Struct({ id: Schema.String, label: Schema.String, text: Schema.String })
const Prompts = Schema.Array(Prompt)
const Library = Schema.Struct({ prompts: Prompts })
const State = Schema.Struct({ revision: Schema.Number, prompts: Prompts })

function bridge(id: string) {
  return Ipc.define({
    id: id + ".library",
    methods: {
      load: { input: Prompts, output: State },
      save: { input: State, output: State },
    },
  })
}

export default Plugin.define({
  // Keep the v0.1.0 store as a read-only migration source.
  stores: { library: Store.global(Library, { prompts: [] }) },
  main(ctx) {
    ctx.provide(bridge(ctx.id), { load: loadDesktop, save: saveLibrary })
  },
  setup(ctx) {
    const client = ctx.main(bridge(ctx.id))
    const [snapshot, setSnapshot] = createSignal<Snapshot>({ revision: 0, prompts: [] })
    let legacy = ctx.stores.library.value.prompts.map(p => ({ ...p }))
    let writing = false
    async function refresh() {
      const state = await client.load(legacy)
      legacy = []
      if (state.revision > snapshot().revision || !snapshot().revision) setSnapshot(state)
    }
    async function update(prompts: readonly Template[]) {
      if (writing) throw new Error("Save in progress")
      writing = true
      try {
        setSnapshot(await client.save({ revision: snapshot().revision, prompts }))
      } catch (error) {
        await refresh()
        throw error
      } finally {
        writing = false
      }
    }
    const actions: Actions = {
      refresh,
      route: () => ctx.router.path(),
      prompts: () => snapshot().prompts,
      remove(id) {
        return update(actions.prompts().filter(p => p.id !== id))
      },
      save(prompt) {
        const prompts = [...actions.prompts()]
        const index = prompts.findIndex(item => item.id === prompt.id)
        if (index < 0) prompts.unshift(prompt)
        else prompts[index] = prompt
        return update(prompts)
      },
      reorder(ids) {
        const prompts = actions.prompts()
        const byId = new Map(prompts.map(prompt => [prompt.id, prompt]))
        const visible = new Set(ids)
        if (visible.size !== ids.length || ids.some(id => !byId.has(id))) return
        // Filtered drag only replaces visible slots.
        let next = 0
        return update(prompts.map(p => visible.has(p.id) ? byId.get(ids[next++])! : p))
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

    ctx.add(Command, {
      id: "open",
      title: "Open Prompt Shelf",
      section: "prompt",
      bind: "f6",
      run() {
        if (ctx.router.routing()) return
        // The SDK provides no handle to open a mounted composer pill.
        const session = ctx.screen.current()
        if (!session && !draftEditor()) {
          ctx.toast.show({ title: "Open a writable chat draft to use Prompt Shelf." })
          return
        }
        const selector = session
          ? '[data-slot="session-plugin-pill"][aria-label="Prompt Shelf"]'
          : "[data-prompt-shelf-trigger]"
        const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>(selector))
          .filter(button => button.checkVisibility() && !button.closest('[inert], [aria-hidden="true"]'))
        if (buttons.length !== 1) {
          ctx.toast.show({ title: "Open a chat to use Prompt Shelf." })
          return
        }
        buttons[0].click()
      },
    })
    ctx.add(Slot, {
      at: "window.bottom",
      render: () => draftShelf(actions, () => !ctx.screen.current()),
    })
    ctx.add(ComposerPill, {
      id: "shelf",
      show: () => ({ label: "Prompt Shelf", title: "Prompt Shelf", icon: "bullet-list" as const }),
      menu: input => panel(actions, () => input.close()),
    })
    void refresh().catch(() => ctx.toast.show({ title: "Could not load Prompt Shelf." }))
    createKeyed(() => snapshot().prompts, prompts => {
      for (const prompt of prompts) {
        ctx.add(Command, {
          id: "insert-" + prompt.id,
          title: "Prompt Shelf · " + prompt.label,
          section: "prompt",
          async run() {
            const route = ctx.router.path()
            try {
              await refresh()
              const current = actions.prompts().find(p => p.id === prompt.id)
              if (current && ctx.router.path() === route) actions.pick(current.text)
            } catch {
              ctx.toast.show({ title: "Could not load Prompt Shelf." })
            }
          },
        })
      }
    })
  },
})
