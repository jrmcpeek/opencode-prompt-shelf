import type { Actions, Template } from "./shelf"

export function button(label: string, run: () => void) {
  const element = document.createElement("button")
  element.type = "button"
  element.textContent = label
  element.onclick = run
  return element
}

export function browserControls(actions: Actions, edit: (prompt?: Template) => void, close: () => void) {
  const header = document.createElement("header")
  const search = document.createElement("input")
  search.type = "search"
  search.placeholder = "Search titles and text…"
  search.setAttribute("aria-label", "Search prompts")
  header.append(search, button("+ New prompt", () => edit()))

  const rail = document.createElement("div")
  const preview = document.createElement("aside")
  preview.hidden = true
  preview.tabIndex = 0
  preview.setAttribute("aria-label", "Prompt preview")
  let origin: HTMLButtonElement | undefined
  function dismiss() {
    if (document.activeElement === preview) origin?.focus()
    preview.hidden = true
    origin = undefined
  }
  function show(prompt: Template, trigger: HTMLButtonElement) {
    // Leave the grid in place when a preview would flip the popover across its anchor.
    if (preview.hidden && preview.parentElement) {
      const room = preview.parentElement.getBoundingClientRect().top - 20
      preview.style.maxHeight = "min(18vh, " + Math.max(44, room) + "px)"
    }
    origin = trigger
    const title = document.createElement("strong")
    title.textContent = prompt.label
    preview.replaceChildren(title, document.createTextNode(prompt.text))
    preview.hidden = false
    preview.scrollTop = 0
  }

  const hint = document.createElement("small")
  hint.setAttribute("role", "status")
  const instructions = "Hover to preview · Drag to the blue line to reorder"
  let visible: string[] = []
  let dragged: HTMLElement | undefined
  let target: HTMLElement | undefined

  function clearTarget() {
    if (target) delete target.dataset.drop
    target = undefined
    hint.textContent = instructions
  }

  function endDrag() {
    clearTarget()
    if (dragged) delete dragged.dataset.dragging
    dragged = undefined
  }

  async function move(from: number, to: number) {
    if (from === to || to < 0 || to >= visible.length) return
    const order = visible.slice()
    order.splice(to, 0, ...order.splice(from, 1))
    try {
      await actions.reorder(order)
    } catch {
      render()
      hint.textContent = "Could not save the order. Reopen the shelf and try again."
      return
    }
    render()
    rail.children[to]?.querySelector("button")?.focus({ preventScroll: true })
  }

  // A slot is a boundary in the original grid. Only adjust for the removed
  // source once, when converting that boundary to a destination index.
  function locate(x: number, y: number) {
    const cells = Array.from(rail.children, child => child.getBoundingClientRect())
    const single = cells.length < 2 || cells[1].top !== cells[0].top
    let index = cells.length - 1
    let edge = "bottom"
    for (const [i, cell] of cells.entries()) {
      if (y < cell.top) {
        index = i
        edge = "top"
        break
      }
      if (y > cell.bottom) continue
      index = i
      if (single) {
        edge = y < cell.top + cell.height / 2 ? "top" : "bottom"
        break
      }
      if (x < cell.left + cell.width / 2) {
        edge = "left"
        break
      }
      edge = "right"
      if (x <= cell.right || cells[i + 1]?.top !== cell.top) break
    }
    const slot = index + Number(edge === "right" || edge === "bottom")
    const from = Number(dragged?.dataset.index)
    return { index, edge, from, to: slot > from ? slot - 1 : slot }
  }

  rail.ondragover = event => {
    if (!dragged || !event.dataTransfer) return
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = "move"
    const { index, edge, from, to } = locate(event.clientX, event.clientY)
    if (target === rail.children[index] && target.dataset.drop === edge) return
    clearTarget()
    target = rail.children[index] as HTMLElement
    target.dataset.drop = edge
    const position = (to + 1) + " of " + visible.length
    hint.textContent = from === to ? "Current position · " + position : "Move to position " + position
  }
  rail.ondragleave = event => {
    if (!rail.contains(event.relatedTarget as Node | null)) clearTarget()
  }
  rail.ondrop = event => {
    if (!dragged) return
    event.preventDefault()
    event.stopPropagation()
    const { from, to } = locate(event.clientX, event.clientY)
    endDrag()
    return move(from, to)
  }

  let picking = false
  function card(prompt: Template, index: number) {
    const item = document.createElement("article")
    const insert = button(prompt.label, async () => {
      dismiss()
      const route = actions.route()
      if (picking) return
      picking = true
      try {
        await actions.refresh()
      } catch {
        hint.textContent = "Could not reload prompts. Reopen the shelf."
        return
      } finally {
        picking = false
      }
      if (actions.route() !== route || insert.isConnected === false) return
      const latest = actions.prompts().find(item => item.id === prompt.id)
      if (!latest || latest.text !== prompt.text || latest.label !== prompt.label) {
        render()
        hint.textContent = "This prompt changed elsewhere. Choose again."
        return
      }
      close()
      actions.pick(latest.text)
    })
    insert.setAttribute("aria-label", prompt.label)
    insert.draggable = true
    insert.ondragstart = event => {
      if (!event.dataTransfer) return
      dragged = item
      item.dataset.dragging = ""
      event.dataTransfer.effectAllowed = "move"
      event.dataTransfer.setData("application/x-prompt-shelf", String(index))
    }
    insert.ondragend = endDrag
    item.dataset.index = String(index)
    insert.onmouseenter = () => {
      if (!dragged) show(prompt, insert)
    }
    insert.onkeydown = event => {
      if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) {
        event.preventDefault()
        event.stopPropagation()
        move(index, index + (event.key === "ArrowLeft" ? -1 : 1))
      } else if (event.key === "F2") {
        event.preventDefault()
        show(prompt, insert)
        preview.focus()
      }
    }
    insert.setAttribute("aria-keyshortcuts", "F2 Alt+ArrowLeft Alt+ArrowRight")
    const change = button("Edit", () => edit({ ...prompt }))
    change.setAttribute("aria-label", "Edit " + prompt.label)
    item.append(insert, change)
    return item
  }

  function render() {
    dismiss()
    const query = search.value.trim().toLowerCase()
    const results = actions.prompts().filter(prompt =>
      prompt.label.toLowerCase().includes(query) || prompt.text.toLowerCase().includes(query))
    endDrag()
    visible = results.map(prompt => prompt.id)
    rail.replaceChildren(...results.map((prompt, index) => card({ ...prompt }, index)))
    if (!results.length) rail.textContent = actions.prompts().length ? "No matching prompts" : "Create your first prompt."
  }

  search.value = ""
  search.oninput = render
  search.onkeydown = event => {
    if (event.isComposing || (event.key !== "Enter" && event.key !== "ArrowDown")) return
    event.preventDefault()
    event.stopPropagation()
    const first = rail.querySelector("button")
    if (event.key === "Enter") first?.click()
    else first?.focus()
  }
  render()
  return { preview, header, rail, hint, dismiss: () => { if (!dragged) dismiss() } }
}
