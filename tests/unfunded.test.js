import { describe, expect, test } from '@jest/globals'

import { ProviderError, SwidgeError } from '@tetherto/wdk-wallet/protocols'
import { DisposalError, TransferError, TransferErrorReason, WdkError } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol from '../index.js'
import { balanceErrorReason, isWdkError } from '../src/errors.js'
import { clearUsedDeposits } from '../src/deposit-registry.js'

import {
  ARB_USDC,
  AUTH_PROXY,
  BASE_USDC,
  EVM_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  createAccount,
  createFakeApi
} from './helpers.js'

const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
const EXACT_OUT = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n }
const NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 10n ** 15n }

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

/** The ethers v6 error of a native send the balance cannot pay. */
function insufficientFunds () {
  return Object.assign(new Error('insufficient funds for intrinsic transaction cost (transaction="0x", info={ "error": { "code": -32000, "message": "insufficient funds for gas * price + value" } }, code=INSUFFICIENT_FUNDS, version=6.15.0)'), {
    code: 'INSUFFICIENT_FUNDS',
    shortMessage: 'insufficient funds for intrinsic transaction cost'
  })
}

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

describe('quotes before funding (phase 11)', () => {
  describe('quoteSwidge', () => {
    test('is always dry: no live quote, no deposit address, no balance read', async () => {
      const { protocol, fetch, account } = setup()
      const quote = await protocol.quoteSwidge(EXACT_IN)
      await protocol.quoteSwidge(EXACT_OUT)
      await protocol.quoteSwidge(NATIVE)

      expect(fetch.callsTo('quote')).toHaveLength(3)
      for (const call of fetch.callsTo('quote')) expect(call.body.dry).toBe(true)
      expect(quote).not.toHaveProperty('depositAddress')
      expect(account.getBalance).not.toHaveBeenCalled()
      expect(account.getTokenBalance).not.toHaveBeenCalled()
      nothingSent(account, fetch)
    })

    test('a working estimate: network fee listed, networkFeeEstimate.available true', async () => {
      const { protocol } = setup()
      const quote = await protocol.quoteSwidge(EXACT_IN)
      expect(quote.networkFeeEstimate).toEqual({ available: true })
      expect(quote.fees.find(fee => fee.type === 'network')).toBeDefined()
    })

    test.each([
      ['an ethers revert without data (unfunded ERC-20, Ethereum)', missingRevertData, EXACT_IN, 'quoteTransfer', 'ESTIMATE_FAILED'],
      ['a TransferError "Insufficient token balance" (Tron)', tronInsufficientToken, EXACT_IN, 'quoteTransfer', 'INSUFFICIENT_BALANCE'],
      ['an ethers INSUFFICIENT_FUNDS (native)', insufficientFunds, NATIVE, 'quoteSendTransaction', 'INSUFFICIENT_BALANCE'],
      ['a generic Error', () => new Error('rpc down'), EXACT_IN, 'quoteTransfer', 'ESTIMATE_FAILED'],
      ['a non-Error value', () => 'boom', EXACT_IN, 'quoteTransfer', 'ESTIMATE_FAILED']
    ])('%s: the quote is returned without the network fee', async (_, makeError, options, method, reason) => {
      const account = createAccount({ balance: 0n, tokenBalance: 0n })
      const error = makeError()
      account[method].mockRejectedValue(error)
      const { protocol, fetch } = setup({ account })

      const quote = await protocol.quoteSwidge(options)

      expect(quote.toTokenAmount).toBeGreaterThan(0n)
      expect(quote.fees.some(fee => fee.type === 'network')).toBe(false)
      expect(quote.networkFeeEstimate).toEqual({ available: false, reason, cause: error })
      expect(liveQuotes(fetch)).toHaveLength(0)
    })

    test('no account or no estimator: networkFeeEstimate UNSUPPORTED', async () => {
      const none = new NearIntentsSwidgeProtocol(undefined, { fetch: createFakeApi(), quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })
      const quote = await none.quoteSwidge({ ...EXACT_IN, fromChain: 'base', recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS })
      expect(quote.networkFeeEstimate).toEqual({ available: false, reason: 'UNSUPPORTED' })

      const account = createAccount()
      delete account.quoteTransfer
      const noEstimator = await setup({ account }).protocol.quoteSwidge(EXACT_IN)
      expect(noEstimator.networkFeeEstimate).toEqual({ available: false, reason: 'UNSUPPORTED' })
    })

    test('PolicyViolationError and DisposalError pass through unchanged', async () => {
      for (const error of [new PolicyViolationError('denied'), new DisposalError('The account has been disposed.')]) {
        const account = createAccount()
        account.quoteTransfer.mockRejectedValue(error)
        await expect(setup({ account }).protocol.quoteSwidge(EXACT_IN)).rejects.toBe(error)
      }
    })
  })

  describe('swidge: disposed accounts', () => {
    test("an account with 'disposed' true is refused with DisposalError before any request", async () => {
      const account = createAccount()
      account.disposed = true
      const { protocol, fetch } = setup({ account })
      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'DisposalError', message: expect.stringMatching(/Nothing was sent/) })
      expect(fetch.calls).toHaveLength(0)
      expect(account.getTokenBalance).not.toHaveBeenCalled()
    })
  })

  describe('swidge: balance pre-check before the live quote', () => {
    test('a token balance below the input: INSUFFICIENT_TOKEN_BALANCE, no live quote', async () => {
      const { protocol, fetch, account } = setup({ account: createAccount({ tokenBalance: 0n, balance: 0n }) })
      const error = await protocol.swidge(EXACT_IN).catch(e => e)

      expect(error).toBeInstanceOf(SwidgeError)
      expect(error.reason).toBe('INSUFFICIENT_TOKEN_BALANCE')
      expect(error.message).toMatch(/Nothing was sent and no deposit address was requested/)
      expect(account.getTokenBalance).toHaveBeenCalledWith(BASE_USDC)
      expect(fetch.callsTo('quote')).toHaveLength(0)
      expect(account.quoteTransfer).not.toHaveBeenCalled()
      nothingSent(account, fetch)
    })

    test('a native balance below the input: INSUFFICIENT_BALANCE, no live quote', async () => {
      const { protocol, fetch, account } = setup({ account: createAccount({ balance: NATIVE.fromTokenAmount - 1n }) })
      await expect(protocol.swidge(NATIVE)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_BALANCE' })
      expect(account.getBalance).toHaveBeenCalled()
      expect(fetch.callsTo('quote')).toHaveLength(0)
      nothingSent(account, fetch)
    })

    test('exact-out: a zero balance is refused before the quote; a positive one goes on', async () => {
      const empty = setup({ account: createAccount({ tokenBalance: 0n }) })
      await expect(empty.protocol.swidge(EXACT_OUT)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_TOKEN_BALANCE', message: expect.stringMatching(/exact-out/) })
      expect(empty.fetch.callsTo('quote')).toHaveLength(0)

      const funded = setup()
      await funded.protocol.swidge(EXACT_OUT)
      expect(liveQuotes(funded.fetch)).toHaveLength(1)
    })

    test('skipped when the account cannot read the balance', async () => {
      const account = createAccount({ tokenBalance: 0n })
      delete account.getTokenBalance
      const { protocol, fetch } = setup({ account })
      await protocol.swidge(EXACT_IN)
      expect(liveQuotes(fetch)).toHaveLength(1)
      expect(account.transfer).toHaveBeenCalledTimes(1)
    })

    test('a raw balance read error is typed (ProviderError BALANCE_READ_FAILED, cause kept); no quote', async () => {
      const account = createAccount()
      const raw = new Error('socket hang up')
      account.getTokenBalance.mockRejectedValue(raw)
      const { protocol, fetch } = setup({ account })

      const error = await protocol.swidge(EXACT_IN).catch(e => e)
      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'BALANCE_READ_FAILED', cause: raw })
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })

    test('a WDK error or DisposalError from the balance read passes through unchanged', async () => {
      for (const thrown of [new WdkError('typed'), new DisposalError('The account has been disposed.')]) {
        const account = createAccount()
        account.getTokenBalance.mockRejectedValue(thrown)
        await expect(setup({ account }).protocol.swidge(EXACT_IN)).rejects.toBe(thrown)
      }
    })
  })

  describe('swidge: fee estimate failures after the live quote are typed', () => {
    test('an ethers revert without data: ProviderError NETWORK_FEE_ESTIMATE_FAILED, nothing sent', async () => {
      const account = createAccount()
      const raw = missingRevertData()
      account.quoteTransfer.mockRejectedValue(raw)
      const { protocol, fetch } = setup({ account })

      const error = await protocol.swidge(EXACT_IN).catch(e => e)
      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'NETWORK_FEE_ESTIMATE_FAILED', cause: raw })
      expect(error.message).toMatch(/Nothing was sent/)
      nothingSent(account, fetch)
    })

    test('an ethers INSUFFICIENT_FUNDS on a native deposit: SwidgeError INSUFFICIENT_BALANCE', async () => {
      const account = createAccount()
      const raw = insufficientFunds()
      account.quoteSendTransaction.mockRejectedValue(raw)
      const { protocol, fetch } = setup({ account })

      await expect(protocol.swidge(NATIVE)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_BALANCE', cause: raw, message: expect.stringMatching(/Nothing was sent/) })
      nothingSent(account, fetch)
    })

    test('a TransferError passes through unchanged', async () => {
      const account = createAccount()
      const typed = tronInsufficientToken()
      account.quoteTransfer.mockRejectedValue(typed)
      const { protocol, fetch } = setup({ account })
      await expect(protocol.swidge(EXACT_IN)).rejects.toBe(typed)
      nothingSent(account, fetch)
    })
  })

  describe('swidge: send failures are typed', () => {
    test('a generic Error: ProviderError DEPOSIT_SEND_FAILED with id, address and cause', async () => {
      const account = createAccount()
      const raw = new Error('timeout after broadcast')
      account.transfer.mockRejectedValue(raw)
      const { protocol } = setup({ account })

      const error = await protocol.swidge(EXACT_IN).catch(e => e)
      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'DEPOSIT_SEND_FAILED', cause: raw, depositAddress: DEPOSIT_ADDRESS, id: DEPOSIT_ADDRESS })
      expect(error.message).toMatch(/may have been broadcast/)
      expect(error.message).not.toMatch(/Nothing was sent/)
    })

    test('an ethers balance error on send: SwidgeError with the balance reason', async () => {
      const account = createAccount()
      const raw = insufficientFunds()
      account.sendTransaction.mockRejectedValue(raw)
      const { protocol } = setup({ account })
      await expect(protocol.swidge(NATIVE)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_BALANCE', cause: raw, depositAddress: DEPOSIT_ADDRESS })

      clearUsedDeposits()
      const tokenAccount = createAccount()
      tokenAccount.transfer.mockRejectedValue(new Error('execution reverted: ERC20: transfer amount exceeds balance'))
      await expect(setup({ account: tokenAccount }).protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_TOKEN_BALANCE' })
    })

    test('WDK, policy and disposal errors on send pass through unchanged', async () => {
      for (const thrown of [tronInsufficientToken(), new PolicyViolationError('denied'), new DisposalError('The account has been disposed.')]) {
        clearUsedDeposits()
        const account = createAccount()
        account.transfer.mockRejectedValue(thrown)
        await expect(setup({ account }).protocol.swidge(EXACT_IN)).rejects.toBe(thrown)
      }
    })
  })

  describe('getMaxSwidgeAmount: estimate failures are typed', () => {
    test('ethers revert without data on both estimates: ProviderError NETWORK_FEE_ESTIMATE_FAILED', async () => {
      const account = createAccount()
      const raw = missingRevertData()
      account.quoteSendTransaction.mockRejectedValue(raw)
      const error = await setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' }).catch(e => e)
      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'NETWORK_FEE_ESTIMATE_FAILED', cause: raw })
      expect(account.quoteSendTransaction).toHaveBeenCalledTimes(2)
    })

    test('insufficient funds on both estimates: SwidgeError INSUFFICIENT_BALANCE', async () => {
      const account = createAccount()
      const raw = insufficientFunds()
      account.quoteSendTransaction.mockRejectedValue(raw)
      await expect(setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_BALANCE', cause: raw })
    })

    test('a WDK error from the estimate passes through unchanged', async () => {
      const account = createAccount()
      const typed = new TransferError('nope', { reason: 'INSUFFICIENT_BALANCE' })
      account.quoteSendTransaction.mockRejectedValue(typed)
      await expect(setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toBe(typed)
    })

    test('a raw balance read error: ProviderError BALANCE_READ_FAILED', async () => {
      const account = createAccount()
      account.getBalance.mockRejectedValue(new Error('rpc down'))
      await expect(setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toMatchObject({ name: 'ProviderError', reason: 'BALANCE_READ_FAILED' })
    })

    test('a max send whose estimate fails is typed too, before any live quote', async () => {
      const account = createAccount()
      account.quoteSendTransaction.mockRejectedValue(missingRevertData())
      const { protocol, fetch } = setup({ account })
      await expect(protocol.swidge({ ...NATIVE, fromTokenAmount: undefined, useMaxAmount: true })).rejects.toMatchObject({ name: 'ProviderError', reason: 'NETWORK_FEE_ESTIMATE_FAILED' })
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
