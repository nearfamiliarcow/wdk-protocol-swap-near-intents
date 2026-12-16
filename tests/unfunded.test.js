import { afterEach, describe, expect, jest, test } from '@jest/globals'

import { ProviderError, SwidgeError } from '@tetherto/wdk-wallet/protocols'
import { DisposalError, TransferError, TransferErrorReason, WdkError } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol from '../index.js'
import { balanceErrorReason, isWdkError } from '../src/errors.js'
import { clearUsedDeposits } from '../src/deposit-registry.js'

import {
  ARB_USDC,
  ARB_USDC_ASSET,
  AUTH_PROXY,
  BASE_ETH_ASSET,
  BASE_USDC,
  BASE_USDC_ASSET,
  EVM_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  createAccount,
  createFakeApi
} from './helpers.js'

/** The deposit address the fake API returns for live quotes. */
const DUMMY_DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
/** The deposit hash and fee the mock account returns. */
const DUMMY_HASH = '0xdeposit-hash'
const DUMMY_FEE = 2_000_000_000_000n
/** The correlation ids of the recorded dry and live quote fixtures. */
const DUMMY_DRY_CORRELATION_ID = 'f428c837-f6de-4712-ae8a-cec721c0f3a2'
const DUMMY_LIVE_CORRELATION_ID = 'f3e6595b-af7d-47a5-978c-1d64a2064fa2'

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
const EXACT_OUT = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n }
const NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 10n ** 15n }

/** Quote deadlines and expiries are derived from the clock: tests that assert them pin it. */
const FIXED_NOW = new Date('2026-01-01T00:00:00.000Z')
const DRY_EXPIRY = 1767227400
const LIVE_EXPIRY = 1767229200

function pinTime () {
  jest.useFakeTimers({ now: FIXED_NOW, advanceTimers: true })
}

afterEach(() => {
  jest.useRealTimers()
})

const PROTOCOL_FEE = {
  type: 'protocol',
  amount: 5300n,
  token: ARB_USDC_ASSET,
  chain: 'arb',
  included: true,
  description: '1Click withdrawal fee.'
}

const ESTIMATED_NETWORK_FEE = {
  type: 'network',
  amount: DUMMY_FEE,
  token: BASE_ETH_ASSET,
  chain: 'base',
  included: false,
  description: 'Estimated network fee of the deposit.'
}

/** The quote quoteSwidge returns for the dry fixture (exact-in 5 USDC by default). */
function dryQuote (overrides = {}) {
  return {
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_994_183n,
    toTokenAmountMin: 4_944_241n,
    fees: [ESTIMATED_NETWORK_FEE, PROTOCOL_FEE],
    estimatedDuration: 34,
    expiry: DRY_EXPIRY,
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: true,
    confidentiality: 'basic',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    networkFeeEstimate: { available: true },
    correlationId: DUMMY_DRY_CORRELATION_ID,
    ...overrides
  }
}

/** The 1Click quote request body for the swaps above (dry exact-in 5 USDC by default). */
function quoteRequest (overrides = {}) {
  return {
    dry: true,
    swapType: 'EXACT_INPUT',
    slippageTolerance: 100,
    originAsset: BASE_USDC_ASSET,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: ARB_USDC_ASSET,
    amount: '5000000',
    refundTo: EVM_ADDRESS,
    refundType: 'ORIGIN_CHAIN',
    recipient: EVM_ADDRESS,
    recipientType: 'DESTINATION_CHAIN',
    deadline: '2026-01-01T00:30:00.000Z',
    referral: 'tether-wdk',
    confidentiality: 'basic',
    ...overrides
  }
}

