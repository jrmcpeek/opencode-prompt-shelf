import type { Prompt, ScrollThumb } from "./types"

export function estimateMaxY(prompt: Prompt, height: number, narrow: boolean): number {
  const width = narrow ? 274 : 548
  const cols = Math.max(20, Math.floor(width / 7.2))
  const lines = (str: string) =>
    str.split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / cols)), 0)
  const content = lines(prompt.label) * 20 + 4 + lines(prompt.text) * 18 + 16
  return Math.max(0, content - height)
}

export function thumbMetrics(height: number, maxY: number, fy: number, inset = 10): ScrollThumb | null {
  if (!(maxY > 0)) return null
  const track = height - inset
  const h = Math.max(16, Math.round((track * height) / (height + maxY)))
  return { h, top: Math.round((track - h) * fy) }
}

export function sameThumb(a: ScrollThumb | null | undefined, b: ScrollThumb | null | undefined): boolean {
  return (a?.h ?? 0) === (b?.h ?? 0) && (!a || a.top === b?.top)
}

export function scrollFraction(event: UiEvent, maxY: number): number {
  if (typeof event.y === "number" && maxY > 0) {
    return Math.min(1, Math.max(0, event.y / maxY))
  }
  if (typeof event.fy === "number") {
    return Math.min(1, Math.max(0, event.fy))
  }
  return 0
}
