import ui from "@opencode/ui"
import { dropDestination } from "./filter"
import { estimateMaxY, sameThumb, scrollFraction, thumbMetrics } from "./scroll"
import type { DropState, ListScroll, PreviewIndicator, Prompt } from "./types"

export interface BrowserViewProps {
  columns: number
  session: boolean
  prompts: readonly Prompt[]
  results: readonly Prompt[]
  search: Editor
  loading: boolean
  busy: boolean
  hovered?: Prompt
  dragging?: string
  drop?: DropState
  notice: string
  listScroll?: ListScroll
  onMark: (value: DropState | undefined) => void
  onMove: (sourceId: string, slot: number) => unknown
  onShift: (prompt: Prompt, step: 1 | -1) => unknown
  onHover: (prompt: Prompt) => void
  onFocusPreview: (prompt: Prompt) => void
  onInsert: (prompt: Prompt) => unknown
  onSubmitSearch: () => unknown
  onEdit: (prompt: Prompt | null) => void
  onDragStart: (id: string) => void
  onDragEnd: () => void
  onListScroll: (next: ListScroll) => void
}

export interface PreviewSlotProps {
  prompt?: Prompt
  height: number
  narrow: boolean
  indicators: Map<string, PreviewIndicator>
  isCurrentHover: (id: string) => boolean
  onIndicatorChange: () => void
  onDismissEmpty: () => void
}

