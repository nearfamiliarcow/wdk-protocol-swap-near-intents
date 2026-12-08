import { afterEach, describe, expect, jest, test } from '@jest/globals'

import { AccountRequiredError, MaximumFeeExceededError, SwidgeError, ValueError } from '@tetherto/wdk-wallet/protocols'

import NearIntentsSwidgeProtocol, {
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  DEFAULT_QUOTE_SIGNING_PUBLIC_KEY,
  OneClickApiError,
  OneClickRequestError,
  QuoteAlreadyUsedError,
  QuoteVerificationError,
  verifyQuoteSignature
} from '../index.js'

import { getAccountFeeProfile, sameToken } from '../src/account-types.js'
import {
  MAX_USED_DEPOSITS,
  USED_DEPOSIT_GRACE_MS,
  clearUsedDeposits,
  isDepositUsed,
  markDepositUsed,
  usedDepositCount
} from '../src/deposit-registry.js'

import {
  ARB_USDC,
  AUTH_PROXY,
  BASE_USDC,
  BASE_USDC_ASSET,
  EVM_ADDRESS,
  SECRET_KEY,
  SOL_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  TON_ADDRESS,
  TON_USDT,
  TON_USDT_ASSET,
  createAccount,
  createFakeApi,
  echoQuote,
  httpError,
  loadFixture,
  signQuote
} from './helpers.js'

const LIVE = 'quote-live-base-usdc-arb-usdc.json'
const TON_LIVE = 'quote-live-ton-native-arb-usdc.json'
const TON_USDT_LIVE = 'quote-live-ton-usdt-arb-usdc.json'
const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const TON_DEPOSIT = 'UQCjsms__4E3wagiq7ET6p99vJ-_IkAtVDhVAAjH-OAKcVnI'
const SOL_DEPOSIT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const SOL_USDC_ASSET = 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near'
const TRON_ADDRESS = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
const TRON_DEPOSIT = 'TKHuVq1oKVruCGLvqVexFs6dawKv6fQgFs'
const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
const USER_OP_HASH = '0x' + 'ab'.repeat(32)

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
const EXACT_OUT = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n }
const BASE_NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 10n ** 15n }

const CONFIDENTIAL_401 = loadFixture('error-confidential-unauthenticated.json')

/**
 * A protocol on the fake API passed as config 'fetch', behind a proxy 'baseUrl' (an
 * authenticated path, D8). A custom fetch alone is keyless (D8a); see 'keylessFetch'.
 */
function setup ({ account = createAccount(), api = {}, config = {} } = {}) {
  const fetch = createFakeApi(api)
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch, baseUrl: AUTH_PROXY, retryDelayMs: 1, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, ...config })
  return { protocol, fetch, account }
}

/** A protocol in pure keyless mode: no apiKey/baseUrl/quoteProvider/fetch; the global fetch is mocked. */
function keyless ({ account = createAccount(), api = {}, config = {} } = {}) {
  const fetch = createFakeApi(api)
  jest.spyOn(globalThis, 'fetch').mockImplementation(fetch)
  const protocol = new NearIntentsSwidgeProtocol(account, { retryDelayMs: 1, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, ...config })
  return { protocol, fetch, account }
}

/** A protocol with only a custom fetch (e.g. a logging wrapper): keyless (D8a). */
function keylessFetch ({ account = createAccount(), api = {}, config = {} } = {}) {
  const fetch = createFakeApi(api)
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch, retryDelayMs: 1, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, ...config })
  return { protocol, fetch, account }
}

function nothingSent (account, fetch) {
  expect(account.transfer).not.toHaveBeenCalled()
  expect(account.sendTransaction).not.toHaveBeenCalled()
  if (fetch) expect(fetch.callsTo('submit')).toHaveLength(0)
}

afterEach(() => {
  jest.restoreAllMocks()
})

