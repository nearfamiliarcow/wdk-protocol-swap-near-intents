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

// R3: every code example in the README runs here. The examples live in examples/; the README
// holds exact copies (checked below). The package name and '@tetherto/wdk-wallet-evm' are
// mapped to tests/readme/ stand-ins (jest moduleNameMapper). The examples use the global fetch:
// it is a jest mock that routes 1Click requests with support.js and the example backend route
// with quoteHandler(). No network.

import { readFileSync, readdirSync } from 'fs'

import { beforeEach, afterEach, describe, expect, jest, test } from '@jest/globals'

import { MaximumFeeExceededError, ProviderError, SwidgeError, SwidgeErrorReason, ValueError } from '@tetherto/wdk-wallet/protocols'

import {
  ConfidentialSwapError,
  QuoteExpiredError,
  QuoteVerificationError
} from '../index.js'

import {
  DEFAULT_BASE_URL,
  DUMMY_API_KEY,
  EVM_ADDRESS,
  fetchInit,
  jsonResponse,
  loadFixture,
  nextDepositAddress,
  quoteRequestBody,
  quoteResponse,
  routeFetch,
  statusResponse,
  useFixedClock
} from './support.js'

import { DUMMY_TX_HASH, WalletAccountEvm, created as createdWallets } from './readme/wallet-evm.js'

import { createNearIntents } from '../examples/setup.js'
import { firstSwap } from '../examples/first-swap.js'
import { backendQuotes, localKey, proxy, quoteHandler } from '../examples/auth-modes.js'
import { keyless } from '../examples/keyless.js'
import { quotePublicly, quoteWithPrivacyLabel } from '../examples/confidential.js'
import { withAppFee } from '../examples/app-fees.js'
import { swapAllEth } from '../examples/max-send.js'
import { flexSwap } from '../examples/flex-input.js'
import { payInUsdt } from '../examples/pay-in-usdt.js'
import { track } from '../examples/status.js'
import { explain } from '../examples/errors.js'
import { reportOnChainHash } from '../examples/gasless.js'

const fetchMock = jest.fn()
const logMock = jest.fn()

globalThis.fetch = fetchMock
console.log = logMock

const SEED = 'cook voyage document eight skate token alien guide drink uncle term abuse'

const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ETH_USDT_ASSET = 'nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'
const ARB_USDT0_ASSET = 'nep141:arb-0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9.omft.near'
// A fresh deposit address per test: the module refuses a second deposit to an address for the
// whole process.
let DEPOSIT_ADDRESS
const BACKEND_URL = 'https://api.example.com/near-intents/quote'
const PROXY_URL = 'https://near-intents-proxy.example.com'

const TOKENS_URL = `${DEFAULT_BASE_URL}/v0/tokens`
const QUOTE_URL = `${DEFAULT_BASE_URL}/v0/quote`
const SUBMIT_URL = `${DEFAULT_BASE_URL}/v0/deposit/submit`
const statusUrl = () => `${DEFAULT_BASE_URL}/v0/status?depositAddress=${DEPOSIT_ADDRESS}`

