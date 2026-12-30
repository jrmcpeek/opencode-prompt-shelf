import type { Snapshot } from "./types"

export const RETRY_DELAYS = [100, 250, 500, 1000, 1500] as const

export type RpcMethod = "load" | "save"

declare const setTimeout: ((fn: () => void, ms: number) => unknown) | undefined

function wait(ms: number): Promise<void> {
  return typeof setTimeout === "function"
    ? new Promise(resolve => { setTimeout(() => resolve(undefined), ms) })
    : Promise.resolve()
}

export interface RpcScope {
  local: boolean
}

export function isLocalScopeRejected(response: ServerResponse<any> | undefined): boolean {
  if (!response || response.ok || response.status !== 0 || typeof response.error !== "string") return false
  return /remote plugin cannot target|no local server/i.test(response.error)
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

// Local installs target this machine even while viewing an SSH tab; remote/Web
// installs are scoped to their origin server by OpenCode 2.6.6+ and fall back
// to omitting `{ server: "local" }` on the first scope rejection.
// Retry transient wake/reconnect failures because RpcAsync has no host backoff.
export async function callLibraryRpc(
  server: ServerService,
  pluginId: string,
  method: RpcMethod,
  input: Record<string, unknown>,
  scope: RpcScope = { local: true },
): Promise<Snapshot> {
  let response: ServerResponse<{ output?: Snapshot; type?: string }> | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      response = scope.local
        ? await server.RpcAsync(pluginId, method, input, { server: "local" })
        : await server.RpcAsync(pluginId, method, input)
      if (scope.local && isLocalScopeRejected(response)) {
        scope.local = false
        response = await server.RpcAsync(pluginId, method, input)
      }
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