describe('confidential by default (D8, A2)', () => {
  test('pure keyless mode defaults to public, and the quote says so', async () => {
    const { protocol, fetch } = keyless()
    const quote = await protocol.quoteSwidge(EXACT_IN)
    expect(fetch.callsTo('quote')[0].body.confidentiality).toBe('public')
    expect(quote).toMatchObject({ confidential: false, confidentiality: 'public' })
  })

  test.each([
    ['apiKey', () => ({ apiKey: SECRET_KEY })],
    ['baseUrl', () => ({ baseUrl: 'https://proxy.example.com' })],
    ['custom fetch + baseUrl', null],
    ['quoteProvider', () => ({ quoteProvider: async (request) => echoQuote('quote-dry-base-usdc-arb-usdc.json', request) })]
  ])('defaults to confidential (basic) with an authenticated path: %s', async (_, config) => {
    const { protocol, fetch } = config === null ? setup() : keyless({ config: config() })
    const quote = await protocol.quoteSwidge(EXACT_IN)
    expect(quote).toMatchObject({ confidential: true, confidentiality: 'basic' })
    const sent = fetch.callsTo('quote')[0]?.body
    if (sent) expect(sent.confidentiality).toBe('basic')
  })

  describe('a custom fetch alone is not an authenticated path (D8a)', () => {
    test('defaults to public; requests go to the default 1Click url without a key header', async () => {
      const { protocol, fetch } = keylessFetch()
      const quote = await protocol.quoteSwidge(EXACT_IN)
      const call = fetch.callsTo('quote')[0]
      expect(call.body.confidentiality).toBe('public')
      expect(call.origin).toBe('https://1click.chaindefuser.com')
      expect(call.headers['X-API-Key']).toBeUndefined()
      expect(quote).toMatchObject({ confidential: false, confidentiality: 'public' })
    })

    test('a swidge through a logging fetch is public and sends the deposit', async () => {
      const { protocol, fetch, account } = keylessFetch()
      const result = await protocol.swidge(EXACT_IN)
      expect(fetch.callsTo('quote')[0].body.confidentiality).toBe('public')
      expect(result).toMatchObject({ confidential: false, confidentiality: 'public' })
      expect(account.transfer).toHaveBeenCalledTimes(1)
    })

    test('an explicit confidential: true still requests basic', async () => {
      const { protocol, fetch } = keylessFetch({ config: { confidential: true } })
      await protocol.quoteSwidge(EXACT_IN)
      expect(fetch.callsTo('quote')[0].body.confidentiality).toBe('basic')
    })

    test('keyless app fee echo rule applies: a halved echo is accepted', async () => {
      const appFees = [{ recipient: 'fees.near', fee: 50 }]
      const { protocol } = keylessFetch({
        config: { appFees },
        api: { quote: (r) => echoQuote('quote-dry-base-usdc-arb-usdc.json', r, { quoteRequest: { ...r, depositMode: 'SIMPLE', appFees: [{ recipient: 'fees.near', fee: 25 }] } }) }
      })
      const quote = await protocol.quoteSwidge(EXACT_IN)
      expect(quote.appFeesEchoed).toEqual([{ recipient: 'fees.near', fee: 25 }])
    })

    test('a baseUrl proxy is authenticated: a halved echo is a QUOTE_MISMATCH (fails closed)', async () => {
      const appFees = [{ recipient: 'fees.near', fee: 50 }]
      const { protocol, fetch, account } = setup({
        config: { appFees },
        api: { quote: (r) => echoQuote('quote-dry-base-usdc-arb-usdc.json', r, { quoteRequest: { ...r, depositMode: 'SIMPLE', appFees: [{ recipient: 'fees.near', fee: 25 }] } }) }
      })
      await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ reason: 'QUOTE_MISMATCH' })
      nothingSent(account, fetch)
    })
  })

  test('options set to undefined are not an authenticated path', async () => {
    const { protocol, fetch } = keyless({ config: { apiKey: undefined, baseUrl: undefined, quoteProvider: undefined, fetch: undefined } })
    await protocol.quoteSwidge(EXACT_IN)
    expect(fetch.callsTo('quote')[0].body.confidentiality).toBe('public')
  })

  test('config and per-swap overrides win over the default, both ways', async () => {
    const a = keyless({ config: { confidential: true } })
    await a.protocol.quoteSwidge(EXACT_IN)
    await a.protocol.quoteSwidge({ ...EXACT_IN, confidential: false })
    expect(a.fetch.callsTo('quote').map(c => c.body.confidentiality)).toEqual(['basic', 'public'])

    const b = setup({ config: { confidential: false } })
    await b.protocol.quoteSwidge(EXACT_IN)
    await b.protocol.quoteSwidge({ ...EXACT_IN, confidential: true })
    expect(b.fetch.callsTo('quote').map(c => c.body.confidentiality)).toEqual(['public', 'basic'])
  })

  test('confidential quotes stay on the chain-to-chain path (ORIGIN_CHAIN -> DESTINATION_CHAIN)', async () => {
    const { protocol, fetch } = setup()
    await protocol.quoteSwidge(EXACT_IN)
    expect(fetch.callsTo('quote')[0].body).toMatchObject({
      confidentiality: 'basic', depositType: 'ORIGIN_CHAIN', refundType: 'ORIGIN_CHAIN', recipientType: 'DESTINATION_CHAIN'
    })
  })

  test('an explicit confidential request without a key gets a typed error (live 401), never a public retry', async () => {
    const { protocol, fetch, account } = keyless({ config: { confidential: true }, api: { quote: () => httpError(401, CONFIDENTIAL_401) } })

    const error = await protocol.swidge(EXACT_IN).catch(e => e)

    expect(error).toBeInstanceOf(ConfidentialSwapError)
    expect(error.reason).toBe(ConfidentialSwapErrorReason.AUTHENTICATION_REQUIRED)
    expect(error.status).toBe(401)
    expect(error.apiMessage).toBe('User authentication is required for confidential intent quotes')
    expect(error.message).toMatch(/partner API key/)
    expect(error.message).toMatch(/confidential: false/)
    expect(fetch.callsTo('quote')).toHaveLength(1)
    expect(fetch.callsTo('quote')[0].body.confidentiality).toBe('basic')
    nothingSent(account, fetch)
  })

  test('an authenticated default that gets the 401 (e.g. a proxy without a key) is not downgraded either', async () => {
    const { protocol, fetch } = setup({ api: { quote: () => httpError(401, CONFIDENTIAL_401) } })
    await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toBeInstanceOf(ConfidentialSwapError)
    expect(fetch.callsTo('quote')).toHaveLength(1)
  })

  test('a quoteProvider that relays the 401 is mapped too', async () => {
    const quoteProvider = async () => { throw Object.assign(new Error('User authentication is required for confidential intent quotes'), { status: 401 }) }
    const { protocol } = setup({ config: { quoteProvider } })
    await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ name: 'ConfidentialSwapError', reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED' })
  })

  test('a 401 on a public quote stays a plain API error', async () => {
    const { protocol } = setup({ api: { quote: () => httpError(401, { message: 'Invalid API key' }) } })
    const error = await protocol.quoteSwidge({ ...EXACT_IN, confidential: false }).catch(e => e)
    expect(error).toBeInstanceOf(OneClickApiError)
    expect(error).not.toBeInstanceOf(ConfidentialSwapError)
  })

  test('a 401 unrelated to confidentiality on a confidential quote stays a plain API error', async () => {
    const { protocol } = setup({ api: { quote: () => httpError(401, { message: 'Invalid API key' }) } })
    await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toBeInstanceOf(OneClickApiError)
  })

  test('S1: a confidential request answered with a public quote is refused', async () => {
    const quote = (request) => signQuote({ ...echoQuote(LIVE, request, { sign: false }), quoteRequest: { ...echoQuote(LIVE, request, { sign: false }).quoteRequest, confidentiality: 'public' } })
    const { protocol, account, fetch } = setup({ api: { quote } })
    const error = await protocol.swidge(EXACT_IN).catch(e => e)
    expect(error).toBeInstanceOf(QuoteVerificationError)
    expect(error.reason).toBe('QUOTE_MISMATCH')
    nothingSent(account, fetch)
  })

  test('the live keyless public quote is signed by 1Click and echoes "public" (fixture c_none)', () => {
    const live = loadFixture('quote-dry-public-keyless.json')
    expect(verifyQuoteSignature(live, DEFAULT_QUOTE_SIGNING_PUBLIC_KEY)).toBe(true)
    expect(live.quoteRequest.confidentiality).toBe('public')
  })

  test('the swidge result says whether the swap is confidential', async () => {
    const confidential = await setup().protocol.swidge(EXACT_IN)
    expect(confidential).toMatchObject({ confidential: true, confidentiality: 'basic' })

    clearUsedDeposits()
    const open = await setup().protocol.swidge({ ...EXACT_IN, confidential: false })
    expect(open).toMatchObject({ confidential: false, confidentiality: 'public' })
  })
})

