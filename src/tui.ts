import { BoxRenderable, ScrollBoxRenderable, TextAttributes, TextRenderable } from "@opentui/core"
import type { Plugin } from "@opencode/plugin/tui"
import { randomUUID } from "node:crypto"
import { readLibrary, saveLibrary, type Snapshot, type Template } from "./library.js"

type Context = Plugin.Context
type Editor = {
  traits?: { owner?: string; role?: string; status?: string }
  isDestroyed?: boolean
  hasSelection?(): boolean
  plainText: string
  insertText(text: string): void
}

function chat(ctx: Context): Editor | undefined {
  const field = ctx.renderer.currentFocusedRenderable as Editor | null
  if (field?.traits?.owner === "opencode" && field.traits.role === "prompt" &&
      !field.traits.status && !field.isDestroyed && typeof field.insertText === "function") return field
}

type Recovery = { pending?: Pick<Template, "label" | "text"> }

async function manage(ctx: Context, state: Snapshot, draft: string, recovery: Recovery, original?: Template) {
  const dialog = ctx.ui.dialog
  const prompts = [...state.prompts]
  const index = prompts.findIndex(item => item.id === original?.id)
  let edited: Recovery["pending"]
  if (original) {
    const action = await dialog.select({
      title: original.label,
      options: [
        { title: "Edit title and text", value: "edit" },
        { title: "Replace text with chat draft", value: "replace", disabled: !draft.trim() },
        { title: "Move to top", value: "first", disabled: index === 0 },
        { title: "Delete prompt", value: "delete" },
      ],
    })
    if (!action) return
    if (action === "delete") {
      if (!await dialog.confirm({ title: "Delete prompt", message: "Delete “" + original.label + "”?" })) return
      prompts.splice(index, 1)
    } else if (action === "first") {
      prompts.splice(index, 1)
      prompts.unshift(original)
    } else if (action === "replace") {
      if (!await dialog.confirm({ title: "Replace prompt", message: "Save the current draft over “" + original.label + "”?" })) return
      prompts[index] = { ...original, text: draft }
    } else {
      if (recovery.pending && !await dialog.confirm({
        title: "Discard unsaved prompt?",
        message: "Another prompt could not be saved. Discard its unsaved edits before editing this prompt?",
      })) return
      recovery.pending = undefined
      edited = await edit(ctx, original.label, original.text)
      if (!edited) return
      prompts[index] = { ...original, ...edited }
    }
  } else {
    edited = await edit(ctx, recovery.pending?.label ?? "", recovery.pending?.text ?? draft)
    if (!edited) return
    prompts.unshift({ id: randomUUID(), ...edited })
  }
  if (edited) recovery.pending = edited
  saveLibrary({ revision: state.revision, prompts })
  if (edited) recovery.pending = undefined
  ctx.ui.toast.show({ message: "Prompt Shelf updated", variant: "success" })
}

async function edit(ctx: Context, title: string, body: string) {
  const label = (await ctx.ui.dialog.prompt({ title: "Prompt title", value: title }))?.trim()
  if (!label) return
  const text = await ctx.ui.dialog.prompt({ title: "Prompt text", value: body })
  if (!text?.trim()) return
  return { label, text }
}

function preview(ctx: Context, prompt: Template) {
  const { dialog } = ctx.ui
  const renderer = ctx.renderer
  const color = ctx.theme.surface("dialog").text
  return new Promise<"insert" | "back" | undefined>(resolve => {
    dialog.show(() => {
      const box = new BoxRenderable(renderer, { paddingX: 2, paddingBottom: 1, gap: 1 })
      box.add(new TextRenderable(renderer, {
        content: prompt.label, attributes: TextAttributes.BOLD, fg: color.base, height: 1,
      }))
      const scroll = new ScrollBoxRenderable(renderer, {
        height: Math.max(2, Math.min(24, renderer.height - 9)),
        scrollX: false,
        onKeyDown(key) {
          if (key.name !== "return" && key.name !== "f2") return
          key.preventDefault()
          key.stopPropagation()
          if (key.name === "f2") resolve("back")
          else {
            resolve("insert")
            dialog.clear()
          }
        },
      })
      scroll.add(new TextRenderable(renderer, {
        content: prompt.text, fg: color.base, wrapMode: "word", flexShrink: 0,
      }))
      box.add(scroll)
      box.add(new TextRenderable(renderer, {
        content: "↑↓ scroll   F2 back   Enter insert   Esc close", fg: color.muted,
      }))
      scroll.focus()
      return box
    }, () => resolve(undefined))
    dialog.set({ size: "large", centered: true })
  })
}

