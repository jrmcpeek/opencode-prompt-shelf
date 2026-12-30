import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { stripTypeScriptTypes } from "node:module"
import { dirname, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { runInNewContext } from "node:vm"

const guiDir = fileURLToPath(new URL("../gui", import.meta.url))

function esmToCjs(source) {
  const exported = []
  let code = stripTypeScriptTypes(source)
  code = code.replace(
    /^import\s+\{([\s\S]*?)\}\s+from\s+["']([^"']+)["'];?/gm,
    (_, names, spec) => {
      const bindings = names
        .split(",")
        .map(s => s.trim())
        .filter(Boolean)
        .map(s => s.replace(/\s+as\s+/, ": "))
        .join(", ")
      return `const { ${bindings} } = require(${JSON.stringify(spec)});`
    },
  )
  code = code.replace(
    /^import\s+([A-Za-z_$][\w$]*)\s+from\s+["']([^"']+)["'];?/gm,
    (_, name, spec) => `const ${name} = require(${JSON.stringify(spec)});`,
  )
  code = code.replace(/^export\s+default\s+/gm, "module.exports = ")
  code = code.replace(
    /^export\s+(async\s+function|function|const|let|var)\s+([A-Za-z_$][\w$]*)/gm,
    (_, decl, name) => {
      exported.push(name)
      return `${decl} ${name}`
    },
  )
  if (exported.length) {
    code += "\n" + exported.map(name => `exports.${name} = ${name};`).join("\n")
  }
  return code
}

function loadGuiModule(filename, hostModules, globals = {}) {
  const cache = new Map()
  function load(filepath) {
    if (cache.has(filepath)) return cache.get(filepath).exports
    const source = readFileSync(filepath, "utf8")
    const outputText = esmToCjs(source)
    const mod = { exports: {} }
    cache.set(filepath, mod)
    const dir = dirname(filepath)
    runInNewContext(outputText, {
      ...globals,
      module: mod,
      exports: mod.exports,
      require(id) {
        if (id in hostModules) return hostModules[id]
        if (id.startsWith(".")) {
          const base = resolve(dir, id)
          for (const candidate of [base, base + ".ts", base + ".js"]) {
            if (existsSync(candidate)) return load(candidate)
          }
        }
        throw new Error("Unexpected module: " + id)
      },
    }, { filename: filepath })
    return mod.exports
  }
  return load(resolve(guiDir, filename))
}

function nodes(root) {
  return [root, ...(root.children ?? []).flatMap(nodes)]
}

function desktop(initial = { revision: 0, prompts: [] }) {
  const ui = {
    text: (text, props) => ({ kind: "text", ...props, text }),
    icon: (name, props) => ({ kind: "icon", ...props, name }),
    divider: props => ({ kind: "divider", ...props }),
  }
  for (const kind of ["row", "col", "field", "button", "iconButton", "box", "dragItem", "dropZone", "frame"]) {
    ui[kind] = (props, children) => ({ kind, ...props, children })
  }
  const modules = {
    "@opencode/plugin": { defineWindow: setup => setup },
    "@opencode/ui": ui,
  }
  const app = { active: true, tab: "first", text: "Prefix ", focused: false, revealed: 0, modal: false, delays: [] }
  const signal = () => {
    const listeners = []
    return {
      Connect(fn) { listeners.push(fn); return { Disconnect() {} } },
      emit(...args) { return Promise.all(listeners.map(fn => fn(...args))) },
    }
  }
  const visibility = signal()
  const windowFocus = signal()
  const connected = signal()
  app.setVisible = shown => visibility.emit(shown)
  app.setWindowFocus = hasFocus => windowFocus.emit(hasFocus)
  app.setConnected = up => connected.emit(up)
  const loaded = loadGuiModule("init.ts", modules, {
    setTimeout: (fn, ms) => {
      app.delays.push(ms)
      if (app.timer) return app.timer(fn, ms)
      setImmediate(fn)
      return 0
    },
  })
  const setup = loaded.default ?? loaded
  app.library = initial
  app.commands = new Map()
  app.mentions = []
  const services = {
    App: { VisibilityChanged: visibility },
    Toast: { Error: text => { app.error = text } },
    Server: {
      Connected: connected,
      async RpcAsync(id, method, input, options) {
        assert.equal(id, "opencode-prompt-shelf")
        if (app.request) return app.request(method, input, options)
        assert.equal(options?.server, "local")
        if (method === "save") {
          if (input.revision !== app.library.revision) return { ok: false }
          const revision = input.revision + 1
          app.library = { revision, prompts: input.prompts.map(p => ({ ...p, id: p.id || String(revision) })) }
        }
        return { ok: true, json: { output: structuredClone(app.library) } }
      },
    },
    Layout: { Narrow: () => app.narrow, Focus: key => { app.focus = key } },
    Composer: {
      Active: () => app.active,
      Text: () => app.text,
      InsertText: text => { app.text += text },
      Focus: () => { app.focused = true },
      RevealCaret: () => { app.revealed++ },
    },
    Tabs: { List: () => [{ active: true, id: app.tab, sessionId: app.sessionId }] },
    Dialog: { AnyOpen: () => app.modal },
    Popover: {
      IsOpen: id => app.open?.id === id,
      Open: spec => { app.open = spec },
      Close: () => { app.open = undefined },
    },
  }
  setup({
    id: "opencode-prompt-shelf",
    CreateEditor() {
      let text = ""
      let change, keyPress, focusChange
      const editor = {
        Text: () => text,
        SetText: value => { text = value; change?.(text) },
        Insert: value => { text += value; change?.(text) },
        Changed: { Connect: fn => { change = fn } },
        KeyPressed: { Connect: fn => { keyPress = fn } },
        FocusChanged: { Connect: fn => { focusChange = fn } },
        Focused: () => app.focus === editor,
        press: key => keyPress?.(key),
        Focus() {
          if (app.focus === editor) return
          app.focus = editor
          focusChange?.(true)
        },
      }
      return editor
    },
    CreateSignal: () => ({ Fire() {}, Version: () => 0 }),
    GetService: name => services[name],
    AddCommand(spec) {
      if (spec.id === "open") app.command = spec
      app.commands.set(spec.id, spec)
      return { Withdraw: () => app.commands.delete(spec.id) }
    },
    AddComposerPill: spec => { app.pill = spec },
    AddPopover: spec => { app.picker = spec },
    AddSlot: spec => { app.slot = spec },
    AddMenuItem: spec => { app.menu = spec },
    AddMentionProvider: spec => { app.mentions.push(spec) },
    FocusChanged: windowFocus,
  })
  const cache = new Map()
  const view = {
    Memo(key, version, build) {
      if (cache.get(key)?.version !== version) cache.set(key, { version, value: build() })
      return cache.get(key).value
    },
  }
  const render = app.picker.render
  app.picker.render = () => render(view)
  app.shelf = () => app.picker.render()
  app.all = kind => nodes(app.picker.render()).filter(n => n.kind === kind)
  app.find = label => {
    const node = nodes(app.picker.render()).find(n => (n.label === label && n.kind !== "dragItem") || n.text === label || n.placeholder === label)
    assert.ok(node, label)
    return node
  }
  app.add = async (label, text) => {
    await app.find("+ New prompt").onPress()
    app.find("Title").editor.SetText(label)
    app.find("Prompt text").editor.SetText(text)
    await app.find("Save prompt").onPress()
  }
  app.labels = () => app.all("dragItem").map(n => n.label)
  return app
}

test("clean shelf, two-column grid, literal preview and narrow layout", async () => {
  const app = desktop()
  await app.command.run()
  assert.deepEqual(app.labels(), [])
  for (const label of ["Review", "Test", "Plan"]) await app.add(label, label + "\n<URL>")
  assert.equal(app.all("row").filter(n => n.cols === 2).length, 2)
  const panel = () => app.shelf().children[0].children[0]
  const reserved = app.picker.render().children[0].h
  assert.equal(panel(), undefined)
  const review = app.find("Review")
  review.onHover({ entered: true })
  const shelf = app.shelf()
  assert.ok(shelf.children[1].border && shelf.children[1].fill)
  assert.equal(panel().pin, undefined)
  assert.equal(app.shelf().children[0].h, reserved)
  assert.ok(panel().border && panel().children[0].scrollY)
  assert.ok(nodes(panel()).some(n => n.text === "Review\n<URL>" && n.selectable))
  review.onHover({ entered: false })
  shelf.onHover({ entered: true })
  assert.ok(nodes(panel()).some(n => n.text === "Review\n<URL>"))
  app.find("Plan").onHover({ entered: true })
  review.onHover({ entered: false })
  assert.ok(nodes(panel()).some(n => n.text === "Plan\n<URL>"))
  assert.equal(app.shelf().children[0].h, reserved)
  shelf.onHover({ entered: false })
  assert.equal(panel(), undefined)
  review.onHover({ entered: true })
  app.all("dragItem")[0].onDragStart()
  assert.equal(panel(), undefined)
  app.all("dragItem")[0].onDragEnd()
  app.narrow = true
  assert.equal(app.all("row").filter(n => n.cols === 1).length, 3)
})

test("F8, the session/draft composer pill and composer.add menu open above the composer", async () => {
  for (const trigger of ["command", "pill", "menu"]) {
    const app = desktop()
    assert.equal(app.command.bind, "f8")
    assert.equal(app.command.editable, true)
    assert.equal(app.pill.show().label, "Prompt Shelf")
    assert.equal(app.pill.show().icon, "bullet-list")
    assert.equal(app.slot, undefined)
    assert.equal(app.menu.menu, "composer.add")
    assert.equal(app.menu.title, "Prompt Shelf")
    assert.equal(app.menu.enabled(), true)
    if (trigger === "menu") {
      await app.menu.run()
    } else {
      app.sessionId = "ses_1"
      await app[trigger].run()
    }
    assert.equal(app.open.side, "top")
    assert.equal(app.open.gap, trigger === "menu" ? 44 : 6)
    assert.equal(
      app.open.anchorKey,
      trigger === "menu" ? "composer" : "plugin-pill-ses_1-opencode-prompt-shelf.shelf",
    )
    assert.equal(app.focus, app.find("Search titles and text…").editor)
    await app.add("Review", "Review changes.\nCheck tests.")
    await app.find("Review").onPress()
    assert.equal(app.text, "Prefix Review changes.\nCheck tests.")
    assert.equal(app.focused, true)
    assert.equal(app.revealed, 1)
    assert.equal(app.open, undefined)
  }
})

test("search by body ignores empty results and inserts only once", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Review", "Local")
  await app.add("Remote", "Check <URL>")
  const search = app.find("Search titles and text…")
  search.editor.SetText("no results")
  await search.onSubmit()
  assert.equal(app.text, "Prefix ")
  search.editor.SetText("<url>")
  assert.deepEqual(app.labels(), ["Remote"])
  const stalePress = app.find("Remote").onPress
  await search.onSubmit()
  await stalePress()
  assert.equal(app.text, "Prefix Check <URL>")
})

