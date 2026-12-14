import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { runInNewContext } from "node:vm"
import * as gui from "@opencode/plugin/gui"
import { Schema } from "effect"

function element(tag) {
  return {
    tag, children: [], dataset: {},
    style: { setProperty(key, value) { this[key] = value } },
    getBoundingClientRect: () => ({ top: 320 }),
    querySelector(selector) { return find(this, selector) },
    setAttribute(name, value) { this[name] = value },
    append(...nodes) { this.children.push(...nodes) },
    replaceChildren(...nodes) { this.children = nodes },
    hidePopover() { this.closed = true },
    matches() { return false },
    focus() {},
  }
}

function find(root, label) {
  if (root["aria-label"] === label || root.textContent === label || root.tag === label) return root
  for (const child of root.children ?? []) {
    const result = find(child, label)
    if (result) return result
  }
}

// Desktop supplies the GUI SDK and the persisted library to each window.
const tick = () => new Promise(resolve => setImmediate(resolve))
const examples = ["Implement issue", "Review local changes", "Review merge request"].map(label => {
  const id = label.toLowerCase().replaceAll(" ", "-")
  const text = readFileSync(new URL("./fixtures/prompts/" + id + ".md", import.meta.url), "utf8")
    .replaceAll("\r", "").trim()
  return { id, label, text }
})
function load(saved = { prompts: examples }, document = {}) {
  const source = readFileSync(new URL("../dist/gui-experimental.cjs", import.meta.url), "utf8")
  const exports = {}
  const commands = []
  let rerun
  const sdk = { ...gui, createKeyed(read, run) {
    rerun = () => { commands.splice(1); run(read()) }
    rerun()
  } }
  document.createElement = element
  runInNewContext(source, {
    exports, document, crypto,
    InputEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init) } },
    require(id) {
      if (id.startsWith("node:")) return {}
      if (id === "solid-js") return {
        createRenderEffect: fn => fn(),
        createSignal: value => [() => value, next => { value = next; rerun?.() }],
      }
      if (id === "effect") return { Schema }
      assert.equal(id, "@opencode/plugin/gui")
      return sdk
    },
  })
  const plugin = exports.default
  const spec = plugin.stores.library
  const library = {
    value: { revision: 0, ...Schema.decodeUnknownSync(spec.schema)(saved ?? spec.initial) },
    async load() { return this.value },
    async save(next) {
      this.value = structuredClone({ ...next, revision: next.revision + 1 })
      return this.value
    },
  }
  const calls = []
  const composer = { insert: text => calls.push(text), focus: () => calls.push("focus") }
  let slot, pill, screen
  plugin.setup({
    stores: { library },
    toast: { show() {} },
    id: "opencode-prompt-shelf", main: () => library,
    router: { path: () => "/", routing: () => false },
    screen: { current: () => screen },
    add(registry, item) {
      if (registry === gui.ComposerPill) pill = item
      else if (registry === gui.Command) commands.push(item)
      else if (registry === gui.Slot) slot = item
      else assert.fail("Unexpected registry")
    },
  })
  return {
    commands, calls, slot, library,
    async session() {
      screen = { composer }
      const result = pill.menu({ close() {} })
      await tick()
      return result
    },
  }
}

test("create, reload, rename and insert an editable copy", async () => {
  const app = load()
  const shelf = await app.session()
  await find(shelf, "+ New prompt").onclick()
  find(shelf, "Prompt title").value = "My review"
  find(shelf, "Prompt text").value = "Review <URL>\n\nCheck tests."
  await find(shelf, "Save prompt").onclick()
  assert.deepEqual(app.calls, [])
  const reopened = load(JSON.parse(JSON.stringify(app.library.value)))
  const second = await reopened.session()
  await find(second, "Edit My review").onclick()
  assert.equal(find(second, "Prompt text").value, "Review <URL>\n\nCheck tests.")
  find(second, "Prompt title").value = "Updated"
  find(second, "Prompt text").value = "Check <URL>"
  await find(second, "Save prompt").onclick()
  assert.equal(find(second, "Edit My review"), undefined)
  assert.deepEqual(reopened.calls, [])
  await find(second, "Updated").onclick()
  assert.deepEqual(reopened.calls, ["Check <URL>", "focus"])
  assert.equal(reopened.library.value.prompts.length, 4)
})

