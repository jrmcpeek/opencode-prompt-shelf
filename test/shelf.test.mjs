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
function load(saved, document = {}) {
  const source = readFileSync(new URL("../dist/gui-experimental.cjs", import.meta.url), "utf8")
  const exports = {}
  const commands = []
  const sdk = { ...gui, createKeyed: (read, run) => run(read()) }
  document.createElement = element
  runInNewContext(source, {
    exports, document, crypto,
    InputEvent: class { constructor(type, init) { this.type = type; Object.assign(this, init) } },
    require(id) {
      if (id === "solid-js") return { createRenderEffect: fn => fn() }
      if (id === "effect") return { Schema }
      assert.equal(id, "@opencode/plugin/gui")
      return sdk
    },
  })
  const plugin = exports.default
  const spec = plugin.stores.library
  const library = {
    value: Schema.decodeUnknownSync(spec.schema)(saved ?? spec.initial),
    update(mutate) {
      const draft = structuredClone(this.value)
      assert.equal(mutate(draft), undefined)
      this.value = Schema.decodeUnknownSync(spec.schema)(draft)
    },
  }
  const calls = []
  const composer = { insert: text => calls.push(text), focus: () => calls.push("focus") }
  let slot, pill, screen
  plugin.setup({
    stores: { library },
    router: { routing: () => false },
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
    session() {
      screen = { composer }
      return pill.menu({ close() {} })
    },
  }
}

test("create, reload, rename and insert an editable copy", () => {
  const app = load()
  const shelf = app.session()
  find(shelf, "+ New prompt").onclick()
  find(shelf, "Prompt title").value = "My review"
  find(shelf, "Prompt text").value = "Review <URL>\n\nCheck tests."
  find(shelf, "Save prompt").onclick()
  assert.deepEqual(app.calls, [])
  const reopened = load(JSON.parse(JSON.stringify(app.library.value)))
  const second = reopened.session()
  find(second, "Edit My review").onclick()
  assert.equal(find(second, "Prompt text").value, "Review <URL>\n\nCheck tests.")
  find(second, "Prompt title").value = "Updated"
  find(second, "Prompt text").value = "Check <URL>"
  find(second, "Save prompt").onclick()
  assert.equal(find(second, "Edit My review"), undefined)
  assert.deepEqual(reopened.calls, [])
  find(second, "Updated").onclick()
  assert.deepEqual(reopened.calls, ["Check <URL>", "focus"])
  assert.equal(reopened.library.value.prompts.length, 4)
})

test("blank, duplicate, canceled and stale edits leave saved prompts alone", () => {
  const app = load()
  const shelf = app.session()
  const before = structuredClone(app.library.value)
  find(shelf, "Edit Implement issue").onclick()
  find(shelf, "Prompt text").value = " "
  find(shelf, "Save prompt").onclick()
  find(shelf, "Prompt title").value = "review merge request"
  find(shelf, "Prompt text").value = "Replacement"
  find(shelf, "Save prompt").onclick()
  find(shelf, "Cancel").onclick()
  assert.deepEqual(app.library.value, before)
  find(shelf, "Edit Implement issue").onclick()
  app.library.value.prompts[0].text = "Changed in another window"
  find(shelf, "Save prompt").onclick()
  assert.equal(app.library.value.prompts[0].text, "Changed in another window")
  assert.match(find(shelf, "small").textContent, /elsewhere/)
})

test("draft picker inserts literal multiline text without a session", () => {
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
  assert.equal(menu.style["--shelf-rail-limit"], "130px")
  find(menu, "Review merge request").onclick()
  assert.equal(menu.closed, true)
  assert.match(inserted, /<URL>\.\n\n/)
  assert.equal(events.length, 1)
  assert.equal(events[0].type, "input")
  assert.equal(events[0].data, inserted)
  assert.equal(document.activeElement, editor)
  app.session()
  assert.equal(app.slot.render().hidden, true)
  app.commands.find(item => item.id === "insert-implement-issue").run()
  assert.match(app.calls[0], /Implement the issue/)
})

test("dismissing the shelf preserves unsaved work until Save or Cancel", () => {
  const app = load()
  for (const action of ["+ New prompt", "Edit Review merge request"]) {
    const panel = app.session()
    find(panel, action).onclick()
    const name = find(panel, "Prompt title")
    name.value = "Unsaved"
    name.oninput()
    const body = find(panel, "Prompt text")
    body.value = "Work in progress"
    body.oninput()
    const reopened = app.session()
    assert.equal(find(reopened, "Prompt title").value, name.value)
    assert.equal(find(reopened, "Prompt text").value, body.value)
    find(reopened, "Cancel").onclick()
    assert.ok(find(app.session(), action))
    assert.equal(app.library.value.prompts.length, 3)
  }
})

test("searches body text and preserves existing prompts when retiring stars and sort settings", () => {
  const app = load()
  const shelf = app.session()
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
  const panel = reopened.session()
  assert.equal(find(panel, "Sort prompts"), undefined)
  assert.equal(find(panel, "Favorites only"), undefined)
})
test("delete requires confirmation and stale cards cannot insert removed prompts", () => {
  const app = load()
  const shelf = app.session()
  const stale = app.session()
  find(shelf, "Edit Implement issue").onclick()
  find(shelf, "Delete").onclick()
  find(shelf, "Keep prompt").onclick()
  assert.equal(app.library.value.prompts.length, 3)
  find(shelf, "Delete").onclick()
  find(shelf, "Confirm delete").onclick()
  assert.equal(app.library.value.prompts.length, 2)
  find(stale, "Implement issue").onclick()
  assert.deepEqual(app.calls, [])
  assert.equal(find(stale, "Implement issue"), undefined)
  assert.equal(find(load(app.library.value).session(), "Implement issue"), undefined)
})

test("hover instantly previews all the literal text without inserting or submitting", () => {
  const app = load(undefined, { createTextNode: text => ({ text }) })
  const text = "<example>\n".repeat(100)
  app.library.value.prompts[0].text = text
  const shelf = app.session()
  const preview = find(shelf, "Prompt preview")
  assert.equal(preview.hidden, true)
  find(shelf, "Implement issue").onmouseenter()
  assert.equal(preview.hidden, false)
  assert.equal(preview.children[1].text, text)
  shelf.onmouseleave()
  assert.equal(preview.hidden, true)
  assert.deepEqual(app.calls, [])
})

function drag(shelf, source, x, y, edge, columns = 2) {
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
  rail.ondrop(event)
  from.ondragend()
}

test("drops in a column gap, between rows and in the empty last cell match the indicator", () => {
  const app = load()
  const shelf = app.session()
  const ids = () => app.library.value.prompts.map(p => p.label)
  const [a, b, c] = ids()
  drag(shelf, c, 105, 12, "left")
  assert.deepEqual(ids(), [a, c, b])
  drag(shelf, a, 190, 36, "top")
  assert.deepEqual(ids(), [c, a, b])
  drag(shelf, c, 180, 52, "right")
  assert.deepEqual(ids(), [a, b, c])
  drag(shelf, c, 15, 2, "left")
  assert.deepEqual(ids(), [c, a, b])
  assert.deepEqual(load(app.library.value).library.value.prompts, app.library.value.prompts)
  assert.deepEqual(app.calls, [])
})

test("dragging filtered prompts preserves hidden slots and never inserts a prompt", () => {
  const app = load()
  const prompts = () => app.library.value.prompts.map(p => p.label)
  const [first, middle, last] = prompts()
  app.library.value.prompts[0].text = "pick this"
  app.library.value.prompts[2].text = "pick this"
  const shelf = app.session()
  const search = find(shelf, "Search prompts")
  search.value = "pick this"
  search.oninput()
  drag(shelf, first, 10, 68, "bottom", 1)
  assert.deepEqual(prompts(), [last, middle, first])
  drag(shelf, first, 20, 2, "top", 1)
  assert.deepEqual(prompts(), [first, middle, last])
  assert.deepEqual(app.calls, [])
})
test("canceling a drag or losing the target in another window never overwrites stored data", () => {
  const app = load()
  const shelf = app.session()
  const before = structuredClone(app.library.value)
  const from = find(shelf, "Implement issue")
  from.ondragstart({ dataTransfer: { setData() {} } })
  from.ondragend()
  assert.deepEqual(app.library.value, before)
  app.library.value.prompts.pop()
  drag(shelf, "Implement issue", 180, 52, "right")
  assert.deepEqual(app.library.value.prompts, before.prompts.slice(0, 2))
  assert.deepEqual(app.calls, [])
})
