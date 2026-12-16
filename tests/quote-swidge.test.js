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

import { DisposalError, TimeoutError } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol, {
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  InvalidTokenError,
  OneClickApiError,
  OneClickRequestError,
  ProviderError,
  ProviderErrorReason,
  QuoteVerificationError,
  QuoteVerificationErrorReason,
  ReadOnlyAccountRequiredError,
  SwidgeError,
  SwidgeErrorReason,
  ValueError
} from '../index.js'

import {
  ARB_USDC,
  ARB_USDC_ASSET,
  BASE_ETH_ASSET,
  BASE_USDC,
  BASE_USDC_ASSET,
  BTC_ADDRESS,
  BTC_ASSET,
  DEFAULT_BASE_URL,
  DUMMY_API_KEY,
  DUMMY_PROXY_URL,
  DUMMY_QUOTE_DEADLINE,
  EVM_ADDRESS,
  PolicyViolationError,
  REQUEST_DEADLINE,
  TEST_SIGNING_PUBLIC_KEY,
  TON_ADDRESS,
  TON_NATIVE_ASSET,
  TON_USDT,
  fetchInit,
  jsonResponse,
  loadFixture,
  quoteRequestBody,
  quoteResponse,
  routeFetch,
  signQuote,
  useFixedClock
} from './support.js'

const fetchMock = jest.fn()
const quoteProviderMock = jest.fn()
const getNetworkMock = jest.fn()
const getAddressMock = jest.fn()
const getBalanceMock = jest.fn()
const getTokenBalanceMock = jest.fn()
const quoteSendTransactionMock = jest.fn()
const quoteTransferMock = jest.fn()
const sendTransactionMock = jest.fn()
const transferMock = jest.fn()
const getPaymasterTokenBalanceMock = jest.fn()

class DummyWalletAccountReadOnly {
  getAddress () { return getAddressMock() }
  getBalance () { return getBalanceMock() }
  getTokenBalance (token) { return getTokenBalanceMock(token) }
  quoteSendTransaction (tx) { return quoteSendTransactionMock(tx) }
  quoteTransfer (options) { return quoteTransferMock(options) }
}

class DummyWalletAccount extends DummyWalletAccountReadOnly {
  sendTransaction (tx) { return sendTransactionMock(tx) }
  transfer (options) { return transferMock(options) }
}

class WalletAccountReadOnlyEvm extends DummyWalletAccountReadOnly {
  constructor () {
    super()
    this._provider = { getNetwork: getNetworkMock }
  }
}

class WalletAccountEvm extends DummyWalletAccount {
  constructor () {
    super()
    this._provider = { getNetwork: getNetworkMock }
  }
}

class WalletAccountEvmErc4337 extends WalletAccountEvm {
  constructor (config) {
    super()
    this._config = config
  }

  getUserOperationReceipt () { return null }
  getPaymasterTokenBalance () { return getPaymasterTokenBalanceMock() }
}

class WalletAccountEvmGasless extends WalletAccountEvm {
  getPaymasterTokenBalance () { return getPaymasterTokenBalanceMock() }
}

class WalletAccountTon extends DummyWalletAccount {}

class WalletAccountTonGasless extends DummyWalletAccount {
  constructor () {
    super()
    this._tonApiClient = { gasless: {} }
    this._config = { paymasterToken: { address: TON_USDT } }
  }

  getPaymasterTokenBalance () { return getPaymasterTokenBalanceMock() }
}

class WalletAccountTronGasfree extends DummyWalletAccount {
  constructor () {
    super()
    this._config = { gasFreeProvider: 'https://dummy-gasfree.example' }
  }
}

class WalletAccountBtc extends DummyWalletAccount {}

function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, {
    fetch: fetchMock,
    baseUrl: DUMMY_PROXY_URL,
    quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY,
    retryDelayMs: 0,
    tokenCacheTtlMs: 0,
    ...config
  })
}

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
const EXACT_OUT = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n }

const DUMMY_FEE = 2_000_000_000_000n
const DUMMY_CORRELATION_ID = 'f428c837-f6de-4712-ae8a-cec721c0f3a2'

/** Unix seconds of REQUEST_DEADLINE: a dry quote expires with its request deadline. */
const EXPIRY = 1797424200

const PROTOCOL_FEE = { type: 'protocol', amount: 5_300n, token: ARB_USDC_ASSET, chain: 'arb', included: true, description: '1Click withdrawal fee.' }

function networkFee (overrides = {}) {
  return { type: 'network', amount: DUMMY_FEE, token: BASE_ETH_ASSET, chain: 'base', included: false, description: 'Estimated network fee of the deposit.', ...overrides }
}

/** The quote of EXACT_IN from the recorded dry quote (authenticated, confidential). */
function expectedQuote (overrides = {}) {
  return {
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_994_183n,
    toTokenAmountMin: 4_944_241n,
    fees: [networkFee(), PROTOCOL_FEE],
    estimatedDuration: 34,
    expiry: EXPIRY,
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: true,
    confidentiality: 'basic',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    networkFeeEstimate: { available: true },
    correlationId: DUMMY_CORRELATION_ID,
    ...overrides
  }
}

/** Stubs the chain id (Base) and the address of the EVM account. */
function stubEvmAccount () {
  getNetworkMock.mockResolvedValue({ chainId: 8453n })
  getAddressMock.mockResolvedValue(EVM_ADDRESS)
}

/** Asserts that the module read the chain id and the address of the EVM account. */
function expectEvmAccountReads () {
  expect(getNetworkMock).toHaveBeenCalledWith()
  expect(getAddressMock).toHaveBeenCalledWith()
}

/** Stubs the address of the EVM account only: the source chain is configured, so its chain id is not read. */
function stubEvmAddress () {
  getAddressMock.mockResolvedValue(EVM_ADDRESS)
}

/** Stubs the chain id of the EVM account only: the call fails before the module reads its address. */
function stubEvmNetwork () {
  getNetworkMock.mockResolvedValue({ chainId: 8453n })
}

/** Asserts that the module read the chain id of the EVM account, and failed before reading its address. */
function expectEvmNetworkReadOnly () {
  expect(getNetworkMock).toHaveBeenCalledWith()
  expect(getAddressMock).not.toHaveBeenCalled()
}

/** Stubs the network fee estimate of a token deposit. */
function stubTokenEstimate (fee = DUMMY_FEE) {
  quoteTransferMock.mockResolvedValue({ fee })
}

/** Stubs the network fee estimate of a native deposit. */
function stubNativeEstimate (fee = DUMMY_FEE) {
  quoteSendTransactionMock.mockResolvedValue({ fee })
}

function expectRequests (body, { baseUrl = DUMMY_PROXY_URL, apiKey } = {}) {
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(fetchMock).toHaveBeenNthCalledWith(1, `${baseUrl}/v0/tokens`, fetchInit('GET', { apiKey }))
  expect(fetchMock).toHaveBeenNthCalledWith(2, `${baseUrl}/v0/quote`, fetchInit('POST', { body, apiKey }))
}

/** Asserts the requests and account reads of a quote the module rejected before the fee estimate. */
function expectRejectedQuote (body, options) {
  expectRequests(body, options)
  expectEvmAccountReads()
  expect(quoteTransferMock).not.toHaveBeenCalled()
}

function expectTokenRequestOnly ({ baseUrl = DUMMY_PROXY_URL } = {}) {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock).toHaveBeenNthCalledWith(1, `${baseUrl}/v0/tokens`, fetchInit('GET'))
}

function expectTokenTransferEstimate (amount = 5_000_000n) {
  expect(quoteTransferMock).toHaveBeenCalledTimes(1)
  expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: EVM_ADDRESS, amount })
}

/** Stubs the EVM account reads and the network fee estimate of a USDC deposit. */
function stubTokenDeposit (fee = DUMMY_FEE) {
  stubEvmAccount()
  stubTokenEstimate(fee)
}

/** Asserts the EVM account reads and the network fee estimate of a USDC deposit. */
function expectTokenDeposit (amount = 5_000_000n) {
  expectEvmAccountReads()
  expectTokenTransferEstimate(amount)
}

async function expectVerificationError (promise, reason, problem, hint = '') {
  await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
  await expect(promise).rejects.toMatchObject({
    reason,
    correlationId: DUMMY_CORRELATION_ID,
    message: `Unusable 1Click quote: ${problem}. (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent.${hint}`
  })
}

