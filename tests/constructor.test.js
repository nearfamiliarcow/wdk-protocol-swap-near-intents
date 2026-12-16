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

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { SwidgeProtocol } from '@tetherto/wdk-wallet/protocols'

import NearIntentsSwidgeProtocol, { ValueError } from '../index.js'

import { DUMMY_API_KEY, DUMMY_PROXY_URL, TEST_SIGNING_PUBLIC_KEY, useFixedClock } from './support.js'

const fetchMock = jest.fn()
const getAddressMock = jest.fn()

class WalletAccountEvm {
  getAddress () { return getAddressMock() }
}

function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, {
    fetch: fetchMock,
    baseUrl: DUMMY_PROXY_URL,
    quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY,
    retryDelayMs: 0,
    ...config
  })
}

describe('NearIntentsSwidgeProtocol', () => {
  beforeEach(() => {
    useFixedClock()
    fetchMock.mockReset()
    getAddressMock.mockReset()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('constructor', () => {
    test('should create a swidge protocol bound to an account', () => {
      const protocol = createProtocol(new WalletAccountEvm())

      expect(protocol).toBeInstanceOf(SwidgeProtocol)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(getAddressMock).not.toHaveBeenCalled()
    })

    test('should create a swidge protocol without an account', () => {
      const protocol = createProtocol(undefined)

      expect(protocol).toBeInstanceOf(NearIntentsSwidgeProtocol)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should create a swidge protocol with the default configuration', () => {
      const protocol = new NearIntentsSwidgeProtocol(new WalletAccountEvm())

      expect(protocol).toBeInstanceOf(NearIntentsSwidgeProtocol)
      expect(getAddressMock).not.toHaveBeenCalled()
    })

    test('should accept every configuration option at its boundary', () => {
      const CONFIG = {
        apiKey: DUMMY_API_KEY,
        appName: 'your-app-name',
        appFees: [{ recipient: 'dummy-fees.near', fee: 250n }, { recipient: 'dummy-other.near', fee: 250 }],
        fromChain: 8453,
        defaultSlippage: 0,
        deadlineMs: 1,
        quoteWaitingTimeMs: 0,
        confidential: false,
        swapType: 'FLEX_INPUT',
        timeoutMs: 0,
        retries: 0,
        tokenCacheTtlMs: 0,
        maxNetworkFeeBps: 0n,
        maxProtocolFeeBps: 0,
        maxQuoteAgeMs: 1,
        maxAmountFeeMultiplier: 100
      }

      const protocol = createProtocol(new WalletAccountEvm(), CONFIG)

      expect(protocol).toBeInstanceOf(NearIntentsSwidgeProtocol)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should not expose the api key in the serialised protocol', () => {
      const protocol = createProtocol(new WalletAccountEvm(), { apiKey: DUMMY_API_KEY })

      expect(JSON.stringify(protocol).includes(DUMMY_API_KEY)).toBe(false)
    })

    test.each([
      ['defaultSlippage is 1', { defaultSlippage: 1 }, "The 'defaultSlippage' option must be a decimal between 0 and 1 (e.g. 0.01 for 1%)."],
      ['defaultSlippage is negative', { defaultSlippage: -0.01 }, "The 'defaultSlippage' option must be a decimal between 0 and 1 (e.g. 0.01 for 1%)."],
      ['deadlineMs is zero', { deadlineMs: 0 }, "The 'deadlineMs' option must be a positive integer (ms)."],
      ['deadlineMs is not an integer', { deadlineMs: 1.5 }, "The 'deadlineMs' option must be a positive integer (ms)."],
      ['quoteWaitingTimeMs is negative', { quoteWaitingTimeMs: -1 }, "The 'quoteWaitingTimeMs' option must be a non-negative integer (ms)."],
      ['tokenCacheTtlMs is not an integer', { tokenCacheTtlMs: 1.5 }, "The 'tokenCacheTtlMs' option must be a non-negative integer (ms)."],
      ['maxNetworkFeeBps is negative', { maxNetworkFeeBps: -1 }, "The 'maxNetworkFeeBps' option must be a non-negative number of basis points."],
      ['maxNetworkFeeBps is a negative bigint', { maxNetworkFeeBps: -1n }, "The 'maxNetworkFeeBps' option must be a non-negative number of basis points."],
      ['maxProtocolFeeBps is infinite', { maxProtocolFeeBps: Infinity }, "The 'maxProtocolFeeBps' option must be a non-negative number of basis points."],
      ['quoteSigningPublicKey is too short', { quoteSigningPublicKey: 'ed25519:abc' }, "The 'quoteSigningPublicKey' option must be an ed25519 public key ('ed25519:<base58>')."],
      ['quoteSigningPublicKey has no prefix', { quoteSigningPublicKey: 'dummy-public-key' }, "The 'quoteSigningPublicKey' option must be an ed25519 public key ('ed25519:<base58>')."],
      ['maxQuoteAgeMs is zero', { maxQuoteAgeMs: 0 }, "The 'maxQuoteAgeMs' option must be a positive integer (ms)."],
      ['maxQuoteAgeMs is not an integer', { maxQuoteAgeMs: 1.5 }, "The 'maxQuoteAgeMs' option must be a positive integer (ms)."],
      ['maxAmountFeeMultiplier is below 1', { maxAmountFeeMultiplier: 0.5 }, "The 'maxAmountFeeMultiplier' option must be a number between 1 and 100."],
      ['maxAmountFeeMultiplier is above 100', { maxAmountFeeMultiplier: 101 }, "The 'maxAmountFeeMultiplier' option must be a number between 1 and 100."],
      ['appName has no valid characters', { appName: '!!!' }, "The 'appName' option '!!!' has no valid characters (use letters and digits)."],
      ['an app fee recipient is blank', { appFees: [{ recipient: ' ', fee: 10 }] }, 'appFees[0].recipient must not be empty.'],
      ['an app fee is negative', { appFees: [{ recipient: 'dummy-fees.near', fee: 10 }, { recipient: 'dummy-other.near', fee: -1 }] }, 'appFees[1].fee must be a non-negative integer (basis points).'],
      ['an app fee is not an integer', { appFees: [{ recipient: 'dummy-fees.near', fee: 1.5 }] }, 'appFees[0].fee must be a non-negative integer (basis points).'],
      ['a bigint app fee is not a safe integer', { appFees: [{ recipient: 'dummy-fees.near', fee: 2n ** 60n }] }, 'appFees[0].fee must be a non-negative integer (basis points).'],
      ['apiKey is blank', { apiKey: ' ' }, "The 'apiKey' option must not be empty."],
      ['baseUrl is not a url', { baseUrl: 'dummy-url' }, "The 'baseUrl' option must be a valid http(s) url."],
      ['baseUrl is not http(s)', { baseUrl: 'ftp://dummy-proxy.example' }, "The 'baseUrl' option must be a valid http(s) url."],
      ['baseUrl has credentials', { baseUrl: 'https://dummy-user:dummy-password@dummy-proxy.example' }, "The 'baseUrl' option must not contain credentials."],
      ['timeoutMs is negative', { timeoutMs: -1 }, "The 'timeoutMs' option must be a non-negative integer."],
      ['retries is not an integer', { retries: 1.5 }, "The 'retries' option must be a non-negative integer."],
      ['retryDelayMs is negative', { retryDelayMs: -1 }, "The 'retryDelayMs' option must be a non-negative integer."]
    ])('should throw a value error if %s', (_, CONFIG, MESSAGE) => {
      expect(() => createProtocol(new WalletAccountEvm(), CONFIG)).toThrow(ValueError)
      expect(() => createProtocol(new WalletAccountEvm(), CONFIG)).toThrow(MESSAGE)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    describe('app fee limits', () => {
      test.each([
        ['one fee', [{ recipient: 'dummy-fees.near', fee: 475 }]],
        ['several fees', [{ recipient: 'dummy-fees.near', fee: 400 }, { recipient: 'dummy-other.near', fee: 75n }]]
      ])('should accept app fees totalling 475 bps keyless (%s)', (_, APP_FEES) => {
        const protocol = createProtocol(new WalletAccountEvm(), { baseUrl: undefined, appFees: APP_FEES })

        expect(protocol).toBeInstanceOf(NearIntentsSwidgeProtocol)
      })

      test.each([
        ['one fee', [{ recipient: 'dummy-fees.near', fee: 476 }]],
        ['several fees', [{ recipient: 'dummy-fees.near', fee: 400 }, { recipient: 'dummy-other.near', fee: 76 }]]
      ])('should throw a value error for app fees above 475 bps keyless (%s)', (_, APP_FEES) => {
        const create = () => createProtocol(new WalletAccountEvm(), { baseUrl: undefined, appFees: APP_FEES })

        expect(create).toThrow(ValueError)
        expect(create).toThrow("The total of 'appFees' is 476 bps; the module allows at most 475 bps keyless.")
      })

      test.each([
        ['an api key', { baseUrl: undefined, apiKey: DUMMY_API_KEY }],
        ['a proxy base url', {}],
        ['a quote provider', { baseUrl: undefined, quoteProvider: async () => ({}) }]
      ])('should accept app fees totalling 500 bps with %s', (_, CONFIG) => {
        const protocol = createProtocol(new WalletAccountEvm(), { ...CONFIG, appFees: [{ recipient: 'dummy-fees.near', fee: 500 }] })

        expect(protocol).toBeInstanceOf(NearIntentsSwidgeProtocol)
      })

      test.each([
        ['an api key', { baseUrl: undefined, apiKey: DUMMY_API_KEY }],
        ['a proxy base url', {}],
        ['a quote provider', { baseUrl: undefined, quoteProvider: async () => ({}) }]
      ])('should throw a value error for app fees above 500 bps with %s', (_, CONFIG) => {
        const create = () => createProtocol(new WalletAccountEvm(), { ...CONFIG, appFees: [{ recipient: 'dummy-fees.near', fee: 501 }] })

        expect(create).toThrow(ValueError)
        expect(create).toThrow("The total of 'appFees' is 501 bps; the module allows at most 500 bps with a key.")
      })

      test('should count a custom fetch alone as keyless', () => {
        const create = () => createProtocol(new WalletAccountEvm(), { baseUrl: undefined, appFees: [{ recipient: 'dummy-fees.near', fee: 500 }] })

        expect(create).toThrow(ValueError)
        expect(create).toThrow("The total of 'appFees' is 500 bps; the module allows at most 475 bps keyless.")
      })
    })
  })
})
