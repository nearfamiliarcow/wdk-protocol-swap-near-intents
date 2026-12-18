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

import { TransactionError, TransferError, WdkError } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol, {
  AccountRequiredError,
  DisposalError,
  MaximumFeeExceededError,
  OneClickApiError,
  ProviderError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationError,
  SwidgeError,
  ValueError
} from '../index.js'

import {
  ARB_USDC,
  ARB_USDC_ASSET,
  BASE_ETH_ASSET,
  BASE_USDC,
  BASE_USDC_ASSET,
  DUMMY_PROXY_URL,
  DUMMY_QUOTE_DEADLINE,
  EVM_ADDRESS,
  NOW,
  PolicyViolationError,
  SOL_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  TOKENS,
  TON_ADDRESS,
  TON_NATIVE_ASSET,
  TON_USDT,
  TON_USDT_ASSET,
  fetchInit,
  jsonResponse,
  loadFixture,
  nextDepositAddress,
  postedBodies,
  quoteRequestBody,
  quoteResponse,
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
const getUserOperationReceiptMock = jest.fn()

const WALLET_MOCKS = [
  getNetworkMock,
  getAddressMock,
  getBalanceMock,
  getTokenBalanceMock,
  quoteSendTransactionMock,
  quoteTransferMock,
  sendTransactionMock,
  transferMock,
  getPaymasterTokenBalanceMock,
  getUserOperationReceiptMock
]

// Dummy wallet accounts. The module detects the source chain from the class name and gasless
// accounts by duck-typing (src/account-types.js); the fields below belong to the dummy wallets.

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

/** An ERC-4337 account (`@tetherto/wdk-wallet-evm-erc-4337`): native, sponsored or paymaster token mode. */
class WalletAccountEvmErc4337 extends WalletAccountEvm {
  constructor (config) {
    super()
    this._config = config
  }

  getUserOperationReceipt (hash) { return getUserOperationReceiptMock(hash) }
  getPaymasterTokenBalance () { return getPaymasterTokenBalanceMock() }
}

/** An ERC-4337 account that cannot read its paymaster token balance. */
class WalletAccountEvmErc4337Basic extends WalletAccountEvm {
  constructor (config) {
    super()
    this._config = config
  }

  getUserOperationReceipt (hash) { return getUserOperationReceiptMock(hash) }
}

class WalletAccountTon extends DummyWalletAccount {}

/** A TON gasless account (`@tetherto/wdk-wallet-ton-gasless`): jettons only, fee in the paymaster jetton. */
class WalletAccountTonGasless extends DummyWalletAccount {
  constructor () {
    super()
    this._tonApiClient = { gasless: {} }
    this._config = { paymasterToken: { address: TON_USDT } }
  }

  getPaymasterTokenBalance () { return getPaymasterTokenBalanceMock() }
}

/** A Solana gasless account (`@tetherto/wdk-wallet-solana-gasless`): fee in the paymaster token. */
class WalletAccountSolanaGasless extends DummyWalletAccount {
  constructor (paymasterToken) {
    super()
    this._paymaster = { getPaymentInstruction () {} }
    this._config = { paymasterToken: { address: paymasterToken } }
  }

  getPaymasterTokenBalance () { return getPaymasterTokenBalanceMock() }
}

/** A Tron gas-free account (`@tetherto/wdk-wallet-tron-gasfree`): TRC-20 only, fee in the transferred token. */
class WalletAccountTronGasfree extends DummyWalletAccount {
  constructor () {
    super()
    this._config = { gasFreeProvider: 'https://dummy-gasfree.example' }
  }
}

/** A DisposalError of another copy of the wallet package, which is not a WdkError. */
class ForeignDisposalError extends Error {
  constructor (message) {
    super(message)
    this.name = 'DisposalError'
  }
}

/**
 * The token list cache is keyed by the fetch function, which every test shares: a zero ttl
 * makes each protocol fetch the token list, so that every test sees the same requests.
 */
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

function tokensCall () {
  return [`${DUMMY_PROXY_URL}/v0/tokens`, fetchInit('GET')]
}

function quoteCall (body) {
  return [`${DUMMY_PROXY_URL}/v0/quote`, fetchInit('POST', { body })]
}

function submitCall (body) {
  return [`${DUMMY_PROXY_URL}/v0/deposit/submit`, fetchInit('POST', { body })]
}

function expectFetchCalls (...calls) {
  expect(fetchMock).toHaveBeenCalledTimes(calls.length)
  calls.forEach((call, index) => expect(fetchMock).toHaveBeenNthCalledWith(index + 1, ...call))
}

function expectNothingSent () {
  expect(sendTransactionMock).not.toHaveBeenCalled()
  expect(transferMock).not.toHaveBeenCalled()
}

/** Answers live quotes with the given deposit addresses, in order. */
function stubQuotes (...depositAddresses) {
  routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { depositAddress: depositAddresses.shift() }) })
}

/** Answers live quotes with one deposit address and the given quoteResponse options. */
function stubQuote (depositAddress, options = {}) {
  routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { depositAddress, ...options }) })
}