test("filtered drag preserves hidden slots and both drop edges", async () => {
  const app = desktop()
  await app.command.run()
  for (const label of ["C", "B", "Hidden", "A"]) await app.add(label, label === "Hidden" ? "other" : "visible")
  const search = app.find("Search titles and text…").editor
  search.SetText("visible")
  const drag = async (from, to, placement) => {
    const after = placement === "inside" ? from < to : placement === "after"
    const key = app.all("dragItem")[to].data + (after ? "-right" : "-left")
    const zone = app.all("dropZone").find(n => n.key === key)
    const event = { data: app.all("dragItem")[from].data, placement }
    zone.onDragOver(event)
    assert.ok(app.all("box").some(n => n.fill === "border-focus"))
    await zone.onDrop(event)
    assert.ok(!app.all("box").some(n => n.fill === "border-focus"))
  }
  await drag(0, 1, "inside")
  assert.deepEqual(app.labels(), ["B", "A", "C"])
  await drag(1, 0, "inside")
  assert.deepEqual(app.labels(), ["A", "B", "C"])
  await drag(0, 2, "after")
  assert.deepEqual(app.labels(), ["B", "C", "A"])
  await drag(1, 0, "before")
  search.SetText("")
  assert.deepEqual(app.labels(), ["C", "Hidden", "B", "A"])
})

