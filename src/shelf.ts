import { createRenderEffect } from "solid-js"
import { browserControls, button } from "./browse"
import styles from "./shelf.css?inline"

import type { Template } from "./library.js"
export type { Template }
export type Actions = {
  saving?: Promise<void>
  route(): string
  pending?: { original?: Template; label: string; text: string }
  refresh(): Promise<void>
  prompts(): readonly Template[]
  remove(id: string): Promise<void>
  save(prompt: Template): Promise<void>
  reorder(ids: string[]): Promise<void> | undefined
  pick(text: string): void
}

export function panel(actions: Actions, close: () => void) {
  const shelf = document.createElement("section")
  shelf.dataset.promptShelf = ""
  const style = document.createElement("style")
  style.textContent = styles
  const header = document.createElement("header")
  const title = document.createElement("strong")
  let hint = document.createElement("small")
  hint.setAttribute("role", "status")

  function browse() {
    actions.pending = undefined
    const controls = browserControls(actions, edit, close)
    shelf.onmouseleave = controls.dismiss
    shelf.onkeydown = event => {
      if (event.key === "Escape" && !controls.preview.hidden) {
        event.preventDefault()
        event.stopPropagation()
        controls.dismiss()
      }
    }
    hint = controls.hint
    shelf.replaceChildren(style, controls.preview, controls.header, controls.rail, hint)
  }

  function unchanged(original: Template) {
    return actions.prompts().some(p => p.id === original.id && p.label === original.label && p.text === original.text)
  }
  function edit(original?: Template) {
    // OpenCode unmounts the panel on outside clicks. Hold unsaved text until Save or Cancel.
    const pending = actions.pending ??= { original, label: original?.label ?? "", text: original?.text ?? "" }
    title.textContent = original ? "Edit prompt" : "New prompt"
    const name = document.createElement("input")
    name.placeholder = "Title"
    name.setAttribute("aria-label", "Prompt title")
    name.value = pending.label
    name.oninput = () => { pending.label = name.value }
    const body = document.createElement("textarea")
    body.placeholder = "Write your reusable prompt…"
    body.setAttribute("aria-label", "Prompt text")
    body.value = pending.text
    body.oninput = () => { pending.text = body.value }
    async function persist(write: () => Promise<void>) {
      if (actions.saving || actions.pending !== pending) return false
      shelf.inert = true
      try {
        actions.saving = write()
        await actions.saving
        if (actions.pending !== pending) return false
        browse()
        return true
      } catch {
        hint.textContent = "Could not save. Your edits are still here. Check for library changes or a leftover library.json.tmp."
        return false
      } finally {
        shelf.inert = false
        actions.saving = undefined
      }
    }
    const footer = document.createElement("footer")
    if (original) {
      const remove = button("Delete", () => {
        const confirm = button("Confirm delete", async () => {
          if (!unchanged(original)) {
            hint.textContent = "Prompt changed elsewhere. Reopen it before deleting."
            return
          }
          await persist(() => actions.remove(original.id))
        })
        confirm.dataset.danger = ""
        const keep = button("Keep prompt", () => edit(original))
        hint.textContent = "Delete “" + original.label + "” and discard any edits?"
        footer.replaceChildren(hint, keep, confirm)
        keep.focus()
      })
      remove.dataset.danger = ""
      footer.append(remove)
    }
    const save = button("Save prompt", async () => {
      const label = name.value.trim()
      if (!label || !body.value.trim()) {
        hint.textContent = "Enter a title and prompt text."
        if (!label) name.focus()
        else body.focus()
        return
      }
      const prompts = actions.prompts()
      if (prompts.some(p => p.id !== original?.id && p.label.toLowerCase() === label.toLowerCase())) {
        hint.textContent = "Choose a different title. This one is already in use."
        name.focus()
        return
      }
      if (original && !unchanged(original)) {
        hint.textContent = "This prompt changed elsewhere. Copy your edits and reopen it."
        return
      }
      const prompt = { id: original?.id ?? crypto.randomUUID(), label, text: body.value }
      if (!await persist(() => actions.save(prompt))) return
      hint.textContent = "Saved “" + label + "”"
    })
    save.dataset.primary = ""
    footer.append(hint, save)
    hint.textContent = original ? "" : "Save to reuse across projects."
    header.replaceChildren(title, button("Cancel", browse))
    shelf.replaceChildren(style, header, name, body, footer)
    name.focus()
  }

  shelf.textContent = "Loading prompts…"
  void Promise.resolve(actions.saving).catch(() => {}).then(actions.refresh).then(() => {
    if (actions.pending) edit(actions.pending.original)
    else {
      browse()
      if (shelf.isConnected) shelf.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
    }
  }, () => {
    shelf.textContent = "Could not read the prompt library. Check the file and reopen the shelf."
  })
  return shelf
}

// CSS anchors follow the editor without adding children to OpenCode's form.
export function draftShelf(actions: Actions, visible: () => boolean) {
  const root = document.createElement("div")
  const style = document.createElement("style")
  style.textContent = `
    [data-component="composer"]:has([data-component="composer-editor"][contenteditable="true"][dir="auto"]) {
      anchor-name: --prompt-shelf-editor;
    }
    [data-prompt-shelf-trigger] {
      position: fixed;
      anchor-name: --prompt-shelf-button;
      position-anchor: --prompt-shelf-editor;
      left: anchor(left, -1000px);
      bottom: calc(anchor(top, 100%) + 10px);
      position-visibility: anchors-visible;
      pointer-events: auto;
      z-index: 10;
      cursor: pointer;
    }
    [data-prompt-shelf-menu] {
      position: fixed;
      inset: auto;
      position-anchor: --prompt-shelf-button;
      left: anchor(left);
      bottom: calc(anchor(top) + 8px);
      position-try-fallbacks: flip-block, flip-inline;
      margin: 0;
      padding: 0;
      border: none;
      border-radius: 12px;
      background: var(--v2-background-bg-layer-01, Canvas);
      color: var(--v2-text-text-base, CanvasText);
      box-shadow: var(--v2-elevation-raised, 0 2px 14px #0002);
      pointer-events: auto;
    }
  `
  const trigger = document.createElement("button")
  trigger.type = "button"
  trigger.dataset.composerPill = ""
  trigger.dataset.promptShelfTrigger = ""
  trigger.setAttribute("aria-label", "Prompt Shelf")
  const icon = document.createElement("span")
  icon.dataset.composerPillIcon = ""
  icon.setAttribute("aria-hidden", "true")
  icon.textContent = "☷"
  trigger.append(icon, "Prompt Shelf")

  const menu = document.createElement("div")
  menu.dataset.promptShelfMenu = ""
  menu.popover = "auto"
  menu.setAttribute("aria-label", "Prompt Shelf")
  trigger.popoverTargetElement = menu
  menu.onbeforetoggle = event => {
    if (event.newState !== "open") {
      // Detach cards so a pending library read cannot insert after dismissal.
      menu.replaceChildren()
      return
    }
    // Reserve space for the preview before hovering so the menu stays above the trigger.
    const top = trigger.getBoundingClientRect().top
    menu.style.setProperty("--shelf-rail-limit", Math.max(80, top - 190) + "px")
    menu.replaceChildren(panel(actions, () => menu.hidePopover()))
  }
  root.append(style, trigger, menu)
  createRenderEffect(() => {
    root.hidden = !visible()
    style.media = root.hidden ? "not all" : "all"
    if (root.hidden && menu.matches(":popover-open")) menu.hidePopover()
  })
  return root
}
