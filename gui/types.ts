export interface Prompt {
  id: string
  label: string
  text: string
}

export interface Snapshot {
  revision: number
  prompts: Prompt[]
}

export interface EditingPrompt {
  id?: string
  label: string
  text: string
}

export interface DropState {
  key: string
  hint: string
}

export interface ScrollThumb {
  h: number
  top: number
}

export interface ListScroll {
  key: string
  thumb: ScrollThumb | null
}

export interface PreviewIndicator {
  height: number
  narrow: boolean
  thumb: ScrollThumb | null
}

export interface TargetDraft {
  id: string
  draft: string
  inserting?: boolean
}
