// Copyright 2026 Defuse Labs
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

import { describe, expect, test } from '@jest/globals'

import NearIntentsSwidgeProtocol, { QuoteVerificationError, verifyQuoteSignature } from '../index.js'

import { TokenSnapshot } from '../src/token-registry.js'

import { SECRET_KEY, TOKENS, createAccount, loadFixture } from './helpers.js'

// Dry quotes captured from the live 1Click API on 2026-12-08 (keyless unless the name says
// keyed; no key in the files, no funds). Each file holds the sent `request`, the HTTP `status`
// and the response `json`, signed by the production 1Click key. See PLAN-AUDIT.md W1, W2.

const clone = (value) => JSON.parse(JSON.stringify(value))

// The production signing key (the default), not the test key.
const keylessProtocol = () => new NearIntentsSwidgeProtocol(createAccount())
const keyedProtocol = () => new NearIntentsSwidgeProtocol(createAccount(), { apiKey: SECRET_KEY })

/**
 * Runs the real quote path (_requestQuote: shape, referral, signature, echo) on a fixture.
 * Some capture scripts omitted 'confidentiality' (1Click then defaults to 'public'); the module
 * always sends it, so the request is completed with the value the module would have sent.
 */
async function requestFixture (protocol, name) {
  const { request, json } = loadFixture(name)
  protocol._client.getQuote = async () => clone(json)
  return protocol._requestQuote({ confidentiality: 'public', ...request }, /** @type {any} */ ({}))
}

describe('W1: app fees (live, 2026-12-08)', () => {
  test('keyless: fee 50 is echoed as 25; the signature verifies and the quote is accepted', async () => {
    const { request, json } = loadFixture('live-keyless-fees50.json')
    expect(request.appFees).toEqual([{ recipient: 'tether-wdk.near', fee: 50 }])
    expect(json.quoteRequest.appFees).toEqual([{ recipient: 'tether-wdk.near', fee: 25 }])
    expect(verifyQuoteSignature(json)).toBe(true)

    const response = await requestFixture(keylessProtocol(), 'live-keyless-fees50.json')
    expect(keylessProtocol()._echoedAppFees(response)).toEqual([{ recipient: 'tether-wdk.near', fee: 25 }])
  })

  test('keyed: fee 50 is echoed unchanged; the signature verifies and the quote is accepted', async () => {
    const { json } = loadFixture('live-keyed-fees50.json')
    expect(json.quoteRequest.appFees).toEqual([{ recipient: 'tether-wdk.near', fee: 50 }])
    expect(verifyQuoteSignature(json)).toBe(true)
    await expect(requestFixture(keyedProtocol(), 'live-keyed-fees50.json')).resolves.toBeDefined()
  })

  test('the halved echo is refused on an authenticated path', async () => {
    const error = await requestFixture(keyedProtocol(), 'live-keyless-fees50.json').catch(e => e)
    expect(error).toBeInstanceOf(QuoteVerificationError)
    expect(error.reason).toBe('QUOTE_MISMATCH')
  })

  test('output impact of the 50 bps fee is about 50 bps in both modes (vs the no-fee keyless baseline)', () => {
    const baseline = 4_993_903n
    for (const name of ['live-keyless-fees50.json', 'live-keyed-fees50.json']) {
      const out = BigInt(loadFixture(name).json.quote.amountOut)
      const bps = Number((baseline - out) * 10_000n / baseline)
      expect(bps).toBeGreaterThanOrEqual(45)
      expect(bps).toBeLessThanOrEqual(55)
    }
  })
})

