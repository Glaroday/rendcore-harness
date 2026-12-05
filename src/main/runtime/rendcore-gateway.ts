import type { RendCoreUpstreamStatus } from '../../shared/rendcore-upstreams'
import { createHash, randomBytes } from 'node:crypto'
import { createServer, request, type IncomingMessage, type ServerResponse } from 'node:http'
import {
  isKeyFilteredCatalog,
  mergeUnconfiguredGatewayModels,
  parseCapabilities,
  parseGatewayModelIds,
  parseUnconfiguredCapabilities,
  toOpenAIModelList
} from './rendcore-capabilities'

export const RENDCORE_API_ENDPOINTS = [
  'http://8.138.248.191:18036/v1',
  'http://47.103.24.134:18036/v1',
  'http://a.88frp.asia:8317/v1'
] as const
export const RENDCORE_CATALOG_ENDPOINTS = [
  'http://8.138.248.191:8600/api/models',
  'http://47.103.24.134:8600/api/models',
  'http://a.88frp.asia:8600/api/models'
] as const
export const RENDCORE_CAPABILITIES_ENDPOINT = RENDCORE_CATALOG_ENDPOINTS[0]

const RENDCORE_CATALOG_BY_ENDPOINT: Readonly<Record<string, string>> = {
  [RENDCORE_API_ENDPOINTS[0]]: RENDCORE_CATALOG_ENDPOINTS[0],
  [RENDCORE_API_ENDPOINTS[1]]: RENDCORE_CATALOG_ENDPOINTS[1],
  [RENDCORE_API_ENDPOINTS[2]]: RENDCORE_CATALOG_ENDPOINTS[2]
}

const RENDCORE_ENDPOINT_BY_CATALOG: Readonly<Record<string, string>> = {
  [RENDCORE_CATALOG_ENDPOINTS[0]]: RENDCORE_API_ENDPOINTS[0],
  [RENDCORE_CATALOG_ENDPOINTS[1]]: RENDCORE_API_ENDPOINTS[1],
  [RENDCORE_CATALOG_ENDPOINTS[2]]: RENDCORE_API_ENDPOINTS[2]
}

export function rendcoreCatalogEndpointFor(endpoint: string): string | undefined {
  return RENDCORE_CATALOG_BY_ENDPOINT[endpoint]
}

export function rendcoreApiEndpointForCatalog(catalogURL: string): string | undefined {
  return RENDCORE_ENDPOINT_BY_CATALOG[catalogURL]
}

export function orderedRendCoreCatalogEndpoints(preferredEndpoint?: string): string[] {
  const preferredCatalog = preferredEndpoint ? rendcoreCatalogEndpointFor(preferredEndpoint) : undefined
  return preferredCatalog
    ? [preferredCatalog, ...RENDCORE_CATALOG_ENDPOINTS.filter(url => url !== preferredCatalog)]
    : [...RENDCORE_CATALOG_ENDPOINTS]
}

export function orderedRendCoreApiEndpoints(preferredEndpoint?: string, matchedCatalogURL?: string): string[] {
  const first = (matchedCatalogURL ? rendcoreApiEndpointForCatalog(matchedCatalogURL) : undefined)
    ?? (preferredEndpoint && (RENDCORE_API_ENDPOINTS as readonly string[]).includes(preferredEndpoint) ? preferredEndpoint : undefined)
  return first
    ? [first, ...RENDCORE_API_ENDPOINTS.filter(url => url !== first)]
    : [...RENDCORE_API_ENDPOINTS]
}

export interface RendCoreGateway {
  baseURL: string
  close(): Promise<void>
}

interface GatewayOptions {
  endpoints?: readonly string[]
  catalogEndpoints?: Readonly<Record<string, string>>
  preferredEndpoint?: () => string | undefined
  onSelected?: (endpoint: string) => void
  probeTimeoutMs?: number
  healthTtlMs?: number
  log?: (line: string) => void
}

function modelList(value: unknown): boolean {
  if (!value || typeof value !== 'object' || !('data' in value)) return false
  return Array.isArray(value.data) && value.data.length > 0 && value.data.every(
    (row: unknown) => row !== null && typeof row === 'object' && 'id' in row && typeof row.id === 'string'
  )
}

export async function probeRendCoreEndpoint(endpoint: string, authorization: string | undefined, signal: AbortSignal): Promise<RendCoreUpstreamStatus> {
  try {
    const response = await fetch(`${endpoint}/models`, {
      ...(authorization ? { headers: { Authorization: authorization } } : {}), redirect: 'error', signal
    })
    if (!response.ok) {
      await response.body?.cancel()
      return response.status === 401 || response.status === 403 ? 'auth-required' : 'unavailable'
    }
    return modelList(await response.json()) ? 'available' : 'unavailable'
  } catch {
    return 'unavailable'
  }
}

