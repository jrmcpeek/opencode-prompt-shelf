import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const manifest = JSON.parse(readFileSync("package.json", "utf8"))
const guiManifest = readFileSync("gui/plugin.toml", "utf8")
const escapedVersion = manifest.version.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
assert.match(guiManifest, new RegExp(`^id = "${manifest.name}"\\r?$`, "m"),
  "gui/plugin.toml id must match package.json name")
assert.match(guiManifest, new RegExp(`^version = "${escapedVersion}"\\r?$`, "m"),
  "gui/plugin.toml version must match package.json version")
assert.match(guiManifest, new RegExp(`^license = "${manifest.license}"\\r?$`, "m"),
  "gui/plugin.toml license must match package.json license")

const output = mkdtempSync(join(tmpdir(), "prompt-shelf-pack-"))
try {
  // Use the same npm CLI on Windows and Linux. Packing runs the real prepack build.
  const report = execFileSync(process.execPath, [
    process.env.npm_execpath, "pack", "--json", "--foreground-scripts=false",
    "--cache", join(output, "cache"), "--pack-destination", output,
  ], { encoding: "utf8" })
  const [pkg] = JSON.parse(report)
  assert.deepEqual(manifest.exports, {
    ".": "./dist/server.js",
    "./gui-experimental": "./gui/plugin.toml",
    "./tui": "./dist/tui.js",
  }, "OpenCode needs all three plugin entry points")

  const expected = [
    "LICENSE", "README.md", "package.json", "dist/library.js",
    "gui/init.ts", "gui/types.ts", "gui/scroll.ts", "gui/filter.ts",
    "gui/rpc.ts", "gui/editor.ts", "gui/browser.ts",
    ...Object.values(manifest.exports).map(path => path.slice(2)),
  ]
  assert.deepEqual(pkg.files.map(file => file.path).sort(), expected.sort(),
    "Unexpected or missing files in the npm package")
  for (const file of pkg.files) assert.ok(file.size > 0, "Empty package file: " + file.path)
  console.log("Verified", pkg.filename, "with", pkg.files.length, "files")
} finally {
  rmSync(output, { recursive: true, force: true })
}