export function renderBrowser(props: BrowserViewProps): UiNode[] {
  const { columns, session, prompts, results, busy, loading, dragging, drop, notice } = props
  const disabled = busy || loading

  // OpenCode reports vertical placement even in a horizontal grid. Separate
  // zones keep the line and the final drop on the same side of a title.
  function zone(key: string, slot: number, edge: UiPin): UiNode {
    const vertical = edge.left === undefined || edge.right === undefined
    return ui.dropZone(
      {
        key,
        group: "prompts",
        grow: 1,
        minW: 0,
        minH: 0,
        disabled,
        onDragOver({ data }) {
          if (typeof data !== "string" || drop?.key === key) return
          const { from, to } = dropDestination(results, data, slot)
          const hint =
            (from === to ? "Current position · " : "Move to position ") +
            (to + 1) +
            " of " +
            results.length
          props.onMark({ key, hint })
        },
        onDrop({ data }) {
          props.onMark(undefined)
          if (typeof data === "string") return props.onMove(data, slot)
        },
      },
      drop?.key === key
        ? [ui.box({ pin: edge, w: vertical ? 3 : undefined, h: vertical ? undefined : 3, fill: "border-focus" })]
        : [],
    )
  }

  function card(prompt: Prompt, index: number): UiNode {
    const { id, label } = prompt
    const grip = ui.row({ py: 5, px: 2, cursor: "grab", role: "none" }, [
      ui.text("⠿", { color: "text-weak", size: 16 }),
    ])
    const trigger = ui.frame(
      {
        key: "prompt-" + id,
        role: "button",
        label,
        focusable: true,
        grow: 1,
        shrink: true,
        minW: 0,
        py: 6,
        cursor: "pointer",
        keys: ["F2", "alt+ArrowLeft", "alt+ArrowRight"],
        onKey({ keyName }) {
          if (dragging || busy) return
          if (keyName === "F2") {
            props.onFocusPreview(prompt)
            return
          }
          return props.onShift(prompt, keyName === "alt+ArrowRight" ? 1 : -1)
        },
        onHover({ entered }) {
          if (!entered || dragging || busy || props.hovered === prompt) return
          props.onHover(prompt)
        },
        onPress: () => {
          if (!dragging) return props.onInsert(prompt)
        },
      },
      [ui.text(label, { truncate: true, shrink: true })],
    )
    const change = ui.iconButton({
      icon: "edit",
      label: "Edit " + label,
      size: "small",
      onPress: () => props.onEdit(prompt),
    })
    const drag = ui.dragItem(
      {
        key: "drag-" + id,
        group: "prompts",
        data: id,
        label,
        grow: 1,
        minW: 0,
        shrink: true,
        disabled,
        onDragStart: () => props.onDragStart(id),
        onDragEnd: () => props.onDragEnd(),
      },
      [ui.row({ align: "center", gap: 4 }, [grip, trigger])],
    )
    const content = ui.row(
      {
        align: "center",
        h: 32,
        px: 5,
        gap: 4,
        radius: 6,
        border: "border-weak",
        hover: "surface-hover",
        opacity: dragging === id ? 0.45 : 1,
      },
      [drag, change],
    )
    const full: UiPin = { left: 0, right: 0, top: 0, bottom: 0 }
    const targets =
      columns === 1
        ? ui.col({ pin: full }, [
            zone(id + "-top", index, { top: 0, left: 0, right: 0 }),
            zone(id + "-bottom", index + 1, { bottom: 0, left: 0, right: 0 }),
          ])
        : ui.row({ pin: full }, [
            zone(id + "-left", index, { left: 0, top: 3, bottom: 3 }),
            zone(id + "-right", index + 1, { right: 0, top: 3, bottom: 3 }),
          ])
    const padded = ui.col({ pad: 3 }, [content])
    return ui.col({ grow: 1, minW: 0, shrink: true }, dragging ? [padded, targets] : [targets, padded])
  }

  function grid(): UiNode {
    const rows: UiNode[] = []
    for (let i = 0; i < results.length; i += columns) {
      const cards = results.slice(i, i + columns).map((prompt, offset) => card(prompt, i + offset))
      if (cards.length < columns) cards.push(zone("last-slot", results.length, { left: 0, top: 3, bottom: 3 }))
      // The narrow strips between rows target the row boundary, including
      // the space above the second title and below the first.
      const line = ui.row({ cols: columns }, cards)
      if (columns === 1) rows.push(line)
      else {
        const edges = [
          ui.col({ pin: { left: 0, right: 0, top: 0 }, h: 3 }, [
            zone("row-start-" + i, i, { top: 0, left: 0, right: 0 }),
          ]),
          ui.col({ pin: { left: 0, right: 0, bottom: 0 }, h: 3 }, [
            zone("row-end-" + i, Math.min(i + columns, results.length), { bottom: 0, left: 0, right: 0 }),
          ]),
        ]
        rows.push(ui.col({}, dragging ? [line, ...edges] : [...edges, line]))
      }
    }
    if (!rows.length) {
      const empty = prompts.length ? "No matching prompts" : "Create your first prompt."
      rows.push(ui.text(loading ? "Loading prompts…" : empty, { pad: 8 }))
    }
    return ui.col({}, rows)
  }

  const maxH = session ? 342 : 266
  const rowCount = Math.ceil(results.length / columns)
  const estMaxY = Math.max(0, rowCount * 38 - maxH)
  const key = rowCount + ":" + maxH
  const indicator =
    props.listScroll?.key === key ? props.listScroll.thumb : thumbMetrics(maxH, estMaxY, 0, 8)
  const list = ui.col(
    {
      key: "results",
      maxH,
      pr: indicator ? 10 : 0,
      scrollY: true,
      onHover({ entered }) {
        if (!entered && drop) props.onMark(undefined)
      },
      onScroll(event) {
        const maxY = typeof event.maxY === "number" ? event.maxY : estMaxY
        const fy = scrollFraction(event, maxY)
        const thumb = thumbMetrics(maxH, maxY, fy, 8)
        if (props.listScroll?.key === key && sameThumb(thumb, props.listScroll.thumb)) {
          return
        }
        props.onListScroll({ key, thumb })
      },
    },
    [grid()],
  )
  const railChildren: UiNode[] = [list]
  if (indicator) {
    railChildren.push(
      ui.box({
        key: "results-track",
        pin: { right: 1, top: 4 },
        w: 5,
        h: maxH - 8,
        radius: 3,
        fill: "surface-3",
        raise: true,
        role: "none",
      }),
      ui.box({
        key: "results-position",
        pin: { right: 1, top: 4 + indicator.top },
        w: 5,
        h: indicator.h,
        radius: 3,
        fill: "text-weak",
        raise: true,
        role: "none",
      }),
    )
  }
  return [
    ui.row({ gap: 8, align: "center" }, [
      ui.field({
        editor: props.search,
        grow: 1,
        shrink: true,
        minW: 0,
        placeholder: "Search titles and text…",
        clearable: true,
        focusDown: results.length ? "prompt-" + results[0].id : undefined,
        keys: props.hovered ? ["Escape"] : [],
        onSubmit: props.onSubmitSearch,
      }),
      ui.button({
        text: "+ New prompt",
        variant: "neutral",
        disabled,
        onPress: () => props.onEdit(null),
      }),
    ]),
    ui.col({ key: "results-wrap" }, railChildren),
    ui.divider({ key: "shelf-ledge", mx: 3, h: 2 }),
    ui.text(drop?.hint || notice || "Hover to preview · Drag to the blue line to reorder", {
      size: 11,
      color: "text-weak",
    }),
  ]
}