describe('NearIntentsSwidgeProtocol', () => {
  beforeEach(() => {
    useFixedClock()
    fetchMock.mockReset()
    for (const mock of WALLET_MOCKS) mock.mockReset()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('swidge', () => {
    const DUMMY_CORRELATION_ID = 'f3e6595b-af7d-47a5-978c-1d64a2064fa2'
    const DUMMY_TX_HASH = '0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060'
    const DUMMY_BALANCE = 10n ** 18n
    const DUMMY_TOKEN_BALANCE = 100_000_000n
    const DUMMY_FEE = 2_000_000_000_000n
    const DUMMY_SEND_FEE = 1_900_000_000_000n

    /** DUMMY_QUOTE_DEADLINE in unix seconds. */
    const EXPIRY = 1797426000

    const BASE_SUSDC = '0x1c4a802fd6b591bb71daa01d8335e43719048b24'
    const BASE_SUSDC_ASSET = 'nep141:base-0x1c4a802fd6b591bb71daa01d8335e43719048b24.omft.near'
    const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    const SOL_USDC_ASSET = 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near'
    const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
    const TRON_USDT_ASSET = 'nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near'
    const TRON_ADDRESS = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
    let tonDepositCount = 0

    /**
     * Returns a fresh raw TON deposit address. Each live quote of a test needs its own: the
     * module refuses a second deposit to an address for the whole process.
     */
    function nextTonDepositAddress () {
      tonDepositCount += 1
      return `0:${tonDepositCount.toString(16).padStart(64, 'b')}`
    }

    const DUMMY_SOL_DEPOSIT_ADDRESS = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
    const DUMMY_TRON_DEPOSIT_ADDRESS = 'TKHuVq1oKVruCGLvqVexFs6dawKv6fQgFs'

    const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
    const NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 10n ** 15n }
    const TON_NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000_000n, recipient: EVM_ADDRESS }
    const TON_JETTON = { fromToken: TON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }

    const LIVE_REQUEST = quoteRequestBody({ dry: false })
    const NATIVE_REQUEST = quoteRequestBody({ dry: false, originAsset: BASE_ETH_ASSET, amount: '1000000000000000' })
    const TON_NATIVE_REQUEST = quoteRequestBody({ dry: false, originAsset: TON_NATIVE_ASSET, amount: '5000000000', refundTo: TON_ADDRESS })
    const TON_JETTON_REQUEST = quoteRequestBody({ dry: false, originAsset: TON_USDT_ASSET, refundTo: TON_ADDRESS })

    const PROTOCOL_FEE = { type: 'protocol', amount: 5300n, token: ARB_USDC_ASSET, chain: 'arb', included: true, description: '1Click withdrawal fee.' }

    /** The correlation id of the recorded live quote every stubbed live quote carries. */
    const LIVE_CORRELATION_ID = loadFixture('quote-live-base-usdc-arb-usdc.json').correlationId

    /** The end of the message of a deposit send whose outcome is unknown. */
    const SEND_SUFFIX = (id) => ` It may have been broadcast: do not send again for this swidge. The quote is marked used. Check again with getSwidgeStatus('${id}') or waitForCompletion('${id}'); if it is still unresolved, open a ticket at https://near.com/support with the text of error.supportText().`

    /** The end of the message of a deposit send the wallet refused. */
    const NOT_SENT_SUFFIX = ' The deposit was not made. The quote is marked used: request a new quote.'

    function userOperationNotReported () {
      return new ProviderError('The wallet returned a UserOperation hash, not an on-chain transaction hash, so the deposit was not reported to 1Click. 1Click detects it at the deposit address on its own; to speed this up, report the on-chain hash with reportDepositTransaction().', { reason: 'NOT_A_CHAIN_TX_HASH' })
    }

    function networkFee (amount, overrides = {}) {
      return { type: 'network', amount, token: BASE_ETH_ASSET, chain: 'base', included: false, description: 'Network fee of the deposit.', ...overrides }
    }

    /** The result of a 5 USDC Base to Arbitrum swidge, with the given deposit address and quote response. */
    function swidgeResult ({ depositAddress, response, ...overrides }) {
      return {
        id: depositAddress,
        hash: DUMMY_TX_HASH,
        hashType: 'transaction',
        fees: [networkFee(DUMMY_SEND_FEE), PROTOCOL_FEE],
        transactions: [{ hash: DUMMY_TX_HASH, chain: 'base', type: 'source' }],
        fromTokenAmount: 5_000_000n,
        toTokenAmount: 4_994_183n,
        toTokenAmountMin: 4_944_241n,
        depositAddress,
        depositMemo: undefined,
        swapType: 'EXACT_INPUT',
        minAmountIn: 5_000_000n,
        confidential: true,
        confidentiality: 'basic',
        networkFeeMode: 'native',
        appFeesEchoed: [],
        depositSubmitted: true,
        depositSubmitError: undefined,
        correlationId: DUMMY_CORRELATION_ID,
        quoteSignature: response.signature,
        quoteResponse: response,
        expiry: EXPIRY,
        estimatedDuration: 34,
        requoted: false,
        initialFromTokenAmount: undefined,
        ...overrides
      }
    }

    const DUMMY_SEND_RESULT = { hash: DUMMY_TX_HASH, fee: DUMMY_SEND_FEE }
    const DUMMY_TON_FEE = 5_000_000n
    const DUMMY_TON_SEND_RESULT = { hash: DUMMY_TX_HASH, fee: DUMMY_TON_FEE }

    // The account stubs below stub only the wallet methods of one kind of deposit, and the
    // deposit send only when the test reaches it (a sendResult).

    /** Stubs the reads of a Base EVM account: its chain id and its address. */
    function stubEvmReads () {
      getNetworkMock.mockResolvedValue({ chainId: 8453n })
      getAddressMock.mockResolvedValue(EVM_ADDRESS)
    }

    /** Asserts the reads of the account: its chain id (EVM) and its address. */
    function expectEvmAccountReads () {
      expect(getNetworkMock).toHaveBeenCalledWith()
      expect(getAddressMock).toHaveBeenCalledWith()
    }

    /** Stubs the read of a TON account: its address. */
    function stubTonReads () {
      getAddressMock.mockResolvedValue(TON_ADDRESS)
    }

    /** Asserts the read of a TON account: its address. */
    function expectTonAccountReads () {
      expect(getAddressMock).toHaveBeenCalledWith()
    }

    /** Asserts the wallet calls of a funded USDC deposit from a Base EVM account that pays gas in ETH. */
    function expectEvmTokenDeposit (depositAddress, amount = 5_000_000n) {
      expectEvmAccountReads()
      expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
      expect(getBalanceMock).toHaveBeenCalledWith()
      expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: depositAddress, amount })
      expect(transferMock).toHaveBeenCalledTimes(1)
      expect(transferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: depositAddress, amount })
    }

    /** Asserts the wallet calls of a funded ETH deposit from a Base EVM account. */
    function expectEvmNativeDeposit (depositAddress, value = 10n ** 15n) {
      expectEvmAccountReads()
      expect(getBalanceMock).toHaveBeenCalledWith()
      expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: depositAddress, value })
      expect(sendTransactionMock).toHaveBeenCalledTimes(1)
      expect(sendTransactionMock).toHaveBeenCalledWith({ to: depositAddress, value })
    }

    /** Stubs a Base EVM account funded for a token deposit. */
    function stubEvmTokenAccount ({ tokenBalance = DUMMY_TOKEN_BALANCE, balance = DUMMY_BALANCE, fee = DUMMY_FEE, sendResult } = {}) {
      stubEvmReads()
      getTokenBalanceMock.mockResolvedValue(tokenBalance)
      getBalanceMock.mockResolvedValue(balance)
      quoteTransferMock.mockResolvedValue({ fee })
      if (sendResult) transferMock.mockResolvedValue(sendResult)
    }

    /** Stubs a Base EVM account funded for a native deposit. */
    function stubEvmNativeAccount ({ balance = DUMMY_BALANCE, fee = DUMMY_FEE, sendResult } = {}) {
      stubEvmReads()
      getBalanceMock.mockResolvedValue(balance)
      quoteSendTransactionMock.mockResolvedValue({ fee })
      if (sendResult) sendTransactionMock.mockResolvedValue(sendResult)
    }

    /** Stubs a TON account funded for a native deposit. */
    function stubTonNativeAccount ({ sendResult } = {}) {
      stubTonReads()
      getBalanceMock.mockResolvedValue(10n ** 10n)
      quoteSendTransactionMock.mockResolvedValue({ fee: DUMMY_TON_FEE })
      if (sendResult) sendTransactionMock.mockResolvedValue(sendResult)
    }

    /** Stubs a TON account funded for a jetton deposit. */
    function stubTonJettonAccount ({ tokenBalance = DUMMY_TOKEN_BALANCE, fee = DUMMY_TON_FEE } = {}) {
      stubTonReads()
      getTokenBalanceMock.mockResolvedValue(tokenBalance)
      quoteTransferMock.mockResolvedValue({ fee })
    }

    test('should send the quoted input of an exact-in token swidge to the deposit address and report the deposit', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
      stubQuote(DUMMY_DEPOSIT_ADDRESS)
      const protocol = createProtocol(new WalletAccountEvm())

      const result = await protocol.swidge(EXACT_IN)

      expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
      expect(getNetworkMock).toHaveBeenCalledTimes(1)
      expect(getNetworkMock).toHaveBeenCalledWith()
      expect(getAddressMock).toHaveBeenCalledTimes(1)
      expect(getAddressMock).toHaveBeenCalledWith()
      expect(getTokenBalanceMock).toHaveBeenCalledTimes(2)
      expect(getTokenBalanceMock).toHaveBeenNthCalledWith(1, BASE_USDC)
      expect(getTokenBalanceMock).toHaveBeenNthCalledWith(2, BASE_USDC)
      expect(getBalanceMock).toHaveBeenCalledTimes(1)
      expect(getBalanceMock).toHaveBeenCalledWith()
      expect(quoteTransferMock).toHaveBeenCalledTimes(1)
      expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
      expect(transferMock).toHaveBeenCalledTimes(1)
      expect(transferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
      expect(sendTransactionMock).not.toHaveBeenCalled()
      expect(quoteSendTransactionMock).not.toHaveBeenCalled()
      expect(result).toEqual(swidgeResult({
        depositAddress: DUMMY_DEPOSIT_ADDRESS,
        response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS })
      }))
    })

    test('should send the quoted amountIn of an exact-out swidge', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      const QUOTE = { amountIn: '4050000', minAmountIn: '4010000', amountOut: '4000000', minAmountOut: '4000000' }
      const REQUEST = quoteRequestBody({ dry: false, swapType: 'EXACT_OUTPUT', amount: '4000000' })
      stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
      stubQuote(DUMMY_DEPOSIT_ADDRESS, { quote: QUOTE })
      const protocol = createProtocol(new WalletAccountEvm())

      const result = await protocol.swidge({ fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n })

      expectFetchCalls(tokensCall(), quoteCall(REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
      expectEvmAccountReads()
      expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
      expect(getBalanceMock).toHaveBeenCalledWith()
      expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 4_050_000n })
      expect(transferMock).toHaveBeenCalledTimes(1)
      expect(transferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 4_050_000n })
      expect(result).toEqual(swidgeResult({
        depositAddress: DUMMY_DEPOSIT_ADDRESS,
        response: quoteResponse(REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS, quote: QUOTE }),
        fromTokenAmount: 4_050_000n,
        toTokenAmount: 4_000_000n,
        toTokenAmountMin: 4_000_000n,
        swapType: 'EXACT_OUTPUT',
        minAmountIn: 4_010_000n
      }))
    })

    test('should send a native deposit with sendTransaction', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      stubEvmNativeAccount({ sendResult: DUMMY_SEND_RESULT })
      stubQuote(DUMMY_DEPOSIT_ADDRESS)
      const protocol = createProtocol(new WalletAccountEvm())

      const result = await protocol.swidge(NATIVE)

      expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
      expectEvmAccountReads()
      expect(getBalanceMock).toHaveBeenCalledTimes(2)
      expect(getBalanceMock).toHaveBeenCalledWith()
      expect(getTokenBalanceMock).not.toHaveBeenCalled()
      expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
      expect(sendTransactionMock).toHaveBeenCalledTimes(1)
      expect(sendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
      expect(transferMock).not.toHaveBeenCalled()
      expect(result).toEqual(swidgeResult({
        depositAddress: DUMMY_DEPOSIT_ADDRESS,
        response: quoteResponse(NATIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
        fromTokenAmount: 10n ** 15n,
        minAmountIn: 10n ** 15n
      }))
    })

    test('should request the configured app fees and return them as affiliate fees', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      const APP_FEES = [{ recipient: 'dummy-app.near', fee: 50 }]
      const REQUEST = quoteRequestBody({ dry: false, appFees: APP_FEES })
      stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
      stubQuote(DUMMY_DEPOSIT_ADDRESS)
      const protocol = createProtocol(new WalletAccountEvm(), { appFees: APP_FEES })

      const result = await protocol.swidge(EXACT_IN)

      expectFetchCalls(tokensCall(), quoteCall(REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
      expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      expect(result).toEqual(swidgeResult({
        depositAddress: DUMMY_DEPOSIT_ADDRESS,
        response: quoteResponse(REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
        fees: [
          networkFee(DUMMY_SEND_FEE),
          PROTOCOL_FEE,
          { type: 'affiliate', amount: 25_000n, token: BASE_USDC_ASSET, chain: 'base', included: true, description: 'App fee of 50 bps for dummy-app.near.' }
        ],
        appFeesEchoed: APP_FEES
      }))
    })

    test('should swidge with an account wrapped in a policy proxy', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
      stubQuote(DUMMY_DEPOSIT_ADDRESS)
      const protocol = createProtocol(new Proxy(new WalletAccountEvm(), {}))

      const result = await protocol.swidge(EXACT_IN)

      expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
      expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      expect(result).toEqual(swidgeResult({
        depositAddress: DUMMY_DEPOSIT_ADDRESS,
        response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS })
      }))
    })

    test('should throw AccountRequiredError without an account', async () => {
      const protocol = createProtocol(undefined, { fromChain: 'base' })

      const promise = protocol.swidge({ ...EXACT_IN, recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS })

      await expect(promise).rejects.toBeInstanceOf(AccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'swidge() requires a wallet account that can send transactions (not read-only).' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw AccountRequiredError with a read-only account', async () => {
      const protocol = createProtocol(new WalletAccountReadOnlyEvm())

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(AccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'swidge() requires a wallet account that can send transactions (not read-only).' })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(getTokenBalanceMock).not.toHaveBeenCalled()
    })

    test('should throw DisposalError when the account is disposed, before any request', async () => {
      const account = new WalletAccountEvm()
      account.disposed = true
      const protocol = createProtocol(account)

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({ message: 'The account has been disposed. Nothing was sent.' })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(getTokenBalanceMock).not.toHaveBeenCalled()
      expectNothingSent()
    })

    describe('fee caps', () => {
      // Network fee: 2e12 wei of Base ETH ($1458.56) on 5 USDC ($0.9999): 5.83 bps.
      // Protocol fee: 5300 Arbitrum USDC base units on 5 USDC: 10.60 bps.

      test('should throw MaximumFeeExceededError when the network fee exceeds the per-call cap', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount()
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 5 })

        await expect(promise).rejects.toBeInstanceOf(MaximumFeeExceededError)
        await expect(promise).rejects.toMatchObject({ message: "The network fee (5.83 bps of the input) exceeds 'maxNetworkFeeBps' (5 bps). Nothing was sent." })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should send when the network fee is within the per-call cap', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 6 })

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS })
        }))
      })

      test('should throw MaximumFeeExceededError when the protocol fee exceeds a bigint cap', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount()
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN, { maxProtocolFeeBps: 10n })

        await expect(promise).rejects.toBeInstanceOf(MaximumFeeExceededError)
        await expect(promise).rejects.toMatchObject({ message: "The protocol fee (10.60 bps of the input) exceeds 'maxProtocolFeeBps' (10 bps). Nothing was sent." })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should apply the configured cap when the call sets none', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount()
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm(), { maxNetworkFeeBps: 1n })

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(MaximumFeeExceededError)
        await expect(promise).rejects.toMatchObject({ message: "The network fee (5.83 bps of the input) exceeds 'maxNetworkFeeBps' (1 bps). Nothing was sent." })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should let a per-call cap override the configured cap', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm(), { maxNetworkFeeBps: 1, maxProtocolFeeBps: 1 })

        const result = await protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 100, maxProtocolFeeBps: 11 })

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS })
        }))
      })

      test('should throw MaximumFeeExceededError when a capped fee has no USD price', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_TOKENS = TOKENS.map(token => token.assetId === BASE_ETH_ASSET ? { ...token, price: undefined } : token)
        stubEvmTokenAccount()
        routeFetch(fetchMock, {
          tokens: () => DUMMY_TOKENS,
          quote: (request) => quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS })
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 1000 })

        await expect(promise).rejects.toBeInstanceOf(MaximumFeeExceededError)
        await expect(promise).rejects.toMatchObject({ message: "The network fee cannot be checked against 'maxNetworkFeeBps': 1Click has no USD price for nep141:base.omft.near. Nothing was sent." })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should send a native deposit whose same-token network fee equals the cap', async () => {
        // 5e6 nanoton of fee on 5e9 nanoton of input: 10 bps exactly.
        const DUMMY_TON_DEPOSIT_ADDRESS = nextTonDepositAddress()
        stubTonNativeAccount({ sendResult: DUMMY_TON_SEND_RESULT })
        stubQuote(DUMMY_TON_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountTon())

        const result = await protocol.swidge(TON_NATIVE, { maxNetworkFeeBps: 10 })

        expectFetchCalls(tokensCall(), quoteCall(TON_NATIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_TON_DEPOSIT_ADDRESS }))
        expectTonAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_TON_DEPOSIT_ADDRESS, value: 5_000_000_000n })
        expect(sendTransactionMock).toHaveBeenCalledTimes(1)
        expect(sendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_TON_DEPOSIT_ADDRESS, value: 5_000_000_000n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_TON_DEPOSIT_ADDRESS,
          response: quoteResponse(TON_NATIVE_REQUEST, { depositAddress: DUMMY_TON_DEPOSIT_ADDRESS }),
          fees: [networkFee(5_000_000n, { token: TON_NATIVE_ASSET, chain: 'ton' }), PROTOCOL_FEE],
          transactions: [{ hash: DUMMY_TX_HASH, chain: 'ton', type: 'source' }],
          fromTokenAmount: 5_000_000_000n,
          minAmountIn: 5_000_000_000n
        }))
      })

      test('should throw MaximumFeeExceededError when a same-token network fee exceeds the cap', async () => {
        const DUMMY_TON_DEPOSIT_ADDRESS = nextTonDepositAddress()
        stubTonNativeAccount()
        stubQuote(DUMMY_TON_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountTon())

        const promise = protocol.swidge(TON_NATIVE, { maxNetworkFeeBps: 9.99 })

        await expect(promise).rejects.toBeInstanceOf(MaximumFeeExceededError)
        await expect(promise).rejects.toMatchObject({ message: "The network fee (10.00 bps of the input) exceeds 'maxNetworkFeeBps' (9.99 bps). Nothing was sent." })
        expectFetchCalls(tokensCall(), quoteCall(TON_NATIVE_REQUEST))
        expectTonAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_TON_DEPOSIT_ADDRESS, value: 5_000_000_000n })
        expectNothingSent()
      })

      test('should throw MaximumFeeExceededError when a network cap is set and the wallet returns no fee estimate', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        quoteTransferMock.mockResolvedValue({})
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 50 })

        await expect(promise).rejects.toBeInstanceOf(MaximumFeeExceededError)
        await expect(promise).rejects.toMatchObject({ message: "The network fee cannot be checked against 'maxNetworkFeeBps': the wallet returned no fee estimate. Nothing was sent." })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw MaximumFeeExceededError when a gasless fee in the source token exceeds the cap', async () => {
        // 30000 USDC base units of fee on 5 USDC: 60 bps.
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        quoteTransferMock.mockResolvedValue({ fee: 30_000n })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDC } }))

        const promise = protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 59 })

        await expect(promise).rejects.toBeInstanceOf(MaximumFeeExceededError)
        await expect(promise).rejects.toMatchObject({ message: "The network fee (60.00 bps of the input) exceeds 'maxNetworkFeeBps' (59 bps). Nothing was sent." })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw ValueError for a negative per-call cap, before any request', async () => {
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN, { maxNetworkFeeBps: -5 })

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: "The 'maxNetworkFeeBps' option must be a non-negative number of basis points." })
        expect(fetchMock).not.toHaveBeenCalled()
      })
    })

    describe('balance check before the live quote', () => {
      test('should throw SwidgeError INSUFFICIENT_TOKEN_BALANCE without requesting a live quote', async () => {
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(0n)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: 'Insufficient USDC balance: 0 < 5000000 (input). Nothing was sent and no deposit address was requested.'
        })
        expectFetchCalls(tokensCall())
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw SwidgeError INSUFFICIENT_BALANCE for a native input without requesting a live quote', async () => {
        stubEvmReads()
        getBalanceMock.mockResolvedValue(10n ** 15n - 1n)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_BALANCE',
          message: 'Insufficient ETH balance: 999999999999999 < 1000000000000000 (input). Nothing was sent and no deposit address was requested.'
        })
        expectFetchCalls(tokensCall())
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(1)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw SwidgeError INSUFFICIENT_TOKEN_BALANCE for an exact-out swidge with a zero balance', async () => {
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(0n)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge({ fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n })

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: 'Insufficient USDC balance: 0; an exact-out swap needs a USDC balance. Nothing was sent and no deposit address was requested.'
        })
        expectFetchCalls(tokensCall())
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expectNothingSent()
      })
    })

    test('should throw SwidgeError COULD_NOT_MET_THRESHOLD when the quoted minimum is below minAmountOut', async () => {
      stubEvmReads()
      getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
      stubQuote(nextDepositAddress())
      const protocol = createProtocol(new WalletAccountEvm())

      const promise = protocol.swidge({ ...EXACT_IN, minAmountOut: 5_000_000n })

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'COULD_NOT_MET_THRESHOLD',
        message: "The quoted minimum output 4944241 is below the 'minAmountOut' option 5000000."
      })
      expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
      expectEvmAccountReads()
      expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
      expect(quoteTransferMock).not.toHaveBeenCalled()
      expectNothingSent()
    })

    describe('max. sends (useMaxAmount)', () => {
      const MAX_NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', useMaxAmount: true }
      const MAX_TOKEN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', useMaxAmount: true }
      // The first max: balance - fee estimate x 1.5 = 1e18 - 3e12.
      const FIRST_MAX = 999_997_000_000_000_000n

      test('should quote again with a smaller max. when the fee of the deposit rose, and send once', async () => {
        const DUMMY_DEPOSIT_ADDRESS_1 = nextDepositAddress()
        const DUMMY_DEPOSIT_ADDRESS_2 = nextDepositAddress()
        const DUMMY_SPIKED_FEE = 10_000_000_000_000n
        // The second max: balance - spiked fee x 1.5 = 1e18 - 15e12.
        const SECOND_MAX = 999_985_000_000_000_000n
        const FIRST_REQUEST = quoteRequestBody({ dry: false, originAsset: BASE_ETH_ASSET, amount: String(FIRST_MAX) })
        const SECOND_REQUEST = quoteRequestBody({ dry: false, originAsset: BASE_ETH_ASSET, amount: String(SECOND_MAX) })
        stubEvmReads()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteSendTransactionMock.mockImplementation(async ({ to }) => ({ fee: to === EVM_ADDRESS ? DUMMY_FEE : DUMMY_SPIKED_FEE }))
        sendTransactionMock.mockResolvedValue(DUMMY_SEND_RESULT)
        stubQuotes(DUMMY_DEPOSIT_ADDRESS_1, DUMMY_DEPOSIT_ADDRESS_2)
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(MAX_NATIVE)

        expectFetchCalls(
          tokensCall(),
          tokensCall(),
          quoteCall(FIRST_REQUEST),
          tokensCall(),
          quoteCall(SECOND_REQUEST),
          submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS_2 })
        )
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(6)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(4)
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: DUMMY_DEPOSIT_ADDRESS_1, value: FIRST_MAX })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(3, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(4, { to: DUMMY_DEPOSIT_ADDRESS_2, value: SECOND_MAX })
        expect(sendTransactionMock).toHaveBeenCalledTimes(1)
        expect(sendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS_2, value: SECOND_MAX })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS_2,
          response: quoteResponse(SECOND_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS_2 }),
          fromTokenAmount: SECOND_MAX,
          minAmountIn: SECOND_MAX,
          requoted: true,
          initialFromTokenAmount: FIRST_MAX
        }))
      })

      test('should recompute a token max. that dropped before the live quote, with a single live quote', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const REQUEST = quoteRequestBody({ dry: false, amount: '6000000' })
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        getTokenBalanceMock.mockResolvedValueOnce(7_000_000n).mockResolvedValue(6_000_000n)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(MAX_TOKEN)

        expectFetchCalls(tokensCall(), tokensCall(), tokensCall(), quoteCall(REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expect(getTokenBalanceMock.mock.calls).toEqual(Array(5).fill([BASE_USDC]))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS, 6_000_000n)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          fromTokenAmount: 6_000_000n,
          minAmountIn: 6_000_000n,
          requoted: true,
          initialFromTokenAmount: 7_000_000n
        }))
      })

      test('should not quote again when a token max. lacks native gas (a smaller amount would not help)', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ tokenBalance: 5_000_000n, balance: 1n })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(MAX_TOKEN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_BALANCE',
          message: 'Insufficient ETH for gas: 1 < 2000000000000 (estimated gas of the USDC deposit). Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expectNothingSent()
      })

      test('should not quote again when the recomputed max. is zero', async () => {
        stubEvmNativeAccount()
        getBalanceMock.mockResolvedValueOnce(DUMMY_BALANCE).mockResolvedValue(0n)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(MAX_NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_BALANCE',
          message: 'Insufficient ETH balance: 0 < 999997000000000000 (input). Nothing was sent and no deposit address was requested.'
        })
        expectFetchCalls(tokensCall(), tokensCall())
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(3)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expectNothingSent()
      })

      test('should quote again only once and throw the second shortfall', async () => {
        const DUMMY_DEPOSIT_ADDRESS_1 = nextDepositAddress()
        const DUMMY_DEPOSIT_ADDRESS_2 = nextDepositAddress()
        const FEES = { [EVM_ADDRESS]: DUMMY_FEE, [DUMMY_DEPOSIT_ADDRESS_1]: 10_000_000_000_000n, [DUMMY_DEPOSIT_ADDRESS_2]: 100_000_000_000_000n }
        const SECOND_MAX = 999_985_000_000_000_000n
        stubEvmReads()
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteSendTransactionMock.mockImplementation(async ({ to }) => ({ fee: FEES[to] }))
        stubQuotes(DUMMY_DEPOSIT_ADDRESS_1, DUMMY_DEPOSIT_ADDRESS_2)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(MAX_NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_BALANCE',
          message: 'Insufficient ETH balance: 1000000000000000000 < 999985000000000000 (input) + 100000000000000 (estimated gas). Nothing was sent.'
        })
        expectFetchCalls(
          tokensCall(),
          tokensCall(),
          quoteCall(quoteRequestBody({ dry: false, originAsset: BASE_ETH_ASSET, amount: String(FIRST_MAX) })),
          tokensCall(),
          quoteCall(quoteRequestBody({ dry: false, originAsset: BASE_ETH_ASSET, amount: String(SECOND_MAX) }))
        )
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledTimes(4)
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(2, { to: DUMMY_DEPOSIT_ADDRESS_1, value: FIRST_MAX })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(3, { to: EVM_ADDRESS, value: DUMMY_BALANCE })
        expect(quoteSendTransactionMock).toHaveBeenNthCalledWith(4, { to: DUMMY_DEPOSIT_ADDRESS_2, value: SECOND_MAX })
        expectNothingSent()
      })

      test('should throw SwidgeError INSUFFICIENT_BALANCE when nothing is spendable after reserving gas', async () => {
        stubEvmNativeAccount({ balance: DUMMY_FEE })
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(MAX_NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_BALANCE',
          message: "The account has no spendable balance of 'native' after reserving gas. Nothing was sent."
        })
        expectFetchCalls(tokensCall())
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: DUMMY_FEE })
        expectNothingSent()
      })
    })

    describe('live quote checks', () => {
      test.each([
        ['a missing', { quote: { depositAddress: undefined } }],
        ['an empty', { quote: { depositAddress: '' } }],
        ['a blank', { quote: { depositAddress: '   ' } }]
      ])('should throw QuoteVerificationError INVALID_RESPONSE for %s deposit address', async (_, options) => {
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, options) })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INVALID_RESPONSE',
          correlationId: DUMMY_CORRELATION_ID,
          message: `Unusable 1Click quote: the live quote has no deposit address. (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent.`
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw QuoteVerificationError INVALID_DEPOSIT_ADDRESS for a deposit address of another chain', async () => {
        const DUMMY_TON_DEPOSIT_ADDRESS = nextTonDepositAddress()
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        stubQuote(DUMMY_TON_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INVALID_DEPOSIT_ADDRESS',
          correlationId: DUMMY_CORRELATION_ID,
          message: `Unusable 1Click quote: the deposit address '${DUMMY_TON_DEPOSIT_ADDRESS}' is not a valid 'base' address. (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent.`
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test.each([
        ['a missing', undefined],
        ['an invalid', 'dummy-deadline']
      ])('should throw QuoteVerificationError INVALID_RESPONSE for %s deadline', async (_, deadline) => {
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        stubQuote(nextDepositAddress(), { quote: { deadline } })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INVALID_RESPONSE',
          correlationId: DUMMY_CORRELATION_ID,
          message: `Unusable 1Click quote: the live quote has no valid deadline. (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent.`
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw QuoteExpiredError QUOTE_EXPIRED for a quote at its deadline', async () => {
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        stubQuote(nextDepositAddress(), { quote: { deadline: '2026-12-16T12:00:00.000Z' } })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteExpiredError)
        await expect(promise).rejects.toMatchObject({
          reason: 'QUOTE_EXPIRED',
          correlationId: DUMMY_CORRELATION_ID,
          message: `The 1Click quote expired at 2026-12-16T12:00:00.000Z. (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent; request a new quote.`
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw QuoteExpiredError QUOTE_STALE for a quote signed more than maxQuoteAgeMs ago', async () => {
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        stubQuote(nextDepositAddress(), { timestamp: '2026-12-16T11:57:59.999Z' })
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteExpiredError)
        await expect(promise).rejects.toMatchObject({
          reason: 'QUOTE_STALE',
          correlationId: DUMMY_CORRELATION_ID,
          message: `The 1Click quote is 120 s old, more than 'maxQuoteAgeMs' (120000 ms). (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent; request a new quote.`
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should send a quote within the configured maxQuoteAgeMs', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_TIMESTAMP = '2026-12-16T11:57:59.000Z'
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        stubQuote(DUMMY_DEPOSIT_ADDRESS, { timestamp: DUMMY_TIMESTAMP })
        const protocol = createProtocol(new WalletAccountEvm(), { maxQuoteAgeMs: 300_000 })

        const result = await protocol.swidge(EXACT_IN)

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS, timestamp: DUMMY_TIMESTAMP })
        }))
      })

      test.each([
        ['stale', NOW + 120_001, 'QUOTE_STALE', `The 1Click quote is 120 s old, more than 'maxQuoteAgeMs' (120000 ms). (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent; request a new quote.`],
        ['expired', Date.parse(DUMMY_QUOTE_DEADLINE), 'QUOTE_EXPIRED', `The 1Click quote expired at ${DUMMY_QUOTE_DEADLINE}. (correlationId: ${DUMMY_CORRELATION_ID}) Nothing was sent; request a new quote.`]
      ])('should throw QuoteExpiredError for a quote that went %s during the balance checks', async (_, time, reason, message) => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount()
        getBalanceMock.mockImplementation(async () => {
          jest.setSystemTime(time)
          return DUMMY_BALANCE
        })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteExpiredError)
        await expect(promise).rejects.toMatchObject({ reason, message, correlationId: DUMMY_CORRELATION_ID })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).toHaveBeenCalledTimes(1)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expectNothingSent()
      })

      test('should send without a network fee entry when the wallet returns no fee estimate', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        quoteTransferMock.mockResolvedValue({})
        transferMock.mockResolvedValue(DUMMY_SEND_RESULT)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(EXACT_IN)

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expect(transferMock).toHaveBeenCalledTimes(1)
        expect(transferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          fees: [PROTOCOL_FEE]
        }))
      })
    })

    describe('deposit memos', () => {
      test('should attach the memo of a native TON deposit as the text comment and report it', async () => {
        const DUMMY_MEMO = '1234567'
        const DUMMY_TON_DEPOSIT_ADDRESS = nextTonDepositAddress()
        stubTonNativeAccount({ sendResult: DUMMY_TON_SEND_RESULT })
        stubQuote(DUMMY_TON_DEPOSIT_ADDRESS, { quote: { depositMemo: DUMMY_MEMO } })
        const protocol = createProtocol(new WalletAccountTon())

        const result = await protocol.swidge(TON_NATIVE)

        expectFetchCalls(tokensCall(), quoteCall(TON_NATIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_TON_DEPOSIT_ADDRESS, memo: DUMMY_MEMO }))
        expectTonAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_TON_DEPOSIT_ADDRESS, value: 5_000_000_000n, body: DUMMY_MEMO })
        expect(sendTransactionMock).toHaveBeenCalledTimes(1)
        expect(sendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_TON_DEPOSIT_ADDRESS, value: 5_000_000_000n, body: DUMMY_MEMO })
        expect(result).toEqual(swidgeResult({
          id: `${DUMMY_TON_DEPOSIT_ADDRESS}#${DUMMY_MEMO}`,
          depositAddress: DUMMY_TON_DEPOSIT_ADDRESS,
          depositMemo: DUMMY_MEMO,
          response: quoteResponse(TON_NATIVE_REQUEST, { depositAddress: DUMMY_TON_DEPOSIT_ADDRESS, quote: { depositMemo: DUMMY_MEMO } }),
          fees: [networkFee(5_000_000n, { token: TON_NATIVE_ASSET, chain: 'ton' }), PROTOCOL_FEE],
          transactions: [{ hash: DUMMY_TX_HASH, chain: 'ton', type: 'source' }],
          fromTokenAmount: 5_000_000_000n,
          minAmountIn: 5_000_000_000n
        }))
      })

      test('should set the memo id on the error of a failed TON memo deposit', async () => {
        const DUMMY_MEMO = '1234567'
        const DUMMY_ERROR = new Error('dummy-timeout')
        const DUMMY_TON_DEPOSIT_ADDRESS = nextTonDepositAddress()
        const ID = `${DUMMY_TON_DEPOSIT_ADDRESS}#${DUMMY_MEMO}`
        stubTonNativeAccount()
        sendTransactionMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_TON_DEPOSIT_ADDRESS, { quote: { depositMemo: DUMMY_MEMO } })
        const protocol = createProtocol(new WalletAccountTon())

        const promise = protocol.swidge(TON_NATIVE)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'DEPOSIT_OUTCOME_UNKNOWN',
          message: `The wallet failed to send the deposit to '${DUMMY_TON_DEPOSIT_ADDRESS}' (dummy-timeout).${SEND_SUFFIX(ID)}`,
          cause: DUMMY_ERROR,
          id: ID,
          depositAddress: DUMMY_TON_DEPOSIT_ADDRESS
        })
        expectFetchCalls(tokensCall(), quoteCall(TON_NATIVE_REQUEST))
        expectTonAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_TON_DEPOSIT_ADDRESS, value: 5_000_000_000n, body: DUMMY_MEMO })
        expect(sendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_TON_DEPOSIT_ADDRESS, value: 5_000_000_000n, body: DUMMY_MEMO })
      })

      test.each([
        ['an EVM token transfer', () => new WalletAccountEvm(), stubEvmReads, expectEvmAccountReads, getTokenBalanceMock, [BASE_USDC], EXACT_IN, LIVE_REQUEST, nextDepositAddress, "1Click requires a memo for this deposit on 'base', which this account cannot attach to a token transfer. Nothing was sent."],
        ['an EVM native send', () => new WalletAccountEvm(), stubEvmReads, expectEvmAccountReads, getBalanceMock, [], NATIVE, NATIVE_REQUEST, nextDepositAddress, "1Click requires a memo for this deposit on 'base', which this account cannot attach to a native send. Nothing was sent."],
        ['a TON jetton transfer', () => new WalletAccountTon(), stubTonReads, expectTonAccountReads, getTokenBalanceMock, [TON_USDT], TON_JETTON, TON_JETTON_REQUEST, nextTonDepositAddress, "1Click requires a memo for this deposit on 'ton', which this account cannot attach to a token transfer. Nothing was sent."]
      ])('should throw ValueError for a memo on %s', async (_, createAccount, stubReads, expectReads, balanceMock, balanceArgs, options, request, depositAddress, message) => {
        stubReads()
        balanceMock.mockResolvedValue(10n ** 18n)
        stubQuote(depositAddress(), { quote: { depositMemo: '777' } })
        const protocol = createProtocol(createAccount())

        const promise = protocol.swidge(options)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message })
        expectFetchCalls(tokensCall(), quoteCall(request))
        expectReads()
        expect(balanceMock).toHaveBeenCalledWith(...balanceArgs)
        expect(quoteTransferMock).not.toHaveBeenCalled()
        expect(quoteSendTransactionMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test.each([
        ['a non-ASCII memo', 'dépôt-42', 'dépôt-42'],
        ['a memo with a control character', 'dummy\nmemo', 'dummy\nmemo'],
        ['a memo longer than 120 characters', 'a'.repeat(121), 'a'.repeat(40)],
        ['a memo with the te6c BoC prefix', 'te6cckEBAQEAAgAAAEysuc0=', 'te6cckEBAQEAAgAAAEysuc0='],
        ['a memo with the aP9l BoC prefix', 'aP9lckEBAQEAAgAAAEysuc0=', 'aP9lckEBAQEAAgAAAEysuc0='],
        ['a memo with the rMOn BoC prefix', 'rMOnckEBAQEAAgAAAEysuc0=', 'rMOnckEBAQEAAgAAAEysuc0=']
      ])('should throw ValueError for %s on a native TON deposit', async (_, memo, shown) => {
        stubTonReads()
        getBalanceMock.mockResolvedValue(10n ** 10n)
        stubQuote(nextTonDepositAddress(), { quote: { depositMemo: memo } })
        const protocol = createProtocol(new WalletAccountTon())

        const promise = protocol.swidge(TON_NATIVE)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: `The 1Click deposit memo '${shown}' cannot be sent safely as a TON text comment. Nothing was sent.` })
        expectFetchCalls(tokensCall(), quoteCall(TON_NATIVE_REQUEST))
        expectTonAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).not.toHaveBeenCalled()
        expectNothingSent()
      })
    })

    describe('one quote, one send', () => {
      test('should throw QuoteAlreadyUsedError when a quote comes back with a used deposit address', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())
        await protocol.swidge(EXACT_IN)

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteAlreadyUsedError)
        await expect(promise).rejects.toMatchObject({
          reason: 'QUOTE_ALREADY_USED',
          correlationId: DUMMY_CORRELATION_ID,
          message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
        })
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(quoteTransferMock).toHaveBeenCalledTimes(1)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(postedBodies(fetchMock, '/v0/deposit/submit')).toEqual([{ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }])
      })

      test('should throw QuoteAlreadyUsedError when another protocol instance used the deposit address', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const account = new WalletAccountEvm()
        await createProtocol(account).swidge(EXACT_IN)
        const protocol = createProtocol(account)

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteAlreadyUsedError)
        await expect(promise).rejects.toMatchObject({
          reason: 'QUOTE_ALREADY_USED',
          correlationId: DUMMY_CORRELATION_ID,
          message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
        })
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(postedBodies(fetchMock, '/v0/deposit/submit')).toEqual([{ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }])
      })

      test('should send once when two instances swidge concurrently on the same deposit address', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const account = new WalletAccountEvm()
        const first = createProtocol(account)
        const second = createProtocol(account)

        const results = await Promise.allSettled([first.swidge(EXACT_IN), second.swidge(EXACT_IN)])

        expect(results).toEqual([
          { status: 'fulfilled', value: swidgeResult({ depositAddress: DUMMY_DEPOSIT_ADDRESS, response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }) }) },
          { status: 'rejected', reason: new QuoteAlreadyUsedError(`A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`) }
        ])
        expect(results[1].reason).toBeInstanceOf(QuoteAlreadyUsedError)
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([LIVE_REQUEST, LIVE_REQUEST])
        expect(postedBodies(fetchMock, '/v0/deposit/submit')).toEqual([{ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }])
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test('should keep the deposit address used after a failed send', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = new Error('dummy-timeout')
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())
        const firstError = await protocol.swidge(EXACT_IN).catch((error) => error)

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(QuoteAlreadyUsedError)
        await expect(promise).rejects.toMatchObject({
          reason: 'QUOTE_ALREADY_USED',
          message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
        })
        expect(firstError).toBeInstanceOf(ProviderError)
        expect(firstError).toMatchObject({
          reason: 'DEPOSIT_OUTCOME_UNKNOWN',
          message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (dummy-timeout).${SEND_SUFFIX(DUMMY_DEPOSIT_ADDRESS)}`,
          cause: DUMMY_ERROR
        })
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(postedBodies(fetchMock, '/v0/deposit/submit')).toEqual([])
      })
    })

    describe('deposit report', () => {
      test('should return the result with the error of a failed deposit report', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        routeFetch(fetchMock, {
          quote: (request) => quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          submit: () => jsonResponse({ message: 'dummy-submit-failed', correlationId: 'dummy-correlation-id' }, 500)
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(EXACT_IN)

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          depositSubmitted: false,
          depositSubmitError: new OneClickApiError('1Click API POST /v0/deposit/submit failed with HTTP 500: dummy-submit-failed (correlationId: dummy-correlation-id).', { reason: 'INTERNAL_SERVER_ERROR' })
        }))
        expect(result.depositSubmitError).toBeInstanceOf(OneClickApiError)
        expect(result.depositSubmitError).toMatchObject({
          reason: 'INTERNAL_SERVER_ERROR',
          message: '1Click API POST /v0/deposit/submit failed with HTTP 500: dummy-submit-failed (correlationId: dummy-correlation-id).',
          status: 500,
          correlationId: 'dummy-correlation-id'
        })
      })

      test('should return the result with the error of an unreachable deposit report', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: DUMMY_SEND_RESULT })
        routeFetch(fetchMock, {
          quote: (request) => quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          submit: () => { throw new TypeError('dummy-socket-hang-up') }
        })
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(EXACT_IN)

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          depositSubmitted: false,
          depositSubmitError: new OneClickApiError('1Click API POST /v0/deposit/submit could not be reached.', { reason: 'NETWORK_ERROR' })
        }))
        expect(result.depositSubmitError).toBeInstanceOf(OneClickApiError)
        expect(result.depositSubmitError).toMatchObject({
          reason: 'NETWORK_ERROR',
          message: '1Click API POST /v0/deposit/submit could not be reached.',
          status: undefined,
          correlationId: undefined
        })
      })

      test('should not report a deposit the wallet returned no hash for', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: { fee: DUMMY_SEND_FEE } })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(EXACT_IN)

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          hash: undefined,
          transactions: [],
          depositSubmitted: false,
          depositSubmitError: new ProviderError('The wallet returned no transaction hash; the deposit could not be reported to 1Click.', { reason: 'MISSING_TX_HASH' })
        }))
        expect(result.depositSubmitError).toBeInstanceOf(ProviderError)
        expect(result.depositSubmitError.reason).toBe('MISSING_TX_HASH')
      })

      test('should keep the estimated network fee when the wallet returns no fee', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ sendResult: { hash: DUMMY_TX_HASH } })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const result = await protocol.swidge(EXACT_IN)

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          fees: [networkFee(DUMMY_FEE, { description: 'Estimated network fee of the deposit.' }), PROTOCOL_FEE]
        }))
      })

      test('should not report the UserOperation hash of an ERC-4337 account that pays the fee in the source token', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_USER_OPERATION_HASH = '0x' + 'ab'.repeat(32)
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(5_030_000n)
        quoteTransferMock.mockResolvedValue({ fee: 30_000n })
        transferMock.mockResolvedValue({ hash: DUMMY_USER_OPERATION_HASH, fee: 30_000n })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDC } }))

        const result = await protocol.swidge(EXACT_IN)

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(2)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(1, BASE_USDC)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(2, BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expect(getPaymasterTokenBalanceMock).not.toHaveBeenCalled()
        expect(getUserOperationReceiptMock).not.toHaveBeenCalled()
        expect(transferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          hash: DUMMY_USER_OPERATION_HASH,
          hashType: 'user-operation',
          fees: [networkFee(30_000n, { token: BASE_USDC_ASSET, description: 'Network fee of the deposit, paid in USDC.' }), PROTOCOL_FEE],
          transactions: [],
          networkFeeMode: 'token',
          depositSubmitted: false,
          depositSubmitError: userOperationNotReported()
        }))
        expect(result.depositSubmitError).toBeInstanceOf(ProviderError)
        expect(result.depositSubmitError.reason).toBe('NOT_A_CHAIN_TX_HASH')
      })

      test('should not report the relay transfer id of a Tron gas-free account', async () => {
        const DUMMY_TRANSFER_ID = 'dummy-gasfree-transfer-id'
        const REQUEST = quoteRequestBody({ dry: false, originAsset: TRON_USDT_ASSET, refundTo: TRON_ADDRESS })
        getAddressMock.mockResolvedValue(TRON_ADDRESS)
        getTokenBalanceMock.mockResolvedValue(6_000_000n)
        quoteTransferMock.mockResolvedValue({ fee: 1_000_000n })
        transferMock.mockResolvedValue({ hash: DUMMY_TRANSFER_ID, fee: 1_000_000n })
        stubQuote(DUMMY_TRON_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountTronGasfree())

        const result = await protocol.swidge({ fromToken: TRON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS })

        expectFetchCalls(tokensCall(), quoteCall(REQUEST))
        expect(getAddressMock).toHaveBeenCalledWith()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(2)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(1, TRON_USDT)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(2, TRON_USDT)
        expect(getBalanceMock).not.toHaveBeenCalled()
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: TRON_USDT, recipient: DUMMY_TRON_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(transferMock).toHaveBeenCalledWith({ token: TRON_USDT, recipient: DUMMY_TRON_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_TRON_DEPOSIT_ADDRESS,
          response: quoteResponse(REQUEST, { depositAddress: DUMMY_TRON_DEPOSIT_ADDRESS }),
          hash: DUMMY_TRANSFER_ID,
          hashType: 'gasfree-transfer',
          fees: [networkFee(1_000_000n, { token: TRON_USDT_ASSET, chain: 'tron', description: 'Network fee of the deposit, paid in USDT.' }), PROTOCOL_FEE],
          transactions: [],
          networkFeeMode: 'token',
          depositSubmitted: false,
          depositSubmitError: new ProviderError('The wallet returned a gas-free transfer id, not an on-chain transaction hash, so the deposit was not reported to 1Click. 1Click detects it at the deposit address on its own; to speed this up, report the on-chain hash with reportDepositTransaction().', { reason: 'NOT_A_CHAIN_TX_HASH' })
        }))
        expect(result.depositSubmitError).toBeInstanceOf(ProviderError)
        expect(result.depositSubmitError.reason).toBe('NOT_A_CHAIN_TX_HASH')
      })
    })

    describe('balance check after the live quote', () => {
      test('should throw SwidgeError INSUFFICIENT_BALANCE when the native balance does not cover input and gas', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmNativeAccount({ balance: 1_001_999_999_999_999n })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_BALANCE',
          message: 'Insufficient ETH balance: 1001999999999999 < 1000000000000000 (input) + 2000000000000 (estimated gas). Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST))
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(2)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expectNothingSent()
      })

      test('should throw SwidgeError INSUFFICIENT_BALANCE when the native balance does not cover the gas of a token deposit', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount({ tokenBalance: 5_000_000n, balance: 1_999_999_999_999n })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_BALANCE',
          message: 'Insufficient ETH for gas: 1999999999999 < 2000000000000 (estimated gas of the USDC deposit). Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).toHaveBeenCalledTimes(1)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expectNothingSent()
      })

      test('should throw SwidgeError INSUFFICIENT_TOKEN_BALANCE when the token balance dropped after the live quote', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValueOnce(5_000_000n).mockResolvedValue(4_999_999n)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: 'Insufficient USDC balance: 4999999 < 5000000. Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(2)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(1, BASE_USDC)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(2, BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw SwidgeError INSUFFICIENT_TOKEN_BALANCE when the source token does not cover input and gasless fee', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(5_029_999n)
        quoteTransferMock.mockResolvedValue({ fee: 30_000n })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDC } }))

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: 'Insufficient USDC balance: 5029999 < 5000000 (input) + 30000 (network fee paid in USDC). Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should send a Solana gasless token deposit whose balance covers input and fee in the same token', async () => {
        const REQUEST = quoteRequestBody({ dry: false, originAsset: SOL_USDC_ASSET, refundTo: SOL_ADDRESS })
        getAddressMock.mockResolvedValue(SOL_ADDRESS)
        getTokenBalanceMock.mockResolvedValue(5_020_000n)
        quoteTransferMock.mockResolvedValue({ fee: 20_000n })
        transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: 20_000n })
        stubQuote(DUMMY_SOL_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountSolanaGasless(SOL_USDC))

        const result = await protocol.swidge({ fromToken: SOL_USDC, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS })

        expectFetchCalls(tokensCall(), quoteCall(REQUEST), submitCall({ txHash: DUMMY_TX_HASH, depositAddress: DUMMY_SOL_DEPOSIT_ADDRESS }))
        expect(getAddressMock).toHaveBeenCalledWith()
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(2)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(1, SOL_USDC)
        expect(getTokenBalanceMock).toHaveBeenNthCalledWith(2, SOL_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: SOL_USDC, recipient: DUMMY_SOL_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expect(getPaymasterTokenBalanceMock).not.toHaveBeenCalled()
        expect(transferMock).toHaveBeenCalledWith({ token: SOL_USDC, recipient: DUMMY_SOL_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_SOL_DEPOSIT_ADDRESS,
          response: quoteResponse(REQUEST, { depositAddress: DUMMY_SOL_DEPOSIT_ADDRESS }),
          fees: [networkFee(20_000n, { token: SOL_USDC_ASSET, chain: 'sol', description: 'Network fee of the deposit, paid in USDC.' }), PROTOCOL_FEE],
          transactions: [{ hash: DUMMY_TX_HASH, chain: 'sol', type: 'source' }],
          networkFeeMode: 'token'
        }))
      })

      test('should throw SwidgeError INSUFFICIENT_TOKEN_BALANCE when the paymaster token balance does not cover the fee', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmNativeAccount({ balance: 10n ** 15n, fee: 30_000n })
        getPaymasterTokenBalanceMock.mockResolvedValue(29_999n)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_SUSDC } }))

        const promise = protocol.swidge(NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: 'Insufficient sUSDC for the gasless network fee: 29999 < 30000 (fee of the ETH deposit, paid in sUSDC). Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST))
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(2)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledWith()
        expect(getTokenBalanceMock).not.toHaveBeenCalled()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expectNothingSent()
      })

      test('should send a native deposit whose paymaster token balance covers the fee', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_USER_OPERATION_HASH = '0x' + 'cd'.repeat(32)
        stubEvmNativeAccount({ balance: 10n ** 15n, fee: 30_000n, sendResult: { hash: DUMMY_USER_OPERATION_HASH, fee: 30_000n } })
        getPaymasterTokenBalanceMock.mockResolvedValue(30_000n)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_SUSDC } }))

        const result = await protocol.swidge(NATIVE)

        expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST))
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(2)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledWith()
        expect(sendTransactionMock).toHaveBeenCalledTimes(1)
        expect(sendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(NATIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          hash: DUMMY_USER_OPERATION_HASH,
          hashType: 'user-operation',
          fees: [networkFee(30_000n, { token: BASE_SUSDC_ASSET, description: 'Network fee of the deposit, paid in sUSDC.' }), PROTOCOL_FEE],
          transactions: [],
          fromTokenAmount: 10n ** 15n,
          minAmountIn: 10n ** 15n,
          networkFeeMode: 'token',
          depositSubmitted: false,
          depositSubmitError: userOperationNotReported()
        }))
      })

      test('should name an unlisted paymaster token by its address when its balance does not cover the fee', async () => {
        const BASE_USDT = '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2'
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmNativeAccount({ balance: 10n ** 15n, fee: 30_000n })
        getPaymasterTokenBalanceMock.mockResolvedValue(29_999n)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_USDT } }))

        const promise = protocol.swidge(NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: `Insufficient ${BASE_USDT} for the gasless network fee: 29999 < 30000 (fee of the ETH deposit, paid in ${BASE_USDT}). Nothing was sent.`
        })
        expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST))
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledWith()
        expectNothingSent()
      })

      test('should throw SwidgeError INSUFFICIENT_TOKEN_BALANCE when the fee token balance read with getTokenBalance does not cover the fee', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmNativeAccount({ balance: 10n ** 15n, fee: 30_000n })
        getTokenBalanceMock.mockResolvedValue(29_999n)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337Basic({ paymasterToken: BASE_SUSDC }))

        const promise = protocol.swidge(NATIVE)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: 'Insufficient sUSDC for the gasless network fee: 29999 < 30000 (fee of the ETH deposit, paid in sUSDC). Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST))
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_SUSDC)
        expectNothingSent()
      })

      test('should skip the fee token check when the account does not expose its fee token', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmNativeAccount({ balance: 10n ** 15n, fee: 30_000n, sendResult: { hash: DUMMY_TX_HASH, fee: 30_000n } })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({}))

        const result = await protocol.swidge(NATIVE)

        expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST))
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledTimes(2)
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expect(getPaymasterTokenBalanceMock).not.toHaveBeenCalled()
        expect(getTokenBalanceMock).not.toHaveBeenCalled()
        expect(sendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(NATIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          hashType: 'user-operation',
          fees: [networkFee(30_000n, { token: 'unknown', description: 'Network fee of the deposit, paid in a fee token.' }), PROTOCOL_FEE],
          transactions: [],
          fromTokenAmount: 10n ** 15n,
          minAmountIn: 10n ** 15n,
          networkFeeMode: 'token',
          depositSubmitted: false,
          depositSubmitError: userOperationNotReported()
        }))
      })

      test('should send a sponsored deposit without native gas, within a zero network fee cap', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmReads()
        getTokenBalanceMock.mockResolvedValue(5_000_000n)
        quoteTransferMock.mockResolvedValue({ fee: 0n })
        transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: 0n })
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ isSponsored: true }))

        const result = await protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 0 })

        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getBalanceMock).not.toHaveBeenCalled()
        expect(getPaymasterTokenBalanceMock).not.toHaveBeenCalled()
        expect(transferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(result).toEqual(swidgeResult({
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          response: quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
          hashType: 'user-operation',
          fees: [networkFee(0n, { description: 'Network fee of the deposit, paid by a sponsor.' }), PROTOCOL_FEE],
          transactions: [],
          networkFeeMode: 'sponsored',
          depositSubmitted: false,
          depositSubmitError: userOperationNotReported()
        }))
      })

      test('should throw SwidgeError INSUFFICIENT_TOKEN_BALANCE when a TON gasless jetton balance does not cover input and fee', async () => {
        const DUMMY_TON_DEPOSIT_ADDRESS = nextTonDepositAddress()
        stubTonJettonAccount({ tokenBalance: 5_039_999n, fee: 40_000n })
        stubQuote(DUMMY_TON_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountTonGasless())

        const promise = protocol.swidge(TON_JETTON)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: 'Insufficient USDT balance: 5039999 < 5000000 (input) + 40000 (network fee paid in USDT). Nothing was sent.'
        })
        expectFetchCalls(tokensCall(), quoteCall(TON_JETTON_REQUEST))
        expectTonAccountReads()
        expect(getTokenBalanceMock).toHaveBeenCalledWith(TON_USDT)
        expect(quoteTransferMock).toHaveBeenCalledWith({ token: TON_USDT, recipient: DUMMY_TON_DEPOSIT_ADDRESS, amount: 5_000_000n })
        expect(getPaymasterTokenBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw ValueError for a native deposit from a TON gasless account, before any request', async () => {
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountTonGasless())

        const promise = protocol.swidge(TON_NATIVE)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message: 'This ton-gasless account can only send tokens, not the native GRAM; swidge a token instead.' })
        expectFetchCalls(tokensCall())
        expect(getAddressMock).not.toHaveBeenCalled()
        expect(getBalanceMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw ProviderError BALANCE_READ_FAILED when the paymaster token balance cannot be read', async () => {
        const DUMMY_ERROR = new Error('dummy-paymaster-down')
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmNativeAccount({ balance: 10n ** 15n, fee: 30_000n })
        getPaymasterTokenBalanceMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvmErc4337({ paymasterToken: { address: BASE_SUSDC } }))

        const promise = protocol.swidge(NATIVE)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'BALANCE_READ_FAILED',
          message: 'The wallet failed to read the paymaster token balance (dummy-paymaster-down). Nothing was sent.',
          cause: DUMMY_ERROR
        })
        expectFetchCalls(tokensCall(), quoteCall(NATIVE_REQUEST))
        expectEvmAccountReads()
        expect(getBalanceMock).toHaveBeenCalledWith()
        expect(quoteSendTransactionMock).toHaveBeenCalledWith({ to: DUMMY_DEPOSIT_ADDRESS, value: 10n ** 15n })
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledTimes(1)
        expect(getPaymasterTokenBalanceMock).toHaveBeenCalledWith()
        expectNothingSent()
      })
    })

    describe('wallet errors', () => {
      // The wallet calls of a 5 USDC deposit and of a 0.001 ETH deposit from a Base EVM account.
      const TOKEN_DEPOSIT = {
        options: EXACT_IN,
        request: LIVE_REQUEST,
        balanceMock: getTokenBalanceMock,
        balanceArgs: [BASE_USDC],
        balance: DUMMY_TOKEN_BALANCE,
        feeMock: quoteTransferMock,
        feeArgs: (depositAddress) => [{ token: BASE_USDC, recipient: depositAddress, amount: 5_000_000n }],
        sendMock: transferMock,
        stubAccount: stubEvmTokenAccount,
        expectDeposit: expectEvmTokenDeposit
      }
      const NATIVE_DEPOSIT = {
        options: NATIVE,
        request: NATIVE_REQUEST,
        balanceMock: getBalanceMock,
        balanceArgs: [],
        balance: DUMMY_BALANCE,
        feeMock: quoteSendTransactionMock,
        feeArgs: (depositAddress) => [{ to: depositAddress, value: 10n ** 15n }],
        sendMock: sendTransactionMock,
        stubAccount: stubEvmNativeAccount,
        expectDeposit: expectEvmNativeDeposit
      }

      /** Stubs a Base EVM account whose balance read ('balance') or fee estimate ('fee') of the deposit fails. */
      function stubFailingStep (deposit, step, error) {
        stubEvmReads()
        if (step === 'balance') {
          deposit.balanceMock.mockRejectedValue(error)
          return
        }
        deposit.balanceMock.mockResolvedValue(deposit.balance)
        deposit.feeMock.mockRejectedValue(error)
      }

      /** Asserts the requests and the wallet calls up to the failed step, and that nothing was sent. */
      function expectFailedStep (deposit, step, depositAddress) {
        expectEvmAccountReads()
        expect(deposit.balanceMock).toHaveBeenCalledWith(...deposit.balanceArgs)
        if (step === 'balance') {
          expectFetchCalls(tokensCall())
          expect(deposit.feeMock).not.toHaveBeenCalled()
        } else {
          expectFetchCalls(tokensCall(), quoteCall(deposit.request))
          expect(deposit.feeMock).toHaveBeenCalledWith(...deposit.feeArgs(depositAddress))
        }
        expectNothingSent()
      }

      test.each([
        ['a balance read', 'balance', "read the '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' balance"],
        ['a fee estimate', 'fee', 'estimate the network fee of the USDC deposit']
      ])('should throw SwidgeError POLICY_VIOLATION when a wallet policy denies %s', async (_, step, action) => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = new PolicyViolationError('dummy-denied')
        stubFailingStep(TOKEN_DEPOSIT, step, DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'POLICY_VIOLATION',
          message: `A wallet policy denied the request to ${action} (dummy-denied). Nothing was sent.`,
          cause: DUMMY_ERROR
        })
        expectFailedStep(TOKEN_DEPOSIT, step, DUMMY_DEPOSIT_ADDRESS)
      })

      test('should throw SwidgeError POLICY_VIOLATION with the swidge id when a wallet policy denies the deposit', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = new PolicyViolationError('dummy-denied')
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'POLICY_VIOLATION',
          message: `A wallet policy denied the request to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (dummy-denied).${NOT_SENT_SUFFIX}`,
          cause: DUMMY_ERROR,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test.each([
        ['a DisposalError of a balance read', 'balance', () => new DisposalError('dummy-disposed')],
        ['a ProviderError of a fee estimate', 'fee', () => new ProviderError('dummy-provider-down', { reason: 'DUMMY_REASON' })]
      ])('should pass %s through unchanged', async (_, step, createError) => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = createError()
        stubFailingStep(TOKEN_DEPOSIT, step, DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBe(DUMMY_ERROR)
        expectFailedStep(TOKEN_DEPOSIT, step, DUMMY_DEPOSIT_ADDRESS)
      })

      test.each([
        ['DisposalError', () => new DisposalError('dummy-disposed')],
        ['MaximumFeeExceededError', () => new MaximumFeeExceededError('dummy-fee-too-high', {})]
      ])('should pass a %s of the deposit send through unchanged, with the swidge id', async (_, createError) => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = createError()
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBe(DUMMY_ERROR)
        await expect(promise).rejects.toMatchObject({ id: DUMMY_DEPOSIT_ADDRESS, depositAddress: DUMMY_DEPOSIT_ADDRESS })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })
      test.each([
        ['a reason INSUFFICIENT_TOKEN_BALANCE', 'token', () => new TransferError('dummy-insufficient-token', { reason: 'INSUFFICIENT_TOKEN_BALANCE' }), 'INSUFFICIENT_TOKEN_BALANCE'],
        ['a reason INSUFFICIENT_BALANCE', 'token', () => new TransferError('dummy-insufficient', { reason: 'INSUFFICIENT_BALANCE' }), 'INSUFFICIENT_BALANCE'],
        ['an ERC-20 balance revert', 'token', () => new Error('execution reverted: ERC20: transfer amount exceeds balance'), 'INSUFFICIENT_TOKEN_BALANCE'],
        ['a generic balance message on a token', 'token', () => new Error('Insufficient balance for the transfer'), 'INSUFFICIENT_TOKEN_BALANCE'],
        ['a "not enough funds" message on a token', 'token', () => new Error('not enough funds'), 'INSUFFICIENT_TOKEN_BALANCE'],
        ['a nested gas balance message', 'token', () => Object.assign(new Error('dummy-estimate-failed'), { error: { message: 'insufficient gas balance' } }), 'INSUFFICIENT_BALANCE'],
        ['the ethers INSUFFICIENT_FUNDS code', 'native', () => Object.assign(new Error('insufficient funds for intrinsic transaction cost'), { code: 'INSUFFICIENT_FUNDS' }), 'INSUFFICIENT_BALANCE'],
        ['an ethers node message', 'native', () => Object.assign(new Error('could not coalesce error'), { info: { error: { message: 'insufficient funds for gas * price + value' } } }), 'INSUFFICIENT_BALANCE'],
        ['a cause with the INSUFFICIENT_FUNDS code', 'native', () => new Error('dummy-wrapped', { cause: Object.assign(new Error('dummy-inner'), { code: 'INSUFFICIENT_FUNDS' }) }), 'INSUFFICIENT_BALANCE'],
        ['a generic balance message on a native token', 'native', () => new Error('Insufficient balance'), 'INSUFFICIENT_BALANCE']
      ])('should throw SwidgeError for a fee estimate failing with %s', async (_, kind, createError, reason) => {
        const DEPOSIT = kind === 'native' ? NATIVE_DEPOSIT : TOKEN_DEPOSIT
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = createError()
        stubFailingStep(DEPOSIT, 'fee', DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(DEPOSIT.options)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason,
          message: `The wallet cannot estimate the network fee of the ${kind === 'native' ? 'ETH' : 'USDC'} deposit for lack of balance (${DUMMY_ERROR.message}). Nothing was sent.`,
          cause: DUMMY_ERROR
        })
        expectFailedStep(DEPOSIT, 'fee', DUMMY_DEPOSIT_ADDRESS)
      })

      test.each([
        ['an ethers INSUFFICIENT_FUNDS on a native send', 'native', () => Object.assign(new Error('insufficient funds for intrinsic transaction cost'), { code: 'INSUFFICIENT_FUNDS' }), 'INSUFFICIENT_BALANCE'],
        ['an ERC-20 balance revert on a token send', 'token', () => new Error('execution reverted: ERC20: transfer amount exceeds balance'), 'INSUFFICIENT_TOKEN_BALANCE']
      ])('should throw SwidgeError with the swidge id for %s', async (_, kind, createError, reason) => {
        const DEPOSIT = kind === 'native' ? NATIVE_DEPOSIT : TOKEN_DEPOSIT
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = createError()
        DEPOSIT.stubAccount()
        DEPOSIT.sendMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(DEPOSIT.options)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason,
          message: `The wallet cannot send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' for lack of balance (${DUMMY_ERROR.message}).${NOT_SENT_SUFFIX}`,
          cause: DUMMY_ERROR,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS
        })
        expectFetchCalls(tokensCall(), quoteCall(DEPOSIT.request))
        DEPOSIT.expectDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test('should throw SwidgeError ACCOUNT_DISPOSED for a DisposalError that is not a WDK error', async () => {
        const DUMMY_ERROR = new ForeignDisposalError('dummy-disposed')
        stubFailingStep(TOKEN_DEPOSIT, 'balance', DUMMY_ERROR)
        routeFetch(fetchMock)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'ACCOUNT_DISPOSED',
          message: "The account has been disposed: it cannot read the '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' balance. Nothing was sent.",
          cause: DUMMY_ERROR
        })
        expectFailedStep(TOKEN_DEPOSIT, 'balance')
      })

      test('should throw SwidgeError ACCOUNT_DISPOSED with the swidge id for a deposit send failing with a DisposalError that is not a WDK error', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = new ForeignDisposalError('dummy-disposed')
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'ACCOUNT_DISPOSED',
          message: `The account has been disposed: it cannot send the deposit to '${DUMMY_DEPOSIT_ADDRESS}'.${NOT_SENT_SUFFIX}`,
          cause: DUMMY_ERROR,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test.each([
        ['a TransactionError of a native balance read', 'native', 'balance', () => new TransactionError('dummy-read-failed', { reason: 'DUMMY_REASON' }), 'BALANCE_READ_FAILED', 'The wallet failed to read the native balance (dummy-read-failed). Nothing was sent.'],
        ['a TransactionError of a native fee estimate', 'native', 'fee', () => new TransactionError('dummy-estimate-failed', { reason: 'DUMMY_REASON' }), 'NETWORK_FEE_ESTIMATE_FAILED', 'The wallet failed to estimate the network fee of the ETH deposit (dummy-estimate-failed). Nothing was sent.'],
        ['a TransferError of a token fee estimate', 'token', 'fee', () => new TransferError('dummy-estimate-failed', { reason: 'DUMMY_REASON' }), 'NETWORK_FEE_ESTIMATE_FAILED', 'The wallet failed to estimate the network fee of the USDC deposit (dummy-estimate-failed). Nothing was sent.']
      ])('should throw SwidgeError with the operation reason for %s', async (_, kind, step, createError, reason, message) => {
        const DEPOSIT = kind === 'native' ? NATIVE_DEPOSIT : TOKEN_DEPOSIT
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = createError()
        stubFailingStep(DEPOSIT, step, DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(DEPOSIT.options)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({ reason, message, cause: DUMMY_ERROR })
        expectFailedStep(DEPOSIT, step, DUMMY_DEPOSIT_ADDRESS)
      })

      test('should throw SwidgeError DEPOSIT_SEND_FAILED with the swidge id for a TransferError of the deposit send', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = new TransferError('dummy-transfer-failed', { reason: 'DUMMY_REASON' })
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'DEPOSIT_SEND_FAILED',
          message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (dummy-transfer-failed).${NOT_SENT_SUFFIX}`,
          cause: DUMMY_ERROR,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test.each([
        ['a raw error of a token balance read', 'token', 'balance', () => new Error('dummy-socket-hang-up'), 'BALANCE_READ_FAILED', "The wallet failed to read the '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' balance (dummy-socket-hang-up). Nothing was sent."],
        ['an undeclared WDK error of a token balance read', 'token', 'balance', () => new WdkError('dummy-wdk-error'), 'BALANCE_READ_FAILED', "The wallet failed to read the '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' balance (dummy-wdk-error). Nothing was sent."],
        ['a raw error of a fee estimate', 'token', 'fee', () => new Error('missing revert data'), 'NETWORK_FEE_ESTIMATE_FAILED', 'The wallet failed to estimate the network fee of the USDC deposit (missing revert data). Nothing was sent.'],
        ['a thrown string of a native fee estimate', 'native', 'fee', () => 'dummy-boom', 'NETWORK_FEE_ESTIMATE_FAILED', 'The wallet failed to estimate the network fee of the ETH deposit (dummy-boom). Nothing was sent.']
      ])('should throw ProviderError for %s', async (_, kind, step, createError, reason, message) => {
        const DEPOSIT = kind === 'native' ? NATIVE_DEPOSIT : TOKEN_DEPOSIT
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = createError()
        stubFailingStep(DEPOSIT, step, DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(DEPOSIT.options)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({ reason, message, cause: DUMMY_ERROR })
        expectFailedStep(DEPOSIT, step, DUMMY_DEPOSIT_ADDRESS)
      })

      test.each([
        ['a raw error', () => new Error('dummy-timeout'), 'dummy-timeout'],
        ['a thrown string', () => 'dummy-boom', 'dummy-boom']
      ])('should throw ProviderError DEPOSIT_OUTCOME_UNKNOWN with the swidge id for %s of the deposit send', async (_, createError, shown) => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = createError()
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'DEPOSIT_OUTCOME_UNKNOWN',
          message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (${shown}).${SEND_SUFFIX(DUMMY_DEPOSIT_ADDRESS)}`,
          cause: DUMMY_ERROR,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          outcome: 'unknown',
          support: {
            url: 'https://near.com/support',
            summary: `The deposit send of the swidge '${DUMMY_DEPOSIT_ADDRESS}' to '${DUMMY_DEPOSIT_ADDRESS}' failed (${shown}) without telling whether it was broadcast.`,
            ids: { swidgeId: DUMMY_DEPOSIT_ADDRESS, depositAddress: DUMMY_DEPOSIT_ADDRESS, correlationIds: [LIVE_CORRELATION_ID], quoteCorrelationId: LIVE_CORRELATION_ID, ownerId: undefined, txHashes: [], quoteDeadline: DUMMY_QUOTE_DEADLINE, reportedAt: new Date(NOW).toISOString() }
          }
        })
        const error = await promise.catch(e => e)
        expect(error.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://near.com/support',
          '',
          `The deposit send of the swidge '${DUMMY_DEPOSIT_ADDRESS}' to '${DUMMY_DEPOSIT_ADDRESS}' failed (${shown}) without telling whether it was broadcast.`,
          '',
          `Swidge id: ${DUMMY_DEPOSIT_ADDRESS}`,
          `Deposit address: ${DUMMY_DEPOSIT_ADDRESS}`,
          `Quote correlation id: ${LIVE_CORRELATION_ID}`,
          `Correlation ids: ${LIVE_CORRELATION_ID}`,
          `Quote issued at: ${new Date(NOW).toISOString()}`,
          `Quote deadline: ${DUMMY_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test('should give a wallet ProviderError of the deposit send the unknown outcome and the support path, passed through', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = new ProviderError('dummy-rpc-timeout', { reason: 'REQUEST_TIMEOUT' })
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const error = await protocol.swidge(EXACT_IN).catch(e => e)

        expect(error).toBe(DUMMY_ERROR)
        expect(error).toMatchObject({
          reason: 'REQUEST_TIMEOUT',
          message: 'dummy-rpc-timeout',
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          outcome: 'unknown',
          support: {
            url: 'https://near.com/support',
            summary: `The deposit send of the swidge '${DUMMY_DEPOSIT_ADDRESS}' to '${DUMMY_DEPOSIT_ADDRESS}' failed (dummy-rpc-timeout) without telling whether it was broadcast.`,
            ids: { swidgeId: DUMMY_DEPOSIT_ADDRESS, depositAddress: DUMMY_DEPOSIT_ADDRESS, correlationIds: [LIVE_CORRELATION_ID], quoteCorrelationId: LIVE_CORRELATION_ID, ownerId: undefined, txHashes: [], quoteDeadline: DUMMY_QUOTE_DEADLINE, reportedAt: new Date(NOW).toISOString() }
          }
        })
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test("should name the configured 'supportUrl' in a DEPOSIT_OUTCOME_UNKNOWN message, support and ticket", async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(new Error('dummy-timeout'))
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm(), { supportUrl: 'https://dummy-help.example/support' })

        const error = await protocol.swidge(EXACT_IN).catch(e => e)

        expect(error).toBeInstanceOf(ProviderError)
        expect(error).toMatchObject({
          reason: 'DEPOSIT_OUTCOME_UNKNOWN',
          message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (dummy-timeout).${SEND_SUFFIX(DUMMY_DEPOSIT_ADDRESS).replace('https://near.com/support', 'https://dummy-help.example/support')}`,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS,
          outcome: 'unknown',
          support: {
            url: 'https://dummy-help.example/support',
            summary: `The deposit send of the swidge '${DUMMY_DEPOSIT_ADDRESS}' to '${DUMMY_DEPOSIT_ADDRESS}' failed (dummy-timeout) without telling whether it was broadcast.`,
            ids: { swidgeId: DUMMY_DEPOSIT_ADDRESS, depositAddress: DUMMY_DEPOSIT_ADDRESS, correlationIds: [LIVE_CORRELATION_ID], quoteCorrelationId: LIVE_CORRELATION_ID, ownerId: undefined, txHashes: [], quoteDeadline: DUMMY_QUOTE_DEADLINE, reportedAt: new Date(NOW).toISOString() }
          }
        })
        expect(error.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://dummy-help.example/support',
          '',
          `The deposit send of the swidge '${DUMMY_DEPOSIT_ADDRESS}' to '${DUMMY_DEPOSIT_ADDRESS}' failed (dummy-timeout) without telling whether it was broadcast.`,
          '',
          `Swidge id: ${DUMMY_DEPOSIT_ADDRESS}`,
          `Deposit address: ${DUMMY_DEPOSIT_ADDRESS}`,
          `Quote correlation id: ${LIVE_CORRELATION_ID}`,
          `Correlation ids: ${LIVE_CORRELATION_ID}`,
          `Quote issued at: ${new Date(NOW).toISOString()}`,
          `Quote deadline: ${DUMMY_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test('should give no support path to a deposit the wallet reports as not made', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(new TransferError('dummy-transfer-failed', { reason: 'DUMMY_REASON' }))
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const error = await protocol.swidge(EXACT_IN).catch(e => e)

        expect(error).toBeInstanceOf(SwidgeError)
        expect(error).toMatchObject({
          reason: 'DEPOSIT_SEND_FAILED',
          message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (dummy-transfer-failed).${NOT_SENT_SUFFIX}`,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS
        })
        expect(error.outcome).toBeUndefined()
        expect(error.support).toBeUndefined()
        expect(error.supportText).toBeUndefined()
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })

      test('should throw ProviderError DEPOSIT_OUTCOME_UNKNOWN with the swidge id for a frozen declared error of the deposit send', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
        const DUMMY_ERROR = Object.freeze(new ProviderError('dummy-frozen', { reason: 'DUMMY_REASON' }))
        stubEvmTokenAccount()
        transferMock.mockRejectedValue(DUMMY_ERROR)
        stubQuote(DUMMY_DEPOSIT_ADDRESS)
        const protocol = createProtocol(new WalletAccountEvm())

        const promise = protocol.swidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'DEPOSIT_OUTCOME_UNKNOWN',
          message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (dummy-frozen).${SEND_SUFFIX(DUMMY_DEPOSIT_ADDRESS)}`,
          cause: DUMMY_ERROR,
          id: DUMMY_DEPOSIT_ADDRESS,
          depositAddress: DUMMY_DEPOSIT_ADDRESS
        })
        expect(DUMMY_ERROR).not.toHaveProperty('id')
        expectFetchCalls(tokensCall(), quoteCall(LIVE_REQUEST))
        expectEvmTokenDeposit(DUMMY_DEPOSIT_ADDRESS)
      })
    })
  })
})
