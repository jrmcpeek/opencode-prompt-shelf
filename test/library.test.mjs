import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import { readLibrary, saveLibrary } from "../dist/library.js"
import { TextareaRenderable } from "@opentui/core"
import { createTestRenderer } from "@opentui/core/testing"
import tui from "../dist/tui.js"

function desktop(t) {
  const dir = mkdtempSync(join(tmpdir(), "shelf-"))
  const previous = process.env.OPENCODE_CONFIG_DIR
  process.env.OPENCODE_CONFIG_DIR = dir
  t.after(() => {
    if (previous === undefined) delete process.env.OPENCODE_CONFIG_DIR
    else process.env.OPENCODE_CONFIG_DIR = previous
    rmSync(dir, { recursive: true, force: true })
  })
  return {
    load(seed = []) {
      const current = readLibrary()
      return seed.length && !current.revision ? saveLibrary({ revision: 0, prompts: seed }) : current
    },
    save: saveLibrary,
    file: join(dir, "prompt-shelf", "library.json"),
  }
}

function terminal(host = {}) {
  let command
  const field = host.field ?? {
    traits: { owner: "opencode", role: "prompt" },
    plainText: "Prefix ",
    insertText(text) { this.plainText += text },
  }
  const messages = []
  const replies = []
  function next(input) {
    const reply = replies.shift()
    return typeof reply === "function" ? reply(input) : reply
  }
  tui.setup({
    keymap: { layer: layer => { command = layer().commands[0] } },
    renderer: host.renderer ?? { currentFocusedRenderable: field },
    theme: { surface: () => ({ text: {} }) },
    ui: {
      dialog: { ...host.dialog, select: next, confirm: next, prompt: next },
      toast: { show: item => messages.push(item.message) },
    },
  })

  assert.equal(command.bind, "f8")
  assert.deepEqual(command.slash, { name: "prompt", arguments: true })
  return { field, messages, async run(...answers) {
    replies.push(...answers)
    await command.run()
    assert.equal(replies.length, 0, messages.join(", "))
  }, async slash(input, ...answers) {
    replies.push(...answers)
    await command.run(input)
    assert.equal(replies.length, 0, messages.join(", "))
  } }
}

const item = { id: "one", label: "Review", text: "Review <URL>\nCheck tests" }

test("clean install and shared Desktop / TUI create, insert, edit, reorder and delete", async t => {
  const app = desktop(t)
  const cli = terminal()
  assert.equal(app.load([]).prompts.length, 0)
  await cli.run("new", "Review", item.text)
  const state = app.load([])
  const id = state.prompts[0].id
  assert.equal(state.prompts[0].text, item.text)
  app.save({ revision: state.revision, prompts: [{ ...item, label: "Other" }, { ...item, id }] })
  await cli.run("insert:" + id)
  assert.equal(cli.field.plainText, "Prefix " + item.text)
  await cli.run("manage", id, "edit", "Edited", "Changed")
  await cli.run("manage", id, "first")
  assert.equal(app.load([]).prompts[0].text, "Changed")
  await cli.run("manage", id, "delete", false)
  assert.equal(app.load([]).prompts.length, 2)
  await cli.run("manage", id, "delete", true)
  assert.equal(app.load([]).prompts.length, 1)
})

test("existing library files retain disk format compatibility across upgrades and downgrades", t => {
  const app = desktop(t)
  mkdirSync(dirname(app.file), { recursive: true })
  writeFileSync(app.file, JSON.stringify({ revision: 3, imported: true, prompts: [item] }, null, 2) + "\n")
  const loaded = readLibrary()
  assert.equal(loaded.revision, 3)
  assert.equal(loaded.imported, true)
  assert.deepEqual(loaded.prompts, [item])
  app.save({ revision: 3, prompts: [] })
  const raw = JSON.parse(readFileSync(app.file, "utf8"))
  assert.equal(raw.revision, 4)
  assert.equal(raw.imported, true)
  assert.deepEqual(raw.prompts, [])
})

test("stale, interrupted and malformed writes leave existing data intact", t => {
  const app = desktop(t)
  const state = app.load([item])
  assert.throws(() => saveLibrary({ revision: 0, prompts: [] }), /changed/)
  writeFileSync(app.file + ".tmp", "pending")
  assert.throws(() => app.save(state), { code: "EEXIST" })
  assert.equal(readFileSync(app.file + ".tmp", "utf8"), "pending")
  assert.deepEqual(readLibrary().prompts, [item])
  rmSync(app.file + ".tmp")
  writeFileSync(app.file, "{")
  assert.throws(() => saveLibrary(state), SyntaxError)
  assert.equal(readFileSync(app.file, "utf8"), "{")
})

test("TUI refuses shell mode, changed drafts and stale selections", async t => {
  const app = desktop(t)
  const state = app.load([item])
  const cli = terminal()
  cli.field.traits.status = "SHELL"
  await cli.run()
  assert.match(cli.messages.pop(), /Focus/)
  delete cli.field.traits.status
  await cli.run(() => { cli.field.plainText = "Changed"; return "insert:one" })
  await cli.run(() => { app.save({ revision: state.revision, prompts: [] }); return "insert:one" })
  assert.equal(cli.field.plainText, "Changed")
})

