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

import * as wdkWallet from '@tetherto/wdk-wallet'
import * as wdkProtocols from '@tetherto/wdk-wallet/protocols'

import * as entry from '../index.js'
import { DEFAULT_QUOTE_SIGNING_PUBLIC_KEY, isValidAddress, verifyQuoteSignature } from '../index.js'

import { TEST_SIGNING_PUBLIC_KEY, loadFixture, signQuote } from './support.js'

describe('isValidAddress', () => {
  test.each([
    ['base', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['arb', '0x4838b106fce9647bdf1e7877bf73ce8b0bad5f97'],
    ['eth', '0x4838B106FCE9647BDF1E7877BF73CE8B0BAD5F97'],
    ['sol', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV'],
    ['sol', 'So11111111111111111111111111111111111111112'],
    ['fogo', 'So11111111111111111111111111111111111111112'],
    ['tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'],
    ['ton', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N'],
    ['ton', 'UQCjsms__4E3wagiq7ET6p99vJ-_IkAtVDhVAAjH-OAKcVnI'],
    ['ton', 'UQCjsms//4E3wagiq7ET6p99vJ+/IkAtVDhVAAjH+OAKcVnI'],
    ['ton', '0:' + 'ab'.repeat(32)],
    ['ton', '-1:' + 'AB'.repeat(32)],
    ['aptos', '0x' + '0a'.repeat(32)],
    ['movement', '0x' + 'A0'.repeat(32)],
    ['near', 'alice.near'],
    ['near', 'tether-wdk.app_1.near'],
    ['near', 'ab'],
    ['near', 'ab'.repeat(32)],
    ['near', '0x4838b106fce9647bdf1e7877bf73ce8b0bad5f97'],
    ['btc', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['btc', 'BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ'],
    ['btc', 'bc1qrp33g0q5c5txsp9arysrx4k6zdkfs4nce4xj0gdcccefvpysxf3qccfmv3'],
    ['btc', 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297'],
    ['btc', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqzk5jj0'],
    ['btc', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'],
    ['btc', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'],
    ['xrp', 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh'],
    ['ltc', 'ltc1qg82tyhv3qwujcsx3gu8slhxf9ymfmvuwmphh8u'],
    ['dummychain', 'dummy-printable-address'],
    ['dummychain', 'a'.repeat(128)]
  ])('should accept the %s address %s', (chain, address) => {
    expect(isValidAddress(chain, address)).toBe(true)
  })

  test.each([
    ['base', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f9'],
    ['base', '4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['base', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5fZZ'],
    ['base', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N'],
    ['sol', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['sol', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLt0'],
    ['sol', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKT'],
    ['sol', '1111111111111111111111111111111111111111111111'],
    ['tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u'],
    ['tron', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['tron', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'],
    ['ton', 'UQCjsms__4E3wagiq7ET6p99vJ-_IkAtVDhVAAjH-OAKcVnJ'],
    ['ton', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2'],
    ['ton', 'AQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N'],
    ['ton', '0:abc'],
    ['ton', '0:' + 'ab'.repeat(31)],
    ['aptos', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['aptos', '0x' + 'zz'.repeat(32)],
    ['near', 'Alice.near'],
    ['near', 'a'],
    ['near', 'alice..near'],
    ['near', '-alice.near'],
    ['near', 'a'.repeat(65)],
    ['near', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['btc', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx'],
    ['btc', 'bc1Qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['btc', 'tb1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['btc', 'bc1p0xlxvlhemja6c4dqv22uapctqupfhlxm9h8z3k2e72q4k9hcz7vqh2y7hd'],
    ['btc', 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kemeawh'],
    ['btc', 'bc1pw5dgrnzv'],
    ['btc', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb'],
    ['btc', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'],
    ['btc', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['xrp', 'dummy address'],
    ['dummychain', 'a'.repeat(129)],
    ['dummychain', 'dummy-ünicode']
  ])('should reject the %s address %s', (chain, address) => {
    expect(isValidAddress(chain, address)).toBe(false)
  })

  test.each([
    ['base', ''],
    ['near', ''],
    ['dummychain', ''],
    ['base', ' 0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['base', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97 '],
    ['btc', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq\n'],
    ['dummychain', ' dummy-printable-address']
  ])('should reject an empty or whitespace-padded %s address %j', (chain, address) => {
    expect(isValidAddress(chain, address)).toBe(false)
  })
})

describe('verifyQuoteSignature', () => {
  // Responses recorded from the live 1Click API (keyless, no funds), signed by the production
  // 1Click key.
  const PRODUCTION_FIXTURES = [
    'quote-live-base-usdc-arb-usdc.json',
    'quote-live-ton-native-arb-usdc.json',
    'quote-live-ton-usdt-arb-usdc.json',
    'quote-live-ton-usdt-arb-usdc-2.json',
    'quote-dry-base-usdc-arb-usdc.json',
    'quote-dry-base-usdc-arb-usdc-2.json',
    'quote-dry-public-keyless.json'
  ]

  test('should have the 1Click SDK key as the default key', () => {
    expect(DEFAULT_QUOTE_SIGNING_PUBLIC_KEY).toBe('ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc')
  })

  test.each(PRODUCTION_FIXTURES)('should verify the production quote %s with the default key', (name) => {
    expect(verifyQuoteSignature(loadFixture(name))).toBe(true)
  })

  test('should verify a production quote with the default key given as bare base58', () => {
    expect(verifyQuoteSignature(loadFixture('quote-live-base-usdc-arb-usdc.json'), 'reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc')).toBe(true)
  })

  test("should verify a signature without the 'ed25519:' prefix", () => {
    const RESPONSE = loadFixture('quote-live-base-usdc-arb-usdc.json')
    RESPONSE.signature = RESPONSE.signature.slice('ed25519:'.length)

    expect(verifyQuoteSignature(RESPONSE)).toBe(true)
  })

  test('should verify a quote signed with another key against that key', () => {
    const RESPONSE = signQuote(loadFixture('quote-live-base-usdc-arb-usdc.json'))

    expect(verifyQuoteSignature(RESPONSE, TEST_SIGNING_PUBLIC_KEY)).toBe(true)
  })

  test('should reject a quote signed with another key against the default key', () => {
    const RESPONSE = signQuote(loadFixture('quote-live-base-usdc-arb-usdc.json'))

    expect(verifyQuoteSignature(RESPONSE)).toBe(false)
  })

  test('should reject a production quote against another key', () => {
    expect(verifyQuoteSignature(loadFixture('quote-live-base-usdc-arb-usdc.json'), TEST_SIGNING_PUBLIC_KEY)).toBe(false)
  })

  test('should ignore the request and response fields 1Click does not sign', () => {
    const RESPONSE = loadFixture('quote-live-base-usdc-arb-usdc.json')
    RESPONSE.quoteRequest.confidentiality = 'basic'
    RESPONSE.quoteRequest.appFees = [{ recipient: 'dummy-fee-account.near', fee: 100 }]
    RESPONSE.quoteRequest.depositMode = 'MEMO'
    RESPONSE.correlationId = 'dummy-correlation-id'

    expect(verifyQuoteSignature(RESPONSE)).toBe(true)
  })

  test('should treat falsy optional request fields as absent', () => {
    const RESPONSE = loadFixture('quote-live-base-usdc-arb-usdc.json')
    delete RESPONSE.quoteRequest.quoteWaitingTimeMs

    expect(verifyQuoteSignature(RESPONSE)).toBe(true)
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
    ['added referral', (r) => { r.quoteRequest.referral = 'dummy-other-referral' }]
  ])('should reject a live quote with a tampered %s', (_, tamper) => {
    const RESPONSE = loadFixture('quote-live-base-usdc-arb-usdc.json')
    tamper(RESPONSE)

    expect(verifyQuoteSignature(RESPONSE)).toBe(false)
  })

  test('should reject a TON quote with a tampered deposit address', () => {
    const RESPONSE = loadFixture('quote-live-ton-native-arb-usdc.json')
    RESPONSE.quote.depositAddress = 'UQAvDYJ9qossVBcqW83wTTHz-za3jWjyyAlCmMyx6pG2AO3V'

    expect(verifyQuoteSignature(RESPONSE)).toBe(false)
  })

  test.each([
    ['no signature', (r) => { delete r.signature }],
    ['a signature that is not a string', (r) => { r.signature = 42 }],
    ['no quote', (r) => { delete r.quote }],
    ['a null quote', (r) => { r.quote = null }],
    ['no quote request', (r) => { delete r.quoteRequest }],
    ['a null quote request', (r) => { r.quoteRequest = null }],
    ['a signature that is not base58', (r) => { r.signature = 'ed25519:0OIl' }],
    ['a signature of the wrong length', (r) => { r.signature = 'ed25519:abc' }]
  ])('should return false for a response with %s', (_, tamper) => {
    const RESPONSE = loadFixture('quote-live-base-usdc-arb-usdc.json')
    tamper(RESPONSE)

    expect(verifyQuoteSignature(RESPONSE)).toBe(false)
  })

  test.each([
    ['null', null],
    ['undefined', undefined],
    ['a string', 'dummy-quote-response'],
    ['a number', 42],
    ['an array', []]
  ])('should return false for a response that is %s', (_, response) => {
    expect(verifyQuoteSignature(response)).toBe(false)
  })

  test.each([
    ['not base58', 'ed25519:dummy-not-a-key'],
    ['of the wrong length', 'ed25519:abc'],
    ['empty', '']
  ])('should return false for a key that is %s', (_, key) => {
    expect(verifyQuoteSignature(loadFixture('quote-live-base-usdc-arb-usdc.json'), key)).toBe(false)
  })
})

describe('@defuse-protocol/wdk-protocol-swidge-near-intents', () => {
  test('should export the protocol, the errors, the reasons and the helpers', () => {
    expect(Object.keys(entry).sort()).toEqual([
      'AccountRequiredError',
      'BridgeError',
      'BridgeErrorReason',
      'ConfidentialStatusUnavailableError',
      'ConfidentialSwapError',
      'ConfidentialSwapErrorReason',
      'DEFAULT_QUOTE_SIGNING_PUBLIC_KEY',
      'DisposalError',
      'InvalidTokenError',
      'MaximumFeeExceededError',
      'NEAR_INTENTS_SUPPORT_URL',
      'NearIntentsErrorReason',
      'NoSuchElementError',
      'OneClickApiError',
      'OneClickRequestError',
      'ProviderError',
      'ProviderErrorReason',
      'ProviderRequiredError',
      'QuoteAlreadyUsedError',
      'QuoteExpiredError',
      'QuoteVerificationError',
      'QuoteVerificationErrorReason',
      'ReadOnlyAccountRequiredError',
      'SwapError',
      'SwapErrorReason',
      'SwidgeError',
      'SwidgeErrorReason',
      'SwidgeProtocol',
      'TimeoutError',
      'UnsupportedOperationError',
      'ValueError',
      'WaitAbortedError',
      'WdkError',
      'default',
      'isValidAddress',
      'resolveConfidentialOwner',
      'verifyQuoteSignature'
    ])
  })

  test('should export the NEAR Intents support page, the "Contact support" link of near.com', () => {
    expect(entry.NEAR_INTENTS_SUPPORT_URL).toBe('https://near.com/support')
  })

  test('should export every reason the module sets as NearIntentsErrorReason', () => {
    for (const [key, value] of Object.entries(entry.NearIntentsErrorReason)) expect(value).toBe(key)
    expect(entry.NearIntentsErrorReason).toMatchObject({
      DEPOSIT_OUTCOME_UNKNOWN: 'DEPOSIT_OUTCOME_UNKNOWN',
      BALANCE_READ_FAILED: 'BALANCE_READ_FAILED',
      NETWORK_FEE_ESTIMATE_FAILED: 'NETWORK_FEE_ESTIMATE_FAILED',
      INTENT_OUTCOME_UNKNOWN: 'INTENT_OUTCOME_UNKNOWN',
      NONCE_SALT_READ_FAILED: 'NONCE_SALT_READ_FAILED',
      OWNER_READ_FAILED: 'OWNER_READ_FAILED'
    })
  })

  test('should export the protocol as a swidge protocol', () => {
    expect(Object.getPrototypeOf(entry.default)).toBe(wdkProtocols.SwidgeProtocol)
  })

  test.each([
    ['AccountRequiredError', wdkProtocols.AccountRequiredError],
    ['BridgeError', wdkProtocols.BridgeError],
    ['BridgeErrorReason', wdkProtocols.BridgeErrorReason],
    ['DisposalError', wdkProtocols.DisposalError],
    ['InvalidTokenError', wdkProtocols.InvalidTokenError],
    ['MaximumFeeExceededError', wdkProtocols.MaximumFeeExceededError],
    ['NoSuchElementError', wdkProtocols.NoSuchElementError],
    ['ProviderError', wdkProtocols.ProviderError],
    ['ProviderRequiredError', wdkProtocols.ProviderRequiredError],
    ['ReadOnlyAccountRequiredError', wdkProtocols.ReadOnlyAccountRequiredError],
    ['SwapError', wdkProtocols.SwapError],
    ['SwapErrorReason', wdkProtocols.SwapErrorReason],
    ['SwidgeError', wdkProtocols.SwidgeError],
    ['SwidgeErrorReason', wdkProtocols.SwidgeErrorReason],
    ['SwidgeProtocol', wdkProtocols.SwidgeProtocol],
    ['UnsupportedOperationError', wdkProtocols.UnsupportedOperationError],
    ['ValueError', wdkProtocols.ValueError],
    ['WdkError', wdkProtocols.WdkError],
    ['ProviderErrorReason', wdkWallet.ProviderErrorReason],
    ['TimeoutError', wdkWallet.TimeoutError]
  ])('should re-export %s from @tetherto/wdk-wallet', (name, expected) => {
    expect(entry[name]).toBe(expected)
  })

  test.each([
    ['OneClickApiError', wdkProtocols.ProviderError],
    ['OneClickRequestError', wdkProtocols.ValueError],
    ['QuoteVerificationError', wdkProtocols.ProviderError],
    ['QuoteExpiredError', wdkProtocols.ProviderError],
    ['QuoteAlreadyUsedError', wdkProtocols.ProviderError],
    ['ConfidentialSwapError', wdkProtocols.ProviderError],
    ['WaitAbortedError', wdkWallet.WdkError],
    ['ConfidentialStatusUnavailableError', wdkProtocols.NoSuchElementError]
  ])('should export the error class %s', (name, parent) => {
    expect(entry[name].name).toBe(name)
    expect(Object.getPrototypeOf(entry[name])).toBe(parent)
  })

  test('should export the reasons of a QuoteVerificationError', () => {
    expect(entry.QuoteVerificationErrorReason).toEqual({
      INVALID_RESPONSE: 'INVALID_RESPONSE',
      INVALID_SIGNATURE: 'INVALID_SIGNATURE',
      QUOTE_MISMATCH: 'QUOTE_MISMATCH',
      INVALID_DEPOSIT_ADDRESS: 'INVALID_DEPOSIT_ADDRESS'
    })
  })

  test('should export the reasons of a ConfidentialSwapError', () => {
    expect(entry.ConfidentialSwapErrorReason).toEqual({
      AUTHENTICATION_REQUIRED: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
      FLEX_INPUT_UNSUPPORTED: 'CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED',
      SESSION_REQUIRED: 'CONFIDENTIAL_SESSION_REQUIRED',
      SESSION_EXPIRED: 'CONFIDENTIAL_SESSION_EXPIRED',
      AUTH_REJECTED: 'CONFIDENTIAL_AUTH_REJECTED',
      OWNER_UNSUPPORTED: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
      NOT_OWNER: 'CONFIDENTIAL_NOT_OWNER',
      OWNER_MISMATCH: 'CONFIDENTIAL_OWNER_MISMATCH',
      QUOTE_PROVIDER_UNSUPPORTED: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED',
      INTENT_REJECTED: 'CONFIDENTIAL_INTENT_REJECTED',
      SUBMIT_REJECTED: 'CONFIDENTIAL_SUBMIT_REJECTED'
    })
  })
})
