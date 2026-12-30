import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import { renderBrowser, renderPreviewSlot } from "./browser"
import { renderEditor } from "./editor"
import { dropDestination, filterPrompts, mentionItems, reorderVisible } from "./filter"
import { callLibraryRpc, type RpcMethod, type RpcScope } from "./rpc"
import type {
  DropState,
  EditingPrompt,
  ListScroll,
  PreviewIndicator,
  Prompt,
  TargetDraft,
} from "./types"

export default plugin.defineWindow(ctx => {
  const app = ctx.GetService("App")
  const composer = ctx.GetService("Composer")
  const dialog = ctx.GetService("Dialog")
  const tabs = ctx.GetService("Tabs")
  const server = ctx.GetService("Server")
  const layout = ctx.GetService("Layout")
  const toast = ctx.GetService("Toast")
  const popover = ctx.GetService("Popover")
  const search = ctx.CreateEditor("")
  const title = ctx.CreateEditor("")
  const body = ctx.CreateEditor("")
  const changed = ctx.CreateSignal()
  const activeTab = () => tabs.List().find(tab => tab.active)
  const commands = new Map<string, { label: string; handle: Contribution }>()
  const indicators = new Map<string, PreviewIndicator>()
  const rpcScope: RpcScope = { local: true }

  let picking = false
  let loaded = false
  let prompts: Prompt[] = []
  let revision = 0
  let busy = ""
  let target: TargetDraft | undefined
  let editing: EditingPrompt | undefined
  let confirming = false
  let error = ""
  let notice = ""
  let drop: DropState | undefined
  let loading: Promise<void> | undefined
  let hovered: Prompt | undefined
  let listScroll: ListScroll | undefined
  let dragging: string | undefined

  function matches(): Prompt[] {
    return filterPrompts(prompts, search.Text())
  }

  function insertIntoComposer(text: string): void {
    composer.InsertText(text)
    composer.Focus()
    composer.RevealCaret()
  }

  function paletteAvailable(): boolean {
    return composer.Active() && !dialog.AnyOpen() && !popover.IsOpen("picker")
  }

  function canPick(): boolean {
    changed.Version()
    return !busy && !editing && !picking && paletteAvailable()
  }

  async function pickById(id: string, label: string): Promise<void> {
    if (!canPick()) return
    const tab = activeTab()
    if (!tab) return
    const draft = composer.Text()
    picking = true
    changed.Fire()
    try {
      await refresh()
      if (!paletteAvailable() || activeTab()?.id !== tab.id || composer.Text() !== draft) return
      const prompt = prompts.find(p => p.id === id)
      if (error || !prompt || prompt.label !== label) {
        toast.Error(error || "This prompt changed elsewhere. Choose it again.")
        return
      }
      insertIntoComposer(prompt.text)
    } finally {
      picking = false
      changed.Fire()
    }
  }

  function syncCommands(): void {
    const current = new Map(prompts.map(p => [p.id, p.label]))
    for (const [id, command] of commands) {
      if (current.get(id) === command.label) continue
      command.handle.Withdraw()
      commands.delete(id)
    }
    for (const { id, label } of prompts) {
      if (commands.has(id)) continue
      const handle = ctx.AddCommand({
        id: "insert-" + id,
        title: "Prompt Shelf · " + label,
        section: "prompt",
        enabled: canPick,
        run: () => pickById(id, label),
      })
      commands.set(id, { label, handle })
    }
  }

  async function request(method: RpcMethod, input: Record<string, unknown>): Promise<void> {
    const snapshot = await callLibraryRpc(server, ctx.id, method, input, rpcScope)
    if (revision !== snapshot.revision || !loaded) {
      loaded = true
      revision = snapshot.revision
      if (indicators.size) {
        const next = new Map(snapshot.prompts.map(p => [p.id, p]))
        for (const prompt of prompts) {
          const current = next.get(prompt.id)
          if (current?.label !== prompt.label || current.text !== prompt.text) indicators.delete(prompt.id)
        }
      }
      prompts = snapshot.prompts
      syncCommands()
      if (hovered) hovered = matches().find(p => p.id === hovered?.id)
    }
  }

  // Reuse a read already in flight. Keep the last grid mounted while checking
  // for changes so the search field and pointer targets stay in place.
  function refresh(): Promise<void> | undefined {
    if (loading) return loading
    if (busy) return
    const hadError = !!error
    error = ""
    loading = request("load", {})
      .catch(() => {
        loaded = false
        prompts = []
        syncCommands()
        indicators.clear()
        hovered = undefined
        error = "Could not load the prompt library. Check that the Prompt Shelf server plugin is running."
      })
      .finally(() => {
        loading = undefined
        changed.Fire()
      })
    if (hadError) changed.Fire()
    return loading
  }

  async function persist(next: Prompt[], savedTitle?: string): Promise<void> {
    if (busy || loading) return
    busy = "Saving prompts…"
    error = ""
    changed.Fire()
    try {
      await request("save", { revision, prompts: next })
      if (editing) {
        browse(!!savedTitle && !matches().some(p => p.label === savedTitle))
        if (savedTitle) notice = "Saved “" + savedTitle + "”"
      }
    } catch {
      confirming = false
      error = editing
        ? "Save failed. Your edits are here. Copy them before canceling to reload the library."
        : "Could not save that order. Reload to get the latest library."
    } finally {
      busy = ""
      changed.Fire()
    }
  }

  async function insert(prompt: Prompt): Promise<void> {
    if (busy || !target || !popover.IsOpen("picker")) return
    const original = target
    if (original.inserting) return
    original.inserting = true
    await refresh()
    original.inserting = false
    if (original !== target || !popover.IsOpen("picker") || error) return
    const current = prompts.find(p => p.id === prompt.id)
    if (!current || current.label !== prompt.label || current.text !== prompt.text) {
      error = "This prompt changed in another window. Reload and select it again."
      changed.Fire()
      return
    }
    close(current)
  }

  function close(prompt: Prompt | null): void {
    if (!target || !popover.IsOpen("picker")) return
    const { id, draft } = target
    target = undefined
    popover.Close()
    if (!composer.Active() || activeTab()?.id !== id || composer.Text() !== draft) return
    if (prompt) insertIntoComposer(prompt.text)
    else composer.Focus()
  }

  function open(): Promise<void> | undefined {
    if (popover.IsOpen("picker")) {
      close(null)
      return
    }
    if (!composer.Active() || dialog.AnyOpen()) return
    const tab = activeTab()
    if (!tab) return
    hovered = undefined
    dragging = undefined
    target = { id: tab.id, draft: composer.Text() }
    // OpenCode 2.6.4 renders AddComposerPill on both sessions and new drafts.
    const anchorKey = tab.sessionId
      ? "plugin-pill-" + tab.sessionId + "-" + ctx.id + ".shelf"
      : "composer"
    search.SetText("")
    listScroll = undefined
    drop = undefined
    notice = ""
    confirming = false
    popover.Open({ id: "picker", anchorKey, side: "top", gap: tab.sessionId ? 6 : 44 })
    if (editing) title.Focus()
    else {
      search.Focus()
      return refresh()
    }
  }

  function dismissPreview(): void {
    if (!hovered) return
    hovered = undefined
    changed.Fire()
  }

  search.Changed.Connect(() => {
    notice = ""
    listScroll = undefined
    dismissPreview()
  })
  search.KeyPressed.Connect(key => {
    if (key === "Escape") dismissPreview()
  })
  body.FocusChanged.Connect(() => changed.Fire())

  function edit(prompt: Prompt | null): void {
    hovered = undefined
    if (busy || loading) return
    editing = prompt ?? { label: "", text: "" }
    title.SetText(editing.label)
    body.SetText(editing.text)
    error = ""
    confirming = false
    changed.Fire()
    title.Focus()
  }

  function browse(clear = false): void {
    if (clear) search.SetText("")
    editing = undefined
    confirming = false
    error = ""
    changed.Fire()
    if (popover.IsOpen("picker")) search.Focus()
  }

  function unchanged(original: EditingPrompt): boolean {
    return prompts.some(p => p.id === original.id && p.label === original.label && p.text === original.text)
  }

  function save(): Promise<void> | undefined {
    if (!editing) return
    const label = title.Text().trim()
    const text = body.Text()
    if (!label || !text.trim()) error = "Enter a title and prompt text."
    else if (prompts.some(p => p.id !== editing?.id && p.label.toLowerCase() === label.toLowerCase())) {
      error = "Choose a different title. This one is already in use."
    } else if (editing.id && !unchanged(editing)) {
      error = "Save failed. Your edits are here. Copy them before canceling to reload the library."
    } else {
      const item: Prompt = { id: editing.id ?? "", label, text }
      const next = editing.id
        ? prompts.map(p => (p.id === editing?.id ? item : p))
        : [item, ...prompts]
      return persist(next, label)
    }
    changed.Fire()
    if (label && !text.trim()) body.Focus()
    else title.Focus()
  }

  async function move(sourceId: string, slot: number, focus = false): Promise<void> {
    if (busy || loading) return
    const visible = matches()
    const { from, to } = dropDestination(visible, sourceId, slot)
    if (from < 0 || from === to || to < 0 || to >= visible.length) return
    const original = target
    hovered = undefined
    await persist(reorderVisible(prompts, visible, from, to))
    if (focus && !error && original === target && popover.IsOpen("picker")) layout.Focus("prompt-" + sourceId)
  }

  function shift(prompt: Prompt, step: 1 | -1): Promise<void> | undefined {
    const index = matches().indexOf(prompt)
    if (index >= 0) return move(prompt.id, index + (step > 0 ? 2 : -1), true)
  }

  function mark(value: DropState | undefined): void {
    drop = value
    changed.Fire()
  }

  ctx.AddPopover({
    id: "picker",
    title: "Prompt Shelf",
    render() {
      changed.Version()
      const narrow = layout.Narrow()
      const session = !!activeTab()?.sessionId
      const results = matches()
      let content: UiNode[]
      if (busy && editing) content = [ui.text(busy)]
      else if (editing) {
        const currentEdit = editing
        content = renderEditor({
          editing: currentEdit,
          confirming,
          error,
          title,
          body,
          onCancel: () => {
            browse()
            return refresh()
          },
          onSave: save,
          onStartDelete: () => {
            confirming = true
            changed.Fire()
          },
          onKeep: () => {
            confirming = false
            changed.Fire()
          },
          onConfirmDelete() {
            if (!unchanged(currentEdit)) {
              confirming = false
              error = "This prompt changed elsewhere. Cancel to reload before deleting."
              changed.Fire()
              return
            }
            return persist(prompts.filter(p => p.id !== currentEdit.id))
          },
        })
      } else if (error) {
        content = [ui.text(error), ui.button({ text: "Reload", onPress: refresh })]
      } else {
        content = renderBrowser({
          columns: narrow ? 1 : 2,
          session,
          prompts,
          results,
          search,
          loading: !!loading,
          busy: !!busy,
          hovered,
          dragging,
          drop,
          notice,
          listScroll,
          onMark: mark,
          onMove: (sourceId, slot) => move(sourceId, slot),
          onShift: shift,
          onHover: prompt => {
            hovered = prompt
            changed.Fire()
          },
          onFocusPreview: prompt => {
            hovered = prompt
            changed.Fire()
            layout.Focus("preview-" + prompt.id)
          },
          onInsert: insert,
          onSubmitSearch() {
            const first = matches()[0]
            if (first) return insert(first)
          },
          onEdit: edit,
          onDragStart: id => {
            dragging = id
            notice = ""
            hovered = undefined
            changed.Fire()
          },
          onDragEnd: () => {
            dragging = undefined
            mark(undefined)
          },
          onListScroll: next => {
            listScroll = next
            changed.Fire()
          },
        })
      }
      const reserve = !editing && !error && prompts.length > 0
      const show = reserve && !busy && hovered && results.includes(hovered)
      // Keep both regions stationary. Clip outgoing text to the upper region
      // and paint the opaque controls above it, even during host transitions.
      return ui.frame(
        {
          w: narrow ? 320 : 594,
          layout: false,
          enter: "none",
          exit: "none",
          ...(show ? { radius: 10, shadow: "floating" } : {}),
          keys: show ? ["Escape"] : [],
          onKey({ keyName }) {
            if (keyName === "Escape") dismissPreview()
          },
          onHover({ entered }) {
            if (!entered) dismissPreview()
          },
        },
        [
          renderPreviewSlot({
            prompt: show ? hovered : undefined,
            height: reserve ? (session ? 124 : 104) : 0,
            narrow,
            indicators,
            isCurrentHover: id => hovered?.id === id,
            onIndicatorChange: () => changed.Fire(),
            onDismissEmpty: () => close(null),
          }),
          ui.frame(
            {
              key: "controls",
              pad: 10,
              gap: 6,
              raise: true,
              layout: false,
              enter: "none",
              exit: "none",
              fill: "bg-base",
              border: "border-weak",
              ...(show
                ? { corners: [0, 0, 10, 10], borderSides: [0, 1, 1, 1], pt: 11 }
                : { radius: 10, shadow: "floating" }),
            },
            content,
          ),
        ],
      )
    },
  })

  ctx.AddCommand({
    id: "open",
    title: "Open Prompt Shelf",
    section: "prompt",
    bind: "f8",
    editable: true,
    enabled: () => composer.Active() && !dialog.AnyOpen(),
    run: open,
  })

  ctx.AddComposerPill({
    id: "shelf",
    show: () => ({ label: "Prompt Shelf", icon: "bullet-list" }),
    run: open,
  })

  ctx.AddMenuItem({
    id: "composer-add",
    menu: "composer.add",
    title: "Prompt Shelf",
    icon: "bullet-list",
    enabled: () => composer.Active() && !dialog.AnyOpen(),
    run: open,
  })

  const queryMentions = (text: string): MentionItem[] => mentionItems(prompts, text)
  for (const [id, prefix] of [["prompts", "prompt:"], ["prompts-short", "ps:"]] as const) {
    ctx.AddMentionProvider({
      id,
      label: "Prompt Shelf",
      icon: "bullet-list",
      prefix,
      query: queryMentions,
    })
  }

  function refreshOnWake(active: boolean): void {
    if (active && !editing) refresh()
  }
  app.VisibilityChanged.Connect(refreshOnWake)
  ctx.FocusChanged.Connect(refreshOnWake)
  server.Connected.Connect(refreshOnWake)

  // Populate mentions and the command palette before the shelf is opened.
  refresh()
})
