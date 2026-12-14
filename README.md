# Prompt Shelf

Save prompts you use often and insert an editable copy into OpenCode Desktop or the terminal UI (TUI). **F6** opens the same local library in either client. Prompt Shelf never sends a message.

<img src="docs/screenshots/desktop-shelf.png" width="636" alt="Desktop shelf with eight saved prompts, including reviewing a merge request, explaining a failing build and drafting release notes.">

A new library starts empty. To try it, save this as **Review a merge request**.

> Review the changes at `<URL>`. Focus on regressions and missing tests. For each finding, include the file, the trigger and the consequence.

Next time, press **F6**, type `review` and press **Enter**. Replace `<URL>` in the draft. Add a one-off instruction like “Check the database migration first” and send when ready. The saved prompt stays the same. Markdown and placeholders are inserted literally.

## Install from a checkout

Prompt Shelf is private and has not been published to npm. These instructions use a local checkout. Tested with **OpenCode 2.5.1 on Windows**.

1. From the repository root, build with Node.js 26.4 or newer and npm.

   ```sh
   npm ci
   npm run build
   ```

2. Add the absolute path to the repository directory to the existing `plugins` array in `~/.config/opencode/opencode.jsonc` or `opencode.json`. Keep any other entries. Use forward slashes on Windows.

   ```json
   {
     "plugins": ["C:/path/to/opencode-prompt-shelf"]
   }
   ```

   Desktop and the local TUI share this entry. For a TUI-only installation, put the entry in `~/.config/opencode/cli.json` instead.

3. Restart OpenCode, focus a chat draft and press **F6**. Choose **+ New prompt** to save your first prompt.

Keep the checkout in place. You can add, edit and delete prompts without rebuilding.

## Using Prompt Shelf

| Action | Desktop | TUI |
| --- | --- | --- |
| Open the shelf | F6 or click Prompt Shelf | F6 |
| Search | Type part of the title or body | Type part of the title |
| Choose a prompt | Down to the first match, then Tab through controls | Up and Down |
| Preview | Hover or focus a title and press F2 | F2 on a highlighted title |
| Insert a copy | Enter in search for the first match, or click a title | Enter in the picker or preview |
| Leave preview | Escape | F2 returns to the list, Escape closes the shelf |

### Desktop

Click **Prompt Shelf** above the composer in a new or existing chat. You can also run **Open Prompt Shelf** from the command palette or change F6 in **Settings → Shortcuts**. The host inserts at the last cursor position or appends when no cursor is available.

Search for `review` and hover over **Review a merge request** to read it before inserting it.

<img src="docs/screenshots/desktop-preview.png" width="636" alt="Desktop search results for review with the merge request prompt previewed above two matching titles.">

Choose **+ New prompt** or **Edit** beside a title. Enter a title and text, then choose **Save prompt**. Closing the shelf preserves unfinished edits in that window until you save, cancel or reload the plugin.

<img src="docs/screenshots/desktop-editor.png" width="636" alt="Editing the saved Implement an issue prompt with instructions to trace the affected code, make the change and test it.">

- **Reorder** — Drag a title to the blue line or focus it and press **Alt+Left** or **Alt+Right**. Changes save automatically. When filtering, hidden prompts keep their positions.
- **Delete** — Choose **Edit → Delete → Confirm delete**. **Keep prompt** returns to the editor.

### TUI

Clear any selected draft text and press **F6**. Highlight a title and press **Enter** to insert it or **F2** to read it first.

<img src="docs/screenshots/tui-picker.png" width="562" alt="Terminal picker with Review a merge request highlighted and actions to create or manage prompts.">

In preview, use the arrow keys or **Page Up** and **Page Down** to scroll. **F2** returns to the list with the same prompt highlighted.

<img src="docs/screenshots/tui-preview.png" width="562" alt="Terminal preview of the merge request prompt with keys to scroll, go back, insert or close.">

- **+ New prompt** preloads the current draft. Review it before saving it across projects.
- **Manage prompts** lets you edit a prompt, replace its text with the draft, move it to the top or delete it.
- If a save fails after you enter text, press **F6** and choose **Recover unsaved prompt as new** before closing the TUI.

## Storage and privacy

Both clients share one **plaintext** file across projects. Avoid saving credentials or other secrets. Reopen the shelf to see changes from the other client.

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

The [Desktop GUI API](https://opencode.ai/docs/build/plugins/gui/) is experimental. OpenCode 2.5.1 exposes no SDK composer on Home or in a new draft, so Prompt Shelf uses the visible chat editor there. It skips shell mode, disabled editors and ambiguous targets. Subagent sessions have no composer button. Changes to Desktop markup or the TUI’s focused editor traits can affect shortcuts and insertion.

## Development

Use Node.js 26.4+ for the OpenTUI test renderer. From the repository root, run `npm ci` and then `npm test`. CI runs the same checks on Windows and Linux.

- `npm run dev` watches the Desktop bundle. Use `npm run build` to rebuild both clients.
- `npm run check:package` packs into a temporary directory and verifies both OpenCode exports and the exact file list. The check removes its temporary archive.
- `npm test` runs the package check and the regression suite.
- `npm pack` builds both clients through `prepack` and writes a local tarball. Only the compiled plugins, shared library code, README, license and package metadata belong in the archive.

## License

[MIT](LICENSE)