describe('swap types (D8)', () => {
  test('EXACT_INPUT and EXACT_OUTPUT follow from the amount option; matching explicit types are accepted', async () => {
    const { protocol, fetch } = setup()
    await protocol.quoteSwidge(EXACT_IN)
    await protocol.quoteSwidge(EXACT_OUT)
    await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'EXACT_INPUT' })
    await protocol.quoteSwidge({ ...EXACT_OUT, swapType: 'EXACT_OUTPUT' })
    expect(fetch.callsTo('quote').map(c => c.body.swapType)).toEqual(['EXACT_INPUT', 'EXACT_OUTPUT', 'EXACT_INPUT', 'EXACT_OUTPUT'])
  })

  test.each([
    ['ANY_INPUT', { ...EXACT_IN, swapType: 'ANY_INPUT' }, /not supported/],
    ['EXACT_OUTPUT with fromTokenAmount', { ...EXACT_IN, swapType: 'EXACT_OUTPUT' }, /does not match/],
    ['EXACT_INPUT with toTokenAmount', { ...EXACT_OUT, swapType: 'EXACT_INPUT' }, /does not match/],
    ['FLEX_INPUT with toTokenAmount', { ...EXACT_OUT, swapType: 'FLEX_INPUT' }, /needs 'fromTokenAmount'/],
    ['an unknown type', { ...EXACT_IN, swapType: 'LIMIT' }, /must be/]
  ])('rejects %s with ValueError before any request', async (_, options, pattern) => {
    const { protocol, fetch } = setup()
    const error = await protocol.quoteSwidge(options).catch(e => e)
    expect(error).toBeInstanceOf(ValueError)
    expect(error.message).toMatch(pattern)
    expect(fetch.callsTo('quote')).toHaveLength(0)
  })

  test.each([['ANY_INPUT', /not supported/], ['EXACT_OUTPUT', /only accepts/], [7, /only accepts/]])('rejects the swapType configuration %p', (swapType, pattern) => {
    expect(() => new NearIntentsSwidgeProtocol(undefined, { swapType })).toThrow(pattern)
  })

  test('a FLEX_INPUT configuration applies to exact-in swaps; exact-out stays EXACT_OUTPUT; a call can opt out', async () => {
    const { protocol, fetch } = setup({ config: { swapType: 'FLEX_INPUT' } })
    const flex = await protocol.quoteSwidge(EXACT_IN)
    await protocol.quoteSwidge(EXACT_OUT)
    await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'EXACT_INPUT' })
    expect(fetch.callsTo('quote').map(c => c.body.swapType)).toEqual(['FLEX_INPUT', 'EXACT_OUTPUT', 'EXACT_INPUT'])
    expect(flex.swapType).toBe('FLEX_INPUT')
  })

  test('a FLEX_INPUT quote exposes minAmountIn (amount minus slippage) and the swidge deposits amountIn', async () => {
    const quote = (request) => echoQuote(request.dry ? 'quote-dry-base-usdc-arb-usdc.json' : LIVE, request, { quote: { minAmountIn: '4950000' } })
    const { protocol, account } = setup({ api: { quote } })

    const quoted = await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })
    expect(quoted).toMatchObject({ swapType: 'FLEX_INPUT', fromTokenAmount: 5_000_000n, minAmountIn: 4_950_000n })

    const result = await protocol.swidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })
    expect(account.transfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DEPOSIT_ADDRESS, amount: 5_000_000n })
    expect(result).toMatchObject({ swapType: 'FLEX_INPUT', minAmountIn: 4_950_000n, fromTokenAmount: 5_000_000n })
  })

  test('S1: a FLEX_INPUT quote with minAmountIn above amountIn is refused', async () => {
    const { protocol } = setup({ api: { quote: (r) => echoQuote(LIVE, r, { quote: { minAmountIn: '5000001' } }) } })
    await expect(protocol.swidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })).rejects.toMatchObject({ reason: 'QUOTE_MISMATCH' })
  })

  test('S1: a FLEX_INPUT quote whose amountIn differs from the request is refused', async () => {
    const { protocol } = setup({ api: { quote: (r) => echoQuote(LIVE, r, { quote: { amountIn: '4000000' } }) } })
    await expect(protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })).rejects.toMatchObject({ reason: 'QUOTE_MISMATCH' })
  })

  test('FLEX_INPUT keeps the confidential default; only an explicit confidential: false makes it public', async () => {
    const { protocol, fetch } = setup()
    await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })
    await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT', confidential: false })
    expect(fetch.callsTo('quote').map(c => c.body.confidentiality)).toEqual(['basic', 'public'])
  })

  test.each([
    ['400 naming FLEX_INPUT', 400, 'FLEX_INPUT swap type is not supported for confidential quotes'],
    ['422 naming confidentiality', 422, 'confidentiality basic cannot be combined with this swap type']
  ])('a 1Click rejection of FLEX_INPUT + confidential (%s) throws a typed error', async (_, status, message) => {
    const { protocol, fetch, account } = setup({ api: { quote: () => httpError(status, { message, correlationId: 'c-1' }) } })

    const error = await protocol.swidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' }).catch(e => e)

    expect(error).toBeInstanceOf(ConfidentialSwapError)
    expect(error.reason).toBe(ConfidentialSwapErrorReason.FLEX_INPUT_UNSUPPORTED)
    expect(error.correlationId).toBe('c-1')
    expect(error.message).toMatch(/confidential: false/)
    expect(fetch.callsTo('quote')).toHaveLength(1)
    nothingSent(account, fetch)
  })

  test('an unrelated 400 on a confidential FLEX_INPUT quote keeps the normal mapping', async () => {
    const { protocol } = setup({ api: { quote: () => httpError(400, { message: 'Amount is too low for bridge' }) } })
    const error = await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' }).catch(e => e)
    expect(error).not.toBeInstanceOf(ConfidentialSwapError)
    expect(error.message).toMatch(/too low/)
  })

  describe('FLEX_INPUT status and refunds', () => {
    function flexStatus (status, swapDetails = {}) {
      const fixture = loadFixture('status-pending-deposit.json')
      return {
        ...fixture,
        status,
        swapDetails: { ...fixture.swapDetails, ...swapDetails },
        quoteResponse: {
          ...fixture.quoteResponse,
          quoteRequest: { ...fixture.quoteResponse.quoteRequest, swapType: 'FLEX_INPUT' },
          quote: { ...fixture.quoteResponse.quote, amountIn: '5000000', minAmountIn: '4950000', deadline: new Date(Date.now() + 3_600_000).toISOString() }
        }
      }
    }

    test('an incomplete FLEX_INPUT deposit requires minAmountIn, not amountIn', async () => {
      const { protocol } = setup({ api: { status: () => flexStatus('INCOMPLETE_DEPOSIT', { depositedAmount: '4000000' }) } })
      const status = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)
      expect(status).toMatchObject({ status: 'action-required', swapType: 'FLEX_INPUT', minAmountIn: 4_950_000n, depositedAmount: 4_000_000n })
      expect(status.actionRequired).toMatchObject({ requiredAmount: 4_950_000n, shortfall: 950_000n })
    })

    test('a FLEX_INPUT refund of a deposit below minAmountIn says why', async () => {
      const { protocol } = setup({ api: { status: () => flexStatus('REFUNDED', { depositedAmount: '4000000', refundedAmount: '4000000', refundReason: undefined }) } })
      const status = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)
      expect(status).toMatchObject({ status: 'refunded', refundedAmount: 4_000_000n, refundReason: 'DEPOSIT_BELOW_MIN_AMOUNT_IN' })
    })

    test('1Click refund reasons are kept; deposits from minAmountIn up are not labelled', async () => {
      const keep = setup({ api: { status: () => flexStatus('REFUNDED', { depositedAmount: '4000000', refundReason: 'DEADLINE_EXCEEDED' }) } })
      expect((await keep.protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).refundReason).toBe('DEADLINE_EXCEEDED')

      const enough = setup({ api: { status: () => flexStatus('REFUNDED', { depositedAmount: '4950000', refundReason: undefined }) } })
      expect((await enough.protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).refundReason).toBeUndefined()
    })

    test('a partial FLEX_INPUT deposit above minAmountIn completes normally', async () => {
      const { protocol } = setup({ api: { status: () => flexStatus('SUCCESS', { depositedAmount: '4960000' }) } })
      expect(await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).toMatchObject({ status: 'completed', depositedAmount: 4_960_000n })
    })
  })
})

