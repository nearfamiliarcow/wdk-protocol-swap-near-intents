import { inspect } from 'util'

import { describe, expect, jest, test } from '@jest/globals'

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

function catchError (fn) {
  try {
    fn()
  } catch (error) {
    return error
  }
}

describe('OneClickClient', () => {
  const TOKENS_URL = 'https://1click.chaindefuser.com/v0/tokens'
  const QUOTE_URL = 'https://1click.chaindefuser.com/v0/quote'
  const SUBMIT_URL = 'https://1click.chaindefuser.com/v0/deposit/submit'

  const GET_INIT = { method: 'GET', headers: { Accept: 'application/json' }, signal: expect.any(AbortSignal) }

  function postInit (body, headers = {}) {
    return {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: expect.any(AbortSignal)
    }
  }

  const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
  const TX_HASH = '0x6d2f0a3c9e1b4f7a8d5c2e0b9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d'

  describe('configuration', () => {
    test('uses the default base url', async () => {
      const fetch = fetchReturning(jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch })

      await client.getTokens()

      expect(client.baseUrl).toBe(DEFAULT_BASE_URL)
      expect(fetch).toHaveBeenCalledWith(TOKENS_URL, GET_INIT)
    })

    test('strips trailing slashes from a custom base url and keeps its path', async () => {
      const fetch = fetchReturning(jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch, baseUrl: 'https://dummy-proxy.example.com/1click///' })

      await client.getTokens()

      expect(fetch).toHaveBeenCalledWith('https://dummy-proxy.example.com/1click/v0/tokens', GET_INIT)
    })

    test.each([
      ['not a url', 'not-a-url', "The 'baseUrl' option must be a valid http(s) url."],
      ['a non-http protocol', 'ftp://example.com', "The 'baseUrl' option must be a valid http(s) url."],
      ['credentials', 'https://user:pass@example.com', "The 'baseUrl' option must not contain credentials."]
    ])('throws ValueError for a base url with %s', (_, baseUrl, message) => {
      const error = catchError(() => new OneClickClient({ baseUrl, fetch: jest.fn() }))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message })
    })

    test('throws ValueError for an empty api key', () => {
      const error = catchError(() => new OneClickClient({ apiKey: '  ', fetch: jest.fn() }))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: "The 'apiKey' option must be a non-empty string." })
    })

    test.each([
      ['timeoutMs', -1],
      ['retries', 1.5]
    ])('throws ValueError for an invalid %s option', (name, value) => {
      const error = catchError(() => new OneClickClient({ fetch: jest.fn(), [name]: value }))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: `The '${name}' option must be a non-negative integer.` })
    })

    test('uses the global fetch when none is given', async () => {
      const spy = jest.spyOn(globalThis, 'fetch').mockResolvedValue(jsonResponse(TOKENS))
      const client = new OneClickClient()

      await expect(client.getTokens()).resolves.toEqual(TOKENS)
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith(TOKENS_URL, GET_INIT)
    })
  })

  describe('api key', () => {
    const KEY_HEADERS = { 'X-API-Key': SECRET_KEY }

    test('sends X-API-Key on a quote request when set', async () => {
      const fetch = fetchReturning(jsonResponse({ quote: {} }))
      const client = new OneClickClient({ fetch, apiKey: SECRET_KEY })

      await client.getQuote({ dry: true })

      expect(fetch).toHaveBeenCalledWith(QUOTE_URL, postInit({ dry: true }, KEY_HEADERS))
    })

    test('sends X-API-Key on a status request when set', async () => {
      const fetch = fetchReturning(jsonResponse({ quote: {} }))
      const client = new OneClickClient({ fetch, apiKey: SECRET_KEY })

      await client.getExecutionStatus(DEPOSIT_ADDRESS)

      expect(fetch).toHaveBeenCalledWith(
        `https://1click.chaindefuser.com/v0/status?depositAddress=${DEPOSIT_ADDRESS}`,
        { ...GET_INIT, headers: { Accept: 'application/json', ...KEY_HEADERS } }
      )
    })

    test('sends X-API-Key on a deposit submit request when set', async () => {
      const fetch = fetchReturning(jsonResponse({ quote: {} }))
      const client = new OneClickClient({ fetch, apiKey: SECRET_KEY })

      await client.submitDepositTx({ txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS })

      expect(fetch).toHaveBeenCalledWith(SUBMIT_URL, postInit({ txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS }, KEY_HEADERS))
    })

    test('sends no auth header without a key', async () => {
      const fetch = fetchReturning(jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch })

      await client.getTokens()

      expect(fetch).toHaveBeenCalledWith(TOKENS_URL, GET_INIT)
    })

    test('hasApiKey is true when a key is set', () => {
      const client = new OneClickClient({ fetch: jest.fn(), apiKey: SECRET_KEY })

      expect(client.hasApiKey).toBe(true)
    })

    test('hasApiKey is false without a key', () => {
      const client = new OneClickClient({ fetch: jest.fn() })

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
      expect(error).toMatchObject({
        reason: 'UNAUTHORIZED',
        message: '1Click API GET /v0/tokens failed with HTTP 401: bad key [redacted]. Check the API key.'
      })
      expect(error.message).not.toContain(SECRET_KEY)
      expect(error.body).not.toContain(SECRET_KEY)
      expect(error.apiMessage).toBe('bad key [redacted]')
      expect(JSON.stringify(error)).not.toContain(SECRET_KEY)
    })

    test('redacts the key from a transport error cause', async () => {
      const fetch = fetchReturning(new TypeError(`connect failed ${SECRET_KEY}`))
      const client = new OneClickClient({ fetch, apiKey: SECRET_KEY, retries: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toMatchObject({ reason: 'NETWORK_ERROR', message: '1Click API GET /v0/tokens could not be reached.' })
      expect(error.cause.message).not.toContain(SECRET_KEY)
    })
  })

  describe('requests', () => {
    test('posts the quote request as JSON', async () => {
      const fixture = loadFixture('quote-dry-base-usdc-arb-usdc.json')
      const fetch = fetchReturning(jsonResponse(fixture))
      const client = new OneClickClient({ fetch })

      const response = await client.getQuote({ dry: true, amount: '1' })

      expect(fetch).toHaveBeenCalledWith(QUOTE_URL, postInit({ dry: true, amount: '1' }))
      expect(response).toEqual(fixture)
    })

    test('passes deposit address and memo as query parameters', async () => {
      const fetch = fetchReturning(jsonResponse(loadFixture('status-pending-deposit.json')))
      const client = new OneClickClient({ fetch })

      await client.getExecutionStatus('UQA+addr/=', 'memo 1')

      expect(fetch).toHaveBeenCalledWith(
        'https://1click.chaindefuser.com/v0/status?depositAddress=UQA%2Baddr%2F%3D&depositMemo=memo+1',
        GET_INIT
      )
    })

    test('throws OneClickApiError when /v0/tokens is not an array', async () => {
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse({ tokens: [] })) })

      const promise = client.getTokens()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API GET /v0/tokens returned a malformed response: expected an array of tokens.'
      })
    })

    test('throws OneClickApiError for a malformed JSON body', async () => {
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse('<html>oops</html>')) })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API GET /v0/tokens returned a malformed response: the body is not valid JSON.',
        status: 200,
        body: '<html>oops</html>'
      })
    })
  })

  describe('errors', () => {
    test('maps a 400 to OneClickRequestError with status, correlationId and message', async () => {
      const body = loadFixture('error-recipient-not-valid.json')
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse(body, 400)) })

      const error = await client.getQuote({}).catch(e => e)

      expect(error).toBeInstanceOf(OneClickRequestError)
      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({
        message: `1Click API rejected POST /v0/quote (HTTP 400): recipient is not valid (correlationId: ${body.correlationId})`,
        status: 400,
        correlationId: body.correlationId,
        apiMessage: 'recipient is not valid',
        path: '/v0/quote'
      })
    })

    test.each([
      [401, 'UNAUTHORIZED', '1Click API GET /v0/tokens failed with HTTP 401: nope. Check the API key.'],
      [403, 'FORBIDDEN', '1Click API GET /v0/tokens failed with HTTP 403: nope.'],
      [404, 'NOT_FOUND', '1Click API GET /v0/tokens failed with HTTP 404: nope.'],
      [418, 'INVALID_RESPONSE', '1Click API GET /v0/tokens failed with HTTP 418: nope.']
    ])('maps HTTP %i to reason %s without retrying', async (status, reason, message) => {
      const fetch = fetchReturning(jsonResponse({ message: 'nope' }, status))
      const client = new OneClickClient({ fetch, retryDelayMs: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toMatchObject({ reason, message, status })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch).toHaveBeenCalledWith(TOKENS_URL, GET_INIT)
    })

    test('truncates long response bodies', async () => {
      const client = new OneClickClient({ fetch: fetchReturning(jsonResponse('x'.repeat(5000), 500)), retries: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error.body).toBe('x'.repeat(MAX_ERROR_BODY_LENGTH) + '…[truncated]')
    })
  })

  describe('retries', () => {
    test('retries a GET on 5xx and succeeds', async () => {
      const fetch = fetchReturning(jsonResponse({ message: 'down' }, 503), jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      await expect(client.getTokens()).resolves.toEqual(TOKENS)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(fetch).toHaveBeenNthCalledWith(1, TOKENS_URL, GET_INIT)
      expect(fetch).toHaveBeenNthCalledWith(2, TOKENS_URL, GET_INIT)
    })

    test('retries a GET on 429 and on network errors', async () => {
      const fetch = fetchReturning(jsonResponse({}, 429, { 'retry-after': '0' }), new TypeError('fetch failed'), jsonResponse(TOKENS))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      await expect(client.getTokens()).resolves.toEqual(TOKENS)
      expect(fetch).toHaveBeenCalledTimes(3)
      expect(fetch).toHaveBeenNthCalledWith(1, TOKENS_URL, GET_INIT)
      expect(fetch).toHaveBeenNthCalledWith(2, TOKENS_URL, GET_INIT)
      expect(fetch).toHaveBeenNthCalledWith(3, TOKENS_URL, GET_INIT)
    })

    test('gives up after the configured number of retries', async () => {
      const fetch = fetchReturning(() => jsonResponse({ message: 'down' }, 502))
      const client = new OneClickClient({ fetch, retries: 2, retryDelayMs: 1 })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toMatchObject({ reason: 'INTERNAL_SERVER_ERROR', message: '1Click API GET /v0/tokens failed with HTTP 502: down.' })
      expect(error.retryable).toBeUndefined()
      expect(fetch).toHaveBeenCalledTimes(3)
      expect(fetch).toHaveBeenNthCalledWith(1, TOKENS_URL, GET_INIT)
      expect(fetch).toHaveBeenNthCalledWith(2, TOKENS_URL, GET_INIT)
      expect(fetch).toHaveBeenNthCalledWith(3, TOKENS_URL, GET_INIT)
    })

    test('never retries POST /v0/quote', async () => {
      const fetch = fetchReturning(jsonResponse({ message: 'down' }, 503), jsonResponse({}))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      const promise = client.getQuote({ dry: false })

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTERNAL_SERVER_ERROR',
        message: '1Click API POST /v0/quote failed with HTTP 503: down.',
        status: 503
      })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch).toHaveBeenCalledWith(QUOTE_URL, postInit({ dry: false }))
    })

    test('never retries POST /v0/quote on a network error or timeout', async () => {
      const fetch = fetchReturning(new TypeError('fetch failed'))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      const promise = client.getQuote({ dry: false })

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({ reason: 'NETWORK_ERROR', message: '1Click API POST /v0/quote could not be reached.' })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch).toHaveBeenCalledWith(QUOTE_URL, postInit({ dry: false }))
    })

    test('never retries POST /v0/deposit/submit', async () => {
      const fetch = fetchReturning(jsonResponse({}, 500))
      const client = new OneClickClient({ fetch, retryDelayMs: 1 })

      const promise = client.submitDepositTx({ txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS })

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTERNAL_SERVER_ERROR',
        message: '1Click API POST /v0/deposit/submit failed with HTTP 500.'
      })
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch).toHaveBeenCalledWith(SUBMIT_URL, postInit({ txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS }))
    })
  })

  describe('timeouts', () => {
    const hanging = () => jest.fn((url, init) => new Promise(() => {}))

    test('times out a request whose fetch never settles (AbortSignal.timeout path)', async () => {
      const fetch = hanging()
      const client = new OneClickClient({ fetch, timeoutMs: 20, retries: 0 })

      const error = await client.getTokens().catch(e => e)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toMatchObject({ reason: 'REQUEST_TIMEOUT', message: '1Click API GET /v0/tokens timed out after 20 ms.' })
      expect(fetch).toHaveBeenCalledWith(TOKENS_URL, GET_INIT)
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
        const promise = client.getTokens()
        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({ reason: 'REQUEST_TIMEOUT', message: '1Click API GET /v0/tokens timed out after 20 ms.' })
      } finally {
        AbortSignal.timeout = original
      }
    })

    test('retries a timed out GET', async () => {
      let calls = 0
      const fetch = jest.fn(() => (++calls === 1 ? new Promise(() => {}) : Promise.resolve(jsonResponse(TOKENS))))
      const client = new OneClickClient({ fetch, timeoutMs: 20, retryDelayMs: 1 })

      await expect(client.getTokens()).resolves.toEqual(TOKENS)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(fetch).toHaveBeenNthCalledWith(1, TOKENS_URL, GET_INIT)
      expect(fetch).toHaveBeenNthCalledWith(2, TOKENS_URL, GET_INIT)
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
