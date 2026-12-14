# Prompt Shelf

Insert a Markdown template into an OpenCode Desktop draft. Edit the URL or change the instructions for this run, then send the draft yourself. Prompt Shelf never submits messages.

## Try it locally

Use OpenCode Desktop 2.5.1 and Node.js 22.12+ with npm. From the repository root run

```sh
npm ci
npm test
```

This builds the Desktop bundle and tests its actions with a simulated composer. Add the absolute repository directory to the existing `plugins` array in your global `~/.config/opencode/opencode.json` or `opencode.jsonc`. For example, on Windows use forward slashes.

```json
{
  "plugins": ["C:/path/to/opencode-prompt-shelf"]
}
```

Restart Desktop and check **Settings → Extensions → Plugins**. In a new or existing chat, click **Prompt Shelf** above the composer and choose a template. You can also search for **Prompt Shelf** in the command palette. Replace any literal `<URL>` in the draft. The host inserts text at the last cursor position or appends it when there is no cursor. A selection is not replaced.

To disable the shelf, switch the plugin off in Settings. To uninstall it, remove its directory from the list.

## Customize the library

Choose **+ New prompt**, enter a title and prompt text, and choose **Save prompt**. Select **Edit** beside a title to rename it or change the saved text. Closing the shelf keeps unfinished edits in the current window until you save, cancel, or reload the plugin.

Click a title to insert a copy. Hover over a title to preview the full prompt immediately. With a title focused, F2 opens the preview and Escape dismisses it.

Search matches titles and prompt text. Drag a title and drop at the blue insertion line. The position indicator shows the destination before you release. Gaps and the empty end of the grid accept drops. The shelf saves the new order automatically. You can also focus a title and use Alt+Left or Alt+Right. When filtering, hidden prompts keep their positions.

To delete a prompt, choose **Edit → Delete → Confirm delete**. Choose **Keep prompt** to return to the editor.
Changing a URL or rewriting the draft leaves the saved prompt alone. The plugin inserts Markdown literally, including placeholders.

OpenCode Desktop stores saved prompts in the plugin’s global store on this device. All projects share the library. No build or restart is needed to add or edit prompts. The three Markdown files in the repository supply the initial examples.

## Compatibility

The [Desktop GUI API](https://opencode.ai/docs/build/plugins/gui/) is experimental. The new-chat button follows the top left of the composer. Existing chats use the native button, which follows the background activity alignment setting. Home and new drafts have no SDK composer in 2.5.1. The new-chat picker uses the visible chat editor directly and appends when the caret is unavailable. It skips shell mode, disabled editors and ambiguous targets. Changes to the editor markup may break this fallback. Subagent sessions have no composer pill. This prototype has no TUI entry point.