describe('memo guard on TON (D11)', () => {
  const tonAccount = (extra = {}) => createAccount({ className: 'WalletAccountTon', address: TON_ADDRESS, fee: 5_000_000n, hash: 'ton-hash', ...extra })
  const TON_JETTON = { fromToken: TON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }
  const TON_NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000_000n, recipient: EVM_ADDRESS }

  test('no memo: a TON jetton deposit is a plain transfer (token, recipient, amount only)', async () => {
    const account = tonAccount()
    const { protocol, fetch } = setup({ account, api: { quote: (r) => echoQuote(TON_USDT_LIVE, r) } })
    const result = await protocol.swidge(TON_JETTON)
    expect(account.transfer.mock.calls[0]).toEqual([{ token: TON_USDT, recipient: expect.any(String), amount: 5_000_000n }])
    expect(fetch.callsTo('submit')[0].body).not.toHaveProperty('memo')
    expect(result.depositMemo).toBeUndefined()
  })

  test('memo present: a native TON deposit carries it as the comment, in the estimate and the send', async () => {
    const account = tonAccount()
    const { protocol } = setup({ account, api: { quote: (r) => echoQuote(TON_LIVE, r, { quote: { depositMemo: 'deposit-42' } }) } })
    await protocol.swidge(TON_NATIVE)
    expect(account.quoteSendTransaction).toHaveBeenLastCalledWith({ to: TON_DEPOSIT, value: 5_000_000_000n, body: 'deposit-42' })
    expect(account.sendTransaction).toHaveBeenCalledWith({ to: TON_DEPOSIT, value: 5_000_000_000n, body: 'deposit-42' })
  })

  test.each([
    ['a TON jetton', () => tonAccount(), TON_JETTON, TON_USDT_LIVE, undefined],
    ['a Tron token', () => createAccount({ className: 'WalletAccountTron', address: TRON_ADDRESS }), { fromToken: TRON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }, LIVE, TRON_DEPOSIT],
    ['Solana', () => createAccount({ className: 'WalletAccountSolana', address: SOL_ADDRESS }), { fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 10n ** 8n, recipient: EVM_ADDRESS }, LIVE, SOL_DEPOSIT]
  ])('memo present on a chain where it cannot be attached (%s): throws before sending', async (_, makeAccount, options, fixture, depositAddress) => {
    const account = makeAccount()
    const quote = (r) => echoQuote(fixture, r, { quote: { depositMemo: '777', ...(depositAddress ? { depositAddress } : {}) } })
    const { protocol, fetch } = setup({ account, api: { quote } })
    const error = await protocol.swidge(options).catch(e => e)
    expect(error).toBeInstanceOf(ValueError)
    expect(error.message).toMatch(/memo/)
    nothingSent(account, fetch)
  })
})

/** Gasless and smart account mocks (D18), shaped like the published packages. */
function erc4337Account ({ mode = 'token', paymasterToken = BASE_USDC, fee = 30_000n, paymasterBalance = 10n ** 12n, ...rest } = {}) {
  const account = createAccount({ className: 'WalletAccountEvmErc4337', fee, hash: USER_OP_HASH, ...rest })
  account.getUserOperationReceipt = jest.fn(async () => null)
  account.getPaymasterTokenBalance = jest.fn(async () => paymasterBalance)
  account._config = {
    chainId: 8453,
    ...(mode === 'native' ? { useNativeCoins: true } : {}),
    ...(mode === 'sponsored' ? { isSponsored: true } : {}),
    ...(mode === 'token' ? { paymasterToken: { address: paymasterToken } } : {})
  }
  return account
}

function solanaGaslessAccount ({ fee = 20_000n, paymasterBalance = 10n ** 12n, ...rest } = {}) {
  const account = createAccount({ className: 'WalletAccountSolanaGasless', address: SOL_ADDRESS, fee, hash: 'sol-signature', ...rest })
  account.getPaymasterTokenBalance = jest.fn(async () => paymasterBalance)
  account._paymaster = { getPaymentInstruction: jest.fn() }
  account._config = { paymasterToken: { address: SOL_USDC } }
  return account
}

function tonGaslessAccount ({ fee = 40_000n, ...rest } = {}) {
  const account = createAccount({ className: 'WalletAccountTonGasless', address: TON_ADDRESS, fee, hash: 'ton-hash', ...rest })
  account.getPaymasterTokenBalance = jest.fn(async () => 10n ** 12n)
  account._tonApiClient = { gasless: {} }
  account._config = { paymasterToken: { address: TON_USDT } }
  account.sendTransaction = jest.fn(async () => { throw new Error('Method not supported on ton gasless.') })
  account.quoteSendTransaction = jest.fn(async () => { throw new Error('Method not supported on ton gasless.') })
  return account
}

function tronGasfreeAccount ({ fee = 1_000_000n, ...rest } = {}) {
  const account = createAccount({ className: 'WalletAccountTronGasfree', address: TRON_ADDRESS, fee, hash: 'gasfree-transfer-id', ...rest })
  account._getGasfreeAccount = jest.fn()
  account._config = { gasFreeProvider: 'https://gasfree.example' }
  account.sendTransaction = jest.fn(async () => { throw new Error('unsupported') })
  return account
}

