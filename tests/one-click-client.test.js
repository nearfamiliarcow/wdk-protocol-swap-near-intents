import { inspect } from 'util'

import { afterEach, describe, expect, jest, test } from '@jest/globals'

import { ProviderError, ValueError } from '@tetherto/wdk-wallet/protocols'

import OneClickClient, { DEFAULT_BASE_URL, createTimeoutSignal } from '../src/one-click-client.js'
import { MAX_ERROR_BODY_LENGTH, OneClickApiError, OneClickRequestError } from '../src/errors.js'

import { SECRET_KEY, TOKENS, jsonResponse, loadFixture } from './helpers.js'

function fetchReturning (...responses) {
  let i = 0
  return jest.fn(async () => {
    const next = responses[Math.min(i++, responses.length - 1)]
    if (next instanceof Error) throw next
    return typeof next === 'function' ? next() : next
  })
}

function headersOf (fetch, call = 0) {
  return fetch.mock.calls[call][1].headers
}

describe('OneClickClient', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  describe('configuration', () => {
    test('uses the default base url', async () => {
      const fetch = fetchReturning(jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch })

      await client.getTokens()

      expect(client.baseUrl).toBe(DEFAULT_BASE_URL)
      expect(fetch.mock.calls[0][0]).toBe('https://1click.chaindefuser.com/v0/tokens')
    })

    test('strips trailing slashes from a custom base url and keeps its path', async () => {
      const fetch = fetchReturning(jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch, baseUrl: 'https://proxy.example.com/1click///' })

      await client.getTokens()

      expect(fetch.mock.calls[0][0]).toBe('https://proxy.example.com/1click/v0/tokens')
    })

    test.each([
      ['not a url', 'not-a-url'],
      ['a non-http protocol', 'ftp://example.com'],
      ['credentials', 'https://user:pass@example.com'],
      ['a non-string', 42]
    ])('throws ValueError for a base url with %s', (_, baseUrl) => {
      expect(() => new OneClickClient({ baseUrl, fetch: jest.fn() })).toThrow(ValueError)
    })

    test('throws ValueError for an empty api key', () => {
      expect(() => new OneClickClient({ apiKey: '  ', fetch: jest.fn() })).toThrow(ValueError)
      expect(() => new OneClickClient({ apiKey: 123, fetch: jest.fn() })).toThrow(ValueError)
    })

    test('throws ValueError for a non-function fetch', () => {
      expect(() => new OneClickClient({ fetch: 'fetch' })).toThrow(ValueError)
    })

    test('throws ValueError for invalid timeout or retry options', () => {
      expect(() => new OneClickClient({ fetch: jest.fn(), timeoutMs: -1 })).toThrow(ValueError)
      expect(() => new OneClickClient({ fetch: jest.fn(), retries: 1.5 })).toThrow(ValueError)
      expect(() => new OneClickClient({ fetch: jest.fn(), retryDelayMs: 'x' })).toThrow(ValueError)
    })

    test('uses the global fetch when none is given', async () => {
      const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(TOKENS))
      const client = new OneClickClient()

      await expect(client.getTokens()).resolves.toHaveLength(TOKENS.length)
      expect(spy).toHaveBeenCalledTimes(1)
    })
  })

  describe('api key', () => {
    test('sends X-API-Key on every endpoint when set', async () => {
      const fetch = fetchReturning(() => jsonResponse({ quote: {} }))
      const client = new OneClickClient({ fetch, apiKey: SECRET_KEY })

      await client.getQuote({ dry: true })
      await client.getExecutionStatus('0xabc')
      await client.submitDepositTx({ txHash: '0x1', depositAddress: '0xabc' })

      for (let i = 0; i < 3; i++) {
        expect(headersOf(fetch, i)['X-API-Key']).toBe(SECRET_KEY)
        expect(headersOf(fetch, i).Authorization).toBeUndefined()
      }
      expect(client.hasApiKey).toBe(true)
    })

    test('sends no auth header without a key', async () => {
      const fetch = fetchReturning(jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch })

      await client.getTokens()

      expect(headersOf(fetch)['X-API-Key']).toBeUndefined()
      expect(client.hasApiKey).toBe(false)
    })

    test('never exposes the key through serialisation or inspection', () => {
      const client = new OneClickClient({ fetch: jest.fn(), apiKey: SECRET_KEY })

      expect(JSON.stringify(client)).not.toContain(SECRET_KEY)
      expect(inspect(client, { depth: 10, showHidden: true })).not.toContain(SECRET_KEY)
      expect(Object.values(client).join(' ')).not.toContain(SECRET_KEY)
    })

    test('redacts the key if a response echoes it', async () => {
      const fetch = fetchReturning(jsonResponse({ message: `bad key ${SECRET_KEY}` }, 401))
      const client = new OneClickClient({ fetch, apiKey: SECRET_KEY })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error.message).not.toContain(SECRET_KEY)
      expect(error.body).not.toContain(SECRET_KEY)
      expect(error.apiMessage).toContain('[redacted]')
      expect(JSON.stringify(error)).not.toContain(SECRET_KEY)
    })

    test('redacts the key from a transport error cause', async () => {
      const fetch = fetchReturning(new TypeError(`connect failed ${SECRET_KEY}`))
      const client = new OneClickClient({ fetch, apiKey: SECRET_KEY, retries: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error.reason).toBe('NETWORK_ERROR')
      expect(error.cause.message).not.toContain(SECRET_KEY)
    })
  })

  describe('requests', () => {
    test('posts the quote request as JSON', async () => {
      const fetch = fetchReturning(jsonResponse(loadFixture('quote-dry-base-usdc-arb-usdc.json')))
      const client = new OneClickClient({ fetch })

      const response = await client.getQuote({ dry: true, amount: '1' })

      const [url, init] = fetch.mock.calls[0]
      expect(url).toBe('https://1click.chaindefuser.com/v0/quote')
      expect(init.method).toBe('POST')
      expect(init.headers['Content-Type']).toBe('application/json')
      expect(JSON.parse(init.body)).toEqual({ dry: true, amount: '1' })
      expect(response.quote.amountOut).toBe('4994183')
    })

    test('passes deposit address and memo as query parameters', async () => {
      const fetch = fetchReturning(jsonResponse(loadFixture('status-pending-deposit.json')))
      const client = new OneClickClient({ fetch })

      await client.getExecutionStatus('UQA+addr/=', 'memo 1')

      const url = new URL(fetch.mock.calls[0][0])
      expect(url.pathname).toBe('/v0/status')
      expect(url.searchParams.get('depositAddress')).toBe('UQA+addr/=')
      expect(url.searchParams.get('depositMemo')).toBe('memo 1')
    })

    test('throws OneClickApiError when /v0/tokens is not an array', async () => {
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse({ tokens: [] })) })

      await expect(client.getTokens()).rejects.toMatchObject({ name: 'OneClickApiError', reason: 'INVALID_RESPONSE' })
    })

    test('throws OneClickApiError for a malformed JSON body', async () => {
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse('<html>oops</html>')) })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toBeInstanceOf(ProviderError)
      expect(error.reason).toBe('INVALID_RESPONSE')
      expect(error.status).toBe(200)
      expect(error.body).toBe('<html>oops</html>')
    })
  })

  describe('errors', () => {
    test('maps a 400 to OneClickRequestError with status, correlationId and message', async () => {
      const body = loadFixture('error-recipient-not-valid.json')
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse(body, 400)) })

      const error = await client.getQuote({}).catch(e => e)

      expect(error).toBeInstanceOf(OneClickRequestError)
      expect(error).toBeInstanceOf(ValueError)
      expect(error.status).toBe(400)
      expect(error.correlationId).toBe(body.correlationId)
      expect(error.apiMessage).toBe('recipient is not valid')
      expect(error.path).toBe('/v0/quote')
      expect(error.message).toContain('recipient is not valid')
      expect(error.message).toContain(body.correlationId)
    })

    test.each([
      [401, 'UNAUTHORIZED'],
      [403, 'FORBIDDEN'],
      [404, 'NOT_FOUND'],
      [418, 'INVALID_RESPONSE']
    ])('maps HTTP %i to reason %s without retrying', async (status, reason) => {
      const fetch = fetchReturning(jsonResponse({ message: 'nope' }, status))
      const client = new OneClickClient({ fetch, retryDelayMs: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error.reason).toBe(reason)
      expect(error.status).toBe(status)
      expect(fetch).toHaveBeenCalledTimes(1)
    })

    test('truncates long response bodies', async () => {
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse('x'.repeat(5000), 500)), retries: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error.body.length).toBeLessThanOrEqual(MAX_ERROR_BODY_LENGTH + 20)
      expect(error.body).toContain('[truncated]')
    })
  })

  describe('retries', () => {
    test('retries a GET on 5xx and succeeds', async () => {
      const fetch = fetchReturning(jsonResponse({ message: 'down' }, 503), jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      await expect(client.getTokens()).resolves.toHaveLength(TOKENS.length)
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    test('retries a GET on 429 and on network errors', async () => {
      const fetch = fetchReturning(jsonResponse({}, 429, { 'retry-after': '0' }), new TypeError('fetch failed'), jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      await expect(client.getTokens()).resolves.toHaveLength(TOKENS.length)
      expect(fetch).toHaveBeenCalledTimes(3)
    })

    test('gives up after the configured number of retries', async () => {
      const fetch = fetchReturning(() => jsonResponse({ message: 'down' }, 502))
      const client = new OneClickClient({ fetch, retries: 2, retryDelayMs: 1 })

      const error = await client.getTokens().catch(e => e)

      expect(error.reason).toBe('INTERNAL_SERVER_ERROR')
      expect(error.retryable).toBeUndefined()
      expect(fetch).toHaveBeenCalledTimes(3)
    })

    test('never retries POST /v0/quote', async () => {
      const fetch = fetchReturning(jsonResponse({ message: 'down' }, 503), jsonResponse({}))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      await expect(client.getQuote({ dry: false })).rejects.toMatchObject({ status: 503 })
      expect(fetch).toHaveBeenCalledTimes(1)
    })

    test('never retries POST /v0/quote on a network error or timeout', async () => {
      const fetch = fetchReturning(new TypeError('fetch failed'))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      await expect(client.getQuote({ dry: false })).rejects.toMatchObject({ reason: 'NETWORK_ERROR' })
      expect(fetch).toHaveBeenCalledTimes(1)
    })

    test('never retries POST /v0/deposit/submit', async () => {
      const fetch = fetchReturning(jsonResponse({}, 500))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      await expect(client.submitDepositTx({ txHash: '1', depositAddress: '2' })).rejects.toBeInstanceOf(OneClickApiError)
      expect(fetch).toHaveBeenCalledTimes(1)
    })
  })

  describe('timeouts', () => {
    const hanging = () => jest.fn((url, init) => new Promise(() => {}))

    test('times out a request whose fetch never settles (AbortSignal.timeout path)', async () => {
      expect(typeof AbortSignal.timeout).toBe('function')
      const fetch = hanging()
      const client = new OneClickClient({ fetch, timeoutMs: 20, retries: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error.reason).toBe('REQUEST_TIMEOUT')
      expect(error.message).toContain('timed out after 20 ms')
      expect(fetch.mock.calls[0][1].signal).toBeDefined()
    })

    test('falls back to AbortController + setTimeout without AbortSignal.timeout', async () => {
      const original = AbortSignal.timeout
      try {
        delete AbortSignal.timeout
        AbortSignal.timeout = undefined

        const { signal, clear } = createTimeoutSignal(10)
        expect(signal.aborted).toBe(false)
        await new Promise(resolve => setTimeout(resolve, 30))
        expect(signal.aborted).toBe(true)
        clear()

        const client = new OneClickClient({ fetch: hanging(), timeoutMs: 20, retries: 0 })
        await expect(client.getTokens()).rejects.toMatchObject({ reason: 'REQUEST_TIMEOUT' })
      } finally {
        AbortSignal.timeout = original
      }
    })

    test('retries a timed out GET', async () => {
      let calls = 0
      const fetch = jest.fn(() => (++calls === 1 ? new Promise(() => {}) : Promise.resolve(jsonResponse(TOKENS))))
      const client = new OneClickClient({ fetch, timeoutMs: 20, retryDelayMs: 1 })

      await expect(client.getTokens()).resolves.toHaveLength(TOKENS.length)
      expect(fetch).toHaveBeenCalledTimes(2)
    })

    test('extends the quote timeout by quoteWaitingTimeMs', async () => {
      let resolve
      const fetch = jest.fn(() => new Promise(r => { resolve = r }))
      const client = new OneClickClient({ fetch, timeoutMs: 20 })

      const pending = client.getQuote({ quoteWaitingTimeMs: 100 })
      await new Promise(r => setTimeout(r, 40))
      resolve(jsonResponse({ ok: true }))

      await expect(pending).resolves.toEqual({ ok: true })
    })
  })
})
