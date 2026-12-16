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

import { DisposalError, TimeoutError, TransactionError, TransactionErrorReason } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol, {
  InvalidTokenError,
  OneClickApiError,
  ProviderError,
  ReadOnlyAccountRequiredError,
  SwidgeError,
  ValueError
} from '../index.js'

import {
  ARB_USDC,
  BASE_USDC,
  DUMMY_PROXY_URL,
  EVM_ADDRESS,
  PolicyViolationError,
  TEST_SIGNING_PUBLIC_KEY,
  TON_USDT,
  fetchInit,
  jsonResponse,
  routeFetch,
  useFixedClock
} from './support.js'

const fetchMock = jest.fn()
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

const DUMMY_BALANCE = 10n ** 18n
const DUMMY_FEE = 2_000_000_000_000n

/** Half of DUMMY_BALANCE: the module retries the fee estimate with it when the full balance fails. */
const HALF_BALANCE = 500_000_000_000_000_000n

function expectTokenRequest () {
  expect(fetchMock).toHaveBeenCalledTimes(1)
  expect(fetchMock).toHaveBeenCalledWith(`${DUMMY_PROXY_URL}/v0/tokens`, fetchInit('GET'))
}

/** Stubs the chain id (Base) of the EVM account. */
function stubEvmNetwork () {
  getNetworkMock.mockResolvedValue({ chainId: 8453n })
}

/** Stubs the chain id (Base) and the address of the EVM account. */
function stubEvmAccount () {
  stubEvmNetwork()
  getAddressMock.mockResolvedValue(EVM_ADDRESS)
}

/** Asserts that the module read the chain id of the EVM account once. */
function expectEvmNetworkRead () {
  expect(getNetworkMock).toHaveBeenCalledTimes(1)
  expect(getNetworkMock).toHaveBeenCalledWith()
}

/** Asserts that the module read the chain id and the address of the EVM account once each. */
function expectEvmAccountReads () {
  expectEvmNetworkRead()
  expect(getAddressMock).toHaveBeenCalledTimes(1)
  expect(getAddressMock).toHaveBeenCalledWith()
}

/** Asserts that the module read the native balance once. */
function expectNativeBalanceRead () {
  expect(getBalanceMock).toHaveBeenCalledTimes(1)
  expect(getBalanceMock).toHaveBeenCalledWith()
}

