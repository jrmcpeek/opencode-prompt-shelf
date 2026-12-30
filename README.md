# Prompt Shelf

[![CI](https://github.com/jrmcpeek/opencode-prompt-shelf/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jrmcpeek/opencode-prompt-shelf/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/opencode-prompt-shelf)](https://www.npmjs.com/package/opencode-prompt-shelf)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/jrmcpeek/opencode-prompt-shelf/blob/main/LICENSE)

Save prompts you use often and insert an editable copy into OpenCode Desktop, Web, or the terminal UI (TUI). **F8** opens the same library on that server. Prompt Shelf never sends a message.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/desktop-shelf.png" width="598" alt="Desktop shelf with eight saved prompts, including reviewing a merge request, explaining a failing build and drafting release notes.">

A new library starts empty. To try it, save this as **Review a merge request**.

> Review the changes at `<URL>`. Focus on regressions and missing tests. For each finding, include the file, the trigger and the consequence.

Next time, press **F8**, type `review` and press **Enter** — or type `@prompt:review` (or `@ps:review`) mid-draft on Desktop/Web, or run `/prompt review` in the TUI. Replace `<URL>` in the draft. Add a one-off instruction like “Check the database migration first” and send when ready. The saved prompt stays the same. Markdown and placeholders are inserted literally.

## Install

Targets **OpenCode 2.7.0 and later** (for OpenCode 2.6.4–2.6.7, pin `opencode-prompt-shelf@0.5.0`; for OpenCode 2.6.0–2.6.3, pin `opencode-prompt-shelf@0.4.1`; for OpenCode 2.5.x, pin `opencode-prompt-shelf@0.3.0`). To install from npm for Desktop, Web, and the TUI, run

```sh
opencode plugin add opencode-prompt-shelf@latest
```

Alternatively, add the package name to the existing `plugins` array in `~/.config/opencode/opencode.jsonc` or `opencode.json`. Keep your other plugins. If you previously installed from a checkout or local tarball, replace the old path with the package name to avoid loading two copies.

```json
{
  "plugins": ["opencode-prompt-shelf@latest"]
}
```

For a TUI-only installation, use `~/.config/opencode/cli.json` instead. Use `@latest` for automatic updates or `opencode-prompt-shelf@0.6.0` to pin this release.

Restart OpenCode and approve Prompt Shelf when prompted on Desktop or Web (`server-rpc` allows the UI to call the Prompt Shelf library service). Focus a chat draft and press **F8**. Choose **+ New prompt** to save your first prompt. You can add, edit and delete prompts without rebuilding.

## Using Prompt Shelf

| Action | Desktop / Web | TUI |
| --- | --- | --- |
| Open the shelf | F8, click Prompt Shelf, or composer `+` menu | F8 or `/prompt` |
| Quick insert | Type `@prompt:<query>` or `@ps:<query>` inline, or choose **Prompt Shelf ·** in the command palette | `/prompt <query>` |
| Search | Type part of the title or body | Type part of the title (or body with `/prompt`) |
| Choose a prompt | Down to the first match, then Tab through controls | Up and Down |
| Preview | Hover over a title or focus it and press F2 | F2 on a highlighted title |
| Insert a copy | Enter in search for the first match, or click a title | Enter in the picker or preview |
| Leave preview | Escape or move the pointer outside the shelf | F2 returns to the list, Escape closes the shelf |

### Desktop and Web

Click **Prompt Shelf** above the composer in a new or existing chat, or choose **Prompt Shelf** from the composer **+** menu. You can also type `@prompt:` or `@ps:` (for example `@ps:review`) anywhere in a draft to filter and insert a saved prompt inline, run **Open Prompt Shelf** from the command palette, or change F8 in **Settings → Shortcuts**. To insert directly from the palette, choose **Prompt Shelf ·** followed by a prompt title. The host inserts at the last cursor position, scrolls the caret into view, or appends when no cursor is available.

Search for `review` and hover over **Review a merge request** to read it before inserting it. Move the pointer into the preview to scroll or select text.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/desktop-preview.png" width="597" alt="Desktop search results for review with the merge request prompt previewed above two matching titles.">

Choose **+ New prompt** or **Edit** beside a title. Enter a title and text, then choose **Save prompt**. New prompts appear first. Closing the shelf preserves unfinished edits in that window until you save, cancel or reload the plugin.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/desktop-editor.png" width="596" alt="Editing the saved Implement an issue prompt with instructions to follow repository instructions, preserve unrelated changes and add regression coverage.">

- **Reorder** — Drag a title to the blue line or focus it and press **Alt+Left** or **Alt+Right**. Changes save automatically. When filtering, hidden prompts keep their positions.
- **Delete** — Choose **Edit → Delete → Confirm delete**. **Keep prompt** returns to the editor.

### TUI

Clear any selected draft text and press **F8** (or run `/prompt`). Highlight a title and press **Enter** to insert it or **F2** to read it first. Passing a query like `/prompt review` inserts an exact or unique match immediately, or opens the picker filtered to the matching prompts.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/tui-picker.png" width="562" alt="Terminal picker with Review a merge request highlighted and actions to create or manage prompts.">

In preview, use the arrow keys or **Page Up** and **Page Down** to scroll. **F2** returns to the list with the same prompt highlighted.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/tui-preview.png" width="562" alt="Terminal preview of the merge request prompt with keys to scroll, go back, insert or close.">

- **+ New prompt** preloads the current draft. Review it before saving it across projects.
- **Manage prompts** lets you edit a prompt, replace its text with the draft, move it to the top or delete it.
- If a save fails after you enter text, press **F8** and choose **Recover unsaved prompt as new** before closing the TUI.

## Storage and privacy

Desktop, Web, and the TUI share one **plaintext** file across projects on the server where Prompt Shelf is installed. When installed on a remote SSH host or `opencode serve` instance (OpenCode 2.7.0+), Desktop and Web load Prompt Shelf from that server and share the remote host’s library with a TUI running there. A local-only Desktop install continues to use your local library even in SSH tabs. Avoid saving credentials or other secrets. Refocus the window or reopen the shelf to pick up changes from another client.

The server plugin registers read and write methods with OpenCode. Clients with access to that server’s plugin RPC can read and replace its library. Only enable the server plugin on a server you trust and whose users may share the library. Turning off the Desktop UI alone leaves the server methods enabled.

| Configuration | Library file |
| --- | --- |
| Default | `~/.config/opencode/prompt-shelf/library.json` |
| `XDG_CONFIG_HOME` set | `$XDG_CONFIG_HOME/opencode/prompt-shelf/library.json` |
| `OPENCODE_CONFIG_DIR` set (highest priority) | `$OPENCODE_CONFIG_DIR/prompt-shelf/library.json` |

Back up `library.json` to preserve your prompts and their order. To uninstall, remove the plugin entry from the configuration and restart OpenCode. Your library stays on disk. Switching off the plugin in **Settings → Extensions → Plugins** disables only the Desktop UI.

## Troubleshooting

**F8 does nothing.** Focus a writable chat draft. On Desktop or Web, check **Settings → Extensions → Plugins** for the active server (remote servers require Prompt Shelf to be installed on that server and approved once). If you upgraded from a Desktop-only build, restart the background service with `opencode service restart` and reopen the TUI. This briefly disconnects other clients.

**The two libraries look different.** Check that both clients connect to the same server and use the same config directory. Each machine has its own library.

**A save fails.** If another client changed the library, copy your edits before reopening the prompt. If saves keep failing after an interruption, close all OpenCode clients, back up the entire `prompt-shelf` directory and inspect both `library.json` and `library.json.tmp`. Move the temporary file aside only after confirming no writer is running. The last successful save remains in `library.json`. If it is missing or damaged, recover a valid copy before restarting.

### Compatibility

The [Desktop GUI API](https://opencode.ai/docs/build/plugins/gui/) is experimental (contract `1.23` in OpenCode 2.7.0). Prompt Shelf uses **F8** by default to avoid conflicting with OpenCode’s built-in **F6** landmark navigation.

## Development

### Install from a checkout

Use Node.js 26.4 or newer for the OpenTUI test renderer. Run `npm ci` and `npm test` from the repository root, then point your `plugins` entry in `~/.config/opencode/opencode.jsonc` to the absolute path of the checkout (using forward slashes on Windows, for example `C:/path/to/opencode-prompt-shelf`) and restart OpenCode. Editing `gui/*.ts` can trigger a fresh capability approval on Desktop.

### Build and package

- `npm run build` compiles the server and TUI and type-checks the zero-build Desktop TypeScript modules.
- `npm run dev` watches the server and TUI source. Desktop loads `gui/init.ts` and its sibling modules directly.
- `npm test` builds, verifies the packed file list and manifest metadata, and runs the tests. CI runs the same checks on Windows and Linux.
- `npm pack` builds and writes a local tarball for installation testing.

## License

[MIT](https://github.com/jrmcpeek/opencode-prompt-shelf/blob/main/LICENSE)