test("editing survives dismissal, rejects duplicate names and confirms deletion", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("One", "Original")
  await app.add("Two", "Other")
  await app.find("Edit One").onPress()
  app.find("Title").editor.SetText(" two ")
  app.find("Prompt text").editor.SetText("Revised")
  await app.find("Save prompt").onPress()
  app.find("Choose a different title. This one is already in use.")
  app.open = undefined
  await app.command.run()
  assert.equal(app.find("Prompt text").editor.Text(), "Revised")
  app.find("Title").editor.SetText("Three")
  await app.find("Save prompt").onPress()
  assert.deepEqual(app.labels(), ["Two", "Three"])
  await app.find("Edit Three").onPress()
  await app.find("Delete").onPress()
  await app.find("Keep prompt").onPress()
  await app.find("Cancel").onPress()
  assert.deepEqual(app.labels(), ["Two", "Three"])
  await app.find("Edit Three").onPress()
  await app.find("Delete").onPress()
  await app.find("Confirm delete").onPress()
  assert.deepEqual(app.labels(), ["Two"])
})

test("a repeated open command closes the picker without changing the draft", async () => {
  const app = desktop()
  await app.command.run()
  await app.command.run()
  assert.equal(app.open, undefined)
  assert.equal(app.text, "Prefix ")
  assert.equal(app.focused, true)
})

test("an inactive composer or another dialog blocks the picker", async () => {
  for (const state of [{ active: false }, { modal: true }]) {
    const app = Object.assign(desktop(), state)
    assert.equal(app.command.enabled(), false)
    await app.pill.run()
    assert.equal(app.open, undefined)
  }
})

test("a selection cannot follow the user to a different or changed draft", async () => {
  for (const state of [{ active: false }, { tab: "second" }, { text: "Revised" }]) {
    const app = desktop()
    await app.command.run()
    await app.add("Test", "Sample")
    const choose = app.find("Test").onPress
    Object.assign(app, state)
    await choose()
    assert.equal(app.text, state.text ?? "Prefix ")
    assert.equal(app.focused, false)
  }
})