describe('NearIntentsSwidgeProtocol', () => {
  beforeEach(() => {
    useFixedClock()

    for (const mock of [fetchMock, quoteProviderMock, getNetworkMock, getAddressMock, getBalanceMock, getTokenBalanceMock,
      quoteSendTransactionMock, quoteTransferMock, sendTransactionMock, transferMock, getPaymasterTokenBalanceMock]) {
      mock.mockReset()
    }
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('quoteSwidge', () => {
    test('should quote an exact-in token swidge', async () => {
      stubEvmAccount()
      stubTokenEstimate()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expectRequests(quoteRequestBody())
      expect(getNetworkMock).toHaveBeenCalledTimes(1)
      expect(getNetworkMock).toHaveBeenCalledWith()
      expect(getAddressMock).toHaveBeenCalledTimes(1)
      expect(getAddressMock).toHaveBeenCalledWith()
      expectTokenTransferEstimate()
      expect(quoteSendTransactionMock).not.toHaveBeenCalled()
      expect(sendTransactionMock).not.toHaveBeenCalled()
      expect(transferMock).not.toHaveBeenCalled()
      expect(quote).toEqual(expectedQuote())
    })

    test('should quote an exact-out swidge', async () => {
      stubEvmAccount()
      stubTokenEstimate()
      routeFetch(fetchMock, {
        quote: (request) => quoteResponse(request, { quote: { amountIn: '4050000', minAmountIn: '4010000', amountOut: '4000000', minAmountOut: '4000000' } })
      })
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge(EXACT_OUT)

      expectRequests(quoteRequestBody({ swapType: 'EXACT_OUTPUT', amount: '4000000' }))
      expectEvmAccountReads()
      expectTokenTransferEstimate(4_050_000n)
      expect(quote).toEqual(expectedQuote({
        fromTokenAmount: 4_050_000n,
        toTokenAmount: 4_000_000n,
        toTokenAmountMin: 4_000_000n,
        minAmountIn: 4_010_000n,
        swapType: 'EXACT_OUTPUT'
      }))
    })

    test('should quote a native swidge with a native fee estimate', async () => {
      const AMOUNT = 10n ** 15n
      stubEvmAccount()
      stubNativeEstimate()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: AMOUNT })

      expectRequests(quoteRequestBody({ originAsset: BASE_ETH_ASSET, amount: '1000000000000000' }))
      expectEvmAccountReads()
      expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
      expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: AMOUNT })
      expect(quoteTransferMock).not.toHaveBeenCalled()
      expect(quote).toEqual(expectedQuote({ fromTokenAmount: AMOUNT, minAmountIn: AMOUNT }))
    })

    test('should quote with a read-only account', async () => {
      stubEvmAccount()
      stubTokenEstimate()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountReadOnlyEvm())

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expectRequests(quoteRequestBody())
      expectEvmAccountReads()
      expectTokenTransferEstimate()
      expect(quote).toEqual(expectedQuote())
    })

    test('should quote with an account proxy that hides its prototype and its configuration', async () => {
      stubEvmAccount()
      stubTokenEstimate()
      routeFetch(fetchMock)
      const account = new Proxy(new WalletAccountEvm(), {
        getPrototypeOf () { throw new Error('dummy-hidden-prototype') },
        get (target, key, receiver) {
          if (key === '_config') throw new Error('dummy-hidden-config')
          return Reflect.get(target, key, receiver)
        }
      })
      const protocol = createProtocol(account)

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expectRequests(quoteRequestBody())
      expectEvmAccountReads()
      expectTokenTransferEstimate()
      expect(quote).toEqual(expectedQuote())
    })

    test('should quote without an account given the source chain, recipient and refund address', async () => {
      routeFetch(fetchMock)
      const protocol = createProtocol(undefined)

      const quote = await protocol.quoteSwidge({ ...EXACT_IN, fromChain: 'base', recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS })

      expectRequests(quoteRequestBody())
      expect(quote).toEqual(expectedQuote({ fees: [PROTOCOL_FEE], networkFeeEstimate: { available: false, reason: 'UNSUPPORTED' } }))
    })

    test('should accept a 1Click asset id and an upper-case contract address as tokens', async () => {
      stubTokenDeposit()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge({ ...EXACT_IN, fromToken: BASE_USDC_ASSET, toToken: '0xAF88D065E77C8CC2239327C5EDB3A432268E5831' })

      expectRequests(quoteRequestBody())
      expectTokenDeposit()
      expect(quote).toEqual(expectedQuote())
    })

    test('should accept number amounts', async () => {
      stubTokenDeposit()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge({ ...EXACT_IN, fromTokenAmount: 5_000_000, minAmountOut: 4_944_241 })

      expectRequests(quoteRequestBody())
      expectTokenDeposit()
      expect(quote).toEqual(expectedQuote())
    })

    test('should quote a same-chain swap when the destination chain is omitted', async () => {
      stubTokenDeposit()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: 'native', fromTokenAmount: 5_000_000n })

      expectRequests(quoteRequestBody({ destinationAsset: BASE_ETH_ASSET }))
      expectTokenDeposit()
      expect(quote).toEqual(expectedQuote({ fees: [networkFee(), { ...PROTOCOL_FEE, token: BASE_ETH_ASSET, chain: 'base' }] }))
    })

    test('should bridge the same token to its counterpart on the destination chain', async () => {
      stubTokenDeposit()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge({ ...EXACT_IN, toToken: BASE_USDC })

      expectRequests(quoteRequestBody())
      expectTokenDeposit()
      expect(quote).toEqual(expectedQuote())
    })

    test('should throw an invalid token error if a bridged token has no counterpart on the destination chain', async () => {
      const KAITO = '0x98d0baa52b2d063e780de12f615f963fe8537553'
      stubEvmNetwork()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const promise = protocol.quoteSwidge({ ...EXACT_IN, fromToken: KAITO, toToken: KAITO })

      await expect(promise).rejects.toBeInstanceOf(InvalidTokenError)
      await expect(promise).rejects.toMatchObject({ message: `The token '${KAITO}' is not supported by 1Click on chain 'arb'.` })
      expectTokenRequestOnly()
      expectEvmNetworkReadOnly()
    })

    test('should throw an invalid token error if 1Click does not list the destination token on the destination chain', async () => {
      const KAITO = '0x98d0baa52b2d063e780de12f615f963fe8537553'
      stubEvmNetwork()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const promise = protocol.quoteSwidge({ ...EXACT_IN, toToken: KAITO })

      await expect(promise).rejects.toBeInstanceOf(InvalidTokenError)
      await expect(promise).rejects.toMatchObject({ message: `The token '${KAITO}' is not supported by 1Click on chain 'arb'.` })
      expectTokenRequestOnly()
      expectEvmNetworkReadOnly()
    })

    test.each([
      ['the deadline of the quote', { deadline: DUMMY_QUOTE_DEADLINE }, 1797426000],
      ['no expiry for a malformed quote deadline', { deadline: 'dummy-deadline' }, undefined],
      ['no expiry for a quote deadline that is not a string', { deadline: 1797426000 }, undefined]
    ])('should return %s', async (_, QUOTE, EXPECTED_EXPIRY) => {
      stubTokenDeposit()
      routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: QUOTE }) })
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expectRequests(quoteRequestBody())
      expectTokenDeposit()
      expect(quote).toEqual(expectedQuote({ expiry: EXPECTED_EXPIRY }))
    })

    test('should itemise no protocol fee if the quote has no withdrawal fee', async () => {
      stubTokenDeposit()
      routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { withdrawFee: undefined } }) })
      const protocol = createProtocol(new WalletAccountEvm())

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expectRequests(quoteRequestBody())
      expectTokenDeposit()
      expect(quote).toEqual(expectedQuote({ fees: [networkFee()] }))
    })

    test('should reuse the 1Click token list within the cache ttl', async () => {
      const BASE_URL = 'https://dummy-cache-proxy.example'
      stubTokenDeposit()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm(), { baseUrl: BASE_URL, tokenCacheTtlMs: undefined })
      await protocol.quoteSwidge(EXACT_IN)

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(fetchMock).toHaveBeenNthCalledWith(1, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
      expect(fetchMock).toHaveBeenNthCalledWith(2, `${BASE_URL}/v0/quote`, fetchInit('POST', { body: quoteRequestBody() }))
      expect(fetchMock).toHaveBeenNthCalledWith(3, `${BASE_URL}/v0/quote`, fetchInit('POST', { body: quoteRequestBody() }))
      expectEvmAccountReads()
      expect(quoteTransferMock).toHaveBeenCalledTimes(2)
      expect(quoteTransferMock).toHaveBeenNthCalledWith(1, { token: BASE_USDC, recipient: EVM_ADDRESS, amount: 5_000_000n })
      expect(quoteTransferMock).toHaveBeenNthCalledWith(2, { token: BASE_USDC, recipient: EVM_ADDRESS, amount: 5_000_000n })
      expect(quote).toEqual(expectedQuote())
    })

    test('should throw an invalid token error if 1Click does not list the token on the chain', async () => {
      const TOKEN = '0x0000000000000000000000000000000000000001'
      stubEvmNetwork()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const promise = protocol.quoteSwidge({ ...EXACT_IN, fromToken: TOKEN })

      await expect(promise).rejects.toBeInstanceOf(InvalidTokenError)
      await expect(promise).rejects.toMatchObject({ message: `The token '${TOKEN}' is not supported by 1Click on chain 'base'.` })
      expectTokenRequestOnly()
      expectEvmNetworkReadOnly()
    })

    test('should throw an invalid token error if a 1Click asset id is on another chain', async () => {
      stubEvmNetwork()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const promise = protocol.quoteSwidge({ ...EXACT_IN, fromToken: ARB_USDC_ASSET })

      await expect(promise).rejects.toBeInstanceOf(InvalidTokenError)
      await expect(promise).rejects.toMatchObject({ message: `The 1Click asset '${ARB_USDC_ASSET}' is on chain 'arb', not 'base'.` })
      expectTokenRequestOnly()
      expectEvmNetworkReadOnly()
    })

    test('should throw a value error for a malformed 1Click asset id', async () => {
      stubEvmNetwork()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const promise = protocol.quoteSwidge({ ...EXACT_IN, fromToken: 'nep141:bad id' })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: "The 1Click asset id 'nep141:bad id' is not well-formed (expected 'nep141:...', 'nep245:...' or 'nep171:...')." })
      expectTokenRequestOnly()
      expectEvmNetworkReadOnly()
    })

    test('should throw a value error if the source and destination token are the same asset', async () => {
      stubEvmNetwork()
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const promise = protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: BASE_USDC_ASSET, fromTokenAmount: 5_000_000n })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: 'The source and destination token are the same asset.' })
      expectTokenRequestOnly()
      expectEvmNetworkReadOnly()
    })

    describe('amounts and slippage', () => {
      test.each([
        ['a zero input', { ...EXACT_IN, fromTokenAmount: 0n }, "The 'fromTokenAmount' option must be greater than zero."],
        ['a fractional input', { ...EXACT_IN, fromTokenAmount: 1.5 }, "The 'fromTokenAmount' option must be an integer amount in base units (bigint or safe integer)."],
        ['a negative output', { ...EXACT_OUT, toTokenAmount: -1n }, "The 'toTokenAmount' option must be greater than zero."],
        ['a zero minimum output', { ...EXACT_IN, minAmountOut: 0n }, "The 'minAmountOut' option must be greater than zero."],
        ['a slippage of 1', { ...EXACT_IN, slippage: 1 }, "The 'slippage' option must be a decimal between 0 and 1 (e.g. 0.01 for 1%)."]
      ])('should throw a value error for %s before any request', async (_, OPTIONS, MESSAGE) => {
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(OPTIONS)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: MESSAGE })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test.each([
        ['the configured default slippage', { defaultSlippage: 0.005 }, {}, 50],
        ['the slippage option over the configuration', { defaultSlippage: 0.005 }, { slippage: 0.02 }, 200]
      ])('should send %s in basis points', async (_, CONFIG, OPTIONS, SLIPPAGE_BPS) => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), CONFIG)

        const quote = await protocol.quoteSwidge({ ...EXACT_IN, ...OPTIONS })

        expectRequests(quoteRequestBody({ slippageTolerance: SLIPPAGE_BPS }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })

      test('should throw a swidge error if the quoted minimum output is below the minimum amount out', async () => {
        stubEvmAccount()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, minAmountOut: 4_944_242n })

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: SwidgeErrorReason.COULD_NOT_MET_THRESHOLD,
          message: "The quoted minimum output 4944241 is below the 'minAmountOut' option 4944242."
        })
        expectRequests(quoteRequestBody())
        expectEvmAccountReads()
        expect(quoteTransferMock).not.toHaveBeenCalled()
      })

      test('should accept a quoted minimum output equal to the minimum amount out', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge({ ...EXACT_IN, minAmountOut: 4_944_241n })

        expectRequests(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })
    })

    describe('swap types', () => {
      test.each([
        ['EXACT_INPUT with the input amount', { ...EXACT_IN, swapType: 'EXACT_INPUT' }, quoteRequestBody(), 'EXACT_INPUT'],
        ['EXACT_OUTPUT with the output amount', { ...EXACT_OUT, swapType: 'EXACT_OUTPUT' }, quoteRequestBody({ swapType: 'EXACT_OUTPUT', amount: '4000000' }), 'EXACT_OUTPUT']
      ])('should accept %s', async (_, OPTIONS, BODY, SWAP_TYPE) => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge(OPTIONS)

        expectRequests(BODY)
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ swapType: SWAP_TYPE }))
      })

      test.each([
        ['EXACT_OUTPUT with the input amount', { ...EXACT_IN, swapType: 'EXACT_OUTPUT' }, "The swap type 'EXACT_OUTPUT' does not match the amount option: use 'toTokenAmount'."],
        ['EXACT_INPUT with the output amount', { ...EXACT_OUT, swapType: 'EXACT_INPUT' }, "The swap type 'EXACT_INPUT' does not match the amount option: use 'fromTokenAmount'."],
        ['FLEX_INPUT with the output amount', { ...EXACT_OUT, swapType: 'FLEX_INPUT' }, "A FLEX_INPUT swap needs 'fromTokenAmount'."]
      ])('should throw a value error for %s before any request', async (_, OPTIONS, MESSAGE) => {
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(OPTIONS)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: MESSAGE })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should quote a FLEX_INPUT swidge with its minimum input', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { minAmountIn: '4950000' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })

        expectRequests(quoteRequestBody({ swapType: 'FLEX_INPUT' }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ swapType: 'FLEX_INPUT', minAmountIn: 4_950_000n }))
      })

      test.each([
        ['an exact-in swidge', EXACT_IN, quoteRequestBody({ swapType: 'FLEX_INPUT' }), 'FLEX_INPUT'],
        ['an exact-out swidge', EXACT_OUT, quoteRequestBody({ swapType: 'EXACT_OUTPUT', amount: '4000000' }), 'EXACT_OUTPUT'],
        ['an exact-in swidge with an EXACT_INPUT swap type', { ...EXACT_IN, swapType: 'EXACT_INPUT' }, quoteRequestBody(), 'EXACT_INPUT']
      ])('should apply a FLEX_INPUT configuration to %s', async (_, OPTIONS, BODY, SWAP_TYPE) => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { swapType: 'FLEX_INPUT' })

        const quote = await protocol.quoteSwidge(OPTIONS)

        expectRequests(BODY)
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ swapType: SWAP_TYPE }))
      })

      test('should use the input amount as minimum input if the quote has none', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock, {
          quote: (request) => quoteResponse(request, { quote: { amountIn: '4050000', minAmountIn: undefined, amountOut: '4000000', minAmountOut: '4000000', timeEstimate: undefined } })
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge(EXACT_OUT)

        expectRequests(quoteRequestBody({ swapType: 'EXACT_OUTPUT', amount: '4000000' }))
        expectTokenDeposit(4_050_000n)
        expect(quote).toEqual(expectedQuote({
          fromTokenAmount: 4_050_000n,
          toTokenAmount: 4_000_000n,
          toTokenAmountMin: 4_000_000n,
          minAmountIn: 4_050_000n,
          estimatedDuration: undefined,
          swapType: 'EXACT_OUTPUT'
        }))
      })
    })

    describe('confidentiality and authentication', () => {
      test('should quote publicly in pure keyless mode', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { baseUrl: undefined })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody({ confidentiality: 'public' }), { baseUrl: DEFAULT_BASE_URL })
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ confidential: false, confidentiality: 'public' }))
      })

      test('should send the api key and quote confidentially with an api key', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { baseUrl: undefined, apiKey: DUMMY_API_KEY })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody(), { baseUrl: DEFAULT_BASE_URL, apiKey: DUMMY_API_KEY })
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })

      test.each([
        ['the confidential option over an authenticated default', {}, { confidential: false }, DUMMY_PROXY_URL, 'public'],
        ['the confidential configuration over an authenticated default', { confidential: false }, {}, DUMMY_PROXY_URL, 'public'],
        ['the confidential option over the configuration', { confidential: false }, { confidential: true }, DUMMY_PROXY_URL, 'basic'],
        ['the confidential configuration over a keyless default', { baseUrl: undefined, confidential: true }, {}, DEFAULT_BASE_URL, 'basic']
      ])('should apply %s', async (_, CONFIG, OPTIONS, BASE_URL, CONFIDENTIALITY) => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), CONFIG)

        const quote = await protocol.quoteSwidge({ ...EXACT_IN, ...OPTIONS })

        expectRequests(quoteRequestBody({ confidentiality: CONFIDENTIALITY }), { baseUrl: BASE_URL })
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ confidential: CONFIDENTIALITY === 'basic', confidentiality: CONFIDENTIALITY }))
      })

      test('should throw a confidential swap error if 1Click requires authentication for a confidential quote', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse(loadFixture('error-confidential-unauthenticated.json'), 401) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: ConfidentialSwapErrorReason.AUTHENTICATION_REQUIRED,
          status: 401,
          apiMessage: 'User authentication is required for confidential intent quotes',
          message: "1Click requires partner authentication for confidential swaps (User authentication is required for confidential intent quotes). Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent."
        })
        expectRequests(quoteRequestBody())
        expectEvmAccountReads()
      })

      test('should throw a 1Click api error for a 401 on a public quote', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse(loadFixture('error-confidential-unauthenticated.json'), 401) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, confidential: false })

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: ProviderErrorReason.UNAUTHORIZED,
          status: 401,
          message: '1Click API POST /v0/quote failed with HTTP 401: User authentication is required for confidential intent quotes. Check the API key.'
        })
        expectRequests(quoteRequestBody({ confidentiality: 'public' }))
        expectEvmAccountReads()
      })

      test('should throw a 1Click api error for a 401 unrelated to confidentiality', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'Invalid API key' }, 401) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: ProviderErrorReason.UNAUTHORIZED,
          message: '1Click API POST /v0/quote failed with HTTP 401: Invalid API key. Check the API key.'
        })
        expectRequests(quoteRequestBody())
        expectEvmAccountReads()
      })

      test.each([
        [400, 'FLEX_INPUT swap type is not supported for confidential quotes'],
        [422, 'confidentiality basic cannot be combined with this swap type']
      ])('should throw a confidential swap error if 1Click rejects a confidential FLEX_INPUT quote (HTTP %i)', async (STATUS, API_MESSAGE) => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse({ message: API_MESSAGE, correlationId: 'dummy-correlation-id' }, STATUS) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: ConfidentialSwapErrorReason.FLEX_INPUT_UNSUPPORTED,
          status: STATUS,
          correlationId: 'dummy-correlation-id',
          message: `1Click rejected a confidential FLEX_INPUT swap (${API_MESSAGE}) (correlationId: dummy-correlation-id). Use an exact-in swap, or set 'confidential: false' for this FLEX_INPUT swap. Nothing was sent.`
        })
        expectRequests(quoteRequestBody({ swapType: 'FLEX_INPUT' }))
        expectEvmAccountReads()
      })
    })

    describe('1Click quote rejections', () => {
      const ROUTE = "USDC on 'base' -> USDC on 'arb'"

      test.each([
        ['an invalid recipient', loadFixture('error-recipient-not-valid.json'), 400,
          `1Click rejected the recipient '${EVM_ADDRESS}': it must be a valid address on 'arb' (recipient is not valid) (correlationId: 11b66ce6-9261-4ef6-9cd6-8c89db9da319)`],
        ['an incorrect deposit mode', loadFixture('error-incorrect-deposit-mode.json'), 400,
          `1Click needs a memo deposit (depositMode MEMO) for ${ROUTE}; memo deposit chains are not supported as a source by this module: Incorrect depositMode (correlationId: 7b6e5ba1-9461-4608-9dc8-8bc92d16362c)`],
        ['an invalid refund address', { message: 'refundTo is not valid' }, 400,
          `1Click rejected the refund address '${EVM_ADDRESS}' for 'base': refundTo is not valid`],
        ['an amount too low', { message: 'Amount is too low for bridge, try at least 1000000' }, 400,
          `The amount is too low for ${ROUTE}: Amount is too low for bridge, try at least 1000000`],
        ["1Click's generic quote failure", { message: 'Failed to get quote' }, 400,
          `1Click returned no quote for ${ROUTE}. The amount may be below the route minimum, or the pair may not be supported; try a larger amount: Failed to get quote`],
        ['an unsupported pair', { message: 'Token pair is not supported' }, 422,
          `1Click cannot quote ${ROUTE}: Token pair is not supported`],
        ['another rejection', { message: 'dummy-rejection' }, 400,
          `1Click rejected the quote request for ${ROUTE}: dummy-rejection`],
        ['a fee message without app fees', { message: 'Total fee exceeds the maximum of 500 bps' }, 400,
          `1Click rejected the quote request for ${ROUTE}: Total fee exceeds the maximum of 500 bps`],
        ['a rejection without a message', {}, 422,
          `1Click rejected the quote request for ${ROUTE}: HTTP 422`]
      ])('should map %s to a 1Click request error', async (_, BODY, STATUS, MESSAGE) => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse(BODY, STATUS) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(OneClickRequestError)
        await expect(promise).rejects.toMatchObject({ method: 'POST', path: '/v0/quote', status: STATUS, apiMessage: BODY.message, message: MESSAGE })
        expectRequests(quoteRequestBody())
        expectEvmAccountReads()
      })

      test.each([
        ['a fee rejection', { message: 'Total fee exceeds the maximum of 500 bps', correlationId: 'dummy-correlation-id' },
          "1Click rejected the 'appFees' (total 490 bps; the module allows at most 475 bps keyless and 500 bps with a key): Total fee exceeds the maximum of 500 bps (correlationId: dummy-correlation-id)"],
        ['an amount too low that mentions fees', { message: 'Amount is too low to cover fees', correlationId: 'dummy-correlation-id' },
          `The amount is too low for ${ROUTE}: Amount is too low to cover fees (correlationId: dummy-correlation-id)`]
      ])('should map %s with app fees to a 1Click request error', async (_, BODY, MESSAGE) => {
        const APP_FEES = [{ recipient: 'dummy-fees.near', fee: 490 }]
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse(BODY, 400) })
        const protocol = createProtocol(new WalletAccountEvm(), { appFees: APP_FEES })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(OneClickRequestError)
        await expect(promise).rejects.toMatchObject({ status: 400, correlationId: 'dummy-correlation-id', message: MESSAGE })
        expectRequests(quoteRequestBody({ appFees: APP_FEES }))
        expectEvmAccountReads()
      })

      test('should throw a 1Click api error for a server error, without a retry', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: ProviderErrorReason.INTERNAL_SERVER_ERROR,
          status: 503,
          message: '1Click API POST /v0/quote failed with HTTP 503: dummy-unavailable.'
        })
        expectRequests(quoteRequestBody())
        expectEvmAccountReads()
      })

      test('should throw a 1Click api error if the quote request cannot reach 1Click', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => { throw new TypeError('fetch failed') } })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: ProviderErrorReason.NETWORK_ERROR,
          message: '1Click API POST /v0/quote could not be reached.'
        })
        expectRequests(quoteRequestBody())
        expectEvmAccountReads()
      })
    })

    describe('quote provider', () => {
      test('should request the quote from the quote provider and the tokens from 1Click', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        quoteProviderMock.mockImplementation(async (request) => quoteResponse(request))
        const protocol = createProtocol(new WalletAccountEvm(), { baseUrl: undefined, quoteProvider: quoteProviderMock })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectTokenRequestOnly({ baseUrl: DEFAULT_BASE_URL })
        expect(quoteProviderMock).toHaveBeenCalledTimes(1)
        expect(quoteProviderMock).toHaveBeenCalledWith(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })

      test('should pass the quote provider a copy of the request', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        quoteProviderMock.mockImplementation(async (request) => {
          const response = quoteResponse(request)
          request.recipient = 'dummy-recipient'
          return response
        })
        const protocol = createProtocol(new WalletAccountEvm(), { quoteProvider: quoteProviderMock })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectTokenRequestOnly()
        expect(quoteProviderMock).toHaveBeenCalledTimes(1)
        // The provider changed the recipient of its copy (jest records that object); the quote still matches the request the module built.
        expect(quoteProviderMock).toHaveBeenCalledWith(quoteRequestBody({ recipient: 'dummy-recipient' }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })

      test('should pass through a wdk error of the quote contract', async () => {
        const DUMMY_ERROR = new ValueError('dummy-invalid-request')
        stubEvmAccount()
        routeFetch(fetchMock)
        quoteProviderMock.mockRejectedValue(DUMMY_ERROR)
        const protocol = createProtocol(new WalletAccountEvm(), { quoteProvider: quoteProviderMock })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBe(DUMMY_ERROR)
        expectTokenRequestOnly()
        expect(quoteProviderMock).toHaveBeenCalledTimes(1)
        expect(quoteProviderMock).toHaveBeenCalledWith(quoteRequestBody())
        expectEvmAccountReads()
      })

      test.each([
        ['a raw error', new Error('dummy-backend-down'), 'The quoteProvider failed: dummy-backend-down'],
        ['a policy violation', new PolicyViolationError('dummy-denied'), 'The quoteProvider failed: dummy-denied'],
        ['a wdk error outside the quote contract', new TimeoutError('dummy-timeout'), 'The quoteProvider failed: dummy-timeout'],
        ['a thrown string', 'dummy-failure', 'The quoteProvider failed: dummy-failure'],
        ['a thrown object without a message', { status: 500 }, 'The quoteProvider failed: [object Object]']
      ])('should wrap %s in a provider error', async (_, DUMMY_ERROR, MESSAGE) => {
        stubEvmAccount()
        routeFetch(fetchMock)
        quoteProviderMock.mockRejectedValue(DUMMY_ERROR)
        const protocol = createProtocol(new WalletAccountEvm(), { quoteProvider: quoteProviderMock })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({ reason: 'QUOTE_PROVIDER_ERROR', cause: DUMMY_ERROR, message: MESSAGE })
        expectTokenRequestOnly()
        expect(quoteProviderMock).toHaveBeenCalledTimes(1)
        expect(quoteProviderMock).toHaveBeenCalledWith(quoteRequestBody())
        expectEvmAccountReads()
      })

      test('should throw a confidential swap error if the quote provider relays a confidential 401', async () => {
        const DUMMY_ERROR = Object.assign(new Error('User authentication is required for confidential intent quotes'), { status: 401 })
        stubEvmAccount()
        routeFetch(fetchMock)
        quoteProviderMock.mockRejectedValue(DUMMY_ERROR)
        const protocol = createProtocol(new WalletAccountEvm(), { quoteProvider: quoteProviderMock })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: ConfidentialSwapErrorReason.AUTHENTICATION_REQUIRED,
          status: 401,
          cause: DUMMY_ERROR,
          message: "1Click requires partner authentication for confidential swaps (User authentication is required for confidential intent quotes). Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent."
        })
        expectTokenRequestOnly()
        expect(quoteProviderMock).toHaveBeenCalledTimes(1)
        expect(quoteProviderMock).toHaveBeenCalledWith(quoteRequestBody())
        expectEvmAccountReads()
      })

      test('should throw a confidential swap error if the quote provider relays an authentication message without a status', async () => {
        const DUMMY_ERROR = new Error('Authentication is required for confidential quotes')
        stubEvmAccount()
        routeFetch(fetchMock)
        quoteProviderMock.mockRejectedValue(DUMMY_ERROR)
        const protocol = createProtocol(new WalletAccountEvm(), { quoteProvider: quoteProviderMock })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: ConfidentialSwapErrorReason.AUTHENTICATION_REQUIRED,
          status: undefined,
          cause: DUMMY_ERROR,
          message: "1Click requires partner authentication for confidential swaps (Authentication is required for confidential quotes). Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent."
        })
        expectTokenRequestOnly()
        expect(quoteProviderMock).toHaveBeenCalledTimes(1)
        expect(quoteProviderMock).toHaveBeenCalledWith(quoteRequestBody())
        expectEvmAccountReads()
      })

      test('should verify the signature of the quote provider response', async () => {
        stubEvmAccount()
        routeFetch(fetchMock)
        quoteProviderMock.mockImplementation(async (request) => quoteResponse(request, { sign: false }))
        const protocol = createProtocol(new WalletAccountEvm(), { quoteProvider: quoteProviderMock })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_SIGNATURE, 'its 1Click signature did not verify')
        expectTokenRequestOnly()
        expect(quoteProviderMock).toHaveBeenCalledTimes(1)
        expect(quoteProviderMock).toHaveBeenCalledWith(quoteRequestBody())
        expectEvmAccountReads()
      })
    })

    describe('quote verification', () => {
      test('should throw a quote verification error if the response has no quote', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => ({ correlationId: DUMMY_CORRELATION_ID, quoteRequest: quoteRequestBody() }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_RESPONSE, 'the response has no quote or quoteRequest')
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if the response is not an object', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: () => jsonResponse('null') })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
        await expect(promise).rejects.toMatchObject({
          reason: QuoteVerificationErrorReason.INVALID_RESPONSE,
          correlationId: undefined,
          message: 'Unusable 1Click quote: the response has no quote or quoteRequest. Nothing was sent.'
        })
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if the response has no quote request', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, {
          quote: (request) => {
            const response = quoteResponse(request)
            delete response.quoteRequest
            return response
          }
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_RESPONSE, 'the response has no quote or quoteRequest')
        expectRejectedQuote(quoteRequestBody())
      })

      test.each(['amountIn', 'amountOut', 'minAmountOut'])('should throw a quote verification error if %s is not an integer amount', async (FIELD) => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { [FIELD]: '4994183.5' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_RESPONSE, `quote.${FIELD} is not an integer amount`)
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if the referral is not the requested one', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quoteRequest: { referral: 'dummy-referral' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, "the quote's referral 'dummy-referral' is not 'tether-wdk'")
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if the quote is not signed', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, {
          quote: (request) => {
            const response = quoteResponse(request)
            delete response.signature
            return response
          }
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_SIGNATURE, 'it is not signed')
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if a field changed after signing', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, {
          quote: (request) => {
            const response = quoteResponse(request)
            response.quote.minAmountOut = '1'
            return response
          }
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_SIGNATURE, 'its 1Click signature did not verify')
        expectRejectedQuote(quoteRequestBody())
      })

      test('should verify quotes against the built-in 1Click key by default', async () => {
        stubEvmAccount()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { quoteSigningPublicKey: undefined })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_SIGNATURE, 'its 1Click signature did not verify')
        expectRejectedQuote(quoteRequestBody())
      })

      test('should explain the known 1Click issue when a Bitcoin quote does not verify', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { sign: false }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, toToken: 'native', toChain: 'bitcoin', recipient: BTC_ADDRESS })

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_SIGNATURE, 'its 1Click signature did not verify',
          ' This is likely the known 1Click issue: quotes with Bitcoin as the source or the destination currently fail signature verification, so Bitcoin is blocked until 1Click fixes it.')
        expectRejectedQuote(quoteRequestBody({ destinationAsset: BTC_ASSET, recipient: BTC_ADDRESS }))
      })

      test.each([
        ['a deprecated token with a current equivalent', 'nep245:v2_1.omni.hot.tg:137_qiStmoQJDQPTebaPjgx5VBxZv6L', 'polygon',
          " Use the current asset 'nep141:pol-0x3c499c542cef5e3811e1192ce70d8cc03d5c3359.omdep.near' instead."],
        ['a deprecated native token', 'nep245:v2_1.omni.hot.tg:137_11111111111111111111', 'polygon',
          " Use the current asset 'nep141:pol.omdep.near' instead."],
        ['a deprecated token without a single equivalent', 'nep245:v2_1.omni.hot.tg:56_2CMMyVTGZkeyNZTSvS5sarzfir6g', 'bsc', '']
      ])('should explain why a quote for %s does not verify', async (_, DEPRECATED_ASSET, TO_CHAIN, SUGGESTION) => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { sign: false }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, toToken: DEPRECATED_ASSET, toChain: TO_CHAIN })

        await expectVerificationError(promise, QuoteVerificationErrorReason.INVALID_SIGNATURE, 'its 1Click signature did not verify',
          ` The asset '${DEPRECATED_ASSET}' is marked deprecated by 1Click, and quotes for deprecated assets fail signature verification.${SUGGESTION}`)
        expectRejectedQuote(quoteRequestBody({ destinationAsset: DEPRECATED_ASSET }))
      })

      test.each([
        ['dry', { dry: false }, "the quote's dry 'false' is not the requested 'true'"],
        ['swapType', { swapType: 'FLEX_INPUT' }, "the quote's swapType 'FLEX_INPUT' is not the requested 'EXACT_INPUT'"],
        ['originAsset', { originAsset: BASE_ETH_ASSET }, `the quote's originAsset '${BASE_ETH_ASSET}' is not the requested '${BASE_USDC_ASSET}'`],
        ['destinationAsset', { destinationAsset: 'nep141:eth.omft.near' }, `the quote's destinationAsset 'nep141:eth.omft.near' is not the requested '${ARB_USDC_ASSET}'`],
        ['depositType', { depositType: 'INTENTS' }, "the quote's depositType 'INTENTS' is not the requested 'ORIGIN_CHAIN'"],
        ['recipientType', { recipientType: 'INTENTS' }, "the quote's recipientType 'INTENTS' is not the requested 'DESTINATION_CHAIN'"],
        ['refundType', { refundType: 'INTENTS' }, "the quote's refundType 'INTENTS' is not the requested 'ORIGIN_CHAIN'"],
        ['amount', { amount: '5000001' }, "the quote's amount '5000001' is not the requested '5000000'"],
        ['slippageTolerance', { slippageTolerance: 5000 }, "the quote's slippageTolerance '5000' is not the requested '100'"],
        ['recipient', { recipient: '0x000000000000000000000000000000000000dEaD' }, `the quote's recipient '0x000000000000000000000000000000000000dEaD' is not the requested '${EVM_ADDRESS}'`],
        ['refundTo', { refundTo: '0x000000000000000000000000000000000000dEaD' }, `the quote's refundTo '0x000000000000000000000000000000000000dEaD' is not the requested '${EVM_ADDRESS}'`],
        ['confidentiality', { confidentiality: 'public' }, "the quote's confidentiality 'public' is not the requested 'basic'"]
      ])('should throw a quote verification error if the echoed %s differs from the request', async (_, ECHO, PROBLEM) => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quoteRequest: ECHO }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, PROBLEM)
        expectRejectedQuote(quoteRequestBody())
      })

      test('should treat a missing echoed confidentiality as public', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, {
          quote: (request) => {
            const response = quoteResponse(request, { sign: false })
            delete response.quoteRequest.confidentiality
            return signQuote(response)
          }
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, "the quote's confidentiality 'public' is not the requested 'basic'")
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if a public request is answered confidentially', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quoteRequest: { confidentiality: 'basic' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, confidential: false })

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, "the quote's confidentiality 'basic' is not the requested 'public'")
        expectRejectedQuote(quoteRequestBody({ confidentiality: 'public' }))
      })

      test('should accept an echoed 0x recipient in another letter case', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quoteRequest: { recipient: EVM_ADDRESS.toLowerCase(), refundTo: EVM_ADDRESS.toUpperCase().replace('0X', '0x') } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })

      test('should throw a quote verification error if the quoted input is zero', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { amountIn: '0', minAmountIn: '0' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, 'the quoted input is zero')
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if the quoted input differs from an exact input', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { amountIn: '5000001' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, 'the quoted input 5000001 differs from the requested 5000000')
        expectRejectedQuote(quoteRequestBody())
      })

      test('should throw a quote verification error if the quoted input differs from a FLEX_INPUT amount', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { amountIn: '4000000' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, 'the quoted input 4000000 differs from the requested 5000000')
        expectRejectedQuote(quoteRequestBody({ swapType: 'FLEX_INPUT' }))
      })

      test('should throw a quote verification error if the FLEX_INPUT minimum input exceeds the input', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { minAmountIn: '5000001' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, 'the quoted min. input 5000001 exceeds the input 5000000')
        expectRejectedQuote(quoteRequestBody({ swapType: 'FLEX_INPUT' }))
      })

      test.each([
        ['the quoted output is below the requested output', { amountIn: '4050000', minAmountIn: '4010000', amountOut: '3999999', minAmountOut: '3999999' }, 'the quoted output 3999999 is below the requested 4000000'],
        ['the minimum input exceeds the maximum input', { amountIn: '4050000', minAmountIn: '4050001', amountOut: '4000000', minAmountOut: '4000000' }, 'the quoted min. input 4050001 exceeds the max. input 4050000']
      ])('should throw a quote verification error for an exact-out quote if %s', async (_, QUOTE, PROBLEM) => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: QUOTE }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_OUT)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, PROBLEM)
        expectRejectedQuote(quoteRequestBody({ swapType: 'EXACT_OUTPUT', amount: '4000000' }))
      })

      test('should throw a quote verification error if the minimum output exceeds the output', async () => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quote: { minAmountOut: '4994184' } }) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, 'the quoted min. output 4994184 exceeds the output 4994183')
        expectRejectedQuote(quoteRequestBody())
      })
    })

    describe('app fees and referral', () => {
      test('should send the app fees and itemise them as affiliate fees', async () => {
        const APP_FEES = [{ recipient: 'dummy-fees.near', fee: 50 }, { recipient: 'dummy-other.near', fee: 25 }]
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { appFees: [{ recipient: ' dummy-fees.near ', fee: 50n }, { recipient: 'dummy-other.near', fee: 25 }] })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody({ appFees: APP_FEES }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({
          fees: [
            networkFee(),
            PROTOCOL_FEE,
            { type: 'affiliate', amount: 25_000n, token: BASE_USDC_ASSET, chain: 'base', included: true, description: 'App fee of 50 bps for dummy-fees.near.' },
            { type: 'affiliate', amount: 12_500n, token: BASE_USDC_ASSET, chain: 'base', included: true, description: 'App fee of 25 bps for dummy-other.near.' }
          ],
          appFeesEchoed: APP_FEES
        }))
      })

      test('should send no app fees for an empty app fee list', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { appFees: [] })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })

      test.each([
        ['the keyless limit', { baseUrl: undefined }, 475, 237_500n, DEFAULT_BASE_URL, 'public'],
        ['the authenticated limit', {}, 500, 250_000n, DUMMY_PROXY_URL, 'basic']
      ])('should send app fees at %s', async (_, CONFIG, FEE, AFFILIATE_FEE, BASE_URL, CONFIDENTIALITY) => {
        const APP_FEES = [{ recipient: 'dummy-fees.near', fee: FEE }]
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { ...CONFIG, appFees: APP_FEES })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody({ confidentiality: CONFIDENTIALITY, appFees: APP_FEES }), { baseUrl: BASE_URL })
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({
          fees: [
            networkFee(),
            PROTOCOL_FEE,
            { type: 'affiliate', amount: AFFILIATE_FEE, token: BASE_USDC_ASSET, chain: 'base', included: true, description: `App fee of ${FEE} bps for dummy-fees.near.` }
          ],
          confidential: CONFIDENTIALITY === 'basic',
          confidentiality: CONFIDENTIALITY,
          appFeesEchoed: APP_FEES
        }))
      })

      test.each([
        ['rounded down', 25],
        ['rounded up', 26]
      ])('should accept a keyless app fee echoed at half, %s', async (_, ECHOED_FEE) => {
        const APP_FEES = [{ recipient: 'dummy-fees.near', fee: 51 }]
        stubTokenDeposit()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quoteRequest: { appFees: [{ recipient: 'dummy-fees.near', fee: ECHOED_FEE }] } }) })
        const protocol = createProtocol(new WalletAccountEvm(), { baseUrl: undefined, appFees: APP_FEES })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody({ confidentiality: 'public', appFees: APP_FEES }), { baseUrl: DEFAULT_BASE_URL })
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({
          fees: [
            networkFee(),
            PROTOCOL_FEE,
            { type: 'affiliate', amount: 25_500n, token: BASE_USDC_ASSET, chain: 'base', included: true, description: 'App fee of 51 bps for dummy-fees.near.' }
          ],
          confidential: false,
          confidentiality: 'public',
          appFeesEchoed: [{ recipient: 'dummy-fees.near', fee: ECHOED_FEE }]
        }))
      })

      test.each([
        ['keyless, below half', { baseUrl: undefined }, [{ recipient: 'dummy-fees.near', fee: 50 }], [{ recipient: 'dummy-fees.near', fee: 24 }], DEFAULT_BASE_URL, 'public'],
        ['authenticated, at half', {}, [{ recipient: 'dummy-fees.near', fee: 50 }], [{ recipient: 'dummy-fees.near', fee: 25 }], DUMMY_PROXY_URL, 'basic'],
        ['in another order', {}, [{ recipient: 'dummy-fees.near', fee: 50 }, { recipient: 'dummy-other.near', fee: 25 }], [{ recipient: 'dummy-other.near', fee: 25 }, { recipient: 'dummy-fees.near', fee: 50 }], DUMMY_PROXY_URL, 'basic'],
        ['missing', {}, [{ recipient: 'dummy-fees.near', fee: 50 }], [], DUMMY_PROXY_URL, 'basic'],
        ['omitted', {}, [{ recipient: 'dummy-fees.near', fee: 50 }], undefined, DUMMY_PROXY_URL, 'basic'],
        ['extra', {}, undefined, [{ recipient: 'dummy-fees.near', fee: 50 }], DUMMY_PROXY_URL, 'basic'],
        ['a null entry', {}, [{ recipient: 'dummy-fees.near', fee: 50 }], [null], DUMMY_PROXY_URL, 'basic'],
        ['a string fee', {}, [{ recipient: 'dummy-fees.near', fee: 50 }], [{ recipient: 'dummy-fees.near', fee: '50' }], DUMMY_PROXY_URL, 'basic'],
        ['another recipient', {}, [{ recipient: 'dummy-fees.near', fee: 50 }], [{ recipient: 'dummy-other.near', fee: 50 }], DUMMY_PROXY_URL, 'basic']
      ])('should throw a quote verification error for echoed app fees %s', async (_, CONFIG, APP_FEES, ECHOED_FEES, BASE_URL, CONFIDENTIALITY) => {
        stubEvmAccount()
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quoteRequest: { appFees: ECHOED_FEES } }) })
        const protocol = createProtocol(new WalletAccountEvm(), { ...CONFIG, appFees: APP_FEES })

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expectVerificationError(promise, QuoteVerificationErrorReason.QUOTE_MISMATCH, "the quote's app fees are not the requested ones")
        expectRejectedQuote(quoteRequestBody({ confidentiality: CONFIDENTIALITY, appFees: APP_FEES }), { baseUrl: BASE_URL })
      })

      test.each([
        ['a normalised app name', 'My App!', 'my-app-tether-wdk'],
        ['an app name with repeated separators', 'My__App..Pro', 'my_app.pro-tether-wdk'],
        ['an app name cut to 46 characters', `${'a'.repeat(45)}-${'b'.repeat(4)}`, `${'a'.repeat(45)}-tether-wdk`],
        ['the placeholder app name', 'your-app-name', 'tether-wdk']
      ])('should send the referral of %s', async (_, APP_NAME, REFERRAL) => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { appName: APP_NAME })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody({ referral: REFERRAL }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })
    })

    describe('deadlines', () => {
      test('should give Bitcoin source chains a two hour deadline', async () => {
        const AMOUNT = 100_000n
        getAddressMock.mockResolvedValue(BTC_ADDRESS)
        quoteSendTransactionMock.mockResolvedValue({ fee: 1_500n })
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountBtc())

        const quote = await protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: AMOUNT, recipient: EVM_ADDRESS })

        expectRequests(quoteRequestBody({ originAsset: BTC_ASSET, amount: '100000', refundTo: BTC_ADDRESS, deadline: '2026-12-16T14:00:00.000Z' }))
        expect(getAddressMock).toHaveBeenCalledTimes(1)
        expect(getAddressMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: BTC_ADDRESS, value: AMOUNT })
        expect(quote).toEqual(expectedQuote({
          fromTokenAmount: AMOUNT,
          minAmountIn: AMOUNT,
          expiry: 1797429600,
          fees: [networkFee({ amount: 1_500n, token: BTC_ASSET, chain: 'btc' }), PROTOCOL_FEE]
        }))
      })

      test('should apply the configured deadline and quote waiting time', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), { deadlineMs: 600_000, quoteWaitingTimeMs: 3_000 })

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody({ deadline: '2026-12-16T12:10:00.000Z', quoteWaitingTimeMs: 3_000 }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ expiry: 1797423000 }))
      })
    })

    describe('recipient and refund address', () => {
      test('should use the recipient and refund address options', async () => {
        const RECIPIENT = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F'
        const REFUND_ADDRESS = '0xFABB0ac9d68B0B445fB7357272Ff202C5651694a'
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge({ ...EXACT_IN, recipient: RECIPIENT, refundAddress: REFUND_ADDRESS })

        expectRequests(quoteRequestBody({ recipient: RECIPIENT, refundTo: REFUND_ADDRESS }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote())
      })

      test('should accept a valid Bitcoin recipient', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge({ ...EXACT_IN, toToken: BTC_ASSET, toChain: 'btc', recipient: BTC_ADDRESS })

        expectRequests(quoteRequestBody({ destinationAsset: BTC_ASSET, recipient: BTC_ADDRESS }))
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ fees: [networkFee(), { ...PROTOCOL_FEE, token: BTC_ASSET, chain: 'btc' }] }))
      })

      test.each([
        ['a blank recipient', { ...EXACT_IN, recipient: ' ' }, "The 'recipient' option must not be empty."],
        ['a blank refund address', { ...EXACT_IN, refundAddress: '' }, "The 'refundAddress' option must not be empty."],
        ['a missing recipient for another address format', { ...EXACT_IN, toToken: TON_USDT, toChain: 'ton' }, "The 'recipient' option is required: the account's address cannot receive on 'ton'."],
        ['a recipient for another chain', { ...EXACT_IN, recipient: TON_ADDRESS }, `The recipient '${TON_ADDRESS}' is not a valid address on 'arb'.`],
        ['a recipient with a typo', { ...EXACT_IN, recipient: '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f9' }, "The recipient '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f9' is not a valid address on 'arb'."],
        ['a Bitcoin recipient with a bad checksum', { ...EXACT_IN, toToken: BTC_ASSET, toChain: 'btc', recipient: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx' }, "The recipient 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx' is not a valid address on 'btc'."],
        ['a refund address for another chain', { ...EXACT_IN, refundAddress: TON_ADDRESS }, `The refund address '${TON_ADDRESS}' is not a valid address on 'base'.`]
      ])('should throw a value error for %s before the quote request', async (_, OPTIONS, MESSAGE) => {
        stubEvmAccount()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(OPTIONS)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: MESSAGE })
        expectTokenRequestOnly()
        expectEvmAccountReads()
        expect(getAddressMock).toHaveBeenCalledTimes(1)
      })

      test('should throw a value error without an account and a recipient', async () => {
        routeFetch(fetchMock)
        const protocol = createProtocol(undefined, { fromChain: 'base' })

        const promise = protocol.quoteSwidge({ ...EXACT_IN, refundAddress: EVM_ADDRESS })

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: "The 'recipient' option is required when no account is bound." })
        expectTokenRequestOnly()
      })

      test('should throw a read-only account required error without an account and a refund address', async () => {
        routeFetch(fetchMock)
        const protocol = createProtocol(undefined, { fromChain: 'base' })

        const promise = protocol.quoteSwidge({ ...EXACT_IN, recipient: EVM_ADDRESS })

        await expect(promise).rejects.toBeInstanceOf(ReadOnlyAccountRequiredError)
        await expect(promise).rejects.toMatchObject({ message: "Quoting without an account requires the 'refundAddress' option." })
        expectTokenRequestOnly()
      })
    })

    describe('source chain', () => {
      test('should read the chain of an EVM account once per protocol', async () => {
        stubTokenDeposit()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())
        await protocol.quoteSwidge(EXACT_IN)

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expect(getNetworkMock).toHaveBeenCalledTimes(1)
        expect(getNetworkMock).toHaveBeenCalledWith()
        expect(getAddressMock).toHaveBeenCalledTimes(2)
        expect(getAddressMock).toHaveBeenCalledWith()
        expect(fetchMock).toHaveBeenCalledTimes(4)
        expect(fetchMock).toHaveBeenNthCalledWith(1, `${DUMMY_PROXY_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, `${DUMMY_PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteRequestBody() }))
        expect(fetchMock).toHaveBeenNthCalledWith(3, `${DUMMY_PROXY_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(4, `${DUMMY_PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteRequestBody() }))
        expect(quoteTransferMock).toHaveBeenCalledTimes(2)
        expect(quoteTransferMock).toHaveBeenNthCalledWith(1, { token: BASE_USDC, recipient: EVM_ADDRESS, amount: 5_000_000n })
        expect(quoteTransferMock).toHaveBeenNthCalledWith(2, { token: BASE_USDC, recipient: EVM_ADDRESS, amount: 5_000_000n })
        expect(quote).toEqual(expectedQuote())
      })

      test.each([
        ['the fromChain configuration as an EVM chain id', { fromChain: 8453 }, {}],
        ['the fromChain configuration as a chain name', { fromChain: 'base' }, {}],
        ['the fromChain configuration as an EVM chain id string', { fromChain: ' 8453 ' }, {}],
        ['the fromChain configuration as an upper-case 1Click chain id', { fromChain: 'BASE' }, {}],
        ['the fromChain option over the configuration', { fromChain: 'arbitrum' }, { fromChain: 'base' }]
      ])('should use %s without reading the account chain', async (_, CONFIG, OPTIONS) => {
        stubEvmAddress()
        stubTokenEstimate()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm(), CONFIG)

        const quote = await protocol.quoteSwidge({ ...EXACT_IN, ...OPTIONS })

        expectRequests(quoteRequestBody())
        expect(getNetworkMock).not.toHaveBeenCalled()
        expect(getAddressMock).toHaveBeenCalledWith()
        expectTokenTransferEstimate()
        expect(quote).toEqual(expectedQuote())
      })

      test('should detect the chain of a TON account from its class', async () => {
        const AMOUNT = 5_000_000_000n
        getAddressMock.mockResolvedValue(TON_ADDRESS)
        quoteSendTransactionMock.mockResolvedValue({ fee: 5_000_000n })
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountTon())

        const quote = await protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: AMOUNT, recipient: EVM_ADDRESS })

        expectRequests(quoteRequestBody({ originAsset: TON_NATIVE_ASSET, amount: '5000000000', refundTo: TON_ADDRESS }))
        expect(getAddressMock).toHaveBeenCalledTimes(1)
        expect(getAddressMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: TON_ADDRESS, value: AMOUNT })
        expect(quote).toEqual(expectedQuote({
          fromTokenAmount: AMOUNT,
          minAmountIn: AMOUNT,
          fees: [networkFee({ amount: 5_000_000n, token: TON_NATIVE_ASSET, chain: 'ton' }), PROTOCOL_FEE]
        }))
      })

      test.each([
        ['a chain 1Click does not know', new WalletAccountEvm(), { fromChain: 'dummy-chain' }, "The 'fromChain' option 'dummy-chain' is not a chain supported by 1Click."],
        ['a blank chain', new WalletAccountEvm(), { fromChain: ' ' }, "The 'fromChain' option ' ' is not a chain supported by 1Click."],
        ['an EVM chain id 1Click does not know', new WalletAccountEvm(), { fromChain: 31337 }, "The 'fromChain' option '31337' is not a chain supported by 1Click."],
        ['a destination chain 1Click does not know', new WalletAccountEvm(), { fromChain: 'base', toChain: 'dummy-chain' }, "The 'toChain' option 'dummy-chain' is not a chain supported by 1Click."],
        ['a chain that is not a source chain', new WalletAccountEvm(), { fromChain: 'near' }, "The chain 'near' is not supported as a source chain (supported: EVM chains, Bitcoin, Solana, TON, Tron, Aptos)."],
        ['an EVM account on a Bitcoin chain', new WalletAccountEvm(), { fromChain: 'bitcoin' }, "The source chain 'btc' does not match the account's chain family 'evm'."],
        ['a TON account on an EVM chain', new WalletAccountTon(), { fromChain: 'base' }, "The source chain 'base' does not match the account's chain family 'ton'."],
        ['an account of no known family', new DummyWalletAccount(), {}, "Cannot determine the source chain: set the 'fromChain' option (e.g. 'arbitrum', 'bitcoin', 'solana')."],
        ['no account', undefined, { recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS }, "Cannot determine the source chain: set the 'fromChain' option (e.g. 'arbitrum', 'bitcoin', 'solana')."]
      ])('should throw a value error for %s', async (_, ACCOUNT, OPTIONS, MESSAGE) => {
        routeFetch(fetchMock)
        const protocol = createProtocol(ACCOUNT)

        const promise = protocol.quoteSwidge({ ...EXACT_IN, ...OPTIONS })

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: MESSAGE })
        expectTokenRequestOnly()
        expect(getNetworkMock).not.toHaveBeenCalled()
        expect(getAddressMock).not.toHaveBeenCalled()
      })

      test.each([
        ['an EVM chain id 1Click does not support', 31337n, "The account's EVM chain id 31337 is not supported by 1Click; set the 'fromChain' option."],
        ['an EVM chain 1Click does not list', 999n, "The source chain 'hlevm' is not currently listed by 1Click."]
      ])('should throw a value error for %s', async (_, DUMMY_CHAIN_ID, MESSAGE) => {
        getNetworkMock.mockResolvedValue({ chainId: DUMMY_CHAIN_ID })
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: MESSAGE })
        expectTokenRequestOnly()
        expect(getNetworkMock).toHaveBeenCalledTimes(1)
        expectEvmNetworkReadOnly()
      })

      test('should throw a provider error if the account provider fails to return its chain id', async () => {
        const DUMMY_ERROR = new Error('dummy-rpc-down')
        getNetworkMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CHAIN_ID_READ_FAILED',
          cause: DUMMY_ERROR,
          message: "The account's provider failed to return its chain id (dummy-rpc-down); set the 'fromChain' option or retry."
        })
        expectTokenRequestOnly()
        expect(getNetworkMock).toHaveBeenCalledTimes(1)
        expectEvmNetworkReadOnly()
      })
    })

    describe('network fee estimate', () => {
      test.each([
        ['a balance error', new Error('insufficient funds for gas * price + value'), 'INSUFFICIENT_BALANCE'],
        ['a token balance error', new Error('execution reverted: ERC20: transfer amount exceeds balance'), 'INSUFFICIENT_BALANCE'],
        ['another error', new Error('execution reverted'), 'ESTIMATE_FAILED']
      ])('should quote without a network fee if the estimate fails with %s', async (_, DUMMY_ERROR, REASON) => {
        stubEvmAccount()
        quoteTransferMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ fees: [PROTOCOL_FEE], networkFeeEstimate: { available: false, reason: REASON, cause: DUMMY_ERROR } }))
        expect(quote.networkFeeEstimate.cause).toBe(DUMMY_ERROR)
      })

      test('should throw a ProviderError of the fee estimate unchanged (a provider outage is not a missing balance)', async () => {
        const DUMMY_ERROR = new ProviderError('dummy-rpc-down', { reason: 'NETWORK_ERROR' })
        stubEvmAccount()
        quoteTransferMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBe(DUMMY_ERROR)
        expectRequests(quoteRequestBody())
        expectTokenDeposit()
      })

      test.each([
        ['no fee', {}],
        ['a fee that is not a safe integer', { fee: 2 ** 60 }]
      ])('should quote without a network fee if the wallet returns %s', async (_, DUMMY_QUOTE) => {
        stubEvmAccount()
        quoteTransferMock.mockResolvedValue(DUMMY_QUOTE)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ fees: [PROTOCOL_FEE], networkFeeEstimate: { available: false, reason: 'UNSUPPORTED' } }))
      })

      test('should accept a fee returned as a number', async () => {
        stubTokenDeposit(1_500)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({ fees: [networkFee({ amount: 1_500n }), PROTOCOL_FEE] }))
      })

      test('should throw a swidge error if a wallet policy denies the estimate', async () => {
        const DUMMY_ERROR = new PolicyViolationError('dummy-denied')
        stubEvmAccount()
        quoteTransferMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'POLICY_VIOLATION',
          cause: DUMMY_ERROR,
          message: 'A wallet policy denied the request to estimate the network fee of the USDC deposit (dummy-denied). Nothing was sent.'
        })
        expectRequests(quoteRequestBody())
        expectTokenDeposit()
      })

      test('should throw a swidge error if the account has been disposed', async () => {
        const DUMMY_ERROR = new DisposalError('dummy-disposed')
        stubEvmAccount()
        quoteTransferMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'ACCOUNT_DISPOSED',
          cause: DUMMY_ERROR,
          message: 'The account has been disposed: it cannot estimate the network fee of the USDC deposit. Nothing was sent.'
        })
        expectRequests(quoteRequestBody())
        expectTokenDeposit()
      })
    })

    describe('gasless and smart accounts', () => {
      test('should itemise a network fee paid in the source token', async () => {
        stubTokenDeposit(30_000n)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDC } }))

        const quote = await protocol.quoteSwidge(EXACT_IN)

        expectRequests(quoteRequestBody())
        expectTokenDeposit()
        expect(quote).toEqual(expectedQuote({
          fees: [networkFee({ amount: 30_000n, token: BASE_USDC_ASSET, description: 'Estimated network fee of the deposit, paid in USDC.' }), PROTOCOL_FEE],
          networkFeeMode: 'token'
        }))
      })

      test.each([
        ['another listed token', new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDC } }), BASE_USDC_ASSET, 'Estimated network fee of the deposit, paid in USDC.', 'token'],
        ['a token 1Click does not list', new WalletAccountEvmErc4337({ paymasterToken: '0x000000000000000000000000000000000000dEaD' }), '0x000000000000000000000000000000000000dEaD', 'Estimated network fee of the deposit, paid in 0x000000000000000000000000000000000000dEaD.', 'token'],
        ['an unknown fee token', new WalletAccountEvmGasless(), 'unknown', 'Estimated network fee of the deposit, paid in a fee token.', 'token'],
        ['a sponsor', new WalletAccountEvmErc4337({ isSponsored: true }), BASE_ETH_ASSET, 'Estimated network fee of the deposit, paid by a sponsor.', 'sponsored'],
        ['native coins by a smart account', new WalletAccountEvmErc4337({ useNativeCoins: true }), BASE_ETH_ASSET, 'Estimated network fee of the deposit.', 'native']
      ])('should itemise the network fee of a native deposit paid in %s', async (_, ACCOUNT, TOKEN, DESCRIPTION, FEE_MODE) => {
        const AMOUNT = 10n ** 15n
        stubEvmAccount()
        stubNativeEstimate(30_000n)
        routeFetch(fetchMock)
        const protocol = createProtocol(ACCOUNT)

        const quote = await protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: AMOUNT })

        expectRequests(quoteRequestBody({ originAsset: BASE_ETH_ASSET, amount: '1000000000000000' }))
        expectEvmAccountReads()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: AMOUNT })
        expect(getPaymasterTokenBalanceMock).not.toHaveBeenCalled()
        expect(quote).toEqual(expectedQuote({
          fromTokenAmount: AMOUNT,
          minAmountIn: AMOUNT,
          fees: [networkFee({ amount: 30_000n, token: TOKEN, description: DESCRIPTION }), PROTOCOL_FEE],
          networkFeeMode: FEE_MODE
        }))
      })

      test('should itemise the network fee of a Tron gas-free transfer in the transferred token', async () => {
        const TRON_ADDRESS = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
        const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
        const TRON_USDT_ASSET = 'nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near'
        getAddressMock.mockResolvedValue(TRON_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: 1_000_000n })
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountTronGasfree())

        const quote = await protocol.quoteSwidge({ fromToken: TRON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS })

        expectRequests(quoteRequestBody({ originAsset: TRON_USDT_ASSET, refundTo: TRON_ADDRESS }))
        expect(getAddressMock).toHaveBeenCalledTimes(1)
        expect(getAddressMock).toHaveBeenCalledWith()
        expect(quoteTransferMock).toHaveBeenCalledTimes(1)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: TRON_USDT, recipient: TRON_ADDRESS, amount: 5_000_000n })
        expect(quote).toEqual(expectedQuote({
          fees: [networkFee({ amount: 1_000_000n, token: TRON_USDT_ASSET, chain: 'tron', description: 'Estimated network fee of the deposit, paid in USDT.' }), PROTOCOL_FEE],
          networkFeeMode: 'token'
        }))
      })

      test.each([
        ['a TON gasless account', new WalletAccountTonGasless(), 'This ton-gasless account can only send tokens, not the native GRAM; swidge a token instead.'],
        ['a Tron gas-free account', new WalletAccountTronGasfree(), 'This tron-gasfree account can only send tokens, not the native TRX; swidge a token instead.']
      ])('should throw a value error for a native deposit from %s before the quote request', async (_, ACCOUNT, MESSAGE) => {
        routeFetch(fetchMock)
        const protocol = createProtocol(ACCOUNT)

        const promise = protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 1_000_000n, recipient: EVM_ADDRESS })

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: MESSAGE })
        expectTokenRequestOnly()
        expect(getAddressMock).not.toHaveBeenCalled()
      })
    })

    describe('useMaxAmount', () => {
      test('should quote the max. amount of the source token', async () => {
        const DUMMY_BALANCE = 10n ** 18n
        const MAX = 999_997_000_000_000_000n
        stubEvmAccount()
        stubNativeEstimate()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const quote = await protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', useMaxAmount: true })

        expect(fetchMock).toHaveBeenCalledTimes(3)
        expect(fetchMock).toHaveBeenNthCalledWith(1, `${DUMMY_PROXY_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, `${DUMMY_PROXY_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(3, `${DUMMY_PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteRequestBody({ originAsset: BASE_ETH_ASSET, amount: '999997000000000000' }) }))
        expect(getNetworkMock).toHaveBeenCalledTimes(1)
        expect(getBalanceMock).toHaveBeenCalledTimes(1)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(getAddressMock).toHaveBeenCalledTimes(2)
        expectEvmAccountReads()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(2)
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: EVM_ADDRESS, value: MAX })
        expect(quote).toEqual(expectedQuote({ fromTokenAmount: MAX, minAmountIn: MAX }))
      })

      test('should throw a swidge error if no balance is left after reserving gas', async () => {
        stubEvmAccount()
        stubNativeEstimate()
        getBalanceMock.mockResolvedValue(DUMMY_FEE)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', useMaxAmount: true })

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: SwidgeErrorReason.INSUFFICIENT_BALANCE,
          message: "The account has no spendable balance of 'native' after reserving gas. Nothing was sent."
        })
        expectTokenRequestOnly()
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(1)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_FEE })
      })

      test('should throw a provider error if the gas reserve cannot be estimated', async () => {
        const DUMMY_BALANCE = 10n ** 18n
        const DUMMY_ERROR = new Error('execution reverted')
        stubEvmAccount()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteSendTransactionMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', useMaxAmount: true })

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NETWORK_FEE_ESTIMATE_FAILED',
          cause: DUMMY_ERROR,
          message: 'The wallet failed to estimate the gas reserve of a ETH send (execution reverted). Nothing was sent.'
        })
        expectTokenRequestOnly()
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(1)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(2)
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: EVM_ADDRESS, value: 500_000_000_000_000_000n })
      })

      test('should throw a read-only account required error without an account', async () => {
        const protocol = createProtocol(undefined)

        const promise = protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromChain: 'base', recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS, useMaxAmount: true })

        await expect(promise).rejects.toBeInstanceOf(ReadOnlyAccountRequiredError)
        await expect(promise).rejects.toMatchObject({ message: 'getMaxSwidgeAmount() requires a wallet account.' })
        expect(fetchMock).not.toHaveBeenCalled()
      })
    })
  })
})