test("failed TUI edits can be recovered as a new prompt without overwriting", async t => {
  const app = desktop(t)
  app.load([item])
  const cli = terminal()
  await cli.run("new", "Review", "Unsaved")
  assert.match(cli.messages.pop(), /recover/)
  await cli.run("discard", false)
  await cli.run("new", "Another", ({ value }) => value)
  assert.equal(app.load([]).prompts[0].text, "Unsaved")
  assert.deepEqual(readLibrary().prompts[1], item)
})

test("F2 previews and scrolls literal text, returns to the selection and inserts only on Enter", async t => {
  const app = desktop(t)
  const text = "**Review** <URL>\n" + "more text\n".repeat(40) + "Last line"
  app.load([{ ...item, text }])
  const screen = await createTestRenderer({ width: 60, height: 18 })
  t.after(() => screen.dispose())
  let box, close
  const { renderer } = screen
  const field = new TextareaRenderable(renderer, { height: 1 })

  renderer.root.add(field)
  field.focus()
  field.insertText("Prefix ")
  Object.assign(field.traits, { owner: "opencode", role: "prompt" })
  const dialog = {
    show(render, onClose) {
      close = onClose
      box = render()
      screen.renderer.root.add(box)
    },
    set() {},
    clear() {
      box.destroyRecursively()
      field.focus()
      close()
    },
  }
  const cli = terminal({ renderer, dialog, field })
  function peek({ actions }) {
    assert.equal(actions[0].bind, "f2")
    actions[0].onTrigger("insert:one")
  }
  const first = cli.run(peek, ({ current }) => { assert.equal(current, "insert:one") })
  await screen.flush()
  assert.match(screen.captureCharFrame(), /\*\*Review\*\* <URL>/)
  assert.doesNotMatch(screen.captureCharFrame(), /Last line/)
  screen.mockInput.pressKey("END")
  await screen.flush()
  assert.match(screen.captureCharFrame(), /Last line/)
  screen.mockInput.pressKey("F2")
  await first
  dialog.clear()
  assert.equal(cli.field.plainText, "Prefix ")
  const blocked = cli.run(peek)
  await screen.flush()
  field.hasSelection = () => true
  screen.mockInput.pressEnter()
  await blocked
  assert.equal(field.plainText, "Prefix ")
  assert.match(cli.messages.pop(), /cursor/)
  delete field.hasSelection
  const second = cli.run(peek)
  await screen.flush()
  screen.mockInput.pressEnter()
  await second
  assert.equal(cli.field.plainText, "Prefix " + text)
})

test("TUI protects selected draft text on direct insertion", async t => {
  desktop(t).load([item])
  const cli = terminal()
  cli.field.hasSelection = () => true
  await cli.run("insert:one")
  assert.equal(cli.field.plainText, "Prefix ")
  assert.match(cli.messages.pop(), /cursor/)
})

test("the server RPC and TUI storage share revisions and reject stale or invalid writes", async t => {
  desktop(t)
  const { default: server } = await import("../dist/server.js")
  let rpc
  await server.setup({ rpc: { register(definition, handlers) {
    assert.equal(definition.id, "opencode-prompt-shelf")
    rpc = handlers
  } } })
  const empty = await rpc.load()
  assert.deepEqual(empty, { revision: 0, prompts: [] })
  const saved = await rpc.save({ ...empty, prompts: [{ ...item, id: "", label: "  Review  " }] })
  assert.ok(saved.prompts[0].id)
  assert.equal(saved.prompts[0].label, "Review")
  assert.deepEqual(readLibrary().prompts, saved.prompts)
  await assert.rejects(rpc.save(empty))
  await assert.rejects(rpc.save({ ...saved, prompts: [item, item] }))
  saveLibrary({ revision: saved.revision, prompts: [] })
  assert.deepEqual(await rpc.load(), { revision: 2, prompts: [] })
})

test("TUI /prompt slash command inserts direct matches, filters ambiguous matches and reports misses", async t => {
  desktop(t).load([
    { id: "a", label: "Review PR", text: "Review PR changes" },
    { id: "b", label: "Review local", text: "Review local diff" },
    { id: "c", label: "Release notes", text: "Draft release notes" },
  ])
  const cli = terminal()
  await cli.slash("release")
  assert.equal(cli.field.plainText, "Prefix Draft release notes")

  cli.field.plainText = "Prefix "
  await cli.slash("review pr")
  assert.equal(cli.field.plainText, "Prefix Review PR changes")

  cli.field.plainText = "Prefix "
  await cli.slash("missing")
  assert.equal(cli.field.plainText, "Prefix ")
  assert.match(cli.messages.pop(), /No saved prompt matched/)

  await cli.slash("review", ({ options }) => {
    const inserts = options.filter(o => o.value.startsWith("insert:"))
    assert.deepEqual(inserts.map(o => o.title), ["Review PR", "Review local"])
    return "insert:b"
  })
  assert.equal(cli.field.plainText, "Prefix Review local diff")

  cli.field.plainText = "Prefix "
  cli.field.hasSelection = () => true
  await cli.slash("release")
  assert.equal(cli.field.plainText, "Prefix ")
  assert.match(cli.messages.pop(), /cursor/)
})