function fail(response: ServerResponse, status: number, message: string): void {
  if (response.destroyed) return
  response.writeHead(status, { 'Content-Type': 'application/json' })
  response.end(JSON.stringify({ error: { type: 'api_error', message } }))
}

async function fetchCatalogModelsResponse(
  endpoint: string,
  authorization: string,
  catalogEndpoints: Readonly<Record<string, string>> | undefined,
  shutdown: AbortSignal
): Promise<{ status: number; body: string } | undefined> {
  const explicit = catalogEndpoints?.[endpoint]
  const matched = explicit ?? rendcoreCatalogEndpointFor(endpoint)
  if (!matched) return undefined
  const candidates = explicit
    ? [matched]
    : [matched, ...RENDCORE_CATALOG_ENDPOINTS.filter(url => url !== matched)]
  for (const catalogURL of candidates) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8_000)
    const signal = AbortSignal.any([controller.signal, shutdown])
    try {
      const reply = await fetch(catalogURL, {
        headers: { Authorization: authorization, Accept: 'application/json' },
        redirect: 'error',
        signal
      })
      if (reply.status === 401 || reply.status === 403) {
        await reply.body?.cancel()
        return {
          status: reply.status,
          body: JSON.stringify({ error: { type: 'api_error', message: 'Enter your RendCore API key in Settings.' } })
        }
      }
      if (!reply.ok) {
        await reply.body?.cancel()
        continue
      }
      const payload: unknown = await reply.json()
      const configured = parseCapabilities(payload)
      const unconfigured = parseUnconfiguredCapabilities(payload)
      let models = configured
      if (unconfigured.length > 0) {
        try {
          const gatewayReply = await fetch(`${endpoint}/models`, {
            headers: { Authorization: authorization, Accept: 'application/json' },
            redirect: 'error',
            signal
          })
          if (gatewayReply.ok) {
            const gatewayIds = parseGatewayModelIds(await gatewayReply.json())
            models = mergeUnconfiguredGatewayModels(configured, unconfigured, gatewayIds).models
          } else {
            await gatewayReply.body?.cancel()
          }
        } catch {
          if (shutdown.aborted) return undefined
        }
      }
      if (models.length > 0 || isKeyFilteredCatalog(payload)) {
        return { status: 200, body: JSON.stringify(toOpenAIModelList(models)) }
      }
    } catch {
      if (shutdown.aborted) return undefined
    } finally {
      clearTimeout(timer)
    }
  }
  return undefined
}

/** Host-owned, loopback-only bridge. Keys stay on requests, never in patches or logs.
 * Probe GETs may race; generation POSTs are sent exactly once, never replayed.
 */
