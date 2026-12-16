import { describe, expect, test } from '@jest/globals'

import WDK from '@tetherto/wdk'
// The README tests map '@tetherto/wdk-wallet-evm' to a stub (jest moduleNameMapper); this test
// needs the real package, so it imports it by path.
import WalletManagerEvm from '../node_modules/@tetherto/wdk-wallet-evm/index.js'

import NearIntentsSwidgeProtocol from '../index.js'

import { ARB_USDC, BASE_USDC, EVM_ADDRESS, TEST_SIGNING_PUBLIC_KEY, createFakeApi } from './helpers.js'

const SEED = 'test test test test test test test test test test test junk'

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }

/**
 * An in-process EIP-1193 provider for Base (chain id 8453) with an unfunded account: zero
 * native and token balances, and eth_estimateGas reverts without data, as a node does for an
 * ERC-20 transfer the sender cannot pay. No network. Records every request.
 */
function unfundedProvider () {
  const calls = []
  const provider = {
    calls,
    async request ({ method, params = [] }) {
      calls.push({ method, params })
      switch (method) {
        case 'eth_chainId': return '0x2105'
        case 'net_version': return '8453'
        case 'eth_blockNumber': return '0x1'
        case 'eth_getBalance': return '0x0'
        case 'eth_call': return '0x' + '0'.repeat(64) // balanceOf: 0
        case 'eth_estimateGas': throw Object.assign(new Error('execution reverted'), { code: -32000 })
        default: throw Object.assign(new Error(`unsupported method ${method}`), { code: 4200 })
      }
    }
  }
  return provider
}

function setup () {
  const provider = unfundedProvider()
  const fetch = createFakeApi()
  const wdk = new WDK(SEED)
    .registerWallet('base', WalletManagerEvm, { provider })
    .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, { fetch, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })
  return { wdk, provider, fetch }
}

describe('Core path with the real wdk-wallet-evm and an unfunded account (phase 11)', () => {
  test('quoteSwidge returns a quote without the network fee; the raw ethers error is the cause', async () => {
    const { wdk, provider, fetch } = setup()
    const account = await wdk.getAccount('base', 0)
    const swidge = account.getSwidgeProtocol('near-intents')

    const quote = await swidge.quoteSwidge(EXACT_IN)

    expect(quote.fromTokenAmount).toBe(5_000_000n)
    expect(quote.fees.some(fee => fee.type === 'network')).toBe(false)
    expect(quote.networkFeeEstimate).toMatchObject({ available: false, reason: 'ESTIMATE_FAILED' })
    expect(quote.networkFeeEstimate.cause).toMatchObject({ code: 'CALL_EXCEPTION', shortMessage: 'missing revert data' })
    expect(provider.calls.some(call => call.method === 'eth_estimateGas')).toBe(true)
    expect(fetch.callsTo('quote').map(call => call.body.dry)).toEqual([true])

    wdk.dispose()
  })

  test('swidge throws INSUFFICIENT_TOKEN_BALANCE before any live quote', async () => {
    const { wdk, provider, fetch } = setup()
    const swidge = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')

    await expect(swidge.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_TOKEN_BALANCE' })

    expect(fetch.callsTo('quote').filter(call => call.body.dry === false)).toHaveLength(0)
    expect(fetch.callsTo('quote')).toHaveLength(0)
    expect(fetch.callsTo('submit')).toHaveLength(0)
    expect(provider.calls.some(call => call.method === 'eth_sendRawTransaction')).toBe(false)

    wdk.dispose()
  })

  test('after wdk.dispose(): swidge throws DisposalError before any quote; quoteSwidge leaks no raw error', async () => {
    const { wdk, fetch } = setup()
    const account = await wdk.getAccount('base', 0)
    const swidge = account.getSwidgeProtocol('near-intents')

    wdk.dispose()
    expect(account.disposed).toBe(true)

    const sendError = await swidge.swidge(EXACT_IN).catch(e => e)
    expect(sendError.name).toBe('DisposalError')
    expect(sendError.constructor.name).toBe('DisposalError')
    expect(fetch.callsTo('quote')).toHaveLength(0)

    // A disposed EVM account still reads its address and simulates; the quote stays dry and
    // any failure is typed.
    const quote = await swidge.quoteSwidge(EXACT_IN)
    expect(quote.networkFeeEstimate).toMatchObject({ available: false, reason: 'ESTIMATE_FAILED' })
    expect(fetch.callsTo('quote').every(call => call.body.dry === true)).toBe(true)
  })

  test('a disposal error thrown by the wallet itself passes through unchanged', async () => {
    const { wdk } = setup()
    const account = await wdk.getAccount('base', 0)
    const swidge = account.getSwidgeProtocol('near-intents')

    // The wallet's own guard (e.g. a disposed signer) throws while 'disposed' is not yet set.
    const { DisposalError } = await import('@tetherto/wdk-wallet')
    const thrown = new DisposalError('The signer has been disposed.')
    account.getTokenBalance = async () => { throw thrown }

    await expect(swidge.swidge(EXACT_IN)).rejects.toBe(thrown)
    wdk.dispose()
  })
})
