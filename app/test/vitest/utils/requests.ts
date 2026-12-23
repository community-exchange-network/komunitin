import { onTestFinished, vi } from 'vitest'
import server from '@/server'
import { waitFor } from './index'

/** Pause requests matching a path suffix until resumed or the test finishes. */
export function pauseRequests(path: string) {
  const { promise, resolve } = Promise.withResolvers<void>()
  const fetch = globalThis.fetch
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, options) => {
    if (new URL(String(url)).pathname.endsWith(path)) await promise
    return fetch(url, options)
  })
  const resume = () => {
    requests.mockRestore()
    resolve()
  }
  onTestFinished(resume)
  return resume
}

/** Read the latest matching PATCH since the previous read and check that it succeeded. */
export const capturePatches = () => {
  const requests = vi.spyOn(server.pretender, 'handledRequest')
  onTestFinished(() => requests.mockRestore())
  return async (url: string | RegExp) => {
    const request = () => requests.mock.calls.findLast(([method, requestUrl]) =>
      (typeof url === 'string' ? requestUrl === url : url.test(requestUrl)) && method === 'PATCH'
    )?.[2]
    await waitFor(() => !!request(), true, `Expected PATCH ${url}`)
    const { status, requestBody } = request()
    expect(status).toBe(200)
    requests.mockClear()
    const { data } = JSON.parse(requestBody) as { data: Record<string, unknown> }
    return data
  }
}

/** Fail matching PATCH requests until restored, recording each failed attempt. */
export const failPatches = (url: string, { status = 503, code = 'UnknownServer' } = {}) => {
  const fetch = globalThis.fetch
  const attempts: RequestInit[] = []
  const requests = vi.spyOn(globalThis, 'fetch').mockImplementation((requestUrl, options) => {
    if (String(requestUrl) === url && options?.method === 'PATCH') {
      attempts.push(options)
      const body = JSON.stringify({ errors: [{ code, title: 'Request failed' }] })
      return Promise.resolve(new Response(body, { status }))
    }
    return fetch(requestUrl, options)
  })
  const restore = () => requests.mockRestore()
  onTestFinished(restore)
  return { restore, attempts }
}
