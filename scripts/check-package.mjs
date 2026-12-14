import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const manifest = JSON.parse(readFileSync("package.json", "utf8"))
const output = mkdtempSync(join(tmpdir(), "prompt-shelf-pack-"))
try {
  // Use the same npm CLI on Windows and Linux. Packing runs the real prepack build.
  const report = execFileSync(process.execPath, [
    process.env.npm_execpath, "pack", "--json", "--foreground-scripts=false", "--pack-destination", output,
  ], { encoding: "utf8" })
  const [pkg] = JSON.parse(report)
  assert.deepEqual(manifest.exports, {
    "./gui-experimental": "./dist/gui-experimental.cjs",
    "./tui": "./dist/tui.js",
  }, "OpenCode needs both plugin entry points")

  const expected = [
    "LICENSE", "README.md", "package.json", "dist/library.js",
    ...Object.values(manifest.exports).map(path => path.slice(2)),
  ]
  assert.deepEqual(pkg.files.map(file => file.path).sort(), expected.sort(),
    "Unexpected or missing files in the npm package")
  for (const file of pkg.files) assert.ok(file.size > 0, "Empty package file: " + file.path)
  console.log("Verified", pkg.filename, "with", pkg.files.length, "files")
} finally {
  rmSync(output, { recursive: true, force: true })
}
