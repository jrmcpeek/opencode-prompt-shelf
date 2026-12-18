const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

module.exports = plugin.defineWindow(ctx => {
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
  const commands = new Map()
  let picking = false
  let prompts = []
  let revision = 0
  let gridVersion = 0
  let busy = ""
  let target
  let editing
  let confirming = false
  let error = ""
  let notice = ""
  let drop
  let loading
  let hovered
  const indicators = new Map()
  let listScroll
  let dragging

  function paletteAvailable() {
    return composer.Active() && !dialog.AnyOpen() && !popover.IsOpen("picker")
  }

  function canPick() {
    changed.Version()
    return !busy && !editing && !picking && paletteAvailable()
  }

  async function pickById(id, label) {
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
      composer.InsertText(prompt.text)
      composer.Focus()
    } finally {
      picking = false
      changed.Fire()
    }
  }

  function syncCommands() {
    const current = new Map(prompts.map(p => [p.id, p.label]))
    for (const [id, command] of commands) {
      if (current.get(id) === command.label) continue
      command.handle.Withdraw()
      commands.delete(id)
    }
    for (const { id, label } of prompts) {
      if (commands.has(id)) continue
      const handle = ctx.AddCommand({
        id: "insert-" + id, title: "Prompt Shelf · " + label, section: "prompt",
        enabled: canPick, run: () => pickById(id, label),
      })
      commands.set(id, { label, handle })
    }
  }

  const RETRY_DELAYS = [100, 250, 500, 1000, 1500]

  function wait(ms) {
    return typeof setTimeout === "function"
      ? new Promise(resolve => setTimeout(() => resolve(undefined), ms))
      : Promise.resolve()
  }

  function transientFailure(method, response) {
    if (!response) return method === "load"
    const { status } = response
    if (status === 401 || status === 403 || status === 502 || status === 503) return true
    if (status === 400 && response.json?.type === "rpc.unavailable") return true
    if (method !== "load") return false
    return status === 0 || status === 408 || status === 425 || status === 429 ||
      (typeof status === "number" && status >= 500)
  }

  // Target this machine even while the active tab is connected over SSH.
  // Retry transient wake/reconnect failures because RpcAsync has no host backoff.
  async function request(method, input) {
    let response
    for (let attempt = 0; ; attempt++) {
      try {
        response = await server.RpcAsync(ctx.id, method, input, { server: "local" })
      } catch (err) {
        if (method !== "load" || attempt >= RETRY_DELAYS.length) throw err
        await wait(RETRY_DELAYS[attempt])
        continue
      }
      if (response?.ok || attempt >= RETRY_DELAYS.length || !transientFailure(method, response)) break
      await wait(RETRY_DELAYS[attempt])
    }
    const snapshot = response?.json?.output
    if (!response?.ok || !Number.isSafeInteger(snapshot?.revision) || !Array.isArray(snapshot.prompts)) {
      throw new Error("Prompt Shelf RPC failed")
    }
    if (revision !== snapshot.revision || !prompts.length) {
      revision = snapshot.revision
      // A retry can replace the objects captured by card handlers at the same revision.
      gridVersion++
      if (indicators.size) {
        const next = new Map(snapshot.prompts.map(p => [p.id, p]))
        for (const prompt of prompts) {
          const current = next.get(prompt.id)
          if (current?.label !== prompt.label || current.text !== prompt.text) indicators.delete(prompt.id)
        }
      }
      prompts = snapshot.prompts
      syncCommands()
      if (hovered) hovered = matches().find(p => p.id === hovered.id)
    }
  }

  // Reuse a read already in flight. Keep the last grid mounted while checking
  // for changes so the search field and pointer targets stay in place.
  function refresh() {
    if (loading) return loading
    if (busy) return
    const hadError = !!error
    error = ""
    loading = request("load", {}).catch(() => {
      prompts = []
      indicators.clear()
      hovered = undefined
      error = "Could not load the local library. Check that the Prompt Shelf server plugin is running."
    }).finally(() => {
      loading = undefined
      changed.Fire()
    })
    if (hadError) changed.Fire()
    return loading
  }

  async function persist(next, savedTitle) {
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

  async function insert(prompt) {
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

  function close(prompt) {
    if (!target || !popover.IsOpen("picker")) return
    const { id, draft } = target
    target = undefined
    popover.Close()
    if (!composer.Active() || activeTab()?.id !== id || composer.Text() !== draft) return
    if (prompt) composer.InsertText(prompt.text)
    composer.Focus()
  }

  function open() {
    if (popover.IsOpen("picker")) return close(null)
    if (!composer.Active() || dialog.AnyOpen()) return
    const tab = activeTab()
    if (!tab) return
    hovered = undefined
    dragging = undefined
    target = { id: tab.id, draft: composer.Text() }
    // OpenCode 2.6 generates the session pill key and has no public pill handle.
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

  function matches() {
    const query = search.Text().trim().toLowerCase()
    if (!query) return prompts.slice()
    return prompts.filter(p => p.label.toLowerCase().includes(query) || p.text.toLowerCase().includes(query))
  }

  function dismissPreview() {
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

  function edit(prompt) {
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

  function browse(clear = false) {
    if (clear) search.SetText("")
    editing = undefined
    confirming = false
    error = ""
    changed.Fire()
    if (popover.IsOpen("picker")) search.Focus()
  }

  function unchanged(original) {
    return prompts.some(p => p.id === original.id && p.label === original.label && p.text === original.text)
  }

  function save() {
    const label = title.Text().trim()
    const text = body.Text()
    if (!label || !text.trim()) error = "Enter a title and prompt text."
    else if (prompts.some(p => p.id !== editing.id && p.label.toLowerCase() === label.toLowerCase())) {
      error = "Choose a different title. This one is already in use."
    } else if (editing.id && !unchanged(editing)) {
      error = "Save failed. Your edits are here. Copy them before canceling to reload the library."
    } else {
      const item = { id: editing.id ?? "", label, text }
      return persist(editing.id ? prompts.map(p => p.id === editing.id ? item : p) : [item, ...prompts], label)
    }
    changed.Fire()
    if (label && !text.trim()) body.Focus()
    else title.Focus()
  }

  function editor() {
    const hintText = confirming
      ? "Delete “" + editing.label + "”?"
      : error || (!editing.id ? "Save to reuse across projects." : "")
    const hintNode = ui.text(hintText, {
      grow: 1, shrink: true, minW: 0, size: 12,
      color: error ? "text-strong" : "text-weak",
      truncate: !error, wrap: !!error,
    })
    const footer = confirming
      ? [
          hintNode,
          ui.button({ key: "keep", text: "Keep prompt", onPress: () => { confirming = false; changed.Fire() } }),
          ui.button({ key: "confirm", text: "Confirm delete", variant: "danger", onPress() {
            if (!unchanged(editing)) {
              confirming = false
              error = "This prompt changed elsewhere. Cancel to reload before deleting."
              changed.Fire()
              return
            }
            return persist(prompts.filter(p => p.id !== editing.id))
          } }),
        ]
      : [
          ...(editing.id ? [ui.button({
            key: "delete", text: "Delete", variant: "danger",
            onPress: () => { confirming = true; changed.Fire() },
          })] : []),
          hintNode,
          ui.button({ key: "save", text: "Save prompt", variant: "primary", onPress: save }),
        ]
    return [
      ui.row({ align: "center", justify: "between", gap: 6 }, [
        ui.text(editing.id ? "Edit prompt" : "New prompt", { color: "text-strong" }),
        ui.button({ key: "cancel", text: "Cancel", variant: "ghost", onPress: () => { browse(); return refresh() } }),
      ]),
      ui.field({ editor: title, w: "full", placeholder: "Title", label: "Prompt title", onSubmit: () => body.Focus() }),
      ui.frame({
        key: "prompt-body", layout: false, enter: "none", exit: "none",
        onPress: () => { if (!body.Focused()) body.Focus() },
      }, [
        ui.field({
          editor: body, multiline: true, w: "full", minH: 112, maxH: 190, cursor: "text",
          placeholder: "Write your reusable prompt…", label: "Prompt text",
          onSubmit: () => body.Insert("\n"),
        }),
      ]),
      ui.row({ align: "center", gap: 6 }, footer),
    ]
  }

  function destination(visible, source, slot) {
    const from = visible.findIndex(p => p.id === source)
    // Slots are boundaries in the original grid, before removing the source.
    return { from, to: slot > from ? slot - 1 : slot }
  }

  async function move(source, slot, focus = false) {
    if (busy || loading) return
    const visible = matches()
    const { from, to } = destination(visible, source, slot)
    if (from < 0 || from === to || to < 0 || to >= visible.length) return
    const original = target
    const slots = new Set(visible)
    const [item] = visible.splice(from, 1)
    visible.splice(to, 0, item)
    // Filtering must leave the hidden prompts in their original slots.
    let i = 0
    hovered = undefined
    await persist(prompts.map(p => slots.has(p) ? visible[i++] : p))
    if (focus && !error && original === target && popover.IsOpen("picker")) layout.Focus("prompt-" + source)
  }

  function shift(prompt, step) {
    const index = matches().indexOf(prompt)
    if (index >= 0) return move(prompt.id, index + (step > 0 ? 2 : -1), true)
  }

  function mark(value) {
    drop = value
    changed.Fire()
  }

  // OpenCode reports vertical placement even in a horizontal grid. Separate
  // zones keep the line and the final drop on the same side of a title.
  function zone(key, slot, edge) {
    const vertical = edge.left === undefined || edge.right === undefined
    return ui.dropZone({
      key, group: "prompts", grow: 1, minW: 0, minH: 0, disabled: !!busy || !!loading,
      onDragOver({ data }) {
        if (drop?.key === key) return
        const visible = matches()
        const { from, to } = destination(visible, data, slot)
        const hint = (from === to ? "Current position · " : "Move to position ") + (to + 1) + " of " + visible.length
        mark({ key, hint })
      },
      onDrop({ data }) {
        mark(undefined)
        return move(data, slot)
      },
    }, drop?.key === key ? [ui.box({ pin: edge, w: vertical ? 3 : undefined, h: vertical ? undefined : 3, fill: "border-focus" })] : [])
  }

  function card(prompt, index, columns) {
    const { id, label } = prompt
    const grip = ui.row({
      py: 5, px: 2, cursor: "grab", role: "none",
    }, [ui.text("⠿", { color: "text-weak", size: 16 })])
    const trigger = ui.frame({
      key: "prompt-" + id,
      role: "button", label, focusable: true, grow: 1, shrink: true, minW: 0, py: 6, cursor: "pointer",
      keys: ["F2", "alt+ArrowLeft", "alt+ArrowRight"],
      onKey({ keyName }) {
        if (dragging || busy) return
        if (keyName === "F2") {
          hovered = prompt
          changed.Fire()
          layout.Focus("preview-" + id)
          return
        }
        return shift(prompt, keyName === "alt+ArrowRight" ? 1 : -1)
      },
      onHover({ entered }) {
        if (!entered || dragging || busy || hovered === prompt) return
        hovered = prompt
        changed.Fire()
      },
      onPress: () => { if (!dragging) return insert(prompt) },
    }, [ui.text(label, { truncate: true, shrink: true })])
    const change = ui.iconButton({ icon: "edit", label: "Edit " + label, size: "small", onPress: () => edit(prompt) })
    const drag = ui.dragItem({
      key: "drag-" + id, group: "prompts", data: id, label, grow: 1, minW: 0, shrink: true,
      disabled: !!busy || !!loading,
      onDragStart() {
        dragging = id
        notice = ""
        hovered = undefined
        changed.Fire()
      },
      onDragEnd() { dragging = undefined; mark(undefined) },
    }, [ui.row({ align: "center", gap: 4 }, [grip, trigger])])
    const content = ui.row({
      align: "center", h: 32, px: 5, gap: 4, radius: 6, border: "border-weak", hover: "surface-hover",
      opacity: dragging === id ? 0.45 : 1,
    }, [drag, change])
    const full = { left: 0, right: 0, top: 0, bottom: 0 }
    const targets = columns === 1
      ? ui.col({ pin: full }, [
          zone(id + "-top", index, { top: 0, left: 0, right: 0 }),
          zone(id + "-bottom", index + 1, { bottom: 0, left: 0, right: 0 }),
        ])
      : ui.row({ pin: full }, [
          zone(id + "-left", index, { left: 0, top: 3, bottom: 3 }),
          zone(id + "-right", index + 1, { right: 0, top: 3, bottom: 3 }),
        ])
    const padded = ui.col({ pad: 3 }, [content])
    return ui.col({ grow: 1, minW: 0, shrink: true }, dragging ? [padded, targets] : [targets, padded])
  }

  function grid(results, columns) {
    const rows = []
    for (let i = 0; i < results.length; i += columns) {
      const cards = results.slice(i, i + columns).map((prompt, offset) => card(prompt, i + offset, columns))
      if (cards.length < columns) cards.push(zone("last-slot", results.length, { left: 0, top: 3, bottom: 3 }))
      // The narrow strips between rows target the row boundary, including
      // the space above the second title and below the first.
      const line = ui.row({ cols: columns }, cards)
      if (columns === 1) rows.push(line)
      else {
        const edges = [
          ui.col({ pin: { left: 0, right: 0, top: 0 }, h: 3 }, [
            zone("row-start-" + i, i, { top: 0, left: 0, right: 0 }),
          ]),
          ui.col({ pin: { left: 0, right: 0, bottom: 0 }, h: 3 }, [
            zone("row-end-" + i, Math.min(i + columns, results.length), { bottom: 0, left: 0, right: 0 }),
          ]),
        ]
        rows.push(ui.col({}, dragging ? [line, ...edges] : [...edges, line]))
      }
    }
    if (!rows.length) {
      const empty = prompts.length ? "No matching prompts" : "Create your first prompt."
      rows.push(ui.text(loading ? "Loading prompts…" : empty, { pad: 8 }))
    }
    return ui.col({}, rows)
  }

  function browser(columns, session) {
    const results = matches()
    const maxH = session ? 342 : 266
    const rows = Math.ceil(results.length / columns)
    const estMaxY = Math.max(0, rows * 38 - maxH)
    const key = rows + ":" + maxH
    const indicator = listScroll?.key === key
      ? listScroll.thumb
      : thumbMetrics(maxH, estMaxY, 0, 8)
    const list = ui.col({
      key: "results", maxH, pr: indicator ? 10 : 0, scrollY: true,
      onHover({ entered }) { if (!entered && drop) mark(undefined) },
      onScroll(event) {
        const maxY = typeof event.maxY === "number" ? event.maxY : estMaxY
        const fy = typeof event.y === "number" && maxY > 0
          ? Math.min(1, Math.max(0, event.y / maxY))
          : (typeof event.fy === "number" ? Math.min(1, Math.max(0, event.fy)) : 0)
        const thumb = thumbMetrics(maxH, maxY, fy, 8)
        if (listScroll?.key === key && (thumb?.h ?? 0) === (listScroll.thumb?.h ?? 0) &&
            (!thumb || thumb.top === listScroll.thumb?.top)) return
        listScroll = { key, thumb }
        changed.Fire()
      },
    }, [grid(results, columns)])
    const railChildren = [list]
    if (indicator) {
      railChildren.push(
        ui.box({
          key: "results-track", pin: { right: 1, top: 4 },
          w: 5, h: maxH - 8, radius: 3, fill: "surface-3", raise: true, role: "none",
        }),
        ui.box({
          key: "results-position", pin: { right: 1, top: 4 + indicator.top },
          w: 5, h: indicator.h, radius: 3, fill: "text-weak", raise: true, role: "none",
        }),
      )
    }
    return [
      ui.row({ gap: 8, align: "center" }, [
        ui.field({
          editor: search, grow: 1, shrink: true, minW: 0, placeholder: "Search titles and text…",
          clearable: true, focusDown: results.length ? "prompt-" + results[0].id : undefined,
          keys: hovered ? ["Escape"] : [],
          onSubmit() {
            const first = matches()[0]
            if (first) return insert(first)
          },
        }),
        ui.button({ text: "+ New prompt", variant: "neutral", disabled: !!busy || !!loading, onPress: () => edit(null) }),
      ]),
      ui.col({ key: "results-wrap" }, railChildren),
      ui.divider({ key: "shelf-ledge", mx: 3, h: 2 }),
      ui.text(drop?.hint || notice || "Hover to preview · Drag to the blue line to reorder", { size: 11, color: "text-weak" }),
    ]
  }

  function estimateMaxY(prompt, height, narrow) {
    const width = narrow ? 274 : 548
    const cols = Math.max(20, Math.floor(width / 7.2))
    const lines = str => str.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / cols)), 0)
    const content = lines(prompt.label) * 20 + 4 + lines(prompt.text) * 18 + 16
    return Math.max(0, content - height)
  }

  function thumbMetrics(height, maxY, fy, inset = 10) {
    if (!(maxY > 0)) return null
    const track = height - inset
    const h = Math.max(16, Math.round(track * height / (height + maxY)))
    return { h, top: Math.round((track - h) * fy) }
  }

  function previewSlot(prompt, height, narrow) {
    const children = []
    if (prompt) {
      const track = height - 10
      const measured = indicators.get(prompt.id)
      const indicator = measured !== undefined && measured.height === height && measured.narrow === narrow
        ? measured.thumb
        : thumbMetrics(height, estimateMaxY(prompt, height, narrow), 0)
      const scroller = ui.col({
        key: "preview-" + prompt.id, label: "Prompt preview", focusable: true,
        h: height - 2, pad: 8, pr: 16, gap: 4, scrollY: true, clip: true,
        onScroll(event) {
          if (hovered?.id !== prompt.id) return
          const maxY = typeof event.maxY === "number" ? event.maxY : estimateMaxY(prompt, height, narrow)
          const fy = typeof event.y === "number" && maxY > 0
            ? Math.min(1, Math.max(0, event.y / maxY))
            : (typeof event.fy === "number" ? Math.min(1, Math.max(0, event.fy)) : 0)
          const thumb = thumbMetrics(height, maxY, fy)
          const last = indicators.get(prompt.id)
          if (last && last.height === height && last.narrow === narrow &&
              (thumb?.h ?? 0) === (last.thumb?.h ?? 0) && (!thumb || thumb.top === last.thumb?.top)) return
          indicators.set(prompt.id, { height, narrow, thumb })
          changed.Fire()
        },
      }, [
        ui.text(prompt.label, { weight: "semibold", color: "text-strong", wrap: true }),
        ui.text(prompt.text, { wrap: true, lineHeight: 18, selectable: true }),
      ])
      children.push(ui.frame({
        key: "preview-frame-" + prompt.id, focusReturn: "prompt-" + prompt.id,
        h: height, radius: 6, border: "border-weak", clip: true,
        enter: "none", exit: "none",
      }, [scroller]))
      if (indicator) {
        children.push(
          ui.box({
            key: "preview-track", pin: { right: 14, top: 15 },
            w: 5, h: track, radius: 3, fill: "surface-3", raise: true, role: "none",
          }),
          ui.box({
            key: "preview-position", pin: { right: 14, top: 15 + indicator.top },
            w: 5, h: indicator.h, radius: 3, fill: "text-weak", raise: true, role: "none",
          }),
        )
      }
    }
    return ui.frame({
      key: "preview-slot", h: height ? height + 18 : 0, clip: true,
      layout: false, enter: "none", exit: "none",
      ...(prompt ? {
        pt: 10, px: 10, fill: "bg-base", border: "border-weak",
        corners: [10, 10, 0, 0], borderSides: [1, 1, 0, 1],
      } : { onPress: () => close(null) }),
    }, children)
  }

  ctx.AddPopover({
    id: "picker", title: "Prompt Shelf",
    render() {
      changed.Version()
      const narrow = layout.Narrow()
      const session = !!activeTab()?.sessionId
      let content
      if (busy && editing) content = [ui.text(busy)]
      else if (editing) content = editor()
      else if (error) content = [ui.text(error), ui.button({ text: "Reload", onPress: refresh })]
      else content = browser(narrow ? 1 : 2, session)
      const reserve = !editing && !error && prompts.length > 0
      const show = reserve && !busy && hovered && matches().includes(hovered)
      // Keep both regions stationary. Clip outgoing text to the upper region
      // and paint the opaque controls above it, even during host transitions.
      return ui.frame({
        w: narrow ? 320 : 594, layout: false, enter: "none", exit: "none",
        ...(show ? { radius: 10, shadow: "floating" } : {}),
        keys: show ? ["Escape"] : [],
        onKey({ keyName }) { if (keyName === "Escape") dismissPreview() },
        onHover({ entered }) { if (!entered) dismissPreview() },
      }, [
        previewSlot(show ? hovered : undefined, reserve ? (session ? 124 : 104) : 0, narrow),
        ui.frame({
          key: "controls", pad: 10, gap: 6, raise: true,
          layout: false, enter: "none", exit: "none",
          fill: "bg-base", border: "border-weak",
          ...(show
            ? { corners: [0, 0, 10, 10], borderSides: [0, 1, 1, 1], pt: 11 }
            : { radius: 10, shadow: "floating" }),
        }, content),
      ])
    },
  })

  ctx.AddCommand({
    id: "open", title: "Open Prompt Shelf", section: "prompt", bind: "f6", editable: true,
    enabled: () => composer.Active() && !dialog.AnyOpen(), run: open,
  })
  ctx.AddComposerPill({ id: "shelf", show: () => ({ label: "Prompt Shelf", icon: "bullet-list" }), run: open })

  ctx.AddSlot({
    id: "draft", at: "new-session.composer.after",
    render() {
      // 2.6 provides only an after slot. Match the native editor's wrapping
      // and 180 pt height cap without adding another input or moving the draft.
      // The remaining 131 pt covers padding, toolbar, location row and gaps.
      const text = composer.Text()
      const pill = ui.row({
        key: "draft-shelf", role: "button", label: "Prompt Shelf",
        focusable: true, cursor: "pointer", h: 32, pl: 8, pr: 10, gap: 6, align: "center",
        radius: 8, border: "border-weak", hover: "surface-hover", onPress: open,
      }, [ui.icon("bullet-list", { role: "none", size: 14, color: "icon-weak" }), ui.text("Prompt Shelf")])
      const measure = ui.col({
        opacity: 0, role: "none", minH: 21, maxH: 156, clip: true, pl: 16, pr: 12,
      }, [ui.text(text.slice(0, 2048) + "\u200b", { role: "none", wrap: true, size: 14, lineHeight: 21 })])
      return ui.col({ h: 0 }, [
        ui.col({ pin: { left: 0, right: 0, bottom: 131 } }, [
          ui.row({}, [pill]), measure,
        ]),
      ])
    },
  })

  function recoverOnWake(active) {
    if (active && !editing && (error || !prompts.length || popover.IsOpen("picker"))) refresh()
  }
  app.VisibilityChanged.Connect(recoverOnWake)
  ctx.FocusChanged.Connect(visible => { if (visible && !editing && error) refresh() })
  server.Connected.Connect(recoverOnWake)

  // Populate the command palette before the shelf is opened for the first time.
  refresh()
})