test("blank, duplicate, canceled and stale edits leave saved prompts alone", async () => {
  const app = load()
  const shelf = await app.session()
  const before = structuredClone(app.library.value)
  await find(shelf, "Edit Implement issue").onclick()
  find(shelf, "Prompt text").value = " "
  await find(shelf, "Save prompt").onclick()
  find(shelf, "Prompt title").value = "review merge request"
  find(shelf, "Prompt text").value = "Replacement"
  await find(shelf, "Save prompt").onclick()
  await find(shelf, "Cancel").onclick()
  assert.deepEqual(app.library.value, before)
  await find(shelf, "Edit Implement issue").onclick()
  app.library.value.prompts[0].text = "Changed in another window"
  await find(shelf, "Save prompt").onclick()
  assert.equal(app.library.value.prompts[0].text, "Changed in another window")
  assert.match(find(shelf, "small").textContent, /elsewhere/)
})

test("draft picker inserts literal multiline text without a session", async () => {
  const events = []
  const editor = {
    checkVisibility: () => true,
    closest: () => null,
    contains: node => node === editor,
    focus() { document.activeElement = editor },
    dispatchEvent(event) { events.push(event) },
  }
  let inserted
  const document = {
    querySelectorAll: () => [editor],
    createTextNode: text => ({ text }),
    getSelection: () => ({ rangeCount: 0, collapse() {} }),
    createRange: () => ({
      startContainer: editor,
      selectNodeContents() {},
      collapse() {},
      insertNode(node) { inserted = node.text },
    }),
  }
  const app = load(undefined, document)
  const root = app.slot.render()
  assert.equal(root.hidden, false)
  const [, trigger, menu] = root.children
  assert.equal(trigger.popoverTargetElement, menu)
  menu.onbeforetoggle({ newState: "open" })
  await tick()
  assert.equal(menu.style["--shelf-rail-limit"], "130px")
  await find(menu, "Review merge request").onclick()
  assert.equal(menu.closed, true)
  assert.match(inserted, /<URL>\.\n\n/)
  assert.equal(events.length, 1)
  assert.equal(events[0].type, "input")
  assert.equal(events[0].data, inserted)
  assert.equal(document.activeElement, editor)
  await app.session()
  assert.equal(app.slot.render().hidden, true)
  await app.commands.find(item => item.id === "insert-implement-issue").run()
  assert.match(app.calls[0], /Implement the issue/)
})

test("dismissing the shelf preserves unsaved work until Save or Cancel", async () => {
  const app = load()
  for (const action of ["+ New prompt", "Edit Review merge request"]) {
    const panel = await app.session()
    await find(panel, action).onclick()
    const name = find(panel, "Prompt title")
    name.value = "Unsaved"
    name.oninput()
    const body = find(panel, "Prompt text")
    body.value = "Work in progress"
    body.oninput()
    const reopened = await app.session()
    assert.equal(find(reopened, "Prompt title").value, name.value)
    assert.equal(find(reopened, "Prompt text").value, body.value)
    await find(reopened, "Cancel").onclick()
    assert.ok(find(await app.session(), action))
    assert.equal(app.library.value.prompts.length, 3)
  }
})