describe('NearIntentsSwidgeProtocol', () => {
  beforeEach(() => {
    useFixedClock()

    for (const mock of [fetchMock, getNetworkMock, getAddressMock, getBalanceMock, getTokenBalanceMock,
      quoteSendTransactionMock, quoteTransferMock, sendTransactionMock, transferMock, getPaymasterTokenBalanceMock]) {
      mock.mockReset()
    }
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('getMaxSwidgeAmount', () => {
    test('should return the native balance minus 1.5 times the fee estimate', async () => {
      stubEvmAccount()
      getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
      quoteSendTransactionMock.mockResolvedValue({ fee: DUMMY_FEE })
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      expect(max).toBe(999_997_000_000_000_000n)
      expectTokenRequest()
      expectEvmAccountReads()
      expectNativeBalanceRead()
      expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
      expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_BALANCE })
      expect(getTokenBalanceMock).not.toHaveBeenCalled()
      expect(sendTransactionMock).not.toHaveBeenCalled()
    })

    test.each([
      ['the default multiplier, rounded up', {}, {}, DUMMY_BALANCE - 5n],
      ['the configured multiplier', { maxAmountFeeMultiplier: 2 }, {}, DUMMY_BALANCE - 6n],
      ['the feeMultiplier option over the configuration', { maxAmountFeeMultiplier: 2 }, { feeMultiplier: 1 }, DUMMY_BALANCE - 3n],
      ['a fractional feeMultiplier option, rounded up', {}, { feeMultiplier: 1.000001 }, DUMMY_BALANCE - 4n]
    ])('should reserve the fee estimate times %s', async (_, CONFIG, OPTIONS, EXPECTED_MAX) => {
      stubEvmAccount()
      getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
      quoteSendTransactionMock.mockResolvedValue({ fee: 3n })
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm(), CONFIG)

      const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native', ...OPTIONS })

      expect(max).toBe(EXPECTED_MAX)
      expectTokenRequest()
      expectEvmAccountReads()
      expectNativeBalanceRead()
      expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
      expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_BALANCE })
    })

    test('should return the full balance of a token', async () => {
      stubEvmNetwork()
      getTokenBalanceMock.mockResolvedValue(7_123_456n)
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })

      expect(max).toBe(7_123_456n)
      expectTokenRequest()
      expectEvmNetworkRead()
      expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
      expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
      expect(getAddressMock).not.toHaveBeenCalled()
      expect(quoteTransferMock).not.toHaveBeenCalled()
    })

    test('should resolve the token on the fromChain option without reading the account chain', async () => {
      getTokenBalanceMock.mockResolvedValue(7_123_456n)
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: ARB_USDC, fromChain: 'arbitrum' })

      expect(max).toBe(7_123_456n)
      expectTokenRequest()
      expect(getNetworkMock).not.toHaveBeenCalled()
      expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
      expect(getTokenBalanceMock).toHaveBeenCalledWith(ARB_USDC)
    })

    test('should work with a read-only account', async () => {
      stubEvmAccount()
      getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
      quoteSendTransactionMock.mockResolvedValue({ fee: DUMMY_FEE })
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountReadOnlyEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      expect(max).toBe(999_997_000_000_000_000n)
      expectTokenRequest()
      expectEvmAccountReads()
      expectNativeBalanceRead()
      expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
      expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_BALANCE })
    })

    test('should return zero for a zero balance without a fee estimate', async () => {
      stubEvmNetwork()
      getBalanceMock.mockResolvedValue(0n)
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      expect(max).toBe(0n)
      expectTokenRequest()
      expectEvmNetworkRead()
      expectNativeBalanceRead()
      expect(getAddressMock).not.toHaveBeenCalled()
      expect(quoteSendTransactionMock).not.toHaveBeenCalled()
    })

    test('should return zero if the balance does not cover the reserve', async () => {
      const DUMMY_LOW_BALANCE = 3_000_000_000_000n
      stubEvmAccount()
      getBalanceMock.mockResolvedValue(DUMMY_LOW_BALANCE)
      quoteSendTransactionMock.mockResolvedValue({ fee: DUMMY_FEE })
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      expect(max).toBe(0n)
      expectTokenRequest()
      expectEvmAccountReads()
      expectNativeBalanceRead()
      expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
      expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_LOW_BALANCE })
    })

    test('should estimate half the balance if the wallet refuses to estimate the full balance', async () => {
      stubEvmAccount()
      getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
      quoteSendTransactionMock
        .mockRejectedValueOnce(new Error('insufficient funds for gas * price + value'))
        .mockResolvedValueOnce({ fee: DUMMY_FEE })
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      expect(max).toBe(999_997_000_000_000_000n)
      expectTokenRequest()
      expectEvmAccountReads()
      expectNativeBalanceRead()
      expect(quoteSendTransactionMock).toHaveBeenCalledTimes(2)
      expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
      expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: EVM_ADDRESS, value: HALF_BALANCE })
    })

    test('should estimate one base unit for a balance of one base unit', async () => {
      stubEvmAccount()
      getBalanceMock.mockResolvedValue(1n)
      quoteSendTransactionMock
        .mockRejectedValueOnce(new Error('insufficient funds for gas * price + value'))
        .mockResolvedValueOnce({ fee: DUMMY_FEE })
      routeFetch(fetchMock)
      const protocol = createProtocol(new WalletAccountEvm())

      const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      expect(max).toBe(0n)
      expectTokenRequest()
      expectEvmAccountReads()
      expectNativeBalanceRead()
      expect(quoteSendTransactionMock).toHaveBeenCalledTimes(2)
      expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: 1n })
      expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: EVM_ADDRESS, value: 1n })
    })

    describe('gasless and smart accounts', () => {
      test('should reserve a fee paid in the source token', async () => {
        stubEvmAccount()
        getTokenBalanceMock.mockResolvedValue(10_000_000n)
        quoteTransferMock.mockResolvedValue({ fee: 30_000n })
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDC } }))

        const max = await protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })

        expect(max).toBe(9_955_000n)
        expectTokenRequest()
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledTimes(1)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: EVM_ADDRESS, amount: 10_000_000n })
        expect(getPaymasterTokenBalanceMock).not.toHaveBeenCalled()
      })

      test('should reserve a Tron gas-free fee in the transferred token', async () => {
        const TRON_ADDRESS = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
        const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
        getAddressMock.mockResolvedValue(TRON_ADDRESS)
        getTokenBalanceMock.mockResolvedValue(10_000_000n)
        quoteTransferMock.mockResolvedValue({ fee: 1_000_000n })
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountTronGasfree())

        const max = await protocol.getMaxSwidgeAmount({ fromToken: TRON_USDT })

        expect(max).toBe(8_500_000n)
        expectTokenRequest()
        expect(getAddressMock).toHaveBeenCalledTimes(1)
        expect(getAddressMock).toHaveBeenCalledWith()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(TRON_USDT)
        expect(quoteTransferMock).toHaveBeenCalledTimes(1)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: TRON_USDT, recipient: TRON_ADDRESS, amount: 10_000_000n })
      })

      test.each([
        ['a fee paid in another token', new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDC } })],
        ['a sponsored fee', new WalletAccountEvmErc4337({ isSponsored: true })]
      ])('should return the full native balance with %s', async (_, ACCOUNT) => {
        stubEvmNetwork()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        routeFetch(fetchMock)
        const protocol = createProtocol(ACCOUNT)

        const max = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        expect(max).toBe(DUMMY_BALANCE)
        expectTokenRequest()
        expectEvmNetworkRead()
        expectNativeBalanceRead()
        expect(quoteSendTransactionMock).not.toHaveBeenCalled()
      })

      test('should throw a value error for the native token of an account that can only send tokens', async () => {
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountTonGasless())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: 'This ton-gasless account can only send tokens, not the native GRAM; swidge a token instead.' })
        expectTokenRequest()
        expect(getBalanceMock).not.toHaveBeenCalled()
      })
    })

    describe('errors', () => {
      test('should throw a read-only account required error without an account', async () => {
        const protocol = createProtocol(undefined)

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native', fromChain: 'base' })

        await expect(promise).rejects.toBeInstanceOf(ReadOnlyAccountRequiredError)
        await expect(promise).rejects.toMatchObject({ message: 'getMaxSwidgeAmount() requires a wallet account.' })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test.each([0.9, 101])('should throw a value error for a feeMultiplier of %d', async (FEE_MULTIPLIER) => {
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native', feeMultiplier: FEE_MULTIPLIER })

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: "The 'feeMultiplier' option must be a number between 1 and 100." })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test.each([
        ['an empty token', { fromToken: '' }, ValueError, "A token must not be empty (contract address, 'native' or 1Click asset id)."],
        ['a token 1Click does not list', { fromToken: '0x0000000000000000000000000000000000000001' }, InvalidTokenError, "The token '0x0000000000000000000000000000000000000001' is not supported by 1Click on chain 'base'."]
      ])('should throw for %s', async (_, OPTIONS, ERROR_CLASS, MESSAGE) => {
        stubEvmNetwork()
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount(OPTIONS)

        await expect(promise).rejects.toBeInstanceOf(ERROR_CLASS)
        await expect(promise).rejects.toMatchObject({ message: MESSAGE })
        expectTokenRequest()
        expectEvmNetworkRead()
        expect(getBalanceMock).not.toHaveBeenCalled()
        expect(getTokenBalanceMock).not.toHaveBeenCalled()
      })

      test('should throw a value error for a chain that is not a source chain', async () => {
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native', fromChain: 'near' })

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: "The chain 'near' is not supported as a source chain (supported: EVM chains, Bitcoin, Solana, TON, Tron, Aptos)." })
        expectTokenRequest()
        expect(getNetworkMock).not.toHaveBeenCalled()
        expect(getBalanceMock).not.toHaveBeenCalled()
        expect(getTokenBalanceMock).not.toHaveBeenCalled()
      })

      test('should throw a 1Click api error if the token list cannot be fetched', async () => {
        routeFetch(fetchMock, { tokens: () => jsonResponse({ message: 'dummy-not-found' }, 404) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({ reason: 'NOT_FOUND', status: 404, message: '1Click API GET /v0/tokens failed with HTTP 404: dummy-not-found.' })
        expectTokenRequest()
        expect(getNetworkMock).not.toHaveBeenCalled()
      })

      test.each([
        ['a raw error', new Error('dummy-rpc-down'), ProviderError, 'BALANCE_READ_FAILED',
          'The wallet failed to read the native balance (dummy-rpc-down). Nothing was sent.'],
        ['a policy violation', new PolicyViolationError('dummy-denied'), SwidgeError, 'POLICY_VIOLATION',
          'A wallet policy denied the request to read the native balance (dummy-denied). Nothing was sent.'],
        ['a disposal error', new DisposalError('dummy-disposed'), SwidgeError, 'ACCOUNT_DISPOSED',
          'The account has been disposed: it cannot read the native balance. Nothing was sent.'],
        ['an undeclared wdk error', new TimeoutError('dummy-timeout'), ProviderError, 'BALANCE_READ_FAILED',
          'The wallet failed to read the native balance (dummy-timeout). Nothing was sent.']
      ])('should map %s of the native balance read', async (_, DUMMY_ERROR, ERROR_CLASS, REASON, MESSAGE) => {
        stubEvmNetwork()
        getBalanceMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBeInstanceOf(ERROR_CLASS)
        await expect(promise).rejects.toMatchObject({ reason: REASON, cause: DUMMY_ERROR, message: MESSAGE })
        expectTokenRequest()
        expectEvmNetworkRead()
        expectNativeBalanceRead()
        expect(quoteSendTransactionMock).not.toHaveBeenCalled()
      })

      test('should map a raw error of the token balance read', async () => {
        const DUMMY_ERROR = new Error('dummy-rpc-down')
        stubEvmNetwork()
        getTokenBalanceMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'BALANCE_READ_FAILED',
          cause: DUMMY_ERROR,
          message: `The wallet failed to read the '${BASE_USDC}' balance (dummy-rpc-down). Nothing was sent.`
        })
        expectTokenRequest()
        expectEvmNetworkRead()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).not.toHaveBeenCalled()
      })

      test('should pass through a declared wdk error of the balance read', async () => {
        const DUMMY_ERROR = new ProviderError('dummy-provider-failure', { reason: 'dummy-reason' })
        stubEvmNetwork()
        getBalanceMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBe(DUMMY_ERROR)
        expectTokenRequest()
        expectEvmNetworkRead()
        expectNativeBalanceRead()
      })

      test.each([
        ['raw errors', new Error('dummy-first-failure'), new Error('execution reverted'), ProviderError, 'NETWORK_FEE_ESTIMATE_FAILED',
          'The wallet failed to estimate the gas reserve of a ETH send (execution reverted). Nothing was sent.'],
        ['balance errors', new Error('insufficient funds for gas * price + value'), new Error('insufficient funds for gas * price + value'), SwidgeError, 'INSUFFICIENT_BALANCE',
          'The wallet cannot estimate the gas reserve of a ETH send for lack of balance (insufficient funds for gas * price + value). Nothing was sent.'],
        ['transaction errors with a balance reason', new Error('dummy-first-failure'), new TransactionError('dummy-insufficient', { reason: TransactionErrorReason.INSUFFICIENT_BALANCE }), SwidgeError, 'INSUFFICIENT_BALANCE',
          'The wallet cannot estimate the gas reserve of a ETH send for lack of balance (dummy-insufficient). Nothing was sent.'],
        ['undeclared transaction errors', new Error('dummy-first-failure'), new TransactionError('dummy-failure', {}), SwidgeError, 'NETWORK_FEE_ESTIMATE_FAILED',
          'The wallet failed to estimate the gas reserve of a ETH send (dummy-failure). Nothing was sent.'],
        ['undeclared wdk errors', new Error('dummy-first-failure'), new TimeoutError('dummy-timeout'), ProviderError, 'NETWORK_FEE_ESTIMATE_FAILED',
          'The wallet failed to estimate the gas reserve of a ETH send (dummy-timeout). Nothing was sent.']
      ])('should map the last error if both fee estimates fail with %s', async (_, DUMMY_FIRST_ERROR, DUMMY_LAST_ERROR, ERROR_CLASS, REASON, MESSAGE) => {
        stubEvmAccount()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteSendTransactionMock.mockRejectedValueOnce(DUMMY_FIRST_ERROR).mockRejectedValueOnce(DUMMY_LAST_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBeInstanceOf(ERROR_CLASS)
        await expect(promise).rejects.toMatchObject({ reason: REASON, cause: DUMMY_LAST_ERROR, message: MESSAGE })
        expectTokenRequest()
        expectEvmAccountReads()
        expectNativeBalanceRead()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(2)
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: EVM_ADDRESS, value: HALF_BALANCE })
      })

      test('should pass through a declared wdk error of the fee estimate', async () => {
        const DUMMY_ERROR = new ProviderError('dummy-provider-failure', { reason: 'dummy-reason' })
        stubEvmAccount()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteSendTransactionMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBe(DUMMY_ERROR)
        expectTokenRequest()
        expectEvmAccountReads()
        expectNativeBalanceRead()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(2)
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: EVM_ADDRESS, value: HALF_BALANCE })
      })

      test.each([
        ['a policy violation', new PolicyViolationError('dummy-denied'), 'POLICY_VIOLATION',
          'A wallet policy denied the request to estimate the gas reserve of a ETH send (dummy-denied). Nothing was sent.'],
        ['a disposal error', new DisposalError('dummy-disposed'), 'ACCOUNT_DISPOSED',
          'The account has been disposed: it cannot estimate the gas reserve of a ETH send. Nothing was sent.']
      ])('should throw a swidge error at once for %s of the fee estimate', async (_, DUMMY_ERROR, REASON, MESSAGE) => {
        stubEvmAccount()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteSendTransactionMock.mockRejectedValue(DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({ reason: REASON, cause: DUMMY_ERROR, message: MESSAGE })
        expectTokenRequest()
        expectEvmAccountReads()
        expectNativeBalanceRead()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_BALANCE })
      })

      test('should throw a provider error if the wallet returns no fee estimate', async () => {
        stubEvmAccount()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteSendTransactionMock.mockResolvedValue({})
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.getMaxSwidgeAmount({ fromToken: 'native' })

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NETWORK_FEE_ESTIMATE_FAILED',
          message: 'The wallet returned no fee estimate for a ETH send; the max. amount cannot be computed. Nothing was sent.'
        })
        expectTokenRequest()
        expectEvmAccountReads()
        expectNativeBalanceRead()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(1)
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_BALANCE })
      })
    })
  })
})
