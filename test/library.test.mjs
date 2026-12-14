import assert from "node:assert/strict"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import { runInNewContext } from "node:vm"
import * as gui from "@opencode/plugin/gui"
import { Schema } from "effect"
import { readLibrary, saveLibrary } from "../dist/library.js"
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
  const source = readFileSync(new URL("../dist/gui-experimental.cjs", import.meta.url), "utf8")
  const exports = {}
  const modules = { "@opencode/plugin/gui": gui, effect: { Schema }, "solid-js": {} }
  const require = createRequire(import.meta.url)
  runInNewContext(source, { exports, process, require: id => modules[id] ?? require(id) })
  let api
  exports.default.main({ id: "shelf", provide: (_, methods) => { api = methods } })
  return { ...api, file: join(dir, "prompt-shelf", "library.json") }
}

function terminal() {
  let command
  const field = {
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
    renderer: { currentFocusedRenderable: field },
    ui: {
      dialog: { select: next, confirm: next, prompt: next },
      toast: { show: item => messages.push(item.message) },
    },
  })
  assert.equal(command.bind, "f6")
  return { field, messages, async run(...answers) {
    replies.push(...answers)
    await command.run()
    assert.equal(replies.length, 0)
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

test("migration preserves both libraries and never resurrects deletions", t => {
  const app = desktop(t)
  saveLibrary({ revision: 0, prompts: [{ ...item, id: "two" }] })
  const state = app.load([item])
  assert.deepEqual(Array.from(state.prompts, p => p.label), ["Review", "Review (TUI 1)"])
  app.save({ revision: state.revision, prompts: [] })
  assert.equal(app.load([item]).prompts.length, 0)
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