test("drag grip has no competing press handler and drop zones stay behind cards until dragging", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("B", "Second")
  await app.add("A", "Read this")
  const drag = app.all("dragItem")[0]
  const grip = nodes(drag).find(n => n.text === "⠿")
  assert.ok(grip)
  assert.equal(drag.children[0].children[0].onPress, undefined)
  const card = app.all("row").find(n => n.cols === 2).children[0]
  assert.equal(card.children[0].pin.left, 0)
  drag.onDragStart()
  const draggingCard = app.all("row").find(n => n.cols === 2).children[0]
  assert.equal(draggingCard.children[1].pin.left, 0)
  drag.onDragEnd()
  assert.equal(app.text, "Prefix ")
})

test("stale changes never insert deleted prompts or overwrite newer data", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Review", "Old")
  app.library = { revision: 2, prompts: [] }
  await app.find("Review").onPress()
  assert.equal(app.text, "Prefix ")
  await app.find("Reload").onPress()
  await app.add("Review", "Updated")
  app.find("Edit Review").onPress()
  app.find("Prompt text").editor.SetText("My edit")
  app.library = { revision: 4, prompts: [] }
  await app.find("Save prompt").onPress()
  assert.equal(app.find("Prompt text").editor.Text(), "My edit")
  assert.deepEqual(app.library.prompts, [])
  await app.find("Cancel").onPress()
  assert.deepEqual(app.labels(), [])
})

test("dismissing while an insertion is being checked never sends it to another tab", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("One", "Text")
  const delayed = Promise.withResolvers()
  app.request = () => delayed.promise
  const press = app.find("One").onPress
  const pending = press()
  app.open = undefined
  app.tab = "another tab"
  const reopened = app.command.run()
  delayed.resolve({ ok: true, json: { output: app.library } })
  await Promise.all([pending, reopened])
  assert.equal(app.text, "Prefix ")
  assert.equal(app.open.id, "picker")
})

test("server failures allow retry without falling back to an empty writable list", async () => {
  const app = desktop()
  await new Promise(resolve => setImmediate(resolve))
  app.request = () => ({ ok: false })
  await app.command.run()
  assert.equal(app.all("button").length, 1)
  app.request = undefined
  await app.find("Reload").onPress()
  await app.add("One", "Example")
  assert.deepEqual(app.labels(), ["One"])
})

test("a failed insertion and reload cannot revive a deleted prompt", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Old", "Gone")
  app.request = () => ({ ok: false })
  await app.find("Old").onPress()
  app.library = { revision: 2, prompts: [] }
  app.request = undefined
  await app.find("Reload").onPress()
  app.find("+ New prompt")
  assert.deepEqual(app.labels(), [])
  assert.equal(app.text, "Prefix ")
})

test("dismissal during a save preserves a failed edit and prevents duplicate writes", async () => {
  const app = desktop()
  await app.command.run()
  app.find("+ New prompt").onPress()
  app.find("Title").editor.SetText("New")
  app.find("Prompt text").editor.SetText("Keep me")
  const response = Promise.withResolvers()
  let saves = 0
  app.request = () => { saves++; return response.promise }
  const save = app.find("Save prompt").onPress
  const pending = save()
  await save()
  app.open = undefined
  await app.command.run()
  response.resolve({ ok: false })
  await pending
  assert.equal(saves, 1)
  assert.equal(app.find("Prompt text").editor.Text(), "Keep me")
})

test("reopening keeps cached titles interactive and shares one read with insertion", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("One", "Text")
  await app.command.run()
  const delayed = Promise.withResolvers()
  const calls = []
  app.request = method => {
    calls.push(method)
    return delayed.promise
  }
  const reopening = app.command.run()
  assert.deepEqual(app.labels(), ["One"])
  const title = app.find("One")
  title.onHover({ entered: true })
  assert.equal(app.find("Text").text, "Text")
  const first = title.onPress()
  const second = title.onPress()
  assert.equal(app.text, "Prefix ")
  delayed.resolve({ ok: true, json: { output: app.library } })
  await Promise.all([reopening, first, second])
  assert.deepEqual(calls, ["load"])
  assert.equal(app.text, "Prefix Text")
})

test("a cached hover preview follows its prompt through refresh and deletion", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("B", "Second")
  await app.add("A", "First")
  for (const deleted of [false, true]) {
    await app.command.run()
    const delayed = Promise.withResolvers()
    app.request = () => delayed.promise
    const reopening = app.command.run()
    app.find("B").onHover({ entered: true })
    const [a, b] = app.library.prompts
    app.library = { revision: app.library.revision + 1, prompts: deleted ? [a] : [a, { ...b, text: "Updated" }] }
    delayed.resolve({ ok: true, json: { output: app.library } })
    await reopening
    if (deleted) {
      assert.deepEqual(app.labels(), ["A"])
      assert.equal(app.shelf().children[0].children.length, 0)
    } else {
      app.find("Updated")
    }
  }
})