test("searches body text and preserves existing prompts when retiring stars and sort settings", async () => {
  const app = load()
  const shelf = await app.session()
  const search = find(shelf, "Search prompts")
  search.value = "REGRESSIONS"
  search.oninput()
  assert.ok(find(shelf, "Review local changes"))
  assert.equal(find(shelf, "Implement issue"), undefined)
  const saved = structuredClone(app.library.value)
  saved.sort = "Z–A"
  saved.prompts[0].favorite = true
  const reopened = load(saved)
  assert.deepEqual(reopened.library.value.prompts, app.library.value.prompts)
  const panel = await reopened.session()
  assert.equal(find(panel, "Sort prompts"), undefined)
  assert.equal(find(panel, "Favorites only"), undefined)
})
test("delete requires confirmation and stale cards cannot insert removed prompts", async () => {
  const app = load()
  const shelf = await app.session()
  const stale = await app.session()
  await find(shelf, "Edit Implement issue").onclick()
  await find(shelf, "Delete").onclick()
  await find(shelf, "Keep prompt").onclick()
  assert.equal(app.library.value.prompts.length, 3)
  await find(shelf, "Delete").onclick()
  await find(shelf, "Confirm delete").onclick()
  assert.equal(app.library.value.prompts.length, 2)
  await find(stale, "Implement issue").onclick()
  assert.deepEqual(app.calls, [])
  assert.equal(find(stale, "Implement issue"), undefined)
  assert.equal(find(await load(app.library.value).session(), "Implement issue"), undefined)
})

test("hover instantly previews all the literal text without inserting or submitting", async () => {
  const app = load(undefined, { createTextNode: text => ({ text }) })
  const text = "<example>\n".repeat(100)
  app.library.value.prompts[0].text = text
  const shelf = await app.session()
  const preview = find(shelf, "Prompt preview")
  assert.equal(preview.hidden, true)
  find(shelf, "Implement issue").onmouseenter()
  assert.equal(preview.hidden, false)
  assert.equal(preview.children[1].text, text)
  shelf.onmouseleave()
  assert.equal(preview.hidden, true)
  assert.deepEqual(app.calls, [])
})

async function drag(shelf, source, x, y, edge, columns = 2) {
  const from = find(shelf, source)
  const rail = find(shelf, "div")
  rail.children.forEach((item, index) => {
    const left = index % columns * 110
    const top = Math.floor(index / columns) * 40
    item.getBoundingClientRect = () => ({ left, top, right: left + 100, bottom: top + 32, height: 32, width: 100 })
  })
  const event = { clientX: x, clientY: y, dataTransfer: { setData() {} }, preventDefault() {}, stopPropagation() {} }
  from.ondragstart(event)
  rail.ondragover(event)
  assert.equal(event.dataTransfer.dropEffect, "move")
  assert.equal(rail.children.find(item => item.dataset.drop)?.dataset.drop, edge)
  await rail.ondrop(event)
  from.ondragend()
}

test("drops in a column gap, between rows and in the empty last cell match the indicator", async () => {
  const app = load()
  const shelf = await app.session()
  const ids = () => app.library.value.prompts.map(p => p.label)
  const [a, b, c] = ids()
  await drag(shelf, c, 105, 12, "left")
  assert.deepEqual(ids(), [a, c, b])
  await drag(shelf, a, 190, 36, "top")
  assert.deepEqual(ids(), [c, a, b])
  await drag(shelf, c, 180, 52, "right")
  assert.deepEqual(ids(), [a, b, c])
  await drag(shelf, c, 15, 2, "left")
  assert.deepEqual(ids(), [c, a, b])
  assert.deepEqual(load(app.library.value).library.value.prompts, app.library.value.prompts)
  assert.deepEqual(app.calls, [])
})

test("dragging filtered prompts preserves hidden slots and never inserts a prompt", async () => {
  const app = load()
  const prompts = () => app.library.value.prompts.map(p => p.label)
  const [first, middle, last] = prompts()
  app.library.value.prompts[0].text = "pick this"
  app.library.value.prompts[2].text = "pick this"
  const shelf = await app.session()
  const search = find(shelf, "Search prompts")
  search.value = "pick this"
  search.oninput()
  await drag(shelf, first, 10, 68, "bottom", 1)
  assert.deepEqual(prompts(), [last, middle, first])
  await drag(shelf, first, 20, 2, "top", 1)
  assert.deepEqual(prompts(), [first, middle, last])
  assert.deepEqual(app.calls, [])
})
test("canceling a drag or losing the target in another window never overwrites stored data", async () => {
  const app = load()
  const shelf = await app.session()
  const before = structuredClone(app.library.value)
  const from = find(shelf, "Implement issue")
  from.ondragstart({ dataTransfer: { setData() {} } })
  from.ondragend()
  assert.deepEqual(app.library.value, before)
  app.library.value.prompts.pop()
  await drag(shelf, "Implement issue", 180, 52, "right")
  assert.deepEqual(app.library.value.prompts, before.prompts.slice(0, 2))
  assert.deepEqual(app.calls, [])
})

