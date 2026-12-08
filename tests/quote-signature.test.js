import { describe, expect, test } from '@jest/globals'

import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base58 } from '@scure/base'

import {
  DEFAULT_QUOTE_SIGNING_PUBLIC_KEY,
  canonicalJson,
  isValidPublicKey,
  quoteHash,
  verifyQuoteSignature
} from '../src/quote-signature.js'

import { TEST_SIGNING_PUBLIC_KEY, loadFixture, signQuote } from './helpers.js'

// Real responses captured from the live 1Click API (keyless, no funds), each signed by the
// production 1Click key: they prove the port matches production signatures (S2).
const LIVE_SIGNED = [
  'quote-live-base-usdc-arb-usdc.json',
  'quote-live-ton-native-arb-usdc.json',
  'quote-live-ton-usdt-arb-usdc.json',
  'quote-live-ton-usdt-arb-usdc-2.json',
  'quote-dry-base-usdc-arb-usdc.json',
  'quote-dry-base-usdc-arb-usdc-2.json'
]

const clone = (value) => JSON.parse(JSON.stringify(value))

describe('verifyQuoteSignature (S2)', () => {
  test('the built-in key is the 1Click SDK key', () => {
    expect(DEFAULT_QUOTE_SIGNING_PUBLIC_KEY).toBe('ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc')
  })

  test.each(LIVE_SIGNED)('the genuine live response %s verifies with the default key', (name) => {
    expect(verifyQuoteSignature(loadFixture(name))).toBe(true)
  })

  test.each([
    ['depositAddress', (r) => { r.quote.depositAddress = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d8' }],
    ['recipient', (r) => { r.quoteRequest.recipient = '0x000000000000000000000000000000000000dEaD' }],
    ['refundTo', (r) => { r.quoteRequest.refundTo = '0x000000000000000000000000000000000000dEaD' }],
    ['amountIn', (r) => { r.quote.amountIn = '5000001' }],
    ['request amount', (r) => { r.quoteRequest.amount = '5000001' }],
    ['amountOut', (r) => { r.quote.amountOut = '4994184' }],
    ['minAmountOut', (r) => { r.quote.minAmountOut = '1' }],
    ['deadline', (r) => { r.quote.deadline = '2030-01-01T00:00:00.000Z' }],
    ['destinationAsset', (r) => { r.quoteRequest.destinationAsset = 'nep141:eth.omft.near' }],
    ['timestamp', (r) => { r.timestamp = '2026-12-07T20:47:05.658Z' }],
    ['added depositMemo', (r) => { r.quote.depositMemo = '1' }],
    ['added referral', (r) => { r.quoteRequest.referral = 'someone-else' }]
  ])('a live quote with a tampered %s fails', (_, tamper) => {
    const response = clone(loadFixture('quote-live-base-usdc-arb-usdc.json'))
    tamper(response)
    expect(verifyQuoteSignature(response)).toBe(false)
  })

  test('a tampered TON deposit address fails', () => {
    const response = clone(loadFixture('quote-live-ton-native-arb-usdc.json'))
    response.quote.depositAddress = 'UQAvDYJ9qossVBcqW83wTTHz-za3jWjyyAlCmMyx6pG2AO3V'
    expect(verifyQuoteSignature(response)).toBe(false)
  })

  test('unsigned fields (appFees, depositMode, confidentiality, correlationId) are not covered by the signature', () => {
    // Why the module also cross-checks the echoed request (S1).
    const response = clone(loadFixture('quote-live-base-usdc-arb-usdc.json'))
    response.quoteRequest.confidentiality = 'basic'
    response.quoteRequest.appFees = [{ recipient: 'evil.near', fee: 100 }]
    response.correlationId = 'x'
    expect(verifyQuoteSignature(response)).toBe(true)
  })

  test.each([...LIVE_SIGNED, 'quote-dry-public-keyless.json'])(
    'signature scope: %s does not verify over the whole request (the docs\' message), only over the SDK subset',
    (name) => {
      // The docs describe stringify({ ...quoteRequest, ...quoteResponse, timestamp }); production
      // signs the SDK subset. This pins the scope stated in src/quote-signature.js.
      const response = loadFixture(name)
      const whole = canonicalJson({ ...response.quoteRequest, ...response.quote, timestamp: response.timestamp })
      const message = new TextEncoder().encode(base58.encode(sha256(new TextEncoder().encode(whole))))
      const key = base58.decode(DEFAULT_QUOTE_SIGNING_PUBLIC_KEY.slice('ed25519:'.length))
      const signature = base58.decode(response.signature.slice('ed25519:'.length))

      expect(ed25519.verify(signature, message, key)).toBe(false)
      expect(verifyQuoteSignature(response)).toBe(true)
    }
  )

  test('another key, a missing or malformed signature, and malformed responses fail without throwing', () => {
    const response = loadFixture('quote-live-base-usdc-arb-usdc.json')
    expect(verifyQuoteSignature(response, TEST_SIGNING_PUBLIC_KEY)).toBe(false)
    expect(verifyQuoteSignature({ ...response, signature: undefined })).toBe(false)
    expect(verifyQuoteSignature({ ...response, signature: 'ed25519:0OIl' })).toBe(false)
    expect(verifyQuoteSignature({ ...response, signature: 'ed25519:abc' })).toBe(false)
    expect(verifyQuoteSignature(response, 'ed25519:not-a-key')).toBe(false)
    expect(verifyQuoteSignature({ ...response, quote: null })).toBe(false)
    expect(verifyQuoteSignature({ ...response, quoteRequest: undefined })).toBe(false)
    expect(verifyQuoteSignature(null)).toBe(false)
  })

  test('a signature without the ed25519: prefix verifies, as in the SDK', () => {
    const response = loadFixture('quote-live-base-usdc-arb-usdc.json')
    expect(verifyQuoteSignature({ ...response, signature: response.signature.slice('ed25519:'.length) })).toBe(true)
  })

  test('a quote signed with a configured key verifies with that key only (K7)', () => {
    const response = signQuote(clone(loadFixture('quote-live-base-usdc-arb-usdc.json')))
    expect(verifyQuoteSignature(response, TEST_SIGNING_PUBLIC_KEY)).toBe(true)
    expect(verifyQuoteSignature(response)).toBe(false)
  })

  test('falsy optional fields are dropped from the signed data, as in the SDK', () => {
    const response = clone(loadFixture('quote-live-base-usdc-arb-usdc.json'))
    expect(response.quoteRequest.quoteWaitingTimeMs).toBe(0)
    const hash = quoteHash(response)
    delete response.quoteRequest.quoteWaitingTimeMs
    expect(quoteHash(response)).toBe(hash)
  })

  test('isValidPublicKey', () => {
    expect(isValidPublicKey(DEFAULT_QUOTE_SIGNING_PUBLIC_KEY)).toBe(true)
    expect(isValidPublicKey('reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc')).toBe(true)
    expect(isValidPublicKey('ed25519:abc')).toBe(false)
    expect(isValidPublicKey('ed25519:0OIl')).toBe(false)
    expect(isValidPublicKey(42)).toBe(false)
  })
})

describe('canonicalJson', () => {
  test('sorts keys at every level and skips undefined entries, like json-stable-stringify', () => {
    expect(canonicalJson({ b: 1, a: { d: undefined, c: [3, undefined, 'x'] }, e: null, f: true })).toBe('{"a":{"c":[3,null,"x"]},"b":1,"e":null,"f":true}')
    expect(canonicalJson('a"b')).toBe('"a\\"b"')
    expect(canonicalJson(undefined)).toBeUndefined()
    expect(canonicalJson({ t: new Date(0) })).toBe('{"t":"1970-01-01T00:00:00.000Z"}')
  })
})