test("long preview shares the shelf hover boundary and resets on search or Escape", async () => {
  const app = desktop()
  await app.command.run()
  const text = "Literal **markdown**\n".repeat(50)
  await app.add("Review", text)
  const title = app.find("Review")
  const search = app.find("Search titles and text…")
  assert.equal(search.focusDown, title.key)
  title.onKey({ keyName: "F2" })
  const shelf = app.shelf()
  const frame = shelf.children[0].children[0]
  const preview = frame.children[0]
  assert.equal(app.focus, preview.key)
  assert.equal(frame.focusReturn, title.key)
  assert.ok(preview.scrollY && preview.focusable)
  assert.equal(app.find(text).selectable, true)
  shelf.onKey({ keyName: "Escape" })
  assert.equal(app.open.id, "picker")
  title.onHover({ entered: true })
  search.editor.press("Escape")
  assert.equal(app.shelf().children[0].children.length, 0)
  title.onHover({ entered: true })
  search.editor.SetText("rev")
  assert.equal(app.shelf().children[0].children.length, 0)
  assert.equal(app.text, "Prefix ")
})

test("newest first, save feedback, validation focus and safe delete confirmation", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Old", "Original")
  await app.add("New", "Recent")
  assert.deepEqual(app.labels(), ["New", "Old"])
  app.find("Saved “New”")
  const search = app.find("Search titles and text…").editor
  search.SetText("Recent")
  app.find("Edit New").onPress()
  app.find("Prompt text").editor.SetText("  ")
  await app.find("Save prompt").onPress()
  assert.equal(app.focus, app.find("Prompt text").editor)
  app.find("Prompt text").editor.SetText("Updated")
  app.find("Title").editor.SetText("old")
  await app.find("Save prompt").onPress()
  assert.equal(app.focus, app.find("Title").editor)
  app.find("Delete").onPress()
  app.find("Keep prompt")
  assert.equal(app.find("Confirm delete").variant, "danger")
  app.find("Keep prompt").onPress()
  await app.find("Cancel").onPress()
  assert.equal(search.Text(), "Recent")
  assert.deepEqual(app.labels(), ["New"])
  await app.add("Unfiltered", "Different body")
  assert.equal(search.Text(), "")
  assert.deepEqual(app.labels(), ["Unfiltered", "New", "Old"])
})

test("title drag, empty last cell, narrow edges and keyboard moves use the visible order", async () => {
  const app = desktop()
  await app.command.run()
  for (const name of ["C", "B", "A"]) await app.add(name, name + " text")
  const drag = app.all("dragItem")[0]
  assert.ok(nodes(drag).some(n => n.label === "A"))
  drag.onDragStart()
  const event = { data: drag.data }
  app.all("dropZone")[0].onDragOver(event)
  app.find("Current position · 1 of 3")
  const end = app.all("dropZone").find(n => n.key === "last-slot")
  assert.equal(end.key, "last-slot")
  end.onDragOver(event)
  app.find("Move to position 3 of 3")
  await end.onDrop(event)
  drag.onDragEnd()
  assert.deepEqual(app.labels(), ["B", "C", "A"])
  assert.notEqual(app.focus, app.find("A").key)
  await app.find("A").onKey({ keyName: "alt+ArrowLeft" })
  assert.equal(app.focus, app.find("A").key)
  assert.deepEqual(app.labels(), ["B", "A", "C"])
  await app.find("A").onKey({ keyName: "alt+ArrowRight" })
  assert.deepEqual(app.labels(), ["B", "C", "A"])
  app.narrow = true
  const top = app.all("dropZone")[0]
  assert.ok(top.key.endsWith("-top"))
  top.onDragOver(event)
  await top.onDrop(event)
  assert.deepEqual(app.labels(), ["A", "B", "C"])
  assert.equal(app.text, "Prefix ")
})

test("palette commands load before opening, track renames and never follow a switched draft", async () => {
  const app = desktop({ revision: 1, prompts: [{ id: "one", label: "First", text: "One" }] })
  await new Promise(resolve => setImmediate(resolve))
  const command = app.commands.get("insert-one")
  assert.equal(command.title, "Prompt Shelf · First")
  await command.run()
  assert.equal(app.text, "Prefix One")
  assert.equal(app.open, undefined)
  await app.command.run()
  app.find("Edit First").onPress()
  app.find("Title").editor.SetText("Renamed")
  await app.find("Save prompt").onPress()
  const renamed = app.commands.get("insert-one")
  assert.equal(renamed.title, "Prompt Shelf · Renamed")
  await app.command.run()
  const pending = renamed.run()
  app.tab = "second"
  await pending
  assert.equal(app.text, "Prefix One")
  app.library = { revision: 3, prompts: [] }
  await renamed.run()
  assert.ok(!app.commands.has("insert-one"))
  assert.match(app.error, /changed elsewhere/)
  assert.equal(app.text, "Prefix One")
})