describe('W1: app fee echo rule', () => {
  const fee = (recipient, value) => ({ recipient, fee: value })
  const A = 'a.near'
  const B = 'b.near'

  test.each([
    ['equal', [fee(A, 50)], [fee(A, 50)]],
    ['halved', [fee(A, 50)], [fee(A, 25)]],
    ['odd, halved up', [fee(A, 25)], [fee(A, 13)]],
    ['odd, halved down', [fee(A, 25)], [fee(A, 12)]],
    ['1 bps, halved down to 0 (documented)', [fee(A, 1)], [fee(A, 0)]],
    ['1 bps, halved up to 1', [fee(A, 1)], [fee(A, 1)]],
    ['two fees, one halved', [fee(A, 50), fee(B, 30)], [fee(A, 25), fee(B, 30)]],
    ['none requested, empty echo', undefined, []],
    ['none requested, no echo', undefined, undefined]
  ])('keyless accepts: %s', (_, requested, echoed) => {
    expect(keylessProtocol()._appFeesEchoMatches(requested, echoed)).toBe(true)
  })

  test.each([
    ['another fee', [fee(A, 50)], [fee(A, 24)]],
    ['above the request', [fee(A, 50)], [fee(A, 51)]],
    ['zero', [fee(A, 50)], [fee(A, 0)]],
    ['a string fee', [fee(A, 50)], [fee(A, '25')]],
    ['another recipient', [fee(A, 50)], [fee(B, 25)]],
    ['swapped order', [fee(A, 50), fee(B, 30)], [fee(B, 15), fee(A, 25)]],
    ['a missing fee', [fee(A, 50), fee(B, 30)], [fee(A, 25)]],
    ['an extra fee', [fee(A, 50)], [fee(A, 25), fee(B, 1)]],
    ['an echo when none was requested', undefined, [fee(A, 1)]],
    ['no echo when one was requested', [fee(A, 50)], undefined],
    ['a null entry', [fee(A, 50)], [null]]
  ])('keyless refuses: %s', (_, requested, echoed) => {
    expect(keylessProtocol()._appFeesEchoMatches(requested, echoed)).toBe(false)
  })

  test('keyed accepts only the exact fee', () => {
    const protocol = keyedProtocol()
    expect(protocol._appFeesEchoMatches([fee(A, 50)], [fee(A, 50)])).toBe(true)
    expect(protocol._appFeesEchoMatches([fee(A, 50)], [fee(A, 25)])).toBe(false)
    expect(protocol._appFeesEchoMatches([fee(A, 25)], [fee(A, 13)])).toBe(false)
    expect(protocol._appFeesEchoMatches([fee(A, 1)], [fee(A, 0)])).toBe(false)
  })

  test('a mismatched echo is a QUOTE_MISMATCH through _verifyQuote, with the live fixture', () => {
    const { request, json } = loadFixture('live-keyless-fees50.json')
    const tampered = clone(json)
    tampered.quoteRequest.appFees[0].fee = 24
    expect(verifyQuoteSignature(tampered)).toBe(true) // appFees are not signed
    expect(() => keylessProtocol()._verifyQuote(request, tampered)).toThrow(expect.objectContaining({ reason: 'QUOTE_MISMATCH' }))
  })
})

describe('W2: origin chains (live, 2026-12-08)', () => {
  test.each([
    'live-keyless-sol.json',
    'live-keyless-ton.json',
    'live-keyless-eth-native.json'
  ])('%s verifies and passes the quote checks', async (name) => {
    const { status, json } = loadFixture(name)
    expect(status).toBe(201)
    expect(verifyQuoteSignature(json)).toBe(true)
    await expect(requestFixture(keylessProtocol(), name)).resolves.toBeDefined()
  })

  // Known 1Click issue (open item W2): Bitcoin-origin quotes are answered with 201 but their
  // signature does not verify. The module fails closed. If 1Click fixes it, new fixtures will
  // verify and these tests document the old behaviour only.
  test.each([
    ['live-keyless-btc-small.json', keylessProtocol],
    ['live-keyless-btc-big.json', keylessProtocol],
    ['live-keyless-btc-legacy.json', keylessProtocol],
    ['live-keyless-btc.json', keylessProtocol],
    ['live-keyed-btc.json', keyedProtocol]
  ])('%s (BTC origin) does not verify and is refused with INVALID_SIGNATURE', async (name, protocol) => {
    const { status, json } = loadFixture(name)
    expect(status).toBe(201)
    expect(json.quoteRequest.originAsset).toBe('nep141:btc.omft.near')
    expect(verifyQuoteSignature(json)).toBe(false)

    const error = await requestFixture(protocol(), name).catch(e => e)
    expect(error).toBeInstanceOf(QuoteVerificationError)
    expect(error.reason).toBe('INVALID_SIGNATURE')
    expect(error.message).toMatch(/^Unusable 1Click quote: its 1Click signature did not verify\. \(correlationId: [^)]+\) Nothing was sent\./)
    expect(error.correlationId).toBe(json.correlationId)
  })
})

