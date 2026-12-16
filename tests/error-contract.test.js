// WDK error contracts (wdk-review-errors E1, E2; wdk-review-dts TD5): the account errors of
// quoteSwidge and getMaxSwidgeAmount, wallet failures wrapped with their cause, and the WDK
// errors re-exported from the package entry. No network: 1Click is the fake API of helpers.js.

import { describe, expect, jest, test } from '@jest/globals'

import * as wdkWallet from '@tetherto/wdk-wallet'
import * as wdkProtocols from '@tetherto/wdk-wallet/protocols'

import * as entry from '../index.js'
import NearIntentsSwidgeProtocol from '../index.js'

import {
  ARB_USDC,
  AUTH_PROXY,
  BASE_USDC,
  TEST_SIGNING_PUBLIC_KEY,
  createAccount,
  createFakeApi
} from './helpers.js'

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
const BASE_NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 10n ** 15n }

function createProtocol (account) {
  return new NearIntentsSwidgeProtocol(account, {
    fetch: createFakeApi(),
    baseUrl: AUTH_PROXY,
    retryDelayMs: 1,
    quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY
  })
}

describe('NearIntentsSwidgeProtocol', () => {
  describe('getMaxSwidgeAmount', () => {
    test('should throw ReadOnlyAccountRequiredError without an account', async () => {
      const promise = createProtocol(undefined).getMaxSwidgeAmount({ fromToken: 'native', fromChain: 'base' })

      await expect(promise).rejects.toBeInstanceOf(wdkProtocols.ReadOnlyAccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'getMaxSwidgeAmount() requires a wallet account.' })
    })

    test('should throw ReadOnlyAccountRequiredError for an account that cannot read balances', async () => {
      const account = createAccount()
      delete account.getBalance

      const promise = createProtocol(account).getMaxSwidgeAmount({ fromToken: 'native' })

      await expect(promise).rejects.toBeInstanceOf(wdkProtocols.ReadOnlyAccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'The max. amount requires an account that supports getBalance().' })
    })
  })

  describe('quoteSwidge', () => {
    test('should throw ReadOnlyAccountRequiredError for useMaxAmount without an account', async () => {
      const promise = createProtocol(undefined).quoteSwidge({
        fromToken: 'native',
        toToken: ARB_USDC,
        toChain: 'arbitrum',
        fromChain: 'base',
        useMaxAmount: true
      })

      await expect(promise).rejects.toBeInstanceOf(wdkProtocols.ReadOnlyAccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'getMaxSwidgeAmount() requires a wallet account.' })
    })

    test('should wrap a failed chain id read of an EVM provider in a ProviderError', async () => {
      const DUMMY_RPC_ERROR = new Error('dummy-rpc-down')
      const account = createAccount()
      account._provider.getNetwork = jest.fn(async () => { throw DUMMY_RPC_ERROR })

      const promise = createProtocol(account).quoteSwidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(wdkProtocols.ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CHAIN_ID_READ_FAILED',
        message: "The account's provider failed to return its chain id (dummy-rpc-down); set the 'fromChain' option or retry.",
        cause: DUMMY_RPC_ERROR
      })
    })
  })

  describe('swidge', () => {
    test('should wrap a failed paymaster balance read in a ProviderError', async () => {
      const DUMMY_PAYMASTER_ERROR = new Error('dummy-paymaster-down')
      const PAYMASTER_TOKEN = '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2'
      const account = createAccount({ className: 'WalletAccountEvmErc4337', fee: 30_000n })
      account.getUserOperationReceipt = jest.fn(async () => null)
      account.getPaymasterTokenBalance = jest.fn(async () => { throw DUMMY_PAYMASTER_ERROR })
      account._config = { chainId: 8453, paymasterToken: { address: PAYMASTER_TOKEN } }

      const promise = createProtocol(account).swidge(BASE_NATIVE)

      await expect(promise).rejects.toBeInstanceOf(wdkProtocols.ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'BALANCE_READ_FAILED',
        message: 'The wallet failed to read the paymaster token balance (dummy-paymaster-down). Nothing was sent.',
        cause: DUMMY_PAYMASTER_ERROR
      })
      expect(account.getPaymasterTokenBalance).toHaveBeenCalledWith()
      expect(account.transfer).not.toHaveBeenCalled()
      expect(account.sendTransaction).not.toHaveBeenCalled()
    })

    test('should map an undeclared WDK error of the deposit send to a SwidgeError with the swidge id and deposit address', async () => {
      const DUMMY_DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
      const DUMMY_TRANSFER_ERROR = new wdkWallet.TransferError('dummy-transfer-failed', { reason: 'DUMMY_REASON' })
      const account = createAccount()
      account.transfer = jest.fn(async () => { throw DUMMY_TRANSFER_ERROR })

      const promise = createProtocol(account).swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(wdkProtocols.SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'DEPOSIT_SEND_FAILED',
        message: `The wallet failed to send the deposit to '${DUMMY_DEPOSIT_ADDRESS}' (dummy-transfer-failed). It may have been broadcast: check getSwidgeStatus('${DUMMY_DEPOSIT_ADDRESS}') before retrying. The quote is marked used.`,
        cause: DUMMY_TRANSFER_ERROR,
        id: DUMMY_DEPOSIT_ADDRESS,
        depositAddress: DUMMY_DEPOSIT_ADDRESS
      })
      expect(account.transfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
    })
  })
})

describe('@defuse-protocol/wdk-protocol-swidge-near-intents', () => {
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
    ['ValueError', wdkProtocols.ValueError],
    ['ProviderErrorReason', wdkWallet.ProviderErrorReason],
    ['TimeoutError', wdkWallet.TimeoutError]
  ])('should re-export %s from @tetherto/wdk-wallet', (name, expected) => {
    expect(entry[name]).toBe(expected)
  })
})