describe('gasless and smart accounts (D18)', () => {
  describe('detection by duck-typing', () => {
    test.each([
      ['ERC-4337 paying in a token', () => erc4337Account(), { kind: 'evm-erc-4337', feeMode: 'token', feeToken: BASE_USDC, hashType: 'user-operation' }],
      ['ERC-4337 sponsored', () => erc4337Account({ mode: 'sponsored' }), { kind: 'evm-erc-4337', feeMode: 'sponsored' }],
      ['ERC-4337 with native coins', () => erc4337Account({ mode: 'native' }), { kind: 'evm-erc-4337', feeMode: 'native' }],
      ['Solana gasless', () => solanaGaslessAccount(), { kind: 'solana-gasless', feeMode: 'token', feeToken: SOL_USDC, nativeSends: true }],
      ['TON gasless', () => tonGaslessAccount(), { kind: 'ton-gasless', feeMode: 'token', feeToken: TON_USDT, nativeSends: false }],
      ['Tron gas-free', () => tronGasfreeAccount(), { kind: 'tron-gasfree', feeMode: 'token', feeToken: 'source-token', nativeSends: false, hashType: 'gasfree-transfer' }],
      ['a standard account', () => createAccount(), { kind: 'standard', feeMode: 'native', hashType: 'transaction' }],
      ['an unknown gasless account', () => Object.assign(createAccount(), { getPaymasterTokenBalance: jest.fn() }), { kind: 'gasless', feeMode: 'token', feeToken: undefined }]
    ])('%s', (_, make, expected) => {
      expect(getAccountFeeProfile(make())).toMatchObject(expected)
    })

    test('works through a policy Proxy, without class identity', () => {
      const proxy = new Proxy(erc4337Account(), {})
      expect(getAccountFeeProfile(proxy)).toMatchObject({ kind: 'evm-erc-4337', feeMode: 'token' })
    })

    test('a Proxy whose traps throw on internals degrades safely', () => {
      const target = erc4337Account()
      const proxy = new Proxy(target, { get (t, key) { if (key === '_config') throw new Error('denied'); return t[key] } })
      expect(getAccountFeeProfile(proxy)).toMatchObject({ kind: 'evm-erc-4337', feeMode: 'token', feeToken: undefined })
      expect(getAccountFeeProfile(null)).toMatchObject({ kind: 'standard' })
    })

    test('sameToken compares 0x addresses without case, others exactly', () => {
      expect(sameToken(BASE_USDC.toUpperCase().replace('0X', '0x'), BASE_USDC)).toBe(true)
      expect(sameToken(SOL_USDC, SOL_USDC.toLowerCase())).toBe(false)
      expect(sameToken(undefined, BASE_USDC)).toBe(false)
    })
  })

  describe('ERC-4337 paying the fee in the source token', () => {
    test('M2: the token balance must cover amountIn + token fee; no native gas is needed', async () => {
      const short = setup({ account: erc4337Account({ tokenBalance: 5_000_000n + 30_000n - 1n, balance: 0n }) })
      const error = await short.protocol.swidge(EXACT_IN).catch(e => e)
      expect(error).toBeInstanceOf(SwidgeError)
      expect(error.reason).toBe('INSUFFICIENT_TOKEN_BALANCE')
      expect(error.message).toMatch(/network fee paid in USDC/)
      nothingSent(short.account, short.fetch)

      clearUsedDeposits()
      const enough = setup({ account: erc4337Account({ tokenBalance: 5_000_000n + 30_000n, balance: 0n }) })
      await expect(enough.protocol.swidge(EXACT_IN)).resolves.toBeDefined()
    })

    test('M3: max = token balance - token fee x multiplier', async () => {
      const account = erc4337Account({ tokenBalance: 10_000_000n, fee: 30_000n })
      const { protocol } = setup({ account })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })).resolves.toBe(10_000_000n - 45_000n)
      await expect(protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC, feeMultiplier: 2 })).resolves.toBe(10_000_000n - 60_000n)
      expect(account.quoteTransfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: EVM_ADDRESS, amount: 10_000_000n })
    })

    test('the fee is itemised in the token; the UserOperation hash is not reported to 1Click as a tx hash', async () => {
      const { protocol, fetch } = setup({ account: erc4337Account() })

      const result = await protocol.swidge(EXACT_IN)

      expect(result.networkFeeMode).toBe('token')
      expect(result.fees.find(f => f.type === 'network')).toMatchObject({ amount: 30_000n, token: BASE_USDC_ASSET, description: expect.stringMatching(/paid by the evm-erc-4337 account in USDC/) })
      expect(result).toMatchObject({ hash: USER_OP_HASH, hashType: 'user-operation', transactions: [], depositSubmitted: false })
      expect(result.depositSubmitError.reason).toBe('NOT_A_CHAIN_TX_HASH')
      expect(fetch.callsTo('submit')).toHaveLength(0)
    })

    test('reportDepositTransaction reports the on-chain hash later', async () => {
      const { protocol, fetch } = setup({ account: erc4337Account() })
      const result = await protocol.swidge(EXACT_IN)
      await protocol.reportDepositTransaction(result.id, '0xbundle')
      expect(fetch.callsTo('submit')[0].body).toEqual({ txHash: '0xbundle', depositAddress: DEPOSIT_ADDRESS })

      await protocol.reportDepositTransaction(`${DEPOSIT_ADDRESS}#9`, ' 0xother ')
      expect(fetch.callsTo('submit')[1].body).toEqual({ txHash: '0xother', depositAddress: DEPOSIT_ADDRESS, memo: '9' })

      await expect(protocol.reportDepositTransaction(result.id, '')).rejects.toBeInstanceOf(ValueError)
      await expect(protocol.reportDepositTransaction('', '0x1')).rejects.toBeInstanceOf(ValueError)
    })

    test('reportDepositTransaction: a 1Click rejection is a ValueError, an API failure a ProviderError; neither is retried', async () => {
      const rejected = setup({ api: { submit: () => httpError(400, { message: 'deposit not found' }) } })
      const rejection = await rejected.protocol.reportDepositTransaction(DEPOSIT_ADDRESS, '0xbundle').catch(e => e)
      expect(rejection).toBeInstanceOf(ValueError)
      expect(rejection).toMatchObject({ status: 400, apiMessage: 'deposit not found' })

      const failing = setup({ api: { submit: () => httpError(503, { message: 'down' }) } })
      const failure = await failing.protocol.reportDepositTransaction(DEPOSIT_ADDRESS, '0xbundle').catch(e => e)
      expect(failure).toBeInstanceOf(OneClickApiError)
      expect(failure.status).toBe(503)
      expect(failing.fetch.callsTo('submit')).toHaveLength(1)
    })

    test('the fee cap prices the token fee', async () => {
      const { protocol } = setup({ account: erc4337Account({ fee: 30_000n }) })
      // 30000 / 5e6 = 60 bps.
      await expect(protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 59 })).rejects.toBeInstanceOf(MaximumFeeExceededError)
    })
  })

  describe('ERC-4337 paying the fee in another token', () => {
    const USDT_BASE = '0xfde4c96c8593536e31f229ea8f37b2ada2699bb2'

    test('a native deposit needs balance >= amountIn and paymaster token balance >= fee', async () => {
      const short = setup({ account: erc4337Account({ paymasterToken: USDT_BASE, balance: BASE_NATIVE.fromTokenAmount, paymasterBalance: 29_999n }) })
      const error = await short.protocol.swidge(BASE_NATIVE).catch(e => e)
      expect(error).toBeInstanceOf(SwidgeError)
      expect(error.reason).toBe('INSUFFICIENT_TOKEN_BALANCE')
      expect(error.message).toMatch(/gasless network fee/)
      nothingSent(short.account, short.fetch)

      clearUsedDeposits()
      const enough = setup({ account: erc4337Account({ paymasterToken: USDT_BASE, balance: BASE_NATIVE.fromTokenAmount, paymasterBalance: 30_000n }) })
      await expect(enough.protocol.swidge(BASE_NATIVE)).resolves.toMatchObject({ networkFeeMode: 'token' })
      expect(enough.account.getPaymasterTokenBalance).toHaveBeenCalled()
    })

    test('M3: a native max is the full balance (the fee is not paid in ETH)', async () => {
      const account = erc4337Account({ paymasterToken: USDT_BASE, balance: 10n ** 18n })
      await expect(setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(10n ** 18n)
      expect(account.quoteSendTransaction).not.toHaveBeenCalled()
    })
  })

  describe('ERC-4337 sponsored', () => {
    test('no gas needed: a token deposit with zero native balance goes through; the zero fee passes any cap', async () => {
      const account = erc4337Account({ mode: 'sponsored', fee: 0n, balance: 0n, tokenBalance: 5_000_000n })
      const { protocol } = setup({ account })
      const result = await protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 0 })
      expect(result.networkFeeMode).toBe('sponsored')
      expect(result.fees.find(f => f.type === 'network')).toMatchObject({ amount: 0n, description: expect.stringMatching(/sponsored/) })
    })

    test('the token balance must still cover amountIn', async () => {
      const { protocol } = setup({ account: erc4337Account({ mode: 'sponsored', fee: 0n, tokenBalance: 4_999_999n }) })
      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ reason: 'INSUFFICIENT_TOKEN_BALANCE' })
    })

    test('M3: a native max is the full balance', async () => {
      const account = erc4337Account({ mode: 'sponsored', fee: 0n, balance: 10n ** 18n })
      await expect(setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(10n ** 18n)
    })
  })

  describe('ERC-4337 with native coins', () => {
    test('behaves like a standard account: native gas is checked', async () => {
      const account = erc4337Account({ mode: 'native', fee: 2_000_000_000_000n, balance: 1n })
      const { protocol } = setup({ account })
      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ reason: 'INSUFFICIENT_BALANCE', message: expect.stringMatching(/for gas/) })
    })
  })

  describe('Solana gasless (fee in the paymaster token)', () => {
    const SOL_USDC_SWIDGE = { fromToken: SOL_USDC, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }
    const SOL_NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 10n ** 8n, recipient: EVM_ADDRESS }
    const quote = (r) => echoQuote(LIVE, r, { quote: { depositAddress: SOL_DEPOSIT } })

    test('a USDC deposit paying the fee in USDC needs amountIn + fee in USDC', async () => {
      const short = setup({ account: solanaGaslessAccount({ tokenBalance: 5_019_999n, balance: 0n }), api: { quote } })
      await expect(short.protocol.swidge(SOL_USDC_SWIDGE)).rejects.toMatchObject({ reason: 'INSUFFICIENT_TOKEN_BALANCE' })

      clearUsedDeposits()
      const enough = setup({ account: solanaGaslessAccount({ tokenBalance: 5_020_000n, balance: 0n }), api: { quote } })
      const result = await enough.protocol.swidge(SOL_USDC_SWIDGE)
      expect(result).toMatchObject({ hashType: 'transaction', depositSubmitted: true, networkFeeMode: 'token' })
      expect(result.fees.find(f => f.type === 'network').token).toBe(SOL_USDC_ASSET)
    })

    test('a native SOL deposit needs SOL >= amountIn and the fee in the paymaster token', async () => {
      const account = solanaGaslessAccount({ balance: 10n ** 8n, paymasterBalance: 19_999n })
      const { protocol } = setup({ account, api: { quote } })
      await expect(protocol.swidge(SOL_NATIVE)).rejects.toMatchObject({ reason: 'INSUFFICIENT_TOKEN_BALANCE' })
      nothingSent(account)
    })

    test('M3: max of the fee token reserves the fee; max of SOL is the full balance', async () => {
      const account = solanaGaslessAccount({ tokenBalance: 1_000_000n, balance: 10n ** 9n })
      const { protocol } = setup({ account })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: SOL_USDC })).resolves.toBe(1_000_000n - 30_000n)
      await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(10n ** 9n)
    })
  })

  describe('TON gasless (jettons only, fee in the paymaster jetton)', () => {
    const TON_JETTON = { fromToken: TON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }

    test('a USDT deposit needs amountIn + the USDT fee; it is a plain jetton transfer', async () => {
      const short = setup({ account: tonGaslessAccount({ tokenBalance: 5_039_999n, balance: 0n }), api: { quote: (r) => echoQuote(TON_USDT_LIVE, r) } })
      await expect(short.protocol.swidge(TON_JETTON)).rejects.toMatchObject({ reason: 'INSUFFICIENT_TOKEN_BALANCE' })

      clearUsedDeposits()
      const account = tonGaslessAccount({ tokenBalance: 5_040_000n, balance: 0n })
      const { protocol } = setup({ account, api: { quote: (r) => echoQuote(TON_USDT_LIVE, r) } })
      const result = await protocol.swidge(TON_JETTON)
      expect(account.transfer).toHaveBeenCalledWith({ token: TON_USDT, recipient: expect.any(String), amount: 5_000_000n })
      expect(result.fees.find(f => f.type === 'network')).toMatchObject({ amount: 40_000n, token: TON_USDT_ASSET })
    })

    test('native TON is refused before any quote (the account cannot send it)', async () => {
      const { protocol, fetch } = setup({ account: tonGaslessAccount() })
      const options = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 10n ** 9n, recipient: EVM_ADDRESS }
      await expect(protocol.quoteSwidge(options)).rejects.toThrow(/can only send tokens/)
      await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toBeInstanceOf(ValueError)
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })

    test('a memo on a gasless jetton deposit is refused', async () => {
      const account = tonGaslessAccount()
      const { protocol, fetch } = setup({ account, api: { quote: (r) => echoQuote(TON_USDT_LIVE, r, { quote: { depositMemo: '5' } }) } })
      await expect(protocol.swidge(TON_JETTON)).rejects.toThrow(/memo/)
      nothingSent(account, fetch)
    })
  })

  describe('Tron gas-free (TRC-20 only, fee in the transferred token)', () => {
    const TRON_SWIDGE = { fromToken: TRON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }
    const quote = (r) => echoQuote(LIVE, r, { quote: { depositAddress: TRON_DEPOSIT } })

    test('needs amountIn + fee (incl. activation) in USDT; no TRX needed; the relay id is not submitted', async () => {
      const short = setup({ account: tronGasfreeAccount({ tokenBalance: 5_999_999n, balance: 0n }), api: { quote } })
      await expect(short.protocol.swidge(TRON_SWIDGE)).rejects.toMatchObject({ reason: 'INSUFFICIENT_TOKEN_BALANCE' })

      clearUsedDeposits()
      const { protocol, fetch } = setup({ account: tronGasfreeAccount({ tokenBalance: 6_000_000n, balance: 0n }), api: { quote } })
      const result = await protocol.swidge(TRON_SWIDGE)
      expect(result).toMatchObject({ hash: 'gasfree-transfer-id', hashType: 'gasfree-transfer', depositSubmitted: false, transactions: [] })
      expect(fetch.callsTo('submit')).toHaveLength(0)
    })

    test('M3: max = USDT balance - fee x 1.5', async () => {
      const { protocol } = setup({ account: tronGasfreeAccount({ tokenBalance: 10_000_000n }) })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: TRON_USDT })).resolves.toBe(8_500_000n)
    })

    test('native TRX is refused', async () => {
      const { protocol } = setup({ account: tronGasfreeAccount() })
      await expect(protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 1_000_000n, recipient: EVM_ADDRESS }))
        .rejects.toThrow(/can only send tokens/)
    })
  })

  test('a policy-Proxy-wrapped gasless account is handled the same way', async () => {
    const account = new Proxy(erc4337Account({ tokenBalance: 5_029_999n }), {})
    const { protocol } = setup({ account })
    await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ reason: 'INSUFFICIENT_TOKEN_BALANCE' })
  })
})

