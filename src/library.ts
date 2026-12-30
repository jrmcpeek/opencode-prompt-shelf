import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

export type Template = { id: string; label: string; text: string }
export type Snapshot = { revision: number; prompts: readonly Template[] }
type FileState = Snapshot & { imported: boolean }

function path() {
  const config = process.env.OPENCODE_CONFIG_DIR ||
    join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode")
  return join(config, "prompt-shelf")
}

function validate(prompts: readonly Template[]) {
  const ids = new Set<string>()
  const labels = new Set<string>()
  if (!Array.isArray(prompts)) throw new Error("Invalid prompt list")
  for (const p of prompts) {
    if (!p || typeof p.id !== "string" || !p.id || typeof p.label !== "string" ||
        !p.label.trim() || typeof p.text !== "string" || !p.text.trim() || ids.has(p.id)) {
      throw new Error("Invalid prompt")
    }
    const key = p.label.trim().toLowerCase()
    if (labels.has(key)) throw new Error("Duplicate prompt title")
    ids.add(p.id)
    labels.add(key)
  }
}

export function readLibrary(): FileState {
  let raw: string
  try {
    raw = readFileSync(join(path(), "library.json"), "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    return { revision: 0, imported: false, prompts: [] }
  }
  const data: FileState = JSON.parse(raw)
  if (!Number.isSafeInteger(data.revision) || data.revision < 1 || typeof data.imported !== "boolean") {
    throw new Error("Invalid Prompt Shelf library")
  }
  validate(data.prompts)
  return data
}

// The exclusive staging file serializes Desktop and TUI writers. Readers only
// see complete snapshots. A stale editor must reopen instead of overwriting.
function commit(change: (current: FileState) => FileState): FileState {
  const directory = path()
  mkdirSync(directory, { recursive: true, mode: 0o700 })
  const stage = join(directory, "library.json.tmp")
  const fd = openSync(stage, "wx", 0o600)
  try {
    let next: FileState
    try {
      const current = readLibrary()
      next = { ...change(current), revision: current.revision + 1 }
      validate(next.prompts)
      writeFileSync(fd, JSON.stringify(next, null, 2) + "\n")
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    renameSync(stage, join(directory, "library.json"))
    return next
  } catch (error) {
    try {
      unlinkSync(stage)
    } catch {}
    throw error
  }
}

export function saveLibrary({ revision, prompts }: Snapshot): Snapshot {
  return commit(current => {
    if (revision !== current.revision) throw new Error("Prompt Shelf changed. Reopen it and try again.")
    return { ...current, prompts }
  })
}