async function open(ctx: Context, recovery: Recovery, query?: string) {
  const editor = chat(ctx)
  if (!editor) {
    ctx.ui.toast.show({ message: "Focus the chat prompt to open Prompt Shelf." })
    return
  }
  const initial = editor.plainText
  const state = readLibrary()
  const filter = query?.trim()
  let listed = state.prompts
  if (filter) {
    const needle = filter.toLowerCase()
    const exact = state.prompts.find(p => p.label.toLowerCase() === needle)
    const matched = state.prompts.filter(
      p => p.label.toLowerCase().includes(needle) || p.text.toLowerCase().includes(needle),
    )
    const direct = exact ?? (matched.length === 1 ? matched[0] : undefined)
    if (direct) {
      if (editor.hasSelection?.()) {
        ctx.ui.toast.show({ message: "Place the cursor where you want to insert the prompt." })
        return
      }
      editor.insertText(direct.text)
      return
    }
    if (!matched.length) {
      ctx.ui.toast.show({ message: "No saved prompt matched “" + filter + "”." })
      return
    }
    listed = matched
  }
  const options = listed.map(p => ({ title: p.label, value: p.id }))
  let choice: string | undefined
  let current: string | undefined
  while (true) {
    let viewing: ReturnType<typeof preview> | undefined
    choice = await ctx.ui.dialog.select<string>({
      title: "Prompt Shelf",
      placeholder: "Search prompts",
      options: [
        ...options.map(item => ({ ...item, value: "insert:" + item.value })),
        ...(recovery.pending ? [
          { title: "Recover unsaved prompt as new", value: "new" },
          { title: "Discard unsaved prompt", value: "discard" },
        ] : [{ title: "+ New prompt", value: "new" }]),
        ...(options.length ? [{ title: "Manage prompts", value: "manage" }] : []),
      ],
      current,
      actions: options.length ? [{
        bind: "f2",
        title: "Preview",
        onTrigger(value) {
          const prompt = state.prompts.find(p => "insert:" + p.id === value)
          if (!prompt) return
          current = value
          // Showing a preview replaces the picker and settles select(undefined).
          viewing = preview(ctx, prompt)
        },
      }] : [],
    })
    if (!viewing) break
    const result = await viewing
    if (result === "back") continue
    if (result === "insert") choice = current
    break
  }
  if (!choice) return
  if (choice === "discard") {
    if (await ctx.ui.dialog.confirm({ title: "Discard unsaved prompt?", message: "Discard the unsaved title and text?" })) {
      recovery.pending = undefined
    }
    return
  }
  if (choice === "new") return manage(ctx, state, initial, recovery)
  if (choice === "manage") {
    const id = await ctx.ui.dialog.select({ title: "Manage prompts", options })
    const selected = state.prompts.find(p => p.id === id)
    if (selected) await manage(ctx, state, initial, recovery, selected)
    return
  }
  const selected = state.prompts.find(p => "insert:" + p.id === choice)
  if (!selected) return
  // Dialog focus returns to the original editor on 2.5.1. Never write into
  // another session, shell mode, or a draft changed while picking.
  if (chat(ctx) !== editor || editor.plainText !== initial || readLibrary().revision !== state.revision) {
    ctx.ui.toast.show({ message: "The draft or library changed. Reopen Prompt Shelf." })
    return
  }
  if (editor.hasSelection?.()) {
    ctx.ui.toast.show({ message: "Place the cursor where you want to insert the prompt." })
    return
  }
  editor.insertText(selected.text)
}

export default {
  id: "opencode-prompt-shelf",
  setup(ctx) {
    const recovery: Recovery = {}
    ctx.keymap.layer(() => ({
      commands: [{
        id: "prompt-shelf.open",
        title: "Prompt Shelf",
        group: "Prompt",
        palette: true,
        bind: "f8",
        slash: { name: "prompt", arguments: true },
        async run(input) {
          try {
            await open(ctx, recovery, input)
          } catch (error) {
            let message = "Could not access Prompt Shelf. Check the library."
            if (error instanceof Error) {
              if (error.message === "Duplicate prompt title") message = "Choose a different prompt title."
              if (error.message.startsWith("Prompt Shelf changed")) message = error.message
              if ("code" in error && error.code === "EEXIST") message = "Library busy. If this persists, check library.json.tmp."
            }
            if (recovery.pending) message += " Press F8 to recover your text as a new prompt."
            ctx.ui.toast.show({ message, variant: "error" })
          }
        },
      }],
    }))
  },
} satisfies Plugin.Definition