/** The result swidge returns for a 5 USDC deposit on the live fixture. */
function swidgeResult ({ swapType, amount, signature }) {
  return {
    id: DUMMY_DEPOSIT_ADDRESS,
    hash: DUMMY_HASH,
    hashType: 'transaction',
    fees: [
      { type: 'network', amount: DUMMY_FEE, token: BASE_ETH_ASSET, chain: 'base', included: false, description: 'Network fee of the deposit.' },
      PROTOCOL_FEE
    ],
    transactions: [{ hash: DUMMY_HASH, chain: 'base', type: 'source' }],
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_994_183n,
    toTokenAmountMin: 4_944_241n,
    depositAddress: DUMMY_DEPOSIT_ADDRESS,
    depositMemo: undefined,
    swapType,
    minAmountIn: 5_000_000n,
    confidential: true,
    confidentiality: 'basic',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    depositSubmitted: true,
    depositSubmitError: undefined,
    correlationId: DUMMY_LIVE_CORRELATION_ID,
    quoteSignature: signature,
    quoteResponse: {
      quote: {
        amountIn: '5000000',
        amountInFormatted: '5.0',
        amountInUsd: '4.999500000000',
        minAmountIn: '5000000',
        amountOut: '4994183',
        amountOutFormatted: '4.994183',
        amountOutUsd: '4.993683581700',
        minAmountOut: '4944241',
        timeEstimate: 34,
        refundFee: '2400',
        withdrawFee: '5300',
        deadline: '2026-01-01T01:00:00.000Z',
        timeWhenInactive: '2026-01-01T01:00:00.000Z',
        depositAddress: DUMMY_DEPOSIT_ADDRESS
      },
      quoteRequest: {
        ...quoteRequest({ dry: false, swapType, amount }),
        depositMode: 'SIMPLE',
        quoteWaitingTimeMs: 0,
        insured: false,
        appFees: []
      },
      signature,
      timestamp: '2026-01-01T00:00:00.000Z',
      correlationId: DUMMY_LIVE_CORRELATION_ID
    },
    expiry: LIVE_EXPIRY,
    estimatedDuration: 34,
    requoted: false,
    initialFromTokenAmount: undefined
  }
}

class PolicyViolationError extends Error {
  constructor (message) {
    super(message)
    this.name = 'PolicyViolationError'
  }
}

/** The ethers v6 error of an eth_estimateGas that reverts without data (an unfunded ERC-20 transfer). */
function missingRevertData () {
  return Object.assign(new Error('missing revert data (action="estimateGas", data=null, reason=null, transaction={ "data": "0xa9059cbb", "to": "0xdAC17F958D2ee523a2206206994597C13D831ec7" }, invocation=null, revert=null, code=CALL_EXCEPTION, version=6.15.0)'), {
    code: 'CALL_EXCEPTION',
    action: 'estimateGas',
    data: null,
    reason: null,
    revert: null,
    invocation: null,
    shortMessage: 'missing revert data'
  })
}

const MISSING_REVERT_DATA_MESSAGE = 'missing revert data (action="estimateGas", data=null, reason=null, transaction={ "data": "0xa9059cbb", "to": "0xdAC17F958D2ee523a2206206994597C13D831ec7" }, invocation=null, revert=null, code=CALL_EXCEPTION, version=6.15.0)'

/** The ethers v6 error of a native send the balance cannot pay. */
function insufficientFunds () {
  return Object.assign(new Error('insufficient funds for intrinsic transaction cost (transaction="0x", info={ "error": { "code": -32000, "message": "insufficient funds for gas * price + value" } }, code=INSUFFICIENT_FUNDS, version=6.15.0)'), {
    code: 'INSUFFICIENT_FUNDS',
    shortMessage: 'insufficient funds for intrinsic transaction cost'
  })
}

const INSUFFICIENT_FUNDS_MESSAGE = 'insufficient funds for intrinsic transaction cost (transaction="0x", info={ "error": { "code": -32000, "message": "insufficient funds for gas * price + value" } }, code=INSUFFICIENT_FUNDS, version=6.15.0)'

/** wdk-wallet-tron's quoteTransfer error for an unfunded TRC-20 transfer. */
function tronInsufficientToken () {
  return new TransferError('Insufficient token balance for the transfer.', { reason: TransferErrorReason.INSUFFICIENT_TOKEN_BALANCE, cause: new Error('REVERT opcode executed') })
}

