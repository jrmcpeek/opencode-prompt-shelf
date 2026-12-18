# Prompt Shelf

[![CI](https://github.com/jrmcpeek/opencode-prompt-shelf/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/jrmcpeek/opencode-prompt-shelf/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/opencode-prompt-shelf)](https://www.npmjs.com/package/opencode-prompt-shelf)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](https://github.com/jrmcpeek/opencode-prompt-shelf/blob/main/LICENSE)

Save prompts you use often and insert an editable copy into OpenCode Desktop or the terminal UI (TUI). **F6** opens the same local library in either client. Prompt Shelf never sends a message.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/desktop-shelf.png" width="598" alt="Desktop shelf with eight saved prompts, including reviewing a merge request, explaining a failing build and drafting release notes.">

A new library starts empty. To try it, save this as **Review a merge request**.

> Review the changes at `<URL>`. Focus on regressions and missing tests. For each finding, include the file, the trigger and the consequence.

Next time, press **F6**, type `review` and press **Enter**. Replace `<URL>` in the draft. Add a one-off instruction like “Check the database migration first” and send when ready. The saved prompt stays the same. Markdown and placeholders are inserted literally.

## Install

Targets **OpenCode 2.6.0 and later** (for OpenCode 2.5.x, pin `opencode-prompt-shelf@0.3.0`). To install from npm for Desktop and the local TUI, run

```sh
opencode plugin add opencode-prompt-shelf@latest
```

Alternatively, add the package name to the existing `plugins` array in `~/.config/opencode/opencode.jsonc` or `opencode.json`. Keep your other plugins. If you previously installed from a checkout or local tarball, replace the old path with the package name to avoid loading two copies.

```json
{
  "plugins": ["opencode-prompt-shelf@latest"]
}
```

For a TUI-only installation, use `~/.config/opencode/cli.json` instead. Use `@latest` for automatic updates or `opencode-prompt-shelf@0.4.1` to pin this release.

Restart OpenCode and approve Prompt Shelf when prompted on Desktop (`server-write` allows Desktop to call the local library service). Focus a chat draft and press **F6**. Choose **+ New prompt** to save your first prompt. You can add, edit and delete prompts without rebuilding.

## Using Prompt Shelf

| Action | Desktop | TUI |
| --- | --- | --- |
| Open the shelf | F6 or click Prompt Shelf | F6 |
| Search | Type part of the title or body | Type part of the title |
| Choose a prompt | Down to the first match, then Tab through controls | Up and Down |
| Preview | Hover over a title or focus it and press F2 | F2 on a highlighted title |
| Insert a copy | Enter in search for the first match, or click a title | Enter in the picker or preview |
| Leave preview | Escape or move the pointer outside the shelf | F2 returns to the list, Escape closes the shelf |

### Desktop

Click **Prompt Shelf** above the composer in a new or existing chat. You can also run **Open Prompt Shelf** from the command palette or change F6 in **Settings → Shortcuts**. To insert directly, choose **Prompt Shelf ·** followed by a prompt title in the command palette. The host inserts at the last cursor position or appends when no cursor is available.

Search for `review` and hover over **Review a merge request** to read it before inserting it. Move the pointer into the preview to scroll or select text.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/desktop-preview.png" width="597" alt="Desktop search results for review with the merge request prompt previewed above two matching titles.">

Choose **+ New prompt** or **Edit** beside a title. Enter a title and text, then choose **Save prompt**. New prompts appear first. Closing the shelf preserves unfinished edits in that window until you save, cancel or reload the plugin.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/desktop-editor.png" width="596" alt="Editing the saved Implement an issue prompt with instructions to follow repository instructions, preserve unrelated changes and add regression coverage.">

- **Reorder** — Drag a title to the blue line or focus it and press **Alt+Left** or **Alt+Right**. Changes save automatically. When filtering, hidden prompts keep their positions.
- **Delete** — Choose **Edit → Delete → Confirm delete**. **Keep prompt** returns to the editor.

### TUI

Clear any selected draft text and press **F6**. Highlight a title and press **Enter** to insert it or **F2** to read it first.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/tui-picker.png" width="562" alt="Terminal picker with Review a merge request highlighted and actions to create or manage prompts.">

In preview, use the arrow keys or **Page Up** and **Page Down** to scroll. **F2** returns to the list with the same prompt highlighted.

<img src="https://raw.githubusercontent.com/jrmcpeek/opencode-prompt-shelf/main/docs/screenshots/tui-preview.png" width="562" alt="Terminal preview of the merge request prompt with keys to scroll, go back, insert or close.">

- **+ New prompt** preloads the current draft. Review it before saving it across projects.
- **Manage prompts** lets you edit a prompt, replace its text with the draft, move it to the top or delete it.
- If a save fails after you enter text, press **F6** and choose **Recover unsaved prompt as new** before closing the TUI.

## Storage and privacy

Desktop and the TUI share one **plaintext** file across projects on the same machine. Desktop uses its own local server even in an SSH tab. A TUI running on the remote host uses a separate library. Avoid saving credentials or other secrets. Reopen the shelf to see changes from the other client.

The server plugin registers read and write methods with OpenCode. Clients with access to that server’s plugin RPC can read and replace its library. Only enable the server plugin on a server you trust and whose users may share the library. Turning off the Desktop UI alone leaves the server methods enabled.

| Configuration | Library file |
| --- | --- |
| Default | `~/.config/opencode/prompt-shelf/library.json` |
| `XDG_CONFIG_HOME` set | `$XDG_CONFIG_HOME/opencode/prompt-shelf/library.json` |
| `OPENCODE_CONFIG_DIR` set (highest priority) | `$OPENCODE_CONFIG_DIR/prompt-shelf/library.json` |

Back up `library.json` to preserve your prompts and their order. To uninstall, remove the plugin entry from the configuration and restart OpenCode. Your library stays on disk. Switching off the plugin in **Settings → Extensions → Plugins** disables only the Desktop UI.

## Troubleshooting

**F6 does nothing.** Focus a writable chat draft. On Desktop, check **Settings → Extensions → Plugins**. If you upgraded from a Desktop-only build, restart the background service with `opencode service restart` and reopen the TUI. This briefly disconnects other clients.

**The two libraries look different.** Check that both clients run on the same machine and use the same config directory. The library is local to each device.

**A save fails.** If another client changed the library, copy your edits before reopening the prompt. If saves keep failing after an interruption, close all OpenCode clients, back up the entire `prompt-shelf` directory and inspect both `library.json` and `library.json.tmp`. Move the temporary file aside only after confirming no writer is running. The last successful save remains in `library.json`. If it is missing or damaged, recover a valid copy before restarting.

### Compatibility

The [Desktop GUI API](https://opencode.ai/docs/build/plugins/gui/) is experimental. OpenCode 2.6.1 provides a session pill but only a below-composer slot for new drafts. Prompt Shelf estimates the draft editor’s height to align the button above it. Attachments, changes to font metrics, and new host layouts can affect positioning. Use **F6** if the button is obscured.

## Development

### Install from a checkout

Use Node.js 26.4 or newer for the OpenTUI test renderer. Run `npm ci` and `npm test` from the repository root, then point your `plugins` entry in `~/.config/opencode/opencode.jsonc` to the absolute path of the checkout (using forward slashes on Windows, for example `C:/path/to/opencode-prompt-shelf`) and restart OpenCode. Editing `gui/init.js` can trigger a fresh capability approval on Desktop.

### Build and package

- `npm run build` compiles the server and TUI and type-checks the native Desktop JavaScript.
- `npm run dev` watches the server and TUI source. Desktop reads `gui/init.js` directly.
- `npm test` builds, verifies the packed file list and manifest metadata, and runs the tests. CI runs the same checks on Windows and Linux.
- `npm pack` builds and writes a local tarball for installation testing.

## License

[MIT](https://github.com/jrmcpeek/opencode-prompt-shelf/blob/main/LICENSE)