test("leaving the rail clears the line and a row gap drops at the row boundary", async () => {
  const app = desktop()
  await app.command.run()
  for (const name of ["C", "B", "A"]) await app.add(name, name + " text")
  const drag = app.all("dragItem")[0]
  const event = { data: drag.data }
  drag.onDragStart()
  const gap = app.all("dropZone").find(n => n.key === "row-end-0")
  assert.notEqual(gap, app.all("dropZone").find(n => n.key === gap.key))
  gap.onDragOver(event)
  app.find("Move to position 2 of 3")
  app.all("col").find(n => n.key === "results").onHover({ entered: false })
  assert.ok(!app.all("box").some(n => n.fill === "border-focus"))
  gap.onDragOver(event)
  await gap.onDrop(event)
  drag.onDragEnd()
  assert.deepEqual(app.labels(), ["B", "A", "C"])
})

test("dismissed edits disable direct palette insertion until resolved", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Review", "Original")
  const command = app.commands.get("insert-1")
  app.find("Edit Review").onPress()
  app.find("Prompt text").editor.SetText("In progress")
  app.open = undefined
  assert.equal(command.enabled(), false)
  await command.run()
  assert.equal(app.text, "Prefix ")
  await app.command.run()
  assert.equal(app.find("Prompt text").editor.Text(), "In progress")
  await app.find("Cancel").onPress()
  await app.command.run()
  assert.equal(command.enabled(), true)
  await command.run()
  assert.equal(app.text, "Prefix Original")
})

test("hover keeps drag targets live and clips the preview above the shelf without moving either region", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Long", "A long line\n".repeat(100))
  await app.add("Short", "Short text")
  const height = app.shelf().children[0].h
  const thumb = () => app.all("box").find(n => n.key === "preview-position")
  app.find("Long").onHover({ entered: true })
  const [slot, controls] = app.shelf().children
  assert.equal(slot.h, height)
  assert.equal(slot.clip, true)
  assert.equal(controls.raise, true)
  assert.equal(app.all("dragItem").length, 2)
  const panel = slot.children[0]
  const scroller = panel.children[0]
  assert.equal(panel.exit, "none")
  scroller.onScroll({ maxY: 408, fy: 0 })
  const start = thumb()
  assert.ok(start.h > 0 && start.h < panel.h)
  scroller.onScroll({ maxY: 408, fy: 1 })
  assert.ok(thumb().pin.top > start.pin.top)
  scroller.onScroll({ y: 204, maxY: 408, fy: 0 })
  assert.ok(thumb().pin.top > start.pin.top)
  app.find("Short").onHover({ entered: true })
  scroller.onScroll({ maxY: 408, fy: 0.5 })
  assert.equal(thumb(), undefined)
  app.find("Long").onHover({ entered: true })
  assert.ok(thumb())
  app.shelf().children[0].children[0].children[0].onScroll({ maxY: 0, fy: 0 })
  assert.equal(thumb(), undefined)
  app.shelf().onHover({ entered: false })
  assert.equal(app.shelf().children[0].h, height)
  assert.equal(app.shelf().children[0].children.length, 0)
  app.find("Search titles and text…").editor.SetText("Short")
  assert.deepEqual(app.labels(), ["Short"])
})

test("a retry at the same library revision replaces cached title handlers", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Review", "Original")
  const title = app.find("Review")
  app.request = () => ({ ok: false })
  await title.onPress()
  app.request = undefined
  await app.find("Reload").onPress()
  app.find("Review").onHover({ entered: true })
  app.find("Original")
  app.find("Edit Review").onPress()
  app.find("Prompt text").editor.SetText("Revised")
  await app.find("Save prompt").onPress()
  assert.equal(app.library.prompts[0].text, "Revised")
})

test("reordering keeps the measured overflow of unchanged previews", async () => {
  const app = desktop()
  await app.command.run()
  await app.add("Short", "Brief")
  await app.add("Long", "Lots of text\n".repeat(50))
  app.find("Long").onHover({ entered: true })
  assert.ok(app.all("box").some(n => n.key === "preview-track"))
  assert.ok(app.all("box").some(n => n.key === "preview-position"))
  app.shelf().children[0].children[0].children[0].onScroll({ maxY: 650, fy: 0 })
  await app.all("frame").find(n => n.label === "Long").onKey({ keyName: "alt+ArrowRight" })
  app.find("Long").onHover({ entered: true })
  assert.ok(app.all("box").some(n => n.key === "preview-position"))
  app.find("Edit Long").onPress()
  app.find("Prompt text").editor.SetText("Now short")
  await app.find("Save prompt").onPress()
  app.find("Long").onHover({ entered: true })
  assert.ok(!app.all("box").some(n => n.key === "preview-position"))
})

