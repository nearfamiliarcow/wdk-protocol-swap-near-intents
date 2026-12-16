// R3: every code example in the README runs here. The examples live in examples/; the README
// holds exact copies (checked below). The package name and '@tetherto/wdk-wallet-evm' are
// mapped to tests/readme/ stand-ins (jest moduleNameMapper); 1Click is the fake API of
// tests/helpers.js behind a mocked global fetch. No network.

import { readFileSync, readdirSync } from 'fs'

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { MaximumFeeExceededError, ProviderError, SwidgeError, SwidgeErrorReason, ValueError } from '@tetherto/wdk-wallet/protocols'

import {
  ConfidentialSwapError,
  QuoteExpiredError,
  QuoteVerificationError
} from '../index.js'

import {
  EVM_ADDRESS,
  SECRET_KEY,
  createAccount as createMockAccount,
  createFakeApi,
  echoQuote,
  httpError,
  jsonResponse,
  loadFixture
} from './helpers.js'

import { created as createdWallets } from './readme/wallet-evm.js'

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

const SEED = 'cook voyage document eight skate token alien guide drink uncle term abuse'
const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'
const MERCHANT = '0x1111111111111111111111111111111111111111'
const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const BACKEND_URL = 'https://api.example.com/near-intents/quote'
const CONFIDENTIAL_401 = loadFixture('error-confidential-unauthenticated.json')

