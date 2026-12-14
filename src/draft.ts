// OpenCode 2.5.1 exposes no SDK composer on Home or an unsent draft.
// Only edit a single visible, writable chat editor. Never target arbitrary textboxes.
export function draftEditor() {
  const editors = Array.from(document.querySelectorAll<HTMLElement>(
    '[data-component="composer"] [data-component="composer-editor"][contenteditable="true"][dir="auto"]',
  )).filter(editor => editor.checkVisibility() && !editor.closest('[inert], [aria-hidden="true"]'))
  return editors.length === 1 ? editors[0] : undefined
}

export function insertDraft(text: string): boolean {
  const editor = draftEditor()
  const selection = document.getSelection()
  if (!editor || !selection) return false

  const range = document.createRange()
  if (selection.rangeCount && editor.contains(selection.focusNode)) {
    range.setStart(selection.focusNode!, selection.focusOffset)
  } else {
    range.selectNodeContents(editor)
  }
  range.collapse(false)
  editor.focus()
  if (document.activeElement !== editor || !editor.contains(range.startContainer)) return false

  // Preserve mention elements. A single literal text node keeps Markdown and
  // line breaks intact when OpenCode parses the input event.
  const node = document.createTextNode(text)
  range.insertNode(node)
  selection.collapse(node, text.length)
  editor.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }))
  return true
}
