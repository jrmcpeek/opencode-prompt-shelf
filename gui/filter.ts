import type { Prompt } from "./types"

export function filterPrompts(prompts: readonly Prompt[], rawQuery: string): Prompt[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return prompts.slice()
  return prompts.filter(
    p => p.label.toLowerCase().includes(query) || p.text.toLowerCase().includes(query),
  )
}

export function mentionSnippet(text: string, maxLength = 72): string {
  const collapsed = text.replace(/\s+/g, " ").trim()
  const chars = Array.from(collapsed)
  if (chars.length <= maxLength) return collapsed
  return chars.slice(0, maxLength - 1).join("").trimEnd() + "…"
}

export function mentionItems(prompts: readonly Prompt[], rawQuery: string): MentionItem[] {
  return filterPrompts(prompts, rawQuery)
    .slice(0, 32)
    .map(prompt => ({
      id: prompt.id,
      label: prompt.label,
      description: mentionSnippet(prompt.text),
      text: prompt.text,
    }))
}

export function dropDestination(
  visible: readonly Prompt[],
  sourceId: string,
  slot: number,
): { from: number; to: number } {
  const from = visible.findIndex(p => p.id === sourceId)
  // Slots are boundaries in the original grid, before removing the source.
  return { from, to: slot > from ? slot - 1 : slot }
}

export function reorderVisible(
  prompts: readonly Prompt[],
  visible: readonly Prompt[],
  from: number,
  to: number,
): Prompt[] {
  const moved = visible.slice()
  const slots = new Set(visible)
  const [item] = moved.splice(from, 1)
  moved.splice(to, 0, item)
  // Filtering must leave the hidden prompts in their original slots.
  let i = 0
  return prompts.map(p => (slots.has(p) ? moved[i++] : p))
}
