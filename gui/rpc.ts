import type { Snapshot } from "./types"

export const RETRY_DELAYS = [100, 250, 500, 1000, 1500] as const

export type RpcMethod = "load" | "save"

declare const setTimeout: ((fn: () => void, ms: number) => unknown) | undefined

function wait(ms: number): Promise<void> {
  return typeof setTimeout === "function"
    ? new Promise(resolve => { setTimeout(() => resolve(undefined), ms) })
    : Promise.resolve()
}

export function transientFailure(method: RpcMethod, response: ServerResponse<any> | undefined): boolean {
  if (!response) return method === "load"
  const { status } = response
  if (status === 401 || status === 403 || status === 502 || status === 503) return true
  if (status === 400 && response.json?.type === "rpc.unavailable") return true
  if (method !== "load") return false
  return (
    status === 0 ||
    status === 408 ||
    status === 425 ||
    status === 429 ||
    (typeof status === "number" && status >= 500)
  )
}

// Target this machine even while the active tab is connected over SSH.
// Retry transient wake/reconnect failures because RpcAsync has no host backoff.
export async function callLibraryRpc(
  server: ServerService,
  pluginId: string,
  method: RpcMethod,
  input: Record<string, unknown>,
): Promise<Snapshot> {
  let response: ServerResponse<{ output?: Snapshot; type?: string }> | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      response = await server.RpcAsync(pluginId, method, input, { server: "local" })
    } catch (err) {
      if (method !== "load" || attempt >= RETRY_DELAYS.length) throw err
      await wait(RETRY_DELAYS[attempt])
      continue
    }
    if (response?.ok || attempt >= RETRY_DELAYS.length || !transientFailure(method, response)) break
    await wait(RETRY_DELAYS[attempt])
  }
  const snapshot = response?.json?.output
  if (!response?.ok || !Number.isSafeInteger(snapshot?.revision) || !Array.isArray(snapshot?.prompts)) {
    throw new Error("Prompt Shelf RPC failed")
  }
  return snapshot
}
