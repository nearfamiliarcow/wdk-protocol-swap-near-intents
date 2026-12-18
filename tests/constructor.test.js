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

import { beforeEach, describe, expect, jest, test } from '@jest/globals'

import NearIntentsSwidgeProtocol, { ValueError } from '../index.js'

import { DUMMY_API_KEY, DUMMY_PROXY_URL, TEST_SIGNING_PUBLIC_KEY } from './support.js'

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

function catchError (fn) {
  try {
    fn()
  } catch (error) {
    return error
  }
}

describe('NearIntentsSwidgeProtocol', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    getAddressMock.mockReset()
  })

  describe('constructor', () => {
    // The accepted configurations have no effect until a method sends a request: the quote
    // request bodies they produce are asserted in quote-swidge.test.js. Here, construction must
    // neither send a request nor read the account.
    test('should create a swidge protocol bound to an account without reading it', () => {
      createProtocol(new WalletAccountEvm())

      expect(fetchMock).not.toHaveBeenCalled()
      expect(getAddressMock).not.toHaveBeenCalled()
    })

    test('should create a swidge protocol without an account', () => {
      createProtocol(undefined)

      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should create a swidge protocol with the default configuration', () => {
      new NearIntentsSwidgeProtocol(new WalletAccountEvm()) // eslint-disable-line no-new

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

      createProtocol(new WalletAccountEvm(), CONFIG)

      expect(fetchMock).not.toHaveBeenCalled()
      expect(getAddressMock).not.toHaveBeenCalled()
    })

    test('should not expose the api key in the serialised protocol', () => {
      const protocol = createProtocol(new WalletAccountEvm(), { apiKey: DUMMY_API_KEY })

      const json = JSON.stringify(protocol)

      expect(json).toBe('{"_account":{},' +
        `"_config":{"baseUrl":"${DUMMY_PROXY_URL}","quoteSigningPublicKey":"${TEST_SIGNING_PUBLIC_KEY}","retryDelayMs":0},` +
        `"_client":{"baseUrl":"${DUMMY_PROXY_URL}","timeoutMs":15000,"retries":2,"retryDelayMs":0},` +
        '"_referral":"tether-wdk","_authenticated":true,"_feeCaps":{},' +
        `"_quoteSigningPublicKey":"${TEST_SIGNING_PUBLIC_KEY}","_sourceChainCache":{},"_supportUrl":"https://near.com/support"}`)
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
      ['apiKey is empty', { apiKey: '' }, "The 'apiKey' option must not be empty."],
      ['apiKey is blank', { apiKey: ' ' }, "The 'apiKey' option must not be empty."],
      ['baseUrl is not a url', { baseUrl: 'dummy-url' }, "The 'baseUrl' option must be a valid http(s) url."],
      ['baseUrl is not http(s)', { baseUrl: 'ftp://dummy-proxy.example' }, "The 'baseUrl' option must be a valid http(s) url."],
      ['baseUrl has credentials', { baseUrl: 'https://dummy-user:dummy-password@dummy-proxy.example' }, "The 'baseUrl' option must not contain credentials."],
      ['baseUrl has a user name only', { baseUrl: 'https://dummy-user@dummy-proxy.example' }, "The 'baseUrl' option must not contain credentials."],
      ['supportUrl is not a url', { supportUrl: 'dummy-url' }, "The 'supportUrl' option must be a valid https url."],
      ['supportUrl is http', { supportUrl: 'http://dummy-help.example/support' }, "The 'supportUrl' option must be a valid https url."],
      ['supportUrl has credentials', { supportUrl: 'https://dummy-user:dummy-password@dummy-help.example/support' }, "The 'supportUrl' option must not contain credentials."],
      ['supportUrl has a user name only', { supportUrl: 'https://dummy-user@dummy-help.example/support' }, "The 'supportUrl' option must not contain credentials."],
      ['timeoutMs is negative', { timeoutMs: -1 }, "The 'timeoutMs' option must be a non-negative integer."],
      ['timeoutMs is not an integer', { timeoutMs: 1.5 }, "The 'timeoutMs' option must be a non-negative integer."],
      ['retries is negative', { retries: -1 }, "The 'retries' option must be a non-negative integer."],
      ['retries is not an integer', { retries: 1.5 }, "The 'retries' option must be a non-negative integer."],
      ['retryDelayMs is negative', { retryDelayMs: -1 }, "The 'retryDelayMs' option must be a non-negative integer."],
      ['retryDelayMs is not an integer', { retryDelayMs: 0.5 }, "The 'retryDelayMs' option must be a non-negative integer."]
    ])('should throw a value error if %s', (_, CONFIG, MESSAGE) => {
      const error = catchError(() => createProtocol(new WalletAccountEvm(), CONFIG))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: MESSAGE })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    describe('app fee limits', () => {
      test.each([
        ['one fee', [{ recipient: 'dummy-fees.near', fee: 475 }]],
        ['several fees', [{ recipient: 'dummy-fees.near', fee: 400 }, { recipient: 'dummy-other.near', fee: 75n }]]
      ])('should accept app fees totalling 475 bps keyless (%s)', (_, APP_FEES) => {
        createProtocol(new WalletAccountEvm(), { baseUrl: undefined, appFees: APP_FEES })

        expect(fetchMock).not.toHaveBeenCalled()
      })

      test.each([
        ['one fee', [{ recipient: 'dummy-fees.near', fee: 476 }]],
        ['several fees', [{ recipient: 'dummy-fees.near', fee: 400 }, { recipient: 'dummy-other.near', fee: 76 }]]
      ])('should throw a value error for app fees above 475 bps keyless (%s)', (_, APP_FEES) => {
        const error = catchError(() => createProtocol(new WalletAccountEvm(), { baseUrl: undefined, appFees: APP_FEES }))

        expect(error).toBeInstanceOf(ValueError)
        expect(error).toMatchObject({ message: "The total of 'appFees' is 476 bps; the module allows at most 475 bps keyless." })
      })

      test.each([
        ['an api key', { baseUrl: undefined, apiKey: DUMMY_API_KEY }],
        ['a proxy base url', {}],
        ['a quote provider', { baseUrl: undefined, quoteProvider: async () => ({}) }]
      ])('should accept app fees totalling 500 bps with %s', (_, CONFIG) => {
        createProtocol(new WalletAccountEvm(), { ...CONFIG, appFees: [{ recipient: 'dummy-fees.near', fee: 500 }] })

        expect(fetchMock).not.toHaveBeenCalled()
      })

      test.each([
        ['an api key', { baseUrl: undefined, apiKey: DUMMY_API_KEY }],
        ['a proxy base url', {}],
        ['a quote provider', { baseUrl: undefined, quoteProvider: async () => ({}) }]
      ])('should throw a value error for app fees above 500 bps with %s', (_, CONFIG) => {
        const error = catchError(() => createProtocol(new WalletAccountEvm(), { ...CONFIG, appFees: [{ recipient: 'dummy-fees.near', fee: 501 }] }))

        expect(error).toBeInstanceOf(ValueError)
        expect(error).toMatchObject({ message: "The total of 'appFees' is 501 bps; the module allows at most 500 bps with a key." })
      })

      test('should count a custom fetch alone as keyless', () => {
        const error = catchError(() => createProtocol(new WalletAccountEvm(), { baseUrl: undefined, appFees: [{ recipient: 'dummy-fees.near', fee: 500 }] }))

        expect(error).toBeInstanceOf(ValueError)
        expect(error).toMatchObject({ message: "The total of 'appFees' is 500 bps; the module allows at most 475 bps keyless." })
      })
    })
  })
})