test("prompt list shows a live scroll indicator only when rows overflow", async () => {
  const app = desktop()
  await app.command.run()
  for (let i = 1; i <= 14; i++) await app.add("Prompt " + i, "Body " + i)
  assert.equal(app.all("box").find(n => n.key === "results-position"), undefined)
  await app.add("Prompt 15", "Body 15")
  const start = app.all("box").find(n => n.key === "results-position")
  assert.ok(start)
  assert.ok(app.all("box").find(n => n.key === "results-track"))
  const results = app.all("col").find(n => n.key === "results")
  results.onScroll({ y: 38, maxY: 38 })
  assert.ok(app.all("box").find(n => n.key === "results-position").pin.top > start.pin.top)
  app.find("Search titles and text…").editor.SetText("Prompt 15")
  assert.equal(app.all("box").find(n => n.key === "results-position"), undefined)
})

test("shelf renders the bottom divider ledge and editing updates or deletes by id", async () => {
  const app = desktop({ revision: 1, prompts: [{ id: "p1", label: "Review", text: "Original" }] })
  await app.command.run()
  const ledge = app.all("divider").find(n => n.key === "shelf-ledge")
  assert.ok(ledge)
  assert.equal(ledge.h, 2)
  app.find("Edit Review").onPress()
  app.find("Prompt text").editor.SetText("Revised body")
  await app.find("Save prompt").onPress()
  assert.equal(app.library.prompts[0].id, "p1")
  assert.equal(app.library.prompts[0].text, "Revised body")
  app.find("Edit Review").onPress()
  app.find("Delete").onPress()
  await app.find("Confirm delete").onPress()
  assert.deepEqual(app.library.prompts, [])
})

test("editor body uses native multiline wrapping without bare single-line mode and focuses on box press", async () => {
  const app = desktop()
  await app.command.run()
  app.find("+ New prompt").onPress()
  const titleField = app.find("Title")
  assert.equal(titleField.w, "full")
  const bodyField = app.find("Prompt text")
  assert.equal(bodyField.multiline, true)
  assert.equal(bodyField.variant, undefined)
  assert.equal(bodyField.w, "full")
  assert.equal(bodyField.minH, 112)
  assert.equal(bodyField.maxH, 190)
  const bodyBox = app.all("frame").find(n => n.key === "prompt-body")
  assert.equal(bodyBox.border, undefined)
  assert.equal(bodyBox.scrollY, undefined)
  bodyBox.onPress()
  assert.equal(app.focus, bodyField.editor)
  bodyField.editor.SetText("Line 1")
  bodyField.onSubmit()
  bodyField.editor.Insert("Line 2\nLine 3")
  assert.equal(bodyField.editor.Text(), "Line 1\nLine 2\nLine 3")
  assert.deepEqual(app.library.prompts, [])
})