describe('Phase 9 sweep: Bitcoin either side, deprecated assets (live, 2026-12-08)', () => {
  const BITCOIN_HINT = /Nothing was sent\. This is likely the known 1Click issue: quotes with Bitcoin as the source or the destination currently fail signature verification/
  const withSnapshot = () => ({ snapshot: new TokenSnapshot(TOKENS, 0) })

  // Known 1Click issue (W2, widened): Bitcoin as the DESTINATION fails too, not only as the
  // source. The module refuses before anything is sent.
  test.each([
    ['live-keyless-dest-btc.json', 'destinationAsset'],
    ['live-keyless-btc-to-arb.json', 'originAsset']
  ])('%s (BTC as %s) does not verify, is refused and names the Bitcoin issue', async (name, side) => {
    const { status, json } = loadFixture(name)
    expect(status).toBe(201)
    expect(json.quoteRequest[side]).toBe('nep141:btc.omft.near')
    expect(verifyQuoteSignature(json)).toBe(false)

    for (const context of [{}, withSnapshot()]) {
      const { request } = loadFixture(name)
      const protocol = keylessProtocol()
      protocol._client.getQuote = async () => clone(json)
      const error = await protocol._requestQuote({ confidentiality: 'public', ...request }, /** @type {any} */ (context)).catch(e => e)
      expect(error).toBeInstanceOf(QuoteVerificationError)
      expect(error.reason).toBe('INVALID_SIGNATURE')
      expect(error.message).toMatch(/^Unusable 1Click quote: its 1Click signature did not verify\. \(correlationId: [^)]+\) Nothing was sent\./)
      expect(error.message).toMatch(BITCOIN_HINT)
      expect(error.correlationId).toBe(json.correlationId)
    }
  })

  test.each([
    ['live-keyless-bsc-deprecated.json', 'nep141:bnb.omdep.near'],
    ['live-keyless-pol-deprecated.json', 'nep141:pol.omdep.near']
  ])('%s (raw deprecated asset id) is refused with a hint naming %s', async (name, current) => {
    const { request, json } = loadFixture(name)
    expect(verifyQuoteSignature(json)).toBe(false)

    const protocol = keylessProtocol()
    protocol._client.getQuote = async () => clone(json)
    const error = await protocol._requestQuote({ confidentiality: 'public', ...request }, /** @type {any} */ (withSnapshot())).catch(e => e)
    expect(error).toBeInstanceOf(QuoteVerificationError)
    expect(error.reason).toBe('INVALID_SIGNATURE')
    expect(error.message).toContain(`The asset '${request.originAsset}' is marked deprecated by 1Click`)
    expect(error.message).toContain(`Use the current asset '${current}' instead.`)
    expect(error.message).not.toMatch(BITCOIN_HINT)
  })

  test('a current (non-deprecated) nep245 native verifies: the failure is not about nep245', async () => {
    const { json } = loadFixture('live-keyless-op-nep245.json')
    expect(json.quoteRequest.originAsset).toMatch(/^nep245:/)
    expect(verifyQuoteSignature(json)).toBe(true)
    await expect(requestFixture(keylessProtocol(), 'live-keyless-op-nep245.json')).resolves.toBeDefined()
  })

  test('a bad signature on an unaffected route gets no hint', async () => {
    const { request, json } = loadFixture('live-keyless-sol.json')
    const tampered = clone(json)
    tampered.quote.amountOut = String(BigInt(tampered.quote.amountOut) + 1n)
    const protocol = keylessProtocol()
    protocol._client.getQuote = async () => tampered
    const error = await protocol._requestQuote({ confidentiality: 'public', ...request }, /** @type {any} */ (withSnapshot())).catch(e => e)
    expect(error.reason).toBe('INVALID_SIGNATURE')
    expect(error.message).not.toMatch(/known 1Click issue|deprecated/)
  })

  test('an unsigned BTC quote says it is not signed and gets no Bitcoin hint', async () => {
    const { request, json } = loadFixture('live-keyless-btc-to-arb.json')
    const unsigned = clone(json)
    delete unsigned.signature
    const protocol = keylessProtocol()
    protocol._client.getQuote = async () => unsigned
    const error = await protocol._requestQuote({ confidentiality: 'public', ...request }, /** @type {any} */ (withSnapshot())).catch(e => e)
    expect(error).toBeInstanceOf(QuoteVerificationError)
    expect(error.reason).toBe('INVALID_SIGNATURE')
    expect(error.message).toMatch(/^Unusable 1Click quote: it is not signed\. \(correlationId: [^)]+\) Nothing was sent\.$/)
    expect(error.message).not.toMatch(/known 1Click issue|Bitcoin/)
  })
})