function setup ({ account = createAccount(), api = {}, config = {} } = {}) {
  const fetch = createFakeApi(api)
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch, baseUrl: AUTH_PROXY, retryDelayMs: 1, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, ...config })
  return { protocol, fetch, account }
}

const liveQuotes = (fetch) => fetch.callsTo('quote').filter(call => call.body.dry === false)

function nothingSent (account, fetch) {
  expect(account.transfer).not.toHaveBeenCalled()
  expect(account.sendTransaction).not.toHaveBeenCalled()
  expect(fetch.callsTo('submit')).toHaveLength(0)
}

describe('NearIntentsSwidgeProtocol: quotes before funding', () => {
  describe('quoteSwidge', () => {
    test.each([
      ['exact-in', EXACT_IN, dryQuote(), quoteRequest()],
      ['exact-out', EXACT_OUT, dryQuote({ swapType: 'EXACT_OUTPUT' }), quoteRequest({ swapType: 'EXACT_OUTPUT', amount: '4000000' })],
      ['native', NATIVE, dryQuote({ fromTokenAmount: 10n ** 15n, minAmountIn: 10n ** 15n }), quoteRequest({ originAsset: BASE_ETH_ASSET, amount: '1000000000000000' })]
    ])('%s: returns the dry quote with the network fee, without reading a balance', async (_, options, expected, request) => {
      pinTime()
      const { protocol, fetch, account } = setup()

      const quote = await protocol.quoteSwidge(options)

      expect(quote).toEqual(expected)
      expect(fetch.callsTo('quote').map(call => call.body)).toEqual([request])
      expect(account.getBalance).not.toHaveBeenCalled()
      expect(account.getTokenBalance).not.toHaveBeenCalled()
      nothingSent(account, fetch)
    })

    test.each([
      ['an ethers revert without data (unfunded ERC-20, Ethereum)', missingRevertData, EXACT_IN, {}, 'quoteTransfer', 'ESTIMATE_FAILED'],
      ['a TransferError "Insufficient token balance" (Tron)', tronInsufficientToken, EXACT_IN, {}, 'quoteTransfer', 'INSUFFICIENT_BALANCE'],
      ['an ethers INSUFFICIENT_FUNDS (native)', insufficientFunds, NATIVE, { fromTokenAmount: 10n ** 15n, minAmountIn: 10n ** 15n }, 'quoteSendTransaction', 'INSUFFICIENT_BALANCE'],
      ['a generic Error', () => new Error('rpc down'), EXACT_IN, {}, 'quoteTransfer', 'ESTIMATE_FAILED'],
      ['a non-Error value', () => 'boom', EXACT_IN, {}, 'quoteTransfer', 'ESTIMATE_FAILED']
    ])('%s: the quote is returned without the network fee', async (_, makeError, options, overrides, method, reason) => {
      pinTime()
      const account = createAccount({ balance: 0n, tokenBalance: 0n })
      const error = makeError()
      account[method].mockRejectedValue(error)
      const { protocol, fetch } = setup({ account })

      const quote = await protocol.quoteSwidge(options)

      expect(quote).toEqual(dryQuote({ ...overrides, fees: [PROTOCOL_FEE], networkFeeEstimate: { available: false, reason, cause: error } }))
      expect(liveQuotes(fetch)).toHaveLength(0)
    })

    test('no account: networkFeeEstimate UNSUPPORTED', async () => {
      pinTime()
      const protocol = new NearIntentsSwidgeProtocol(undefined, { fetch: createFakeApi(), quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })

      const quote = await protocol.quoteSwidge({ ...EXACT_IN, fromChain: 'base', recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS })

      expect(quote).toEqual(dryQuote({
        fees: [PROTOCOL_FEE],
        confidential: false,
        confidentiality: 'public',
        networkFeeEstimate: { available: false, reason: 'UNSUPPORTED' }
      }))
    })

    test('an account without a fee estimator: networkFeeEstimate UNSUPPORTED', async () => {
      pinTime()
      const account = createAccount()
      delete account.quoteTransfer

      const quote = await setup({ account }).protocol.quoteSwidge(EXACT_IN)

      expect(quote).toEqual(dryQuote({ fees: [PROTOCOL_FEE], networkFeeEstimate: { available: false, reason: 'UNSUPPORTED' } }))
    })

    test.each([
      ['PolicyViolationError', () => new PolicyViolationError('denied'), 'POLICY_VIOLATION', 'A wallet policy denied the request to estimate the network fee of the USDC deposit (denied). Nothing was sent.'],
      ['DisposalError', () => new DisposalError('The account has been disposed.'), 'ACCOUNT_DISPOSED', 'The account has been disposed: it cannot estimate the network fee of the USDC deposit. Nothing was sent.']
    ])('a %s from the estimate is a SwidgeError (outside the quoteSwidge contract)', async (_, makeError, reason, message) => {
      const error = makeError()
      const account = createAccount()
      account.quoteTransfer.mockRejectedValue(error)

      const promise = setup({ account }).protocol.quoteSwidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({ reason, message, cause: error })
    })
  })

  describe('swidge: disposed accounts', () => {
    test("an account with 'disposed' true is refused with DisposalError before any request", async () => {
      const account = createAccount()
      account.disposed = true
      const { protocol, fetch } = setup({ account })

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({ message: 'The account has been disposed. Nothing was sent.' })
      expect(fetch.calls).toHaveLength(0)
      expect(account.getTokenBalance).not.toHaveBeenCalled()
    })
  })

  describe('swidge: balance pre-check before the live quote', () => {
    test('a token balance below the input: INSUFFICIENT_TOKEN_BALANCE, no live quote', async () => {
      const { protocol, fetch, account } = setup({ account: createAccount({ tokenBalance: 0n, balance: 0n }) })

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_TOKEN_BALANCE',
        message: 'Insufficient USDC balance: 0 < 5000000 (input). Nothing was sent and no deposit address was requested.'
      })
      expect(account.getTokenBalance).toHaveBeenCalledWith(BASE_USDC)
      expect(fetch.callsTo('quote')).toHaveLength(0)
      expect(account.quoteTransfer).not.toHaveBeenCalled()
      nothingSent(account, fetch)
    })

    test('a native balance below the input: INSUFFICIENT_BALANCE, no live quote', async () => {
      const { protocol, fetch, account } = setup({ account: createAccount({ balance: NATIVE.fromTokenAmount - 1n }) })

      const promise = protocol.swidge(NATIVE)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_BALANCE',
        message: 'Insufficient ETH balance: 999999999999999 < 1000000000000000 (input). Nothing was sent and no deposit address was requested.'
      })
      expect(account.getBalance).toHaveBeenCalledWith()
      expect(fetch.callsTo('quote')).toHaveLength(0)
      nothingSent(account, fetch)
    })

    test('exact-out: a zero balance is refused before the quote', async () => {
      const { protocol, fetch } = setup({ account: createAccount({ tokenBalance: 0n }) })

      const promise = protocol.swidge(EXACT_OUT)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_TOKEN_BALANCE',
        message: 'Insufficient USDC balance: 0; an exact-out swap needs a USDC balance. Nothing was sent and no deposit address was requested.'
      })
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })

    test('exact-out: a positive balance goes on to the live quote', async () => {
      pinTime()
      const { protocol, fetch } = setup()

      const result = await protocol.swidge(EXACT_OUT)

      expect(result).toEqual(swidgeResult({
        swapType: 'EXACT_OUTPUT',
        amount: '4000000',
        signature: 'ed25519:2YfunvqmU4f66TyGQFVbiJaNkkXvZjpd2s1714PFY429bYDATiyk3AmdFRRFzAhW6E78tFeVTVXNzeATikhZ5jFT'
      }))
      expect(liveQuotes(fetch)).toHaveLength(1)
    })

    test('skipped when the account cannot read the balance', async () => {
      pinTime()
      const account = createAccount({ tokenBalance: 0n })
      delete account.getTokenBalance
      const { protocol, fetch } = setup({ account })

      const result = await protocol.swidge(EXACT_IN)

      expect(result).toEqual(swidgeResult({
        swapType: 'EXACT_INPUT',
        amount: '5000000',
        signature: 'ed25519:4vksf4k7TLm3g31fimtUG9LdraHDTgm8Nf6midpU4UkdSTcpggFJJCgRS64TjwmEsmcSPXe72NoHCxS8qsC5yfFd'
      }))
      expect(liveQuotes(fetch)).toHaveLength(1)
      expect(account.transfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
    })

    test('a raw balance read error is typed (ProviderError BALANCE_READ_FAILED, cause kept); no quote', async () => {
      const account = createAccount()
      const raw = new Error('socket hang up')
      account.getTokenBalance.mockRejectedValue(raw)
      const { protocol, fetch } = setup({ account })

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'BALANCE_READ_FAILED',
        message: "The wallet failed to read the '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' balance (socket hang up). Nothing was sent.",
        cause: raw
      })
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })

    test('a DisposalError from the balance read passes through unchanged (declared by swidge)', async () => {
      const thrown = new DisposalError('The account has been disposed.')
      const account = createAccount()
      account.getTokenBalance.mockRejectedValue(thrown)
      await expect(setup({ account }).protocol.swidge(EXACT_IN)).rejects.toBe(thrown)
    })

    test('an undeclared WdkError from the balance read is a ProviderError BALANCE_READ_FAILED', async () => {
      const thrown = new WdkError('typed')
      const account = createAccount()
      account.getTokenBalance.mockRejectedValue(thrown)

      const promise = setup({ account }).protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'BALANCE_READ_FAILED',
        message: "The wallet failed to read the '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913' balance (typed). Nothing was sent.",
        cause: thrown
      })
    })
  })

  describe('swidge: fee estimate failures after the live quote are typed', () => {
    test('an ethers revert without data: ProviderError NETWORK_FEE_ESTIMATE_FAILED, nothing sent', async () => {
      const account = createAccount()
      const raw = missingRevertData()
      account.quoteTransfer.mockRejectedValue(raw)
      const { protocol, fetch } = setup({ account })

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'NETWORK_FEE_ESTIMATE_FAILED',
        message: `The wallet failed to estimate the network fee of the USDC deposit (${MISSING_REVERT_DATA_MESSAGE}). Nothing was sent.`,
        cause: raw
      })
      nothingSent(account, fetch)
    })

    test('an ethers INSUFFICIENT_FUNDS on a native deposit: SwidgeError INSUFFICIENT_BALANCE', async () => {
      const account = createAccount()
      const raw = insufficientFunds()
      account.quoteSendTransaction.mockRejectedValue(raw)
      const { protocol, fetch } = setup({ account })

      const promise = protocol.swidge(NATIVE)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_BALANCE',
        message: `The wallet cannot estimate the network fee of the ETH deposit for lack of balance (${INSUFFICIENT_FUNDS_MESSAGE}). Nothing was sent.`,
        cause: raw
      })
      nothingSent(account, fetch)
    })

    test('a TransferError (undeclared by swidge) is a SwidgeError with its balance reason', async () => {
      const account = createAccount()
      const typed = tronInsufficientToken()
      account.quoteTransfer.mockRejectedValue(typed)
      const { protocol, fetch } = setup({ account })

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_TOKEN_BALANCE',
        message: `The wallet cannot estimate the network fee of the USDC deposit for lack of balance (${typed.message}). Nothing was sent.`,
        cause: typed
      })
      nothingSent(account, fetch)
    })
  })

  describe('swidge: send failures are typed', () => {
    test('a generic Error: ProviderError DEPOSIT_SEND_FAILED with id, address and cause', async () => {
      const account = createAccount()
      const raw = new Error('timeout after broadcast')
      account.transfer.mockRejectedValue(raw)
      const { protocol } = setup({ account })

      const promise = protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'DEPOSIT_SEND_FAILED',
        message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (timeout after broadcast). It may have been broadcast: check getSwidgeStatus('${DUMMY_DEPOSIT_ADDRESS}') before retrying. The quote is marked used.`,
        cause: raw,
        depositAddress: DUMMY_DEPOSIT_ADDRESS,
        id: DUMMY_DEPOSIT_ADDRESS
      })
    })

    test('an ethers balance error on a native send: SwidgeError INSUFFICIENT_BALANCE', async () => {
      const account = createAccount()
      const raw = insufficientFunds()
      account.sendTransaction.mockRejectedValue(raw)
      const { protocol } = setup({ account })

      const promise = protocol.swidge(NATIVE)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_BALANCE',
        message: `The wallet cannot send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' for lack of balance (${INSUFFICIENT_FUNDS_MESSAGE}). It may have been broadcast: check getSwidgeStatus('${DUMMY_DEPOSIT_ADDRESS}') before retrying. The quote is marked used.`,
        cause: raw,
        depositAddress: DUMMY_DEPOSIT_ADDRESS
      })
    })

    test('an ERC-20 balance revert on a token send: SwidgeError INSUFFICIENT_TOKEN_BALANCE', async () => {
      clearUsedDeposits()
      const account = createAccount()
      const raw = new Error('execution reverted: ERC20: transfer amount exceeds balance')
      account.transfer.mockRejectedValue(raw)

      const promise = setup({ account }).protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_TOKEN_BALANCE',
        message: `The wallet cannot send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' for lack of balance (execution reverted: ERC20: transfer amount exceeds balance). It may have been broadcast: check getSwidgeStatus('${DUMMY_DEPOSIT_ADDRESS}') before retrying. The quote is marked used.`,
        cause: raw,
        depositAddress: DUMMY_DEPOSIT_ADDRESS
      })
    })

    test('a DisposalError on send passes through unchanged (declared by swidge), with id and address', async () => {
      const thrown = new DisposalError('The account has been disposed.')
      const account = createAccount()
      account.transfer.mockRejectedValue(thrown)

      const promise = setup({ account }).protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBe(thrown)
      await expect(promise).rejects.toMatchObject({ id: DUMMY_DEPOSIT_ADDRESS, depositAddress: DUMMY_DEPOSIT_ADDRESS })
    })

    test.each([
      ['a TransferError', tronInsufficientToken, 'INSUFFICIENT_TOKEN_BALANCE', (error) => `The wallet cannot send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' for lack of balance (${error.message}).`],
      ['a PolicyViolationError', () => new PolicyViolationError('denied'), 'POLICY_VIOLATION', () => `A wallet policy denied the request to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (denied).`]
    ])('%s on send is a SwidgeError with id and address', async (_, makeError, reason, start) => {
      const thrown = makeError()
      const account = createAccount()
      account.transfer.mockRejectedValue(thrown)

      const promise = setup({ account }).protocol.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason,
        message: `${start(thrown)} It may have been broadcast: check getSwidgeStatus('${DUMMY_DEPOSIT_ADDRESS}') before retrying. The quote is marked used.`,
        cause: thrown,
        id: DUMMY_DEPOSIT_ADDRESS,
        depositAddress: DUMMY_DEPOSIT_ADDRESS
      })
    })
  })

  describe('getMaxSwidgeAmount: estimate failures are typed', () => {
    test('ethers revert without data on both estimates: ProviderError NETWORK_FEE_ESTIMATE_FAILED', async () => {
      const account = createAccount()
      const raw = missingRevertData()
      account.quoteSendTransaction.mockRejectedValue(raw)

      const promise = setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'NETWORK_FEE_ESTIMATE_FAILED',
        message: `The wallet failed to estimate the gas reserve of a ETH send (${MISSING_REVERT_DATA_MESSAGE}). Nothing was sent.`,
        cause: raw
      })
      expect(account.quoteSendTransaction).toHaveBeenCalledTimes(2)
      expect(account.quoteSendTransaction).toHaveBeenNthCalledWith(1, { to: EVM_ADDRESS, value: 10n ** 21n })
      expect(account.quoteSendTransaction).toHaveBeenNthCalledWith(2, { to: EVM_ADDRESS, value: 5n * 10n ** 20n })
    })

    test('insufficient funds on both estimates: SwidgeError INSUFFICIENT_BALANCE', async () => {
      const account = createAccount()
      const raw = insufficientFunds()
      account.quoteSendTransaction.mockRejectedValue(raw)

      const promise = setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_BALANCE',
        message: `The wallet cannot estimate the gas reserve of a ETH send for lack of balance (${INSUFFICIENT_FUNDS_MESSAGE}). Nothing was sent.`,
        cause: raw
      })
    })

    test('an undeclared WDK error from the estimate is a SwidgeError', async () => {
      const account = createAccount()
      const typed = new TransferError('nope', { reason: 'INSUFFICIENT_BALANCE' })
      account.quoteSendTransaction.mockRejectedValue(typed)

      const promise = setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_BALANCE',
        message: 'The wallet cannot estimate the gas reserve of a ETH send for lack of balance (nope). Nothing was sent.',
        cause: typed
      })
    })

    test('a raw balance read error: ProviderError BALANCE_READ_FAILED', async () => {
      const account = createAccount()
      const raw = new Error('rpc down')
      account.getBalance.mockRejectedValue(raw)

      const promise = setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'BALANCE_READ_FAILED',
        message: 'The wallet failed to read the native balance (rpc down). Nothing was sent.',
        cause: raw
      })
    })

    test('a max send whose estimate fails is typed too, before any live quote', async () => {
      const account = createAccount()
      account.quoteSendTransaction.mockRejectedValue(missingRevertData())
      const { protocol, fetch } = setup({ account })

      const promise = protocol.swidge({ ...NATIVE, fromTokenAmount: undefined, useMaxAmount: true })

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'NETWORK_FEE_ESTIMATE_FAILED',
        message: `The wallet failed to estimate the gas reserve of a ETH send (${MISSING_REVERT_DATA_MESSAGE}). Nothing was sent.`
      })
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })
  })

  describe('error helpers', () => {
    test('isWdkError matches by class name along the prototype chain (second package copies)', () => {
      class OtherCopyWdkError extends Error {}
      Object.defineProperty(OtherCopyWdkError, 'name', { value: 'WdkError' })
      class OtherCopyTransferError extends OtherCopyWdkError {}

      expect(isWdkError(new TransferError('x', { reason: 'X' }))).toBe(true)
      expect(isWdkError(new OtherCopyTransferError('x'))).toBe(true)
      expect(isWdkError(new Error('x'))).toBe(false)
      expect(isWdkError(Object.create(null))).toBe(false)
      expect(isWdkError(undefined)).toBe(false)
      expect(isWdkError('x')).toBe(false)
    })

    test.each([
      [missingRevertData(), false, undefined],
      [missingRevertData(), true, undefined],
      [insufficientFunds(), false, 'INSUFFICIENT_BALANCE'],
      [tronInsufficientToken(), false, 'INSUFFICIENT_TOKEN_BALANCE'],
      [new TransferError('x', { reason: 'INSUFFICIENT_BALANCE' }), false, 'INSUFFICIENT_BALANCE'],
      [new Error('wrapped', { cause: insufficientFunds() }), false, 'INSUFFICIENT_BALANCE'],
      [Object.assign(new Error('could not coalesce error'), { info: { error: { message: 'insufficient funds for gas * price + value' } } }), true, 'INSUFFICIENT_BALANCE'],
      [new Error('Insufficient balance'), true, 'INSUFFICIENT_BALANCE'],
      [new Error('Insufficient balance'), false, 'INSUFFICIENT_TOKEN_BALANCE'],
      [new Error('execution reverted: ERC20: transfer amount exceeds balance'), false, 'INSUFFICIENT_TOKEN_BALANCE'],
      [new Error('rpc down'), false, undefined],
      ['insufficient funds', false, undefined],
      [null, false, undefined]
    ])('balanceErrorReason(%p, native %p) = %p', (error, native, reason) => {
      expect(balanceErrorReason(error, native)).toBe(reason)
    })
  })
})
