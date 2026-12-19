import ui from "@opencode/ui"
import type { EditingPrompt } from "./types"

export interface EditorViewProps {
  editing: EditingPrompt
  confirming: boolean
  error: string
  title: Editor
  body: Editor
  onCancel: () => unknown
  onSave: () => unknown
  onStartDelete: () => void
  onKeep: () => void
  onConfirmDelete: () => unknown
}

export function renderEditor(props: EditorViewProps): UiNode[] {
  const { editing, confirming, error, title, body } = props
  const hintText = confirming
    ? "Delete “" + editing.label + "”?"
    : error || (!editing.id ? "Save to reuse across projects." : "")
  const hintNode = ui.text(hintText, {
    grow: 1,
    shrink: true,
    minW: 0,
    size: 12,
    color: error ? "text-strong" : "text-weak",
    truncate: !error,
    wrap: !!error,
  })
  const footer: UiNode[] = confirming
    ? [
        hintNode,
        ui.button({ key: "keep", text: "Keep prompt", onPress: props.onKeep }),
        ui.button({ key: "confirm", text: "Confirm delete", variant: "danger", onPress: props.onConfirmDelete }),
      ]
    : [
        ...(editing.id
          ? [ui.button({ key: "delete", text: "Delete", variant: "danger", onPress: props.onStartDelete })]
          : []),
        hintNode,
        ui.button({ key: "save", text: "Save prompt", variant: "primary", onPress: props.onSave }),
      ]
  return [
    ui.row({ align: "center", justify: "between", gap: 6 }, [
      ui.text(editing.id ? "Edit prompt" : "New prompt", { color: "text-strong" }),
      ui.button({ key: "cancel", text: "Cancel", variant: "ghost", onPress: props.onCancel }),
    ]),
    ui.field({
      editor: title,
      w: "full",
      placeholder: "Title",
      label: "Prompt title",
      onSubmit: () => body.Focus(),
    }),
    ui.frame(
      {
        key: "prompt-body",
        layout: false,
        enter: "none",
        exit: "none",
        onPress: () => {
          if (!body.Focused()) body.Focus()
        },
      },
      [
        ui.field({
          editor: body,
          multiline: true,
          w: "full",
          minH: 112,
          maxH: 190,
          cursor: "text",
          placeholder: "Write your reusable prompt…",
          label: "Prompt text",
          onSubmit: () => body.Insert("\n"),
        }),
      ],
    ),
    ui.row({ align: "center", gap: 6 }, footer),
  ]
}
