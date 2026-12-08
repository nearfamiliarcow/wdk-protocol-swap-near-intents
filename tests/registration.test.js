import { describe, expect, test } from '@jest/globals'

import WDK from '@tetherto/wdk'
import { SwidgeProtocol } from '@tetherto/wdk-wallet/protocols'

import NearIntentsSwidgeProtocol from '../index.js'

import { BASE_USDC, ARB_USDC, EVM_ADDRESS, SECRET_KEY, TEST_SIGNING_PUBLIC_KEY, createAccount, createFakeApi } from './helpers.js'

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'

/** Minimal wallet manager: wdk core only needs a constructor, getAccount and dispose. */
class FakeEvmWalletManager {
  constructor (seed, config) {
    this.config = config
    this.accounts = []
  }

  async getAccount (index = 0) {
    const account = createAccount()
    account.path = `m/44'/60'/0'/0/${index}`
    this.accounts.push(account)
    return account
  }

  dispose () {}
}

describe('registration through wdk core (T1, A8)', () => {
  test('the class is recognised as a swidge protocol by the single installed wdk-wallet copy', () => {
    expect(NearIntentsSwidgeProtocol.prototype instanceof SwidgeProtocol).toBe(true)
  })

  test("registerProtocol('near-intents') and getSwidgeProtocol return a working instance", async () => {
    const fetch = createFakeApi()
    const wdk = new WDK(SEED)
      .registerWallet('base', FakeEvmWalletManager, {})
      .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, { fetch, apiKey: SECRET_KEY, appName: 'Registry Test', quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })

    const account = await wdk.getAccount('base', 0)
    const protocol = account.getSwidgeProtocol('near-intents')

    expect(protocol).toBeInstanceOf(NearIntentsSwidgeProtocol)
    expect(protocol._config.apiKey).toBeUndefined()

    const quote = await protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n })
    expect(quote.fromTokenAmount).toBe(5_000_000n)

    const quoteCall = fetch.callsTo('quote')[0]
    expect(quoteCall.body).toMatchObject({ referral: 'registry-test-tether-wdk', recipient: EVM_ADDRESS })
    expect(quoteCall.headers['X-API-Key']).toBe(SECRET_KEY)
  })

  test('the base swap and bridge getters do not pick up a swidge protocol', async () => {
    const wdk = new WDK(SEED)
      .registerWallet('base', FakeEvmWalletManager, {})
      .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, { fetch: createFakeApi() })

    const account = await wdk.getAccount('base', 0)

    expect(() => account.getSwapProtocol('near-intents')).toThrow(/No swap protocol registered/)
    expect(account.getSwidgeProtocol('near-intents').swap).toBeInstanceOf(Function)
  })

  test('account-level registration works too', async () => {
    const wdk = new WDK(SEED).registerWallet('base', FakeEvmWalletManager, {})
    const account = await wdk.getAccount('base', 0)

    account.registerProtocol('near-intents', NearIntentsSwidgeProtocol, { fetch: createFakeApi() })

    await expect(account.getSwidgeProtocol('near-intents').getSupportedChains()).resolves.toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 'base', sourceSupported: true })
    ]))
  })
})