const EXACT_IN = { fromToken: ETH_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

const DUMMY_FEE = 2_000_000_000_000n

const NETWORK_FEE = { type: 'network', amount: DUMMY_FEE, token: 'nep141:eth.omft.near', chain: 'eth', included: false, description: 'Estimated network fee of the deposit.' }
const WITHDRAW_FEE = { type: 'protocol', amount: 5_300n, token: ARB_USDT0_ASSET, chain: 'arb', included: true, description: '1Click withdrawal fee.' }

const CONFIDENTIAL_401 = loadFixture('error-confidential-unauthenticated.json')

/** The quote request the examples send: USDT on Ethereum to USDT0 on Arbitrum. */
function quoteBody (overrides = {}) {
  return quoteRequestBody({ originAsset: ETH_USDT_ASSET, destinationAsset: ARB_USDT0_ASSET, ...overrides })
}

/**
 * The quote of EXACT_IN: the amounts and the withdrawal fee are those of the recorded dry quote
 * that the stubbed 1Click API answers with; the network fee is the stubbed wallet estimate.
 */
function dryQuote (overrides = {}) {
  return {
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_994_183n,
    toTokenAmountMin: 4_944_241n,
    fees: [NETWORK_FEE, WITHDRAW_FEE],
    estimatedDuration: 34,
    expiry: 1_797_424_200, // REQUEST_DEADLINE, in unix seconds
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: false,
    confidentiality: 'public',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    networkFeeEstimate: { available: true },
    correlationId: 'f428c837-f6de-4712-ae8a-cec721c0f3a2',
    ...overrides
  }
}

/**
 * The result of a swidge whose live quote is answered with DUMMY_QUOTE_DEADLINE and
 * DEPOSIT_ADDRESS. The stubbed live quote is returned as 'quoteResponse', unchanged.
 */
function liveResult (request, overrides = {}, quote = {}) {
  const DUMMY_QUOTE_RESPONSE = quoteResponse(request, { depositAddress: DEPOSIT_ADDRESS, quote })
  return {
    id: DEPOSIT_ADDRESS,
    hash: DUMMY_TX_HASH,
    hashType: 'transaction',
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_994_183n,
    toTokenAmountMin: 4_944_241n,
    fees: [{ ...NETWORK_FEE, description: 'Network fee of the deposit.' }, WITHDRAW_FEE],
    estimatedDuration: 34,
    expiry: 1_797_426_000, // DUMMY_QUOTE_DEADLINE, in unix seconds
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: false,
    confidentiality: 'public',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    correlationId: 'f3e6595b-af7d-47a5-978c-1d64a2064fa2',
    depositAddress: DEPOSIT_ADDRESS,
    depositMemo: undefined,
    depositSubmitted: true,
    depositSubmitError: undefined,
    initialFromTokenAmount: undefined,
    requoted: false,
    quoteResponse: DUMMY_QUOTE_RESPONSE,
    quoteSignature: DUMMY_QUOTE_RESPONSE.signature,
    transactions: [{ type: 'source', chain: 'eth', hash: DUMMY_TX_HASH }],
    ...overrides
  }
}

/**
 * Stubs the global fetch: the example backend route answers with quoteHandler(); every other url
 * is the 1Click router of support.js. Live quotes get DEPOSIT_ADDRESS.
 */
function mockNetwork (handlers = {}) {
  routeFetch(fetchMock, {
    quote: (request) => quoteResponse(request, { depositAddress: request.dry ? undefined : DEPOSIT_ADDRESS }),
    ...handlers
  })
  const oneClick = fetchMock.getMockImplementation()

  fetchMock.mockImplementation(async (url, init) => {
    if (url === BACKEND_URL) {
      const { status, body } = await quoteHandler(JSON.parse(init.body))
      return jsonResponse(body, status)
    }
    return oneClick(url, init)
  })
}

/** A status response for the swap of EXACT_IN. */
function swapStatus (status, swapDetails = {}, quote = {}) {
  return statusResponse(status, {
    swapDetails,
    quote,
    quoteRequest: { originAsset: ETH_USDT_ASSET, destinationAsset: ARB_USDT0_ASSET }
  })
}

beforeEach(() => {
  DEPOSIT_ADDRESS = nextDepositAddress()
  fetchMock.mockReset()
  logMock.mockReset()
  useFixedClock()
  delete process.env.APP_NAME
  delete process.env.NEAR_INTENTS_API_KEY
  createdWallets.length = 0
})

afterEach(() => {
  jest.useRealTimers()
})

describe('README examples (R3)', () => {
  describe('quick start', () => {
    test('should register with WDK and run a keyed swap to completion', async () => {
      const DUMMY_PAYOUT_HASH = '0x9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d6d2f0a3c9e1b4f7a8d5c2e0b'
      mockNetwork({
        status: () => swapStatus('SUCCESS', {
          originChainTxHashes: [{ hash: DUMMY_TX_HASH, explorerUrl: '' }],
          destinationChainTxHashes: [{ hash: DUMMY_PAYOUT_HASH, explorerUrl: '' }]
        })
      })
      process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

      const nearIntents = await createNearIntents(SEED)
      const status = await firstSwap(nearIntents)

      expect(status).toEqual({
        status: 'completed',
        rawStatus: 'SUCCESS',
        updatedAt: '2026-12-07T20:47:06.086Z',
        correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
        swapType: 'EXACT_INPUT',
        minAmountIn: 5_000_000n,
        depositedAmount: undefined,
        refundedAmount: 0n,
        refundReason: undefined,
        transactions: [
          { type: 'source', chain: 'eth', hash: DUMMY_TX_HASH },
          { type: 'destination', chain: 'arb', hash: DUMMY_PAYOUT_HASH }
        ]
      })
      expect(createdWallets).toHaveLength(1)
      expect(createdWallets[0].config).toEqual({ provider: 'https://ethereum-rpc.publicnode.com' })
      expect(createdWallets[0].account.transfer).toHaveBeenCalledTimes(1)
      expect(createdWallets[0].account.transfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DEPOSIT_ADDRESS, amount: 5_000_000n })
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
        [QUOTE_URL, fetchInit('POST', { body: quoteBody(), apiKey: DUMMY_API_KEY })],
        [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
        [QUOTE_URL, fetchInit('POST', { body: quoteBody({ dry: false }), apiKey: DUMMY_API_KEY })],
        [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DEPOSIT_ADDRESS }, apiKey: DUMMY_API_KEY })],
        [statusUrl(), fetchInit('GET', { apiKey: DUMMY_API_KEY })],
        [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })]
      ])
      expect(logMock.mock.calls).toEqual([
        ['Minimum received:', 4_944_241n, 'Fees:', [NETWORK_FEE, WITHDRAW_FEE]],
        ['Deposit tx:', DUMMY_TX_HASH, 'Swap id:', DEPOSIT_ADDRESS],
        ['Status:', 'completed']
      ])
    })

    test('should set the referral from APP_NAME', async () => {
      mockNetwork()
      process.env.APP_NAME = 'My Wallet'

      const nearIntents = await createNearIntents(SEED)
      const quote = await nearIntents.quoteSwidge(EXACT_IN)

      expect(quote).toEqual(dryQuote())
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: quoteBody({ referral: 'my-wallet-tether-wdk', confidentiality: 'public' }) })]
      ])
    })

    test('should fall back to keyless public quotes without NEAR_INTENTS_API_KEY', async () => {
      mockNetwork()

      const nearIntents = await createNearIntents(SEED)
      const quote = await nearIntents.quoteSwidge(EXACT_IN)

      expect(quote).toEqual(dryQuote())
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: quoteBody({ confidentiality: 'public' }) })]
      ])
    })
  })

  describe('auth modes', () => {
    test('keyless: should quote publicly without a key header', async () => {
      mockNetwork()
      const account = new WalletAccountEvm()

      const quote = await keyless(account).quoteSwidge(EXACT_IN)

      expect(quote).toEqual(dryQuote())
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: quoteBody({ confidentiality: 'public' }) })]
      ])
      expect(account.quoteTransfer).toHaveBeenCalledTimes(1)
      expect(account.quoteTransfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n })
    })

    test('local key: should send X-API-Key on every request and quote confidentially', async () => {
      mockNetwork()
      process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
      const protocol = localKey(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expect(quote).toEqual(dryQuote({ confidential: true, confidentiality: 'basic' }))
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
        [QUOTE_URL, fetchInit('POST', { body: quoteBody(), apiKey: DUMMY_API_KEY })]
      ])
      expect(JSON.stringify(protocol).includes(DUMMY_API_KEY)).toBe(false)
    })

    test('proxy: should send every request to the proxy without a key', async () => {
      mockNetwork()

      const quote = await proxy(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

      expect(quote).toEqual(dryQuote({ confidential: true, confidentiality: 'basic' }))
      expect(fetchMock.mock.calls).toEqual([
        [`${PROXY_URL}/v0/tokens`, fetchInit('GET')],
        [`${PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteBody() })]
      ])
    })

    test('backend quotes: should get the quote from the backend, which adds the key, then deposit', async () => {
      mockNetwork()
      process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
      const account = new WalletAccountEvm()

      const result = await backendQuotes(account).swidge(EXACT_IN)

      expect(result).toEqual(liveResult(quoteBody({ dry: false }), { confidential: true, confidentiality: 'basic' }))
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [BACKEND_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(quoteBody({ dry: false })) }],
        [QUOTE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY }, body: JSON.stringify(quoteBody({ dry: false })) }],
        [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DEPOSIT_ADDRESS } })]
      ])
      expect(account.transfer).toHaveBeenCalledTimes(1)
      expect(account.transfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DEPOSIT_ADDRESS, amount: 5_000_000n })
    })

    test('backend quotes: should turn a 401 of the backend into a ConfidentialSwapError', async () => {
      mockNetwork({ quote: () => jsonResponse(CONFIDENTIAL_401, 401) })
      process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

      const promise = backendQuotes(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
        message: "1Click requires partner authentication for confidential swaps (User authentication is required for confidential intent quotes). Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent."
      })
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [BACKEND_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(quoteBody()) }],
        [QUOTE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY }, body: JSON.stringify(quoteBody()) }]
      ])
    })
  })

  describe('confidentiality', () => {
    test('should label a confidential quote', async () => {
      mockNetwork()
      process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

      const quote = await quoteWithPrivacyLabel(localKey(new WalletAccountEvm()), EXACT_IN)

      expect(quote).toEqual(dryQuote({ confidential: true, confidentiality: 'basic' }))
      expect(logMock.mock.calls).toEqual([['Confidential swap']])
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
        [QUOTE_URL, fetchInit('POST', { body: quoteBody(), apiKey: DUMMY_API_KEY })]
      ])
    })

    test('should report and rethrow a refused confidential quote without retrying publicly', async () => {
      const MESSAGE = "1Click requires partner authentication for confidential swaps (User authentication is required for confidential intent quotes). Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent."
      mockNetwork({ quote: () => jsonResponse(CONFIDENTIAL_401, 401) })

      const promise = quoteWithPrivacyLabel(proxy(new WalletAccountEvm()), EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED', message: MESSAGE })
      expect(logMock.mock.calls).toEqual([['Confidential swaps are not available:', MESSAGE]])
      expect(fetchMock.mock.calls).toEqual([
        [`${PROXY_URL}/v0/tokens`, fetchInit('GET')],
        [`${PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteBody() })]
      ])
    })

    test('should quote publicly for one call', async () => {
      mockNetwork()

      const quote = await quotePublicly(proxy(new WalletAccountEvm()), EXACT_IN)

      expect(quote).toEqual(dryQuote())
      expect(fetchMock.mock.calls).toEqual([
        [`${PROXY_URL}/v0/tokens`, fetchInit('GET')],
        [`${PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteBody({ confidentiality: 'public' }) })]
      ])
    })
  })

  test('attribution and app fees: should send the referral and the app fee', async () => {
    mockNetwork()
    process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
    process.env.APP_NAME = 'acme'

    const quote = await withAppFee(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

    expect(quote).toEqual(dryQuote({
      confidential: true,
      confidentiality: 'basic',
      fees: [
        NETWORK_FEE,
        WITHDRAW_FEE,
        { type: 'affiliate', amount: 15_000n, token: ETH_USDT_ASSET, chain: 'eth', included: true, description: 'App fee of 30 bps for your-fee-account.near.' }
      ],
      appFeesEchoed: [{ recipient: 'your-fee-account.near', fee: 30 }]
    }))
    expect(fetchMock.mock.calls).toEqual([
      [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
      [QUOTE_URL, fetchInit('POST', {
        body: quoteBody({ referral: 'acme-tether-wdk', appFees: [{ recipient: 'your-fee-account.near', fee: 30 }] }),
        apiKey: DUMMY_API_KEY
      })]
    ])
  })

  test('max send: should swap the whole ETH balance minus 1.5 times the gas estimate', async () => {
    const BALANCE = 10n ** 18n
    const FEE = 10n ** 12n
    const AMOUNT = BALANCE - 15n * 10n ** 11n
    mockNetwork()
    const account = new WalletAccountEvm({ balance: BALANCE, fee: FEE })

    const result = await swapAllEth(keyless(account))

    expect(result).toEqual(liveResult(quoteBody({ dry: false, originAsset: 'nep141:eth.omft.near', amount: AMOUNT.toString(), confidentiality: 'public' }), {
      fromTokenAmount: AMOUNT,
      minAmountIn: AMOUNT,
      fees: [{ ...NETWORK_FEE, amount: FEE, description: 'Network fee of the deposit.' }, WITHDRAW_FEE]
    }))
    expect(account.sendTransaction).toHaveBeenCalledTimes(1)
    expect(account.sendTransaction).toHaveBeenCalledWith({ to: DEPOSIT_ADDRESS, value: AMOUNT })
    expect(logMock.mock.calls).toEqual([['Spendable ETH after the gas reserve:', AMOUNT]])
    expect(fetchMock.mock.calls).toEqual([
      [TOKENS_URL, fetchInit('GET')],
      [TOKENS_URL, fetchInit('GET')],
      [TOKENS_URL, fetchInit('GET')],
      [QUOTE_URL, fetchInit('POST', { body: quoteBody({ dry: false, originAsset: 'nep141:eth.omft.near', amount: AMOUNT.toString(), confidentiality: 'public' }) })],
      [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DEPOSIT_ADDRESS } })]
    ])
  })

  test('FLEX_INPUT: should show minAmountIn and send amountIn', async () => {
    const FLEX_BODY = quoteBody({ dry: false, swapType: 'FLEX_INPUT', amount: '100000000', confidentiality: 'public' })
    mockNetwork({
      quote: (request) => quoteResponse(request, { depositAddress: request.dry ? undefined : DEPOSIT_ADDRESS, quote: { minAmountIn: '99000000' } })
    })
    const account = new WalletAccountEvm({ tokenBalance: 10n ** 9n })

    const result = await flexSwap(keyless(account))

    expect(result).toEqual(liveResult(FLEX_BODY, { fromTokenAmount: 100_000_000n, minAmountIn: 99_000_000n, swapType: 'FLEX_INPUT' }, { minAmountIn: '99000000' }))
    expect(logMock.mock.calls).toEqual([['Any total deposit from', 99_000_000n, 'is swapped']])
    expect(account.transfer).toHaveBeenCalledTimes(1)
    expect(account.transfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DEPOSIT_ADDRESS, amount: 100_000_000n })
    expect(fetchMock.mock.calls).toEqual([
      [TOKENS_URL, fetchInit('GET')],
      [QUOTE_URL, fetchInit('POST', { body: { ...FLEX_BODY, dry: true } })],
      [TOKENS_URL, fetchInit('GET')],
      [QUOTE_URL, fetchInit('POST', { body: FLEX_BODY })],
      [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DEPOSIT_ADDRESS } })]
    ])
  })

  test('pay in USDT: should pay the merchant an exact output', async () => {
    const MERCHANT = '0x1111111111111111111111111111111111111111'
    const EXACT_OUT_BODY = quoteBody({ dry: false, swapType: 'EXACT_OUTPUT', amount: '4000000', recipient: MERCHANT, confidentiality: 'public' })
    mockNetwork()
    const account = new WalletAccountEvm()

    const result = await payInUsdt(keyless(account), { merchant: MERCHANT, price: 4_000_000n })

    // The stubbed quote asks for the recorded 5 USDT input and quotes the recorded output.
    expect(result).toEqual(liveResult(EXACT_OUT_BODY, { swapType: 'EXACT_OUTPUT' }))
    expect(account.transfer).toHaveBeenCalledTimes(1)
    expect(account.transfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DEPOSIT_ADDRESS, amount: 5_000_000n })
    expect(logMock.mock.calls).toEqual([['The user pays', 5_000_000n, 'USDT (base units)']])
    expect(fetchMock.mock.calls).toEqual([
      [TOKENS_URL, fetchInit('GET')],
      [QUOTE_URL, fetchInit('POST', { body: { ...EXACT_OUT_BODY, dry: true } })],
      [TOKENS_URL, fetchInit('GET')],
      [QUOTE_URL, fetchInit('POST', { body: EXACT_OUT_BODY })],
      [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DEPOSIT_ADDRESS } })]
    ])
  })

  describe('status', () => {
    test('should report the shortfall of an incomplete deposit', async () => {
      mockNetwork({ status: () => swapStatus('INCOMPLETE_DEPOSIT', { depositedAmount: '3000000' }, { amountIn: '5000000', minAmountIn: '5000000' }) })

      const status = await track(keyless(new WalletAccountEvm()), DEPOSIT_ADDRESS)

      expect(status).toEqual({
        status: 'action-required',
        rawStatus: 'INCOMPLETE_DEPOSIT',
        updatedAt: '2026-12-07T20:47:06.086Z',
        correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
        swapType: 'EXACT_INPUT',
        minAmountIn: 5_000_000n,
        depositedAmount: 3_000_000n,
        refundedAmount: 0n,
        refundReason: undefined,
        transactions: [],
        actionRequired: {
          reason: 'INCOMPLETE_DEPOSIT',
          requiredAmount: 5_000_000n,
          depositedAmount: 3_000_000n,
          shortfall: 2_000_000n,
          deadline: 1_797_426_000, // DUMMY_QUOTE_DEADLINE, in unix seconds
          depositAddress: DEPOSIT_ADDRESS,
          depositMemo: undefined
        }
      })
      expect(logMock.mock.calls).toEqual([
        ['Status:', 'action-required'],
        [`Send 2000000 more to ${DEPOSIT_ADDRESS} before 2026-12-16T13:00:00.000Z, or the deposit is refunded.`]
      ])
      expect(fetchMock.mock.calls).toEqual([
        [statusUrl(), fetchInit('GET')],
        [TOKENS_URL, fetchInit('GET')]
      ])
    })

    test('should return a final status', async () => {
      mockNetwork({ status: () => swapStatus('REFUNDED', { refundedAmount: '5000000' }) })

      const status = await track(keyless(new WalletAccountEvm()), DEPOSIT_ADDRESS)

      expect(status).toEqual({
        status: 'refunded',
        rawStatus: 'REFUNDED',
        updatedAt: '2026-12-07T20:47:06.086Z',
        correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
        swapType: 'EXACT_INPUT',
        minAmountIn: 5_000_000n,
        depositedAmount: undefined,
        refundedAmount: 5_000_000n,
        refundReason: undefined,
        transactions: []
      })
      expect(logMock.mock.calls).toEqual([['Status:', 'refunded']])
      expect(fetchMock.mock.calls).toEqual([
        [statusUrl(), fetchInit('GET')],
        [TOKENS_URL, fetchInit('GET')]
      ])
    })
  })

  describe('errors', () => {
    test.each([
      ['QuoteExpiredError', new QuoteExpiredError('dummy-expired', { reason: 'QUOTE_EXPIRED' }), 'The quote expired. Get a new quote.'],
      ['QuoteVerificationError', new QuoteVerificationError('dummy-mismatch', { reason: 'QUOTE_MISMATCH' }), 'The quote failed the safety checks. Nothing was sent.'],
      ['ConfidentialSwapError', new ConfidentialSwapError('dummy-confidential', { reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED' }), 'Confidential swaps need a partner key. Nothing was sent.'],
      ['MaximumFeeExceededError', new MaximumFeeExceededError('dummy-fee', {}), 'Fees are above your limit. Nothing was sent.'],
      ['INSUFFICIENT_TOKEN_BALANCE', new SwidgeError('dummy-balance', { reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE }), 'Not enough tokens.'],
      ['INSUFFICIENT_BALANCE', new SwidgeError('dummy-balance', { reason: SwidgeErrorReason.INSUFFICIENT_BALANCE }), 'Not enough funds for the amount and the network fee.'],
      ['COULD_NOT_MET_THRESHOLD', new SwidgeError('dummy-threshold', { reason: SwidgeErrorReason.COULD_NOT_MET_THRESHOLD }), 'The quote is below your minimum output.'],
      ['ValueError', new ValueError('dummy-bad-recipient'), 'Check the swap details: dummy-bad-recipient'],
      ['ProviderError', Object.assign(new ProviderError('dummy-down', { reason: 'NETWORK_ERROR' }), { correlationId: 'dummy-correlation-id' }), 'NEAR Intents did not answer. Try again later (id: dummy-correlation-id).']
    ])('should explain a %s', (_, error, message) => {
      expect(explain(error)).toBe(message)
    })

    test('should rethrow other errors', () => {
      const ERROR = Object.assign(new Error('dummy-denied'), { name: 'PolicyViolationError' })

      let thrown
      try {
        explain(ERROR)
      } catch (error) {
        thrown = error
      }

      expect(thrown).toBe(ERROR)
    })
  })

  describe('gasless', () => {
    test('should not report the hash of a transaction', async () => {
      mockNetwork()

      await reportOnChainHash(keyless(new WalletAccountEvm()), { id: DEPOSIT_ADDRESS, hashType: 'transaction', hash: DUMMY_TX_HASH }, DUMMY_TX_HASH)

      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should report the on-chain hash of a user operation', async () => {
      const DUMMY_USER_OPERATION_HASH = '0x1b4f7a8d5c2e0b9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d6d2f0a3c9e'
      mockNetwork()

      await reportOnChainHash(keyless(new WalletAccountEvm()), { id: DEPOSIT_ADDRESS, hashType: 'user-operation', hash: DUMMY_USER_OPERATION_HASH }, DUMMY_TX_HASH)

      expect(fetchMock.mock.calls).toEqual([
        [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DEPOSIT_ADDRESS } })]
      ])
    })
  })
})

describe('README text (R3)', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const examplesDir = new URL('../examples/', import.meta.url)

  /** The example file without its license header. */
  function body (file) {
    const text = readFileSync(new URL(file, examplesDir), 'utf8')
    return text.slice(text.indexOf('\n\n') + 2).trim()
  }

  const blocks = [...readme.matchAll(/<!-- example: examples\/([\w-]+\.js) -->\n```js\n([\s\S]*?)```/g)]

  test('every README code block is an exact copy of an example file', () => {
    expect(blocks.map(([, file, code]) => ({ file, code: code.trim() }))).toEqual(blocks.map(([, file]) => ({ file, code: body(file) })))
  })

  test('every JavaScript block in the README is a tested example', () => {
    expect((readme.match(/```(js|javascript)\n/g) ?? []).length).toBe(blocks.length)
  })

  test('every example file is in the README', () => {
    const files = readdirSync(examplesDir).filter(file => file.endsWith('.js'))
    expect(blocks.map(([, file]) => file).sort()).toEqual(files.sort())
  })

  test('plain style: no em dashes', () => {
    expect(readme.includes(String.fromCharCode(0x2014))).toBe(false)
  })
})