const EXACT_IN = { fromToken: ETH_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

/** The examples run on Ethereum (chain id 1), as in examples/setup.js. */
function createAccount (options = {}) {
  return createMockAccount({ chainId: 1n, ...options })
}

function statusResponse (status, extra = {}) {
  return {
    status,
    updatedAt: '2026-12-08T12:00:00.000Z',
    correlationId: 'corr-1',
    swapDetails: {
      originChainTxHashes: [{ hash: '0xdeposit-hash', explorerUrl: '' }],
      destinationChainTxHashes: status === 'SUCCESS' ? [{ hash: '0xpayout', explorerUrl: '' }] : [],
      ...extra.swapDetails
    },
    quoteResponse: extra.quoteResponse
  }
}

/**
 * Mocks the global fetch: the example backend route answers with quoteHandler(); every other
 * url goes to the fake 1Click API.
 */
function mockNetwork (handlers = {}) {
  const api = createFakeApi(handlers)
  const backendCalls = []

  const router = jest.fn(async (url, init = {}) => {
    if (String(url) === BACKEND_URL) {
      backendCalls.push(JSON.parse(init.body))
      const { status, body } = await quoteHandler(JSON.parse(init.body))
      return jsonResponse(body, status)
    }
    return api(url, init)
  })

  jest.spyOn(globalThis, 'fetch').mockImplementation(router)
  return { api, backendCalls }
}

let log

beforeEach(() => {
  log = jest.spyOn(console, 'log').mockImplementation(() => {})
  delete process.env.APP_NAME
  delete process.env.NEAR_INTENTS_API_KEY
  createdWallets.length = 0
})

afterEach(() => {
  jest.restoreAllMocks()
  delete process.env.APP_NAME
  delete process.env.NEAR_INTENTS_API_KEY
})

describe('README examples (R3)', () => {
  test('quick start: register with WDK and run a keyed swap to completion', async () => {
    const { api } = mockNetwork({ status: () => statusResponse('SUCCESS') })
    process.env.NEAR_INTENTS_API_KEY = SECRET_KEY

    const nearIntents = await createNearIntents(SEED)
    const status = await firstSwap(nearIntents)

    expect(createdWallets[0].config).toEqual({ provider: 'https://ethereum-rpc.publicnode.com' })
    expect(status.status).toBe('completed')
    expect(status.transactions).toEqual(expect.arrayContaining([expect.objectContaining({ hash: '0xpayout', type: 'destination' })]))

    const account = createdWallets[0].account
    expect(account.transfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DEPOSIT_ADDRESS, amount: 5_000_000n })

    const [dry, live] = api.callsTo('quote')
    expect(dry.body).toMatchObject({ dry: true, referral: 'tether-wdk', confidentiality: 'basic' })
    expect(live.body).toMatchObject({ dry: false, amount: '5000000' })
    expect(api.calls.every(call => call.headers['X-API-Key'] === SECRET_KEY)).toBe(true)
    expect(api.callsTo('submit')[0].body).toEqual({ txHash: '0xdeposit-hash', depositAddress: DEPOSIT_ADDRESS })
    expect(log).toHaveBeenCalledWith('Status:', 'completed')
  })

  test('quick start: APP_NAME sets the referral', async () => {
    const { api } = mockNetwork()
    process.env.APP_NAME = 'My Wallet'

    const nearIntents = await createNearIntents(SEED)
    await nearIntents.quoteSwidge(EXACT_IN)

    expect(api.callsTo('quote')[0].body.referral).toBe('my-wallet-tether-wdk')
  })

  test('quick start without NEAR_INTENTS_API_KEY falls back to keyless (public, no key header)', async () => {
    const { api } = mockNetwork()

    const nearIntents = await createNearIntents(SEED)
    const quote = await nearIntents.quoteSwidge(EXACT_IN)

    expect(quote.confidentiality).toBe('public')
    expect(api.calls.every(call => call.headers['X-API-Key'] === undefined)).toBe(true)
  })

  describe('auth modes', () => {
    test('keyless: no key header, public', async () => {
      const { api } = mockNetwork()
      const quote = await keyless(createAccount()).quoteSwidge(EXACT_IN)

      expect(quote.confidentiality).toBe('public')
      expect(api.calls.every(call => call.headers['X-API-Key'] === undefined)).toBe(true)
    })

    test('local key: X-API-Key on every request, confidential by default', async () => {
      const { api } = mockNetwork()
      process.env.NEAR_INTENTS_API_KEY = SECRET_KEY

      const protocol = localKey(createAccount())
      const quote = await protocol.quoteSwidge(EXACT_IN)

      expect(quote.confidentiality).toBe('basic')
      expect(api.calls.every(call => call.headers['X-API-Key'] === SECRET_KEY)).toBe(true)
      expect(JSON.stringify(protocol)).not.toContain(SECRET_KEY)
    })

    test('proxy: every request goes to the proxy, no key in the app', async () => {
      const { api } = mockNetwork()
      const quote = await proxy(createAccount()).quoteSwidge(EXACT_IN)

      expect(quote.confidentiality).toBe('basic')
      expect(api.calls.every(call => call.origin === 'https://near-intents-proxy.example.com')).toBe(true)
      expect(api.calls.every(call => call.headers['X-API-Key'] === undefined)).toBe(true)
    })

    test('backend quotes: the backend adds the key; the device verifies and deposits', async () => {
      const { api, backendCalls } = mockNetwork()
      process.env.NEAR_INTENTS_API_KEY = SECRET_KEY

      const result = await backendQuotes(createAccount()).swidge(EXACT_IN)

      expect(result.confidentiality).toBe('basic')
      expect(backendCalls).toHaveLength(1)
      expect(backendCalls[0]).toMatchObject({ referral: 'tether-wdk', dry: false })
      const quoteCall = api.callsTo('quote')[0]
      expect(quoteCall.origin).toBe('https://1click.chaindefuser.com')
      expect(quoteCall.headers['X-API-Key']).toBe(SECRET_KEY)
      expect(api.callsTo('submit')[0].headers['X-API-Key']).toBeUndefined()
    })

    test('backend quotes: a 401 from the backend becomes ConfidentialSwapError', async () => {
      mockNetwork({ quote: () => httpError(401, CONFIDENTIAL_401) })
      await expect(backendQuotes(createAccount()).quoteSwidge(EXACT_IN)).rejects.toBeInstanceOf(ConfidentialSwapError)
    })
  })

  describe('confidentiality', () => {
    test('labels a confidential quote', async () => {
      mockNetwork()
      process.env.NEAR_INTENTS_API_KEY = SECRET_KEY

      const quote = await quoteWithPrivacyLabel(localKey(createAccount()), EXACT_IN)
      expect(quote.confidential).toBe(true)
      expect(log).toHaveBeenCalledWith('Confidential swap')
    })

    test('a refused confidential quote is reported and rethrown; nothing is retried publicly', async () => {
      const { api } = mockNetwork({ quote: () => httpError(401, CONFIDENTIAL_401) })

      await expect(quoteWithPrivacyLabel(proxy(createAccount()), EXACT_IN)).rejects.toBeInstanceOf(ConfidentialSwapError)
      expect(log).toHaveBeenCalledWith('Confidential swaps are not available:', expect.stringContaining('confidential: false'))
      expect(api.callsTo('quote')).toHaveLength(1)
    })

    test('quotePublicly turns confidentiality off for one call', async () => {
      const { api } = mockNetwork()
      const quote = await quotePublicly(proxy(createAccount()), EXACT_IN)

      expect(quote.confidential).toBe(false)
      expect(api.callsTo('quote')[0].body.confidentiality).toBe('public')
    })
  })

  test('attribution and app fees', async () => {
    const { api } = mockNetwork()
    process.env.NEAR_INTENTS_API_KEY = SECRET_KEY
    process.env.APP_NAME = 'acme'

    const quote = await withAppFee(createAccount()).quoteSwidge(EXACT_IN)

    expect(api.callsTo('quote')[0].body).toMatchObject({ referral: 'acme-tether-wdk', appFees: [{ recipient: 'your-fee-account.near', fee: 30 }] })
    expect(quote.fees).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'affiliate', amount: 15_000n })]))
  })

  test('max send: the whole ETH balance minus 1.5x the gas estimate', async () => {
    mockNetwork()
    const account = createAccount({ balance: 10n ** 18n, fee: 10n ** 12n })

    const result = await swapAllEth(keyless(account))

    expect(result.fromTokenAmount).toBe(10n ** 18n - 15n * 10n ** 11n)
    expect(account.sendTransaction).toHaveBeenCalledWith({ to: DEPOSIT_ADDRESS, value: result.fromTokenAmount })
    expect(result.requoted).toBe(false)
  })

  test('FLEX_INPUT: minAmountIn is shown, amountIn is sent', async () => {
    const { api } = mockNetwork({
      quote: (request) => echoQuote(request.dry ? 'quote-dry-base-usdc-arb-usdc.json' : 'quote-live-base-usdc-arb-usdc.json', request, {
        quote: { minAmountIn: '99000000' }
      })
    })
    const account = createAccount({ tokenBalance: 10n ** 9n })

    const result = await flexSwap(keyless(account))

    expect(api.callsTo('quote')[0].body.swapType).toBe('FLEX_INPUT')
    expect(log).toHaveBeenCalledWith('Any total deposit from', 99_000_000n, 'is swapped')
    expect(result.minAmountIn).toBe(99_000_000n)
    expect(account.transfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DEPOSIT_ADDRESS, amount: 100_000_000n })
  })

  test('pay in USDT: exact-out to the merchant', async () => {
    const { api } = mockNetwork()
    const account = createAccount()

    const result = await payInUsdt(keyless(account), { merchant: MERCHANT, price: 4_000_000n })

    expect(api.callsTo('quote')[1].body).toMatchObject({ swapType: 'EXACT_OUTPUT', amount: '4000000', recipient: MERCHANT, refundTo: EVM_ADDRESS })
    expect(result.toTokenAmount).toBeGreaterThanOrEqual(4_000_000n)
    expect(account.transfer).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DEPOSIT_ADDRESS, amount: result.fromTokenAmount })
    expect(api.callsTo('quote')[1].body.destinationAsset).toBe(`nep141:arb-${ARB_USDT0}.omft.near`)
  })

  describe('status', () => {
    test('reports the shortfall of an incomplete deposit', async () => {
      const deadline = new Date(Date.now() + 10 * 60 * 1000).toISOString()
      mockNetwork({
        status: () => statusResponse('INCOMPLETE_DEPOSIT', {
          swapDetails: { depositedAmount: '3000000' },
          quoteResponse: { quoteRequest: { swapType: 'EXACT_INPUT' }, quote: { amountIn: '5000000', minAmountIn: '5000000', deadline } }
        })
      })

      const status = await track(keyless(createAccount()), DEPOSIT_ADDRESS)

      expect(status.status).toBe('action-required')
      expect(status.actionRequired.shortfall).toBe(2_000_000n)
      expect(log).toHaveBeenCalledWith(`Send 2000000 more to ${DEPOSIT_ADDRESS} before ${new Date(Math.floor(Date.parse(deadline) / 1000) * 1000).toISOString()}, or the deposit is refunded.`)
    })

    test('returns a final status', async () => {
      mockNetwork({ status: () => statusResponse('REFUNDED', { swapDetails: { refundedAmount: '5000000' } }) })
      const status = await track(keyless(createAccount()), DEPOSIT_ADDRESS)
      expect(status.status).toBe('refunded')
      expect(log).toHaveBeenCalledWith('Status:', 'refunded')
    })
  })

  test('errors: one message per error type; other errors are rethrown', () => {
    expect(explain(new QuoteExpiredError('x', { reason: 'QUOTE_EXPIRED' }))).toMatch(/expired/)
    expect(explain(new QuoteVerificationError('x', { reason: 'QUOTE_MISMATCH' }))).toMatch(/safety checks/)
    expect(explain(new ConfidentialSwapError('x', { reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED' }))).toMatch(/partner key/)
    expect(explain(new MaximumFeeExceededError('x', {}))).toMatch(/limit/)
    expect(explain(new SwidgeError('x', { reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE }))).toMatch(/Not enough tokens/)
    expect(explain(new SwidgeError('x', { reason: SwidgeErrorReason.INSUFFICIENT_BALANCE }))).toMatch(/network fee/)
    expect(explain(new SwidgeError('x', { reason: SwidgeErrorReason.COULD_NOT_MET_THRESHOLD }))).toMatch(/minimum output/)
    expect(explain(new ValueError('bad recipient'))).toMatch(/bad recipient/)
    expect(explain(Object.assign(new ProviderError('x', { reason: 'NETWORK_ERROR' }), { correlationId: 'c-1' }))).toMatch(/c-1/)

    const policy = Object.assign(new Error('denied'), { name: 'PolicyViolationError' })
    expect(() => explain(policy)).toThrow(policy)
  })

  test('gasless: reports the on-chain hash only for operation ids', async () => {
    const { api } = mockNetwork()
    const protocol = keyless(createAccount())

    await reportOnChainHash(protocol, { id: DEPOSIT_ADDRESS, hashType: 'transaction', hash: '0x1' }, '0x1')
    expect(api.callsTo('submit')).toHaveLength(0)

    await reportOnChainHash(protocol, { id: DEPOSIT_ADDRESS, hashType: 'user-operation', hash: '0xuserop' }, '0xonchain')
    expect(api.callsTo('submit')[0].body).toEqual({ txHash: '0xonchain', depositAddress: DEPOSIT_ADDRESS })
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
    expect(blocks.length).toBeGreaterThan(0)
    for (const [, file, code] of blocks) {
      expect({ file, code: code.trim() }).toEqual({ file, code: body(file) })
    }
  })

  test('every JavaScript block in the README is a tested example', () => {
    const jsBlocks = readme.match(/```(js|javascript)\n/g) ?? []
    expect(jsBlocks.length).toBe(blocks.length)
  })

  test('every example file is in the README', () => {
    const files = readdirSync(examplesDir).filter(file => file.endsWith('.js'))
    expect(blocks.map(([, file]) => file).sort()).toEqual(files.sort())
  })

  test('plain style: no em dashes', () => {
    expect(readme).not.toContain('—')
  })
})
