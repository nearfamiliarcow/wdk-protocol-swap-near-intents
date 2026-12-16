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

// Dry quotes captured from the live 1Click API on 2026-12-08 (keyless unless the name says
// keyed; no key in the files, no funds). Each file holds the sent `request`, the HTTP `status`
// and the response `json`, signed by the production 1Click key. The tests replay each response
// through quoteSwidge with the production signing key (the default), with options that rebuild
// the captured request.

import { describe, expect, jest, test } from '@jest/globals'

import NearIntentsSwidgeProtocol, { QuoteVerificationError, verifyQuoteSignature } from '../index.js'

import { DUMMY_API_KEY, TOKENS, jsonResponse, loadFixture } from './support.js'

const BPS_PER_UNIT = 10_000

const fetchMock = jest.fn()

/**
 * Returns the chain of a 1Click asset, from the recorded token list.
 */
function chainOf (assetId) {
  return TOKENS.find(token => token.assetId === assetId).blockchain
}

/**
 * Rebuilds the quoteSwidge options of a captured request.
 */
function optionsFor (request) {
  const amount = BigInt(request.amount)
  return {
    fromToken: request.originAsset,
    toToken: request.destinationAsset,
    fromChain: chainOf(request.originAsset),
    toChain: chainOf(request.destinationAsset),
    ...(request.swapType === 'EXACT_OUTPUT' ? { toTokenAmount: amount } : { fromTokenAmount: amount }),
    ...(request.swapType === 'FLEX_INPUT' ? { swapType: 'FLEX_INPUT' } : {}),
    slippage: request.slippageTolerance / BPS_PER_UNIT,
    recipient: request.recipient,
    refundAddress: request.refundTo,
    confidential: request.confidentiality === 'basic'
  }
}

/**
 * Builds an unbound protocol that answers every quote with the given response.
 */
function protocolFor (response, { keyed = false, appFees } = {}) {
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url) => new URL(url).pathname === '/v0/tokens' ? jsonResponse(TOKENS) : jsonResponse(response, 201))

  return new NearIntentsSwidgeProtocol(undefined, {
    fetch: fetchMock,
    ...(keyed ? { apiKey: DUMMY_API_KEY } : {}),
    ...(appFees ? { appFees } : {})
  })
}

const clone = (value) => JSON.parse(JSON.stringify(value))

