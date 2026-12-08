import { describe, expect, test } from '@jest/globals'

import NearIntentsSwidgeProtocol, { QuoteVerificationError, verifyQuoteSignature } from '../index.js'

import { createAccount, loadFixture } from './helpers.js'

// Dry quotes captured from the live 1Click API on 2026-12-08, with a partner key sent as
// X-API-Key (keyless for live-keyless-public.json). No funds, no key in the files. Each file
// holds the sent `request`, the HTTP `status` and the response `json`, which is signed by the
// production 1Click key. They verify U1 (keyed basic echo), U2 (FLEX_INPUT + basic accepted)
// and U3 (FLEX_INPUT amountIn rule); see PLAN-AUDIT.md.
const KEYED_BASIC = [
  ['live-keyed-basic-exact-in.json', 'EXACT_INPUT'],
  ['live-keyed-basic-exact-out.json', 'EXACT_OUTPUT'],
  ['live-keyed-basic-flex.json', 'FLEX_INPUT']
]

const PUBLIC = ['live-keyed-public.json', 'live-keyless-public.json']

const ALL = [...KEYED_BASIC.map(([name]) => name), ...PUBLIC, 'live-keyed-default-omitted.json']

const clone = (value) => JSON.parse(JSON.stringify(value))

// The production signing key (the default), not the test key.
const protocol = () => new NearIntentsSwidgeProtocol(createAccount())

describe('live keyed quotes (2026-12-08)', () => {
  test.each(ALL)('%s was accepted (201) and verifies with the production key', (name) => {
    const { status, json } = loadFixture(name)
    expect(status).toBe(201)
    expect(verifyQuoteSignature(json)).toBe(true)
  })

  test.each(KEYED_BASIC)('U1: keyed basic %s (%s) echoes confidentiality basic and passes the S1 check', (name, swapType) => {
    const { request, json } = loadFixture(name)
    expect(request.swapType).toBe(swapType)
    expect(request.confidentiality).toBe('basic')
    expect(json.quoteRequest.confidentiality).toBe('basic')
    expect(() => protocol()._verifyQuote(request, json)).not.toThrow()
  })

  test.each(PUBLIC)('%s echoes confidentiality public and passes the S1 check', (name) => {
    const { request, json } = loadFixture(name)
    expect(json.quoteRequest.confidentiality).toBe('public')
    expect(() => protocol()._verifyQuote(request, json)).not.toThrow()
  })

  test('a keyed quote without confidentiality is public: the module must always send it explicitly', () => {
    const { request, json } = loadFixture('live-keyed-default-omitted.json')
    expect(request.confidentiality).toBeUndefined()
    expect(json.quoteRequest.confidentiality).toBe('public')
    expect(() => protocol()._verifyQuote({ ...request, confidentiality: 'basic' }, json)).toThrow(QuoteVerificationError)
  })

  test('U2/U3: FLEX_INPUT + basic is accepted; amountIn equals the request, minAmountIn applies the slippage', () => {
    const { request, json } = loadFixture('live-keyed-basic-flex.json')
    expect(json.quoteRequest.swapType).toBe('FLEX_INPUT')
    expect(json.quote.amountIn).toBe(request.amount)
    expect(BigInt(json.quote.minAmountIn)).toBe(BigInt(request.amount) * BigInt(10_000 - request.slippageTolerance) / 10_000n)
  })

  test('exact-out: amountOut covers the request and minAmountIn does not exceed amountIn', () => {
    const { request, json } = loadFixture('live-keyed-basic-exact-out.json')
    expect(BigInt(json.quote.amountOut) >= BigInt(request.amount)).toBe(true)
    expect(BigInt(json.quote.minAmountIn) <= BigInt(json.quote.amountIn)).toBe(true)
  })

  test.each(KEYED_BASIC)('S1: %s with a public echo is refused (the echo is unsigned)', (name) => {
    const { request, json } = loadFixture(name)
    const tampered = clone(json)
    tampered.quoteRequest.confidentiality = 'public'
    expect(verifyQuoteSignature(tampered)).toBe(true)
    expect(() => protocol()._verifyQuote(request, tampered)).toThrow(expect.objectContaining({ reason: 'QUOTE_MISMATCH' }))
  })

  test.each(KEYED_BASIC)('S2: %s with a tampered amountOut fails the signature', (name) => {
    const { request, json } = loadFixture(name)
    const tampered = clone(json)
    tampered.quote.amountOut = String(BigInt(tampered.quote.amountOut) + 1n)
    expect(verifyQuoteSignature(tampered)).toBe(false)
    expect(() => protocol()._verifyQuote(request, tampered)).toThrow(expect.objectContaining({ reason: 'INVALID_SIGNATURE' }))
  })
})