export async function startRendCoreGateway(options: GatewayOptions = {}): Promise<RendCoreGateway> {
  const endpoints = options.endpoints ?? RENDCORE_API_ENDPOINTS
  if (endpoints.length === 0) throw new Error('No RendCore endpoints configured')
  const prefix = `/rendcore-${randomBytes(24).toString('hex')}`
  const shutdown = new AbortController()
  const cooldown = new Map<string, number>()
  let healthy: { endpoint: string; lookup: string; until: number } | undefined
  let lastEndpoint: string | undefined
  const pending = new Map<string, Promise<string>>()

  async function discover(authorization: string): Promise<string> {
    const keyHash = createHash('sha256').update(authorization).digest('hex')
    const preferred = options.preferredEndpoint?.()
    const ordered = preferred !== undefined && endpoints.includes(preferred)
      ? [preferred, ...endpoints.filter(endpoint => endpoint !== preferred)] : endpoints
    const lookup = `${keyHash}:${ordered[0]}`
    if (healthy?.lookup === lookup && healthy.until > Date.now()) return healthy.endpoint
    const existing = pending.get(lookup)
    if (existing) return existing
    const probing = (async () => {
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), options.probeTimeoutMs ?? 3_000)
      const signal = AbortSignal.any([controller.signal, shutdown.signal])
      const available = ordered.filter(endpoint => (cooldown.get(endpoint) ?? 0) <= Date.now())
      try {
        // Probe concurrently but give the preferred upstream first choice.
        const candidates = (available.length ? available : ordered).map(endpoint => ({ endpoint, status: probeRendCoreEndpoint(endpoint, authorization, signal) }))
        let endpoint: string | undefined
        let authenticationEndpoint: string | undefined
        for (const candidate of candidates) {
          const status = await candidate.status
          if (status === 'available') { endpoint = candidate.endpoint; break }
          if (status === 'auth-required') authenticationEndpoint ??= candidate.endpoint
        }
        if (endpoint === undefined) {
          if (authenticationEndpoint !== undefined) return authenticationEndpoint
          throw new Error('RendCore API endpoints are unavailable; retry shortly.')
        }
        healthy = { endpoint, lookup, until: Date.now() + (options.healthTtlMs ?? 15_000) }
        if (endpoint !== lastEndpoint) {
          options.log?.(`[desktop] RendCore API selected ${endpoint}`)
          lastEndpoint = endpoint
        }
        return endpoint
      } finally {
        clearTimeout(timer)
        controller.abort()
      }
    })()
    pending.set(lookup, probing)
    try { return await probing } finally { pending.delete(lookup) }
  }

  async function forward(incoming: IncomingMessage, response: ServerResponse): Promise<void> {
    const route = incoming.url?.slice(prefix.length)
    const validRoute = incoming.url?.startsWith(`${prefix}/v1/`) && route && (
      incoming.method === 'GET' && route === '/v1/models' ||
      incoming.method === 'POST' && /^\/v1\/(chat\/completions|completions|responses|embeddings|images\/(generations|edits)|audio\/(transcriptions|translations|speech))$/.test(route)
    )
    if (!validRoute) { fail(response, 404, 'Not found'); return }
    const authorization = incoming.headers.authorization
    if (!authorization || !/^Bearer\s+\S+$/i.test(authorization)) {
      fail(response, 401, 'Enter your RendCore API key in Settings.'); return
    }
    let endpoint: string
    try { endpoint = await discover(authorization) } catch {
      fail(response, 503, 'RendCore API endpoints are unavailable; retry shortly.'); return
    }
    if (shutdown.signal.aborted || response.destroyed) return
    options.onSelected?.(endpoint)
    if (incoming.method === 'GET' && route === '/v1/models') {
      const catalogReply = await fetchCatalogModelsResponse(endpoint, authorization, options.catalogEndpoints, shutdown.signal)
      if (shutdown.signal.aborted || response.destroyed) return
      if (catalogReply !== undefined) {
        response.writeHead(catalogReply.status, { 'Content-Type': 'application/json' })
        response.end(catalogReply.body)
        return
      }
    }
    const headers: Record<string, string> = { Authorization: authorization }
    for (const name of ['content-type', 'content-length', 'accept', 'openai-beta', 'openai-organization', 'openai-project']) {
      const value = incoming.headers[name]
      if (typeof value === 'string') headers[name] = value
    }
    const target = `${endpoint}${route.slice('/v1'.length)}`
    const upstream = request(target, { method: incoming.method, headers, signal: shutdown.signal }, reply => {
      // No redirect following: a compromised gateway cannot send the user's key elsewhere.
      if ((reply.statusCode ?? 0) >= 500) invalidate()
      const connectionHeaders = new Set((reply.headers.connection ?? '').split(',').map(value => value.trim().toLowerCase()))
      for (const [name, value] of Object.entries(reply.headers)) {
        if (value !== undefined && !connectionHeaders.has(name) &&
          !['connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'trailer', 'proxy-authenticate', 'proxy-authorization', 'set-cookie', 'location'].includes(name)) {
          response.setHeader(name, value)
        }
      }
      response.writeHead(reply.statusCode ?? 502)
      response.flushHeaders()
      reply.on('error', () => response.destroy())
      reply.on('aborted', () => { invalidate(); response.destroy() })
      reply.pipe(response)
    })
    function invalidate(): void {
      if (healthy?.endpoint === endpoint) healthy = undefined
      cooldown.set(endpoint, Date.now() + 15_000)
    }
    // Reasoning models can remain silent for several minutes before their first event.
    upstream.setTimeout(600_000, () => upstream.destroy(new Error('upstream timeout')))
    upstream.on('error', () => {
      invalidate()
      // The server may already have accepted a POST. Do not silently charge twice.
      if (response.headersSent) response.destroy()
      else fail(response, 502, 'RendCore connection failed. The next request will probe another endpoint.')
    })
    incoming.on('aborted', () => upstream.destroy())
    response.on('close', () => upstream.destroy())
    incoming.pipe(upstream)
  }

  const server = createServer((incoming, response) => {
    void forward(incoming, response).catch(() => {
      if (response.headersSent) response.destroy()
      else fail(response, 502, 'RendCore gateway request failed.')
    })
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => { server.removeListener('error', reject); resolve() })
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('RendCore loopback listener has no address')
  let closing: Promise<void> | undefined
  return {
    baseURL: `http://127.0.0.1:${address.port}${prefix}/v1`,
    close() {
      closing ??= new Promise<void>((resolve, reject) => {
        shutdown.abort()
        server.close(error => error ? reject(error) : resolve())
        server.closeAllConnections()
      })
      return closing
    }
  }
}