describe('read-only accounts (T4)', () => {
  test('quoteSwidge works and estimates the network fee', async () => {
    const account = createAccount({ readOnly: true })
    const quote = await setup({ account }).protocol.quoteSwidge(EXACT_IN)
    expect(quote.fees.find(f => f.type === 'network').amount).toBe(2_000_000_000_000n)
    expect(account.sendTransaction).toBeUndefined()
  })

  test('getMaxSwidgeAmount works (token and native)', async () => {
    const { protocol } = setup({ account: createAccount({ readOnly: true, tokenBalance: 7n, balance: 10n ** 18n }) })
    await expect(protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })).resolves.toBe(7n)
    await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(10n ** 18n - 3_000_000_000_000n)
  })

  test('a read-only gasless account quotes and computes its max too', async () => {
    const account = erc4337Account({ readOnly: true, tokenBalance: 1_000_000n })
    const { protocol } = setup({ account })
    await expect(protocol.quoteSwidge(EXACT_IN)).resolves.toMatchObject({ networkFeeMode: 'token' })
    await expect(protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })).resolves.toBe(955_000n)
  })

  test('swidge throws AccountRequiredError before any request', async () => {
    const { protocol, fetch } = setup({ account: createAccount({ readOnly: true }) })
    await expect(protocol.swidge(EXACT_IN)).rejects.toBeInstanceOf(AccountRequiredError)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('one quote, one send across instances (M6)', () => {
  test('WDK builds a new protocol per getSwidgeProtocol() call: a reused quote is still refused', async () => {
    let cached
    const quoteProvider = async (request) => { cached ??= echoQuote(LIVE, request); return cached }
    const account = createAccount()

    await setup({ account, config: { quoteProvider } }).protocol.swidge(EXACT_IN)
    const error = await setup({ account, config: { quoteProvider } }).protocol.swidge(EXACT_IN).catch(e => e)

    expect(error).toBeInstanceOf(QuoteAlreadyUsedError)
    expect(account.transfer).toHaveBeenCalledTimes(1)
  })

  test('concurrent swidges from two instances send once', async () => {
    let cached
    const quoteProvider = async (request) => { cached ??= echoQuote(LIVE, request); return cached }
    const account = createAccount()
    const a = setup({ account, config: { quoteProvider } }).protocol
    const b = setup({ account, config: { quoteProvider } }).protocol

    const results = await Promise.allSettled([a.swidge(EXACT_IN), b.swidge(EXACT_IN)])
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect(account.transfer).toHaveBeenCalledTimes(1)
  })

  describe('registry bounds', () => {
    test('entries live until the quote deadline + 1 h', () => {
      const now = Date.now()
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now)

      expect(markDepositUsed('addr-1', now + 60_000)).toBe(true)
      expect(markDepositUsed('addr-1', now + 60_000)).toBe(false)

      clock.mockReturnValue(now + 60_000 + USED_DEPOSIT_GRACE_MS - 1)
      expect(isDepositUsed('addr-1')).toBe(true)

      clock.mockReturnValue(now + 60_000 + USED_DEPOSIT_GRACE_MS)
      expect(isDepositUsed('addr-1')).toBe(false)
      expect(usedDepositCount()).toBe(0)
    })

    test('a missing or past deadline still keeps the entry for 1 h', () => {
      const now = Date.now()
      const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
      markDepositUsed('addr-2', NaN)
      markDepositUsed('addr-3', now - 10_000)
      clock.mockReturnValue(now + USED_DEPOSIT_GRACE_MS - 1)
      expect(isDepositUsed('addr-2') && isDepositUsed('addr-3')).toBe(true)
    })

    test(`holds at most ${MAX_USED_DEPOSITS} entries, dropping those closest to expiry first`, () => {
      const now = Date.now()
      jest.spyOn(Date, 'now').mockReturnValue(now)
      for (let i = 0; i < MAX_USED_DEPOSITS; i++) markDepositUsed(`a${i}`, now + 1_000_000 + i)
      expect(usedDepositCount()).toBe(MAX_USED_DEPOSITS)

      markDepositUsed('newest', now + 10_000_000)
      expect(usedDepositCount()).toBe(MAX_USED_DEPOSITS)
      expect(isDepositUsed('a0')).toBe(false)
      expect(isDepositUsed('a1')).toBe(true)
      expect(isDepositUsed('newest')).toBe(true)
    })
  })
})

describe('app fee cap (K6; docs: 500 bps total including 1Click\'s share)', () => {
  const fees = (total) => [{ recipient: 'fees.near', fee: total }]

  describe('pure keyless mode: 1Click adds 25 bps, so app fees may total at most 475 bps', () => {
    test.each([474, 475])('%i bps is accepted and sent', async (total) => {
      const { protocol, fetch } = keyless({ config: { appFees: fees(total) } })
      await protocol.quoteSwidge(EXACT_IN)
      expect(fetch.callsTo('quote')[0].body.appFees).toEqual(fees(total))
    })

    test('476 bps is a ValueError at construction, before any request', () => {
      const fetch = createFakeApi()
      jest.spyOn(globalThis, 'fetch').mockImplementation(fetch)
      expect(() => new NearIntentsSwidgeProtocol(createAccount(), { appFees: fees(476) }))
        .toThrow(/without an API key 1Click adds 25 bps .*at most 475 bps/)
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })

    test('the limit counts the sum of all app fees', () => {
      expect(() => new NearIntentsSwidgeProtocol(createAccount(), {
        appFees: [{ recipient: 'a.near', fee: 400 }, { recipient: 'b.near', fee: 76 }]
      })).toThrow(ValueError)
    })
  })

  describe('authenticated path: at most 500 bps locally, 1Click enforces its share', () => {
    test.each([
      ['apiKey', { apiKey: SECRET_KEY }],
      ['baseUrl', { baseUrl: 'https://proxy.example.com' }],
      ['quoteProvider', { quoteProvider: async () => ({}) }]
    ])('500 bps is accepted with %s, 501 is a ValueError', (_, config) => {
      expect(() => new NearIntentsSwidgeProtocol(createAccount(), { ...config, appFees: fees(500) })).not.toThrow()
      expect(() => new NearIntentsSwidgeProtocol(createAccount(), { ...config, appFees: fees(501) })).toThrow(/at most 500 bps/)
    })

    test('500 bps is sent behind a proxy baseUrl with a custom fetch; 501 is refused', async () => {
      const { protocol, fetch } = setup({ config: { appFees: fees(500) } })
      await protocol.quoteSwidge(EXACT_IN)
      expect(fetch.callsTo('quote')[0].body.appFees).toEqual(fees(500))
      expect(() => setup({ config: { appFees: fees(501) } })).toThrow(ValueError)
    })
  })

  describe('a custom fetch alone is keyless (D8a): cap 475 bps', () => {
    test('475 bps is accepted and sent; 476 is a ValueError at construction', async () => {
      const { protocol, fetch } = keylessFetch({ config: { appFees: fees(475) } })
      await protocol.quoteSwidge(EXACT_IN)
      expect(fetch.callsTo('quote')[0].body.appFees).toEqual(fees(475))
      expect(() => keylessFetch({ config: { appFees: fees(476) } })).toThrow(/at most 475 bps/)
    })
  })

  describe('affiliate fee description matches the auth mode', () => {
    const affiliate = (quote) => quote.fees.find(f => f.type === 'affiliate')

    test('keyless: says 1Click echoes half and the split is unconfirmed', async () => {
      const { protocol } = keyless({ config: { appFees: fees(50) } })
      const fee = affiliate(await protocol.quoteSwidge(EXACT_IN))
      expect(fee.description).toMatch(/50 bps for fees\.near/)
      expect(fee.description).toMatch(/echoes half of it in the quote/)
      expect(fee.description).toMatch(/not yet confirmed/)
      expect(fee.description).not.toMatch(/paid in full/)
    })

    test('authenticated: 50/50 split by default, per 1Click docs and not yet confirmed', async () => {
      const { protocol } = keyless({ config: { apiKey: SECRET_KEY, appFees: fees(50) } })
      const fee = affiliate(await protocol.quoteSwidge(EXACT_IN))
      expect(fee.description).toMatch(/50 bps for fees\.near/)
      expect(fee.description).toMatch(/50\/50 by default/)
      expect(fee.description).toMatch(/per 1Click docs \(to be confirmed in the mainnet test\)/)
      expect(fee.description).not.toMatch(/paid in full/)
    })
  })

  describe('a 1Click 400 about the fees maps to a clear ValueError', () => {
    const FEE_400 = { message: 'Total fee exceeds the maximum of 500 bps', correlationId: 'c-fee' }

    test('keyed: names the total and the split rule, keeps the 1Click message', async () => {
      const { protocol, fetch } = setup({ config: { appFees: fees(490) }, api: { quote: () => httpError(400, FEE_400) } })

      const error = await protocol.quoteSwidge(EXACT_IN).catch(e => e)

      expect(error).toBeInstanceOf(OneClickRequestError)
      expect(error).toBeInstanceOf(ValueError)
      expect(error.status).toBe(400)
      expect(error.message).toMatch(/rejected the 'appFees' \(total 490 bps; with an API key 1Click takes its share from the app fee/)
      expect(error.message).toContain(FEE_400.message)
      expect(error.message).toContain('c-fee')
      expect(fetch.callsTo('quote')).toHaveLength(1)
    })

    test('keyless: names the 25 bps addition and the 475 bps limit', async () => {
      const { protocol } = keyless({ config: { appFees: fees(475) }, api: { quote: () => httpError(400, FEE_400) } })
      const error = await protocol.quoteSwidge(EXACT_IN).catch(e => e)
      expect(error).toBeInstanceOf(OneClickRequestError)
      expect(error.message).toMatch(/total 475 bps; without an API key 1Click adds 25 bps .*at most 475 bps/)
    })

    test('a fee message without app fees in the request keeps the generic mapping', async () => {
      const { protocol } = setup({ api: { quote: () => httpError(400, FEE_400) } })
      const error = await protocol.quoteSwidge(EXACT_IN).catch(e => e)
      expect(error).toBeInstanceOf(OneClickRequestError)
      expect(error.message).not.toMatch(/appFees/)
    })

    test('an amount-too-low message that mentions fees stays an amount error', async () => {
      const { protocol } = setup({
        config: { appFees: fees(50) },
        api: { quote: () => httpError(400, { message: 'Amount is too low to cover fees', correlationId: 'c-2' }) }
      })
      const error = await protocol.quoteSwidge(EXACT_IN).catch(e => e)
      expect(error.message).toMatch(/amount is too low/i)
      expect(error.message).not.toMatch(/appFees/)
    })
  })
})
