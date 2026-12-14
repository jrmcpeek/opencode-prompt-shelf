# Prompt Shelf

Insert a Markdown template into a draft in OpenCode Desktop or the TUI. Edit the URL or change the instructions for this run, then send the draft yourself. Prompt Shelf never submits messages.

## Try it locally

Use OpenCode 2.5.1. Building and testing locally requires Node.js 26.4+ with npm for the OpenTUI test renderer. From the repository root run

```sh
npm ci
npm test
```

This builds both plugins and runs the tests. Under `~/.config/opencode/`, add the absolute repository directory to the existing `plugins` array in the appropriate file. Keep other entries and use forward slashes on Windows.

- **Desktop and local TUI** share the entry in `opencode.jsonc` or `opencode.json`.
- **TUI only** can use `cli.json` to load the plugin directly.

```json
{
  "plugins": ["C:/path/to/opencode-prompt-shelf"]
}
```

Restart Desktop and check **Settings → Extensions → Plugins**. In a new or existing chat, press **F6** or click **Prompt Shelf** above the composer. You can also search for **Prompt Shelf** in the command palette. Replace any literal `<URL>` in the draft. The host inserts text at the last cursor position or appends it when there is no cursor. A selection is not replaced.

To disable the shelf, switch the plugin off in Settings. To uninstall it, remove its directory from the list.

## Desktop

Type to search, then press **Enter** to insert the first match. Press **Down** to focus the first match and **Tab** to move through the controls. To change F6, find **Open Prompt Shelf** in **Settings → Shortcuts**.

Choose **+ New prompt**, enter a title and prompt text, and choose **Save prompt**. Select **Edit** beside a title to rename it or change the saved text. Closing the shelf keeps unfinished edits in the current window until you save, cancel, or reload the plugin.

Click a title to insert a copy. Hover over a title to preview the full prompt immediately. With a title focused, F2 opens the preview and Escape dismisses it.

Search matches titles and prompt text. Drag a title and drop at the blue insertion line. The position indicator shows the destination before you release. Gaps and the empty end of the grid accept drops. The shelf saves the new order automatically. You can also focus a title and use Alt+Left or Alt+Right. When filtering, hidden prompts keep their positions.

To delete a prompt, choose **Edit → Delete → Confirm delete**. Choose **Keep prompt** to return to the editor.
Changing a URL or rewriting the draft leaves the saved prompt alone. The plugin inserts Markdown literally, including placeholders.

## TUI

Focus a chat draft and press **F6**. Search by title and use the arrow keys to highlight a prompt. Press **Enter** to insert it or **F2** to preview the full text.

In preview, use the arrow keys or Page Up and Page Down to scroll. **Enter** inserts the prompt, **F2** returns to the list with the same prompt highlighted and **Escape** closes without inserting. Clear any selection in the draft before inserting.

If you upgraded from a Desktop-only build and F6 does nothing, restart the background service with `opencode service restart` and reopen the TUI. Restarting the service briefly disconnects other clients.

**+ New prompt** starts with the current draft as the suggested text. Check the text before saving it to your shared library. **Manage prompts** lets you edit a prompt, replace its text with the draft, move it to the top or delete it. If a save fails after you enter text, press F6 to recover it as a new prompt before closing the TUI.

## Shared storage

A new installation starts empty. The example Markdown files under `test/fixtures` are for tests only. Open Desktop once to import an existing v0.1.0 library, including any saved examples. The original Desktop store stays intact as a backup. Existing TUI prompts with matching titles receive a numbered suffix during import.

Both clients share one local plaintext file across projects. The default is `~/.config/opencode/prompt-shelf/library.json`. If set, `OPENCODE_CONFIG_DIR` replaces the OpenCode config directory and takes precedence over `XDG_CONFIG_HOME/opencode`. Use the same config directory in both clients. Reopen the picker to see changes. No rebuild is required.

If both clients save at once, a stale write is rejected. Copy your edits before reopening the prompt. If saves keep failing after an interruption, close all OpenCode clients, back up the entire prompt-shelf directory and inspect both `library.json` and `library.json.tmp`. Move the temporary file aside only after confirming no writer is running. The last successful save remains in `library.json`. If it is missing or damaged, recover a valid copy from the backup before restarting.

## Compatibility

The [Desktop GUI API](https://opencode.ai/docs/build/plugins/gui/) is experimental. The new-chat button follows the top left of the composer. Existing chats use the native button, which follows the background activity alignment setting. Home and new drafts have no SDK composer in 2.5.1. The new-chat picker uses the visible chat editor directly and appends when the caret is unavailable. It skips shell mode, disabled editors and ambiguous targets. Changes to the editor markup may break this fallback. Subagent sessions have no composer pill. The TUI checks the focused editor’s OpenCode prompt traits before inserting. Changes to those traits may require an update.