describe('NearIntentsSwidgeProtocol', () => {
  describe('quoteSwidge with recorded 1Click quotes', () => {
    test.each([
      ['live-keyless-sol.json', false],
      ['live-keyless-ton.json', false],
      ['live-keyless-eth-native.json', false],
      ['live-keyless-op-nep245.json', false],
      ['live-keyless-public.json', false],
      ['live-keyed-public.json', true],
      ['live-keyed-basic-exact-in.json', true],
      ['live-keyed-basic-exact-out.json', true],
      ['live-keyed-basic-flex.json', true]
    ])('should accept the verified quote %s', async (name, keyed) => {
      const { request, json } = loadFixture(name)
      const protocol = protocolFor(clone(json), { keyed })

      const quote = await protocol.quoteSwidge(optionsFor(request))

      expect(quote).toMatchObject({
        fromTokenAmount: BigInt(json.quote.amountIn),
        toTokenAmount: BigInt(json.quote.amountOut),
        toTokenAmountMin: BigInt(json.quote.minAmountOut),
        minAmountIn: BigInt(json.quote.minAmountIn),
        swapType: request.swapType,
        confidentiality: json.quoteRequest.confidentiality,
        appFeesEchoed: [],
        correlationId: json.correlationId,
        networkFeeEstimate: { available: false, reason: 'UNSUPPORTED' }
      })
    })

    test('should accept the keyless 50 bps app fee echoed as 25 bps', async () => {
      const { request, json } = loadFixture('live-keyless-fees50.json')
      const protocol = protocolFor(clone(json), { appFees: request.appFees })

      const quote = await protocol.quoteSwidge(optionsFor(request))

      expect(quote.appFeesEchoed).toEqual([{ recipient: 'tether-wdk.near', fee: 25 }])
    })

    test('should accept the keyed 50 bps app fee echoed unchanged', async () => {
      const { request, json } = loadFixture('live-keyed-fees50.json')
      const protocol = protocolFor(clone(json), { keyed: true, appFees: request.appFees })

      const quote = await protocol.quoteSwidge(optionsFor(request))

      expect(quote.appFeesEchoed).toEqual([{ recipient: 'tether-wdk.near', fee: 50 }])
    })

    test('should refuse a halved app fee echo on an authenticated path', async () => {
      const { request, json } = loadFixture('live-keyless-fees50.json')
      const protocol = protocolFor(clone(json), { keyed: true, appFees: request.appFees })

      const promise = protocol.quoteSwidge(optionsFor(request))

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_MISMATCH',
        message: `Unusable 1Click quote: the quote's app fees are not the requested ones. (correlationId: ${json.correlationId}) Nothing was sent.`
      })
    })

    test('should refuse a tampered app fee echo (app fees are not signed)', async () => {
      const { request, json } = loadFixture('live-keyless-fees50.json')
      const tampered = clone(json)
      tampered.quoteRequest.appFees[0].fee = 24
      const protocol = protocolFor(tampered, { appFees: request.appFees })

      const promise = protocol.quoteSwidge(optionsFor(request))

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_MISMATCH',
        message: `Unusable 1Click quote: the quote's app fees are not the requested ones. (correlationId: ${json.correlationId}) Nothing was sent.`
      })
    })

    test('should refuse a keyed quote echoed public when basic was requested (the module always sends confidentiality)', async () => {
      const { request, json } = loadFixture('live-keyed-default-omitted.json')
      const protocol = protocolFor(clone(json), { keyed: true })

      const promise = protocol.quoteSwidge({ ...optionsFor(request), confidential: true })

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_MISMATCH',
        message: `Unusable 1Click quote: the quote's confidentiality 'public' is not the requested 'basic'. (correlationId: ${json.correlationId}) Nothing was sent.`
      })
    })

    test.each([
      'live-keyed-basic-exact-in.json',
      'live-keyed-basic-exact-out.json',
      'live-keyed-basic-flex.json'
    ])('should refuse %s with a public echo (the echo is unsigned)', async (name) => {
      const { request, json } = loadFixture(name)
      const tampered = clone(json)
      tampered.quoteRequest.confidentiality = 'public'
      const protocol = protocolFor(tampered, { keyed: true })

      const promise = protocol.quoteSwidge(optionsFor(request))

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_MISMATCH',
        message: `Unusable 1Click quote: the quote's confidentiality 'public' is not the requested 'basic'. (correlationId: ${json.correlationId}) Nothing was sent.`
      })
    })

    test.each([
      'live-keyed-basic-exact-in.json',
      'live-keyed-basic-exact-out.json',
      'live-keyed-basic-flex.json',
      'live-keyless-sol.json'
    ])('should refuse %s with a tampered amountOut (bad signature, no hint)', async (name) => {
      const { request, json } = loadFixture(name)
      const tampered = clone(json)
      tampered.quote.amountOut = String(BigInt(tampered.quote.amountOut) + 1n)
      const protocol = protocolFor(tampered, { keyed: request.confidentiality === 'basic' })

      const promise = protocol.quoteSwidge(optionsFor(request))

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_SIGNATURE',
        message: `Unusable 1Click quote: its 1Click signature did not verify. (correlationId: ${json.correlationId}) Nothing was sent.`
      })
    })

    // Known upstream issue, being fixed by 1Click: quotes with Bitcoin on either side are
    // answered with 201 but their signature does not verify. The module fails closed.
    test.each([
      ['live-keyless-btc-small.json', false],
      ['live-keyless-btc-big.json', false],
      ['live-keyless-btc-legacy.json', false],
      ['live-keyless-btc.json', false],
      ['live-keyless-btc-to-arb.json', false],
      ['live-keyless-dest-btc.json', false],
      ['live-keyed-btc.json', true]
    ])('should refuse the Bitcoin quote %s with INVALID_SIGNATURE and name the Bitcoin issue', async (name, keyed) => {
      const { status, request, json } = loadFixture(name)
      const protocol = protocolFor(clone(json), { keyed })

      const promise = protocol.quoteSwidge(optionsFor(request))

      expect(status).toBe(201)
      expect([request.originAsset, request.destinationAsset]).toContain('nep141:btc.omft.near')
      expect(verifyQuoteSignature(json)).toBe(false)
      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_SIGNATURE',
        correlationId: json.correlationId,
        message: `Unusable 1Click quote: its 1Click signature did not verify. (correlationId: ${json.correlationId}) Nothing was sent. This is likely the known 1Click issue: quotes with Bitcoin as the source or the destination currently fail signature verification, so Bitcoin is blocked until 1Click fixes it.`
      })
    })

    test.each([
      ['live-keyless-bsc-deprecated.json', 'nep141:bnb.omdep.near'],
      ['live-keyless-pol-deprecated.json', 'nep141:pol.omdep.near']
    ])('should refuse the deprecated asset quote %s and name the current asset %s', async (name, current) => {
      const { request, json } = loadFixture(name)
      const protocol = protocolFor(clone(json))

      const promise = protocol.quoteSwidge(optionsFor(request))

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_SIGNATURE',
        message: `Unusable 1Click quote: its 1Click signature did not verify. (correlationId: ${json.correlationId}) Nothing was sent. The asset '${request.originAsset}' is marked deprecated by 1Click, and quotes for deprecated assets fail signature verification. Use the current asset '${current}' instead.`
      })
    })

    test('should refuse an unsigned Bitcoin quote as not signed, without the Bitcoin hint', async () => {
      const { request, json } = loadFixture('live-keyless-btc-to-arb.json')
      const unsigned = clone(json)
      delete unsigned.signature
      const protocol = protocolFor(unsigned)

      const promise = protocol.quoteSwidge(optionsFor(request))

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_SIGNATURE',
        message: `Unusable 1Click quote: it is not signed. (correlationId: ${json.correlationId}) Nothing was sent.`
      })
    })
  })
})

describe('verifyQuoteSignature', () => {
  test.each([
    'live-keyless-sol.json',
    'live-keyless-ton.json',
    'live-keyless-eth-native.json',
    'live-keyless-op-nep245.json',
    'live-keyless-public.json',
    'live-keyless-fees50.json',
    'live-keyed-public.json',
    'live-keyed-fees50.json',
    'live-keyed-default-omitted.json',
    'live-keyed-basic-exact-in.json',
    'live-keyed-basic-exact-out.json',
    'live-keyed-basic-flex.json'
  ])('should verify the production signature of %s', (name) => {
    const { json } = loadFixture(name)

    expect(verifyQuoteSignature(json)).toBe(true)
  })

  test('should verify a quote whose unsigned app fee echo was changed', () => {
    const { json } = loadFixture('live-keyless-fees50.json')
    const tampered = clone(json)
    tampered.quoteRequest.appFees[0].fee = 24

    expect(verifyQuoteSignature(tampered)).toBe(true)
  })

  test('should not verify a quote whose signed amountOut was changed', () => {
    const { json } = loadFixture('live-keyless-sol.json')
    const tampered = clone(json)
    tampered.quote.amountOut = String(BigInt(tampered.quote.amountOut) + 1n)

    expect(verifyQuoteSignature(tampered)).toBe(false)
  })
})