test("transient local server wake failures retry without wiping the shelf and recover on window restore or reconnect", async () => {
  const app = desktop({ revision: 1, prompts: [{ id: "p1", label: "Review", text: "Check changes\nLine 2" }] })
  await new Promise(resolve => setImmediate(resolve))

  // Simulate clicking the pill right after un-minimizing/idle while the local sidecar reconnects
  // and its Location registers plugin RPC handlers.
  const wakeResponses = [
    { ok: false, status: 0, error: 'Server "local" is not connected' },
    { ok: false, status: 400, json: { type: "rpc.unavailable", message: "RPC is unavailable: opencode-prompt-shelf" } },
    { ok: true, json: { output: structuredClone(app.library) } },
  ]
  let calls = 0
  app.delays = []
  app.request = () => wakeResponses[Math.min(calls++, wakeResponses.length - 1)]
  await app.pill.run()
  assert.equal(calls, 3)
  assert.deepEqual(app.delays, [100, 250])
  assert.deepEqual(app.labels(), ["Review"])

  // Close the shelf, exhaust all retries on a prolonged outage, then verify restoring visibility
  // or reconnecting automatically recovers without clicking Reload.
  await app.pill.run()
  app.request = () => ({ ok: false, status: 503, error: "HTTP 503" })
  await app.pill.run()
  app.find("Could not load the prompt library. Check that the Prompt Shelf server plugin is running.")
  assert.equal(app.all("button").length, 1)
  assert.equal(app.commands.has("insert-p1"), false)

  app.request = undefined
  await app.setVisible(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(app.labels(), ["Review"])
  assert.equal(app.commands.has("insert-p1"), true)

  // Also verify server.Connected recovery when an open shelf hit an outage.
  app.request = () => ({ ok: false, status: 0, error: "connection refused" })
  await app.find("Review").onPress()
  assert.equal(app.text, "Prefix ")
  app.find("Reload")
  app.request = undefined
  await app.setConnected(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(app.labels(), ["Review"])
})

test("mention providers filter prompts by @prompt: and @ps: prefixes and return literal text", async () => {
  const app = desktop({
    revision: 1,
    prompts: [
      { id: "p1", label: "Review a merge request", text: "Review <URL>.\nFocus on regressions." },
      { id: "p2", label: "Release notes", text: "Summarize\n\nchanges   since the last tag." },
    ],
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(app.mentions.map(m => ({ id: m.id, prefix: m.prefix, label: m.label, icon: m.icon })), [
    { id: "prompts", prefix: "prompt:", label: "Prompt Shelf", icon: "bullet-list" },
    { id: "prompts-short", prefix: "ps:", label: "Prompt Shelf", icon: "bullet-list" },
  ])
  for (const provider of app.mentions) {
    assert.deepEqual(
      provider.query("review", {}).map(item => ({ ...item })),
      [{
        id: "p1",
        label: "Review a merge request",
        description: "Review <URL>. Focus on regressions.",
        text: "Review <URL>.\nFocus on regressions.",
      }],
    )
    assert.equal(provider.query("", {}).length, 2)
    assert.deepEqual(provider.query("nomatch", {}), [])
  }

  // External TUI / cross-window updates sync into @ps:, @prompt:, and palette commands on focus/wake
  // without opening the shelf, unless an unfinished edit is active.
  app.library = {
    revision: 2,
    prompts: [
      { id: "p3", label: "Added in TUI", text: "Fresh from terminal" },
      { id: "p1", label: "Review a merge request", text: "Updated review body" },
    ],
  }
  await app.setWindowFocus(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(app.mentions[1].query("tui", {}).map(i => i.text), ["Fresh from terminal"])
  assert.deepEqual(app.mentions[0].query("review", {}).map(i => i.text), ["Updated review body"])
  assert.ok(app.commands.has("insert-p3"))
  assert.ok(!app.commands.has("insert-p2"))

  // While editing (even with the popover closed), focus wake does not clobber editor state.
  await app.command.run()
  app.find("+ New prompt").onPress()
  app.find("Title").editor.SetText("Draft title")
  app.open = undefined
  let wakeLoads = 0
  app.request = () => { wakeLoads++; return { ok: true, json: { output: app.library } } }
  await app.setWindowFocus(true)
  await app.setVisible(true)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(wakeLoads, 0)
})

test("remote GUI plugin falls back from local target to origin server without retrying local", async () => {
  const app = desktop({ revision: 1, prompts: [{ id: "r1", label: "Remote", text: "From SSH host" }] })
  await new Promise(resolve => setImmediate(resolve))
  const seen = []
  app.request = (method, input, options) => {
    seen.push({ method, server: options?.server })
    if (options?.server === "local") {
      return { ok: false, status: 0, error: 'Remote plugin cannot target server "local"' }
    }
    return { ok: true, json: { output: structuredClone(app.library) } }
  }
  await app.command.run()
  assert.deepEqual(app.labels(), ["Remote"])
  assert.deepEqual(seen, [
    { method: "load", server: "local" },
    { method: "load", server: undefined },
  ])
  // Subsequent requests skip `{ server: "local" }` directly.
  await app.find("Remote").onPress()
  assert.equal(app.text, "Prefix From SSH host")
  assert.deepEqual(seen, [
    { method: "load", server: "local" },
    { method: "load", server: undefined },
    { method: "load", server: undefined },
  ])
})

test("pure GUI helper modules handle filtering, reordering, scroll metrics and transient RPC failures", () => {
  const filter = loadGuiModule("filter.ts", {})
  const scroll = loadGuiModule("scroll.ts", {})
  const rpc = loadGuiModule("rpc.ts", {})
  assert.equal(filter.filterPrompts([{ id: "a", label: "Review", text: "Check" }], "check").length, 1)
  assert.equal(filter.mentionSnippet("  Line 1\n\tLine 2  "), "Line 1 Line 2")
  assert.equal(filter.mentionSnippet("a".repeat(80), 10), "aaaaaaaaa…")
  assert.equal(filter.mentionSnippet("🚀".repeat(12), 10), "🚀".repeat(9) + "…")
  // Spread to normalize the object prototype across vm.runInNewContext realms.
  assert.deepEqual({ ...filter.dropDestination([{ id: "a" }, { id: "b" }], "a", 2) }, { from: 0, to: 1 })
  assert.equal(scroll.thumbMetrics(100, 0, 0), null)
  assert.equal(scroll.sameThumb({ h: 20, top: 4 }, { h: 20, top: 4 }), true)
  assert.equal(scroll.sameThumb({ h: 20, top: 4 }, { h: 20, top: 8 }), false)
  assert.equal(scroll.scrollFraction({ y: 50 }, 100), 0.5)
  assert.equal(rpc.isLocalScopeRejected({ ok: false, status: 0, error: 'Remote plugin cannot target server "local"' }), true)
  assert.equal(rpc.isLocalScopeRejected({ ok: false, status: 0, error: "This app has no local server" }), true)
  assert.equal(rpc.isLocalScopeRejected({ ok: false, status: 0, error: 'Server "local" is not connected' }), false)
  assert.equal(rpc.transientFailure("load", { status: 503 }), true)
  assert.equal(rpc.transientFailure("save", { status: 400, json: { type: "rpc.unavailable" } }), true)
  assert.equal(rpc.transientFailure("save", { status: 409 }), false)
})