export function renderPreviewSlot(props: PreviewSlotProps): UiNode {
  const { prompt, height, narrow, indicators } = props
  const children: UiNode[] = []
  if (prompt) {
    const track = height - 10
    const measured = indicators.get(prompt.id)
    const indicator =
      measured !== undefined && measured.height === height && measured.narrow === narrow
        ? measured.thumb
        : thumbMetrics(height, estimateMaxY(prompt, height, narrow), 0)
    const scroller = ui.col(
      {
        key: "preview-" + prompt.id,
        label: "Prompt preview",
        focusable: true,
        h: height - 2,
        pad: 8,
        pr: 16,
        gap: 4,
        scrollY: true,
        clip: true,
        onScroll(event) {
          if (!props.isCurrentHover(prompt.id)) return
          const maxY = typeof event.maxY === "number" ? event.maxY : estimateMaxY(prompt, height, narrow)
          const fy = scrollFraction(event, maxY)
          const thumb = thumbMetrics(height, maxY, fy)
          const last = indicators.get(prompt.id)
          if (last && last.height === height && last.narrow === narrow && sameThumb(thumb, last.thumb)) {
            return
          }
          indicators.set(prompt.id, { height, narrow, thumb })
          props.onIndicatorChange()
        },
      },
      [
        ui.text(prompt.label, { weight: "semibold", color: "text-strong", wrap: true }),
        ui.text(prompt.text, { wrap: true, lineHeight: 18, selectable: true }),
      ],
    )
    children.push(
      ui.frame(
        {
          key: "preview-frame-" + prompt.id,
          focusReturn: "prompt-" + prompt.id,
          h: height,
          radius: 6,
          border: "border-weak",
          clip: true,
          enter: "none",
          exit: "none",
        },
        [scroller],
      ),
    )
    if (indicator) {
      children.push(
        ui.box({
          key: "preview-track",
          pin: { right: 14, top: 15 },
          w: 5,
          h: track,
          radius: 3,
          fill: "surface-3",
          raise: true,
          role: "none",
        }),
        ui.box({
          key: "preview-position",
          pin: { right: 14, top: 15 + indicator.top },
          w: 5,
          h: indicator.h,
          radius: 3,
          fill: "text-weak",
          raise: true,
          role: "none",
        }),
      )
    }
  }
  return ui.frame(
    {
      key: "preview-slot",
      h: height ? height + 18 : 0,
      clip: true,
      layout: false,
      enter: "none",
      exit: "none",
      ...(prompt
        ? {
            pt: 10,
            px: 10,
            fill: "bg-base",
            border: "border-weak",
            corners: [10, 10, 0, 0],
            borderSides: [1, 1, 0, 1],
          }
        : { onPress: props.onDismissEmpty }),
    },
    children,
  )
}