test("reopening during save waits for the original write and preserves edits on failure", async () => {
  const app = load(null)
  const panel = await app.session()
  assert.equal(find(panel, "div").textContent, "Create your first prompt.")
  await find(panel, "+ New prompt").onclick()
  for (const field of ["Prompt title", "Prompt text"]) {
    const input = find(panel, field)
    input.value = "Unsaved"
    input.oninput()
  }
  let reject
  app.library.save = () => new Promise((_, fail) => { reject = fail })
  const saving = find(panel, "Save prompt").onclick()
  assert.equal(panel.inert, true)
  const reopened = await app.session()
  assert.equal(find(reopened, "Save prompt"), undefined)
  reject(new Error("Write failed"))
  await saving
  await tick()
  assert.equal(panel.inert, false)
  assert.equal(find(reopened, "Prompt text").value, "Unsaved")
})

test("a TUI deletion while the shelf is open prevents stale insertion", async () => {
  const app = load()
  const panel = await app.session()
  app.library.value = { revision: 1, prompts: [] }
  await find(panel, "Implement issue").onclick()
  assert.deepEqual(app.calls, [])
  assert.equal(find(panel, "Implement issue"), undefined)
})

test("F6 activates only the current shelf and leaves the draft untouched", async () => {
  const clicked = []
  const button = id => ({
    checkVisibility: () => true,
    closest: () => null,
    click: () => clicked.push(id),
  })
  let editors = [button("editor")]
  const app = load(undefined, {
    querySelectorAll(selector) {
      if (selector.includes("composer-editor")) return editors
      if (selector === "[data-prompt-shelf-trigger]") return [button("draft")]
      assert.equal(selector, '[data-slot="session-plugin-pill"][aria-label="Prompt Shelf"]')
      return [button("session")]
    },
  })
  await tick()
  const open = app.commands.find(command => command.bind === "f6")
  open.run()
  editors = []
  open.run()
  await app.session()
  open.run()
  assert.deepEqual(clicked, ["draft", "session"])
  assert.deepEqual(app.calls, [])
})

test("keyboard search targets only the first match and ignores IME confirmation", async () => {
  const app = load()
  const panel = await app.session()
  const search = find(panel, "Search prompts")
  search.value = "merge"
  search.oninput()
  const first = find(panel, "Review merge request")
  first.click = first.onclick
  first.focus = () => { first.focused = true }
  const event = { preventDefault() {}, stopPropagation() {} }
  search.onkeydown({ ...event, key: "ArrowDown" })
  assert.equal(first.focused, true)
  search.onkeydown({ ...event, key: "Enter", isComposing: true })
  await tick()
  assert.deepEqual(app.calls, [])
  search.onkeydown({ ...event, key: "Enter" })
  await tick()
  assert.match(app.calls[0], /Review the merge request/)
  assert.equal(app.calls.length, 2)
})

test("closing a picker during refresh cancels the pick and simultaneous clicks do not race", async () => {
  const app = load()
  const panel = await app.session()
  const card = find(panel, "Implement issue")
  let reads = 0, finish
  app.library.load = () => {
    reads++
    return new Promise(resolve => { finish = resolve })
  }
  const first = card.onclick()
  const second = find(panel, "Review local changes").onclick()
  assert.equal(reads, 1)
  card.isConnected = false
  finish(app.library.value)
  await Promise.all([first, second])
  assert.deepEqual(app.calls, [])
})
