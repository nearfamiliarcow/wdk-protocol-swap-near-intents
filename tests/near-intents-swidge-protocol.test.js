import { inspect } from 'util'

import { describe, expect, jest, test } from '@jest/globals'

import {
  AccountRequiredError,
  BridgeError,
  InvalidTokenError,
  MaximumFeeExceededError,
  NoSuchElementError,
  ProviderError,
  ReadOnlyAccountRequiredError,
  SwapError,
  SwidgeError,
  SwidgeProtocol,
  ValueError
} from '@tetherto/wdk-wallet/protocols'
import { DisposalError } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol, { OneClickApiError, OneClickRequestError } from '../index.js'
import { decodeSwidgeId, encodeSwidgeId } from '../src/near-intents-swidge-protocol.js'
import { clearUsedDeposits } from '../src/deposit-registry.js'

import {
  ARB_USDC,
  AUTH_PROXY,
  ARB_USDC_ASSET,
  BASE_ETH_ASSET,
  BASE_USDC,
  BASE_USDC_ASSET,
  BTC_ADDRESS,
  BTC_ASSET,
  EVM_ADDRESS,
  SECRET_KEY,
  SOL_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  TON_ADDRESS,
  TON_NATIVE_ASSET,
  TON_USDT,
  TON_USDT_ASSET,
  createAccount,
  createFakeApi,
  echoQuote,
  httpError,
  jsonResponse,
  loadFixture
} from './helpers.js'

const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
const EXACT_OUT = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n }

function setup ({ account = createAccount(), api = {}, config = {} } = {}) {
  const fetch = createFakeApi(api)
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch, baseUrl: AUTH_PROXY, retryDelayMs: 1, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, ...config })
  return { protocol, fetch, account }
}

function statusResponse (status, { swapDetails = {}, quote = {}, quoteRequest = {} } = {}) {
  const fixture = loadFixture('status-pending-deposit.json')
  return {
    ...fixture,
    status,
    swapDetails: { ...fixture.swapDetails, ...swapDetails },
    quoteResponse: {
      ...fixture.quoteResponse,
      quoteRequest: { ...fixture.quoteResponse.quoteRequest, ...quoteRequest },
      quote: { ...fixture.quoteResponse.quote, deadline: new Date(Date.now() + 3_600_000).toISOString(), ...quote }
    }
  }
}

class PolicyViolationError extends Error {
  constructor (message) {
    super(message)
    this.name = 'PolicyViolationError'
  }
}

describe('NearIntentsSwidgeProtocol', () => {
  describe('construction and configuration', () => {
    test('extends SwidgeProtocol (A1)', () => {
      const { protocol } = setup()
      expect(protocol).toBeInstanceOf(SwidgeProtocol)
      expect(NearIntentsSwidgeProtocol.prototype instanceof SwidgeProtocol).toBe(true)
    })

    test('can be built without an account', () => {
      expect(() => new NearIntentsSwidgeProtocol()).not.toThrow()
    })

    test('never keeps the api key in _config, JSON or inspection output (K4)', () => {
      const config = { apiKey: SECRET_KEY, fetch: createFakeApi(), appName: 'demo' }
      const protocol = new NearIntentsSwidgeProtocol(createAccount(), config)

      expect(protocol._config.apiKey).toBeUndefined()
      expect(JSON.stringify(protocol)).not.toContain(SECRET_KEY)
      expect(inspect(protocol, { depth: 10, showHidden: true })).not.toContain(SECRET_KEY)
      expect(protocol._client.hasApiKey).toBe(true)
      expect(config.apiKey).toBe(SECRET_KEY)
    })

    test.each([
      ['a null config', null],
      ['an empty api key', { apiKey: '' }],
      ['a bad base url', { baseUrl: 'nope' }],
      ['a non-function quoteProvider', { quoteProvider: {} }],
      ['a non-function fetch', { fetch: 'x' }],
      ['an appName with nothing valid', { appName: '???' }],
      ['app fees above 500 bps', { appFees: [{ recipient: 'a.near', fee: 501 }] }],
      ['keyless app fees above 475 bps', { appFees: [{ recipient: 'a.near', fee: 476 }] }],
      ['a slippage of 1', { defaultSlippage: 1 }],
      ['a negative slippage', { defaultSlippage: -0.01 }],
      ['a zero deadline', { deadlineMs: 0 }],
      ['a fractional quoteWaitingTimeMs', { quoteWaitingTimeMs: 1.5 }],
      ['a negative token cache ttl', { tokenCacheTtlMs: -1 }],
      ['a non-boolean confidential', { confidential: 'yes' }],
      ['a negative fee cap', { maxNetworkFeeBps: -1 }],
      ['a string fee cap', { maxProtocolFeeBps: '10' }]
    ])('throws ValueError for %s', (_, config) => {
      expect(() => new NearIntentsSwidgeProtocol(createAccount(), config)).toThrow(ValueError)
    })
  })

  describe('auth modes (D3) and referral (D4)', () => {
    test('none: no key header, default base url, referral tether-wdk', async () => {
      const { protocol, fetch } = setup({ config: { baseUrl: undefined } })

      await protocol.quoteSwidge(EXACT_IN)

      for (const call of fetch.calls) {
        expect(call.origin).toBe('https://1click.chaindefuser.com')
        expect(call.headers['X-API-Key']).toBeUndefined()
      }
      expect(fetch.callsTo('quote')[0].body.referral).toBe('tether-wdk')
    })

    test('apiKey: X-API-Key on tokens, quote, deposit-submit and status', async () => {
      const { protocol, fetch } = setup({ config: { apiKey: SECRET_KEY, appName: 'Acme Wallet' } })

      await protocol.swidge(EXACT_IN)
      await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(new Set(fetch.calls.map(c => c.route))).toEqual(new Set(['tokens', 'quote', 'submit', 'status']))
      for (const call of fetch.calls) expect(call.headers['X-API-Key']).toBe(SECRET_KEY)
      expect(fetch.callsTo('quote')[0].body.referral).toBe('acme-wallet-tether-wdk')
    })

    test('baseUrl: every request goes to the proxy', async () => {
      const { protocol, fetch } = setup({ config: { baseUrl: 'https://proxy.example.com/' } })

      await protocol.swidge(EXACT_IN)
      await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      for (const call of fetch.calls) expect(call.origin).toBe('https://proxy.example.com')
      expect(fetch.callsTo('quote')[0].body.referral).toBe('tether-wdk')
    })

    test('quoteProvider: quotes come from the provider with the referral set; the rest goes direct', async () => {
      const quoteProvider = jest.fn(async (request) => echoQuote('quote-live-base-usdc-arb-usdc.json', request))
      const { protocol, fetch, account } = setup({ config: { quoteProvider, apiKey: SECRET_KEY, appName: 'shop' } })

      const result = await protocol.swidge(EXACT_IN)

      expect(quoteProvider).toHaveBeenCalledTimes(1)
      expect(quoteProvider.mock.calls[0][0]).toMatchObject({ dry: false, referral: 'shop-tether-wdk', amount: '5000000' })
      expect(fetch.callsTo('quote')).toHaveLength(0)
      expect(fetch.callsTo('submit')[0].headers['X-API-Key']).toBe(SECRET_KEY)
      expect(account.transfer).toHaveBeenCalledTimes(1)
      expect(result.depositSubmitted).toBe(true)
    })

    test('quoteProvider: dry quotes also go through the provider', async () => {
      const quoteProvider = jest.fn(async (request) => echoQuote('quote-dry-base-usdc-arb-usdc.json', request))
      const { protocol, fetch } = setup({ config: { quoteProvider } })

      await protocol.quoteSwidge(EXACT_IN)

      expect(quoteProvider.mock.calls[0][0].dry).toBe(true)
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })

    test('quoteProvider: the request it receives is a copy', async () => {
      let received
      const quoteProvider = jest.fn(async (request) => {
        received = request
        const response = echoQuote('quote-dry-base-usdc-arb-usdc.json', request)
        request.referral = 'tampered'
        return response
      })
      const { protocol } = setup({ config: { quoteProvider } })

      await protocol.quoteSwidge(EXACT_IN)
      expect(received.referral).toBe('tampered')
    })

    test('quoteProvider: a quote without our referral is refused before any deposit', async () => {
      const quoteProvider = jest.fn(async (request) => echoQuote('quote-live-base-usdc-arb-usdc.json', { ...request, referral: undefined }))
      const { protocol, account } = setup({ config: { quoteProvider } })

      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'QuoteVerificationError', reason: 'QUOTE_MISMATCH' })
      expect(account.transfer).not.toHaveBeenCalled()
    })

    test('quoteProvider: a thrown plain error becomes a ProviderError; WDK errors pass through', async () => {
      const failing = setup({ config: { quoteProvider: async () => { throw new Error('backend down') } } }).protocol
      await expect(failing.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ name: 'ProviderError', reason: 'QUOTE_PROVIDER_ERROR', message: expect.stringContaining('backend down') })

      const typed = new ValueError('bad pair')
      const passing = setup({ config: { quoteProvider: async () => { throw typed } } }).protocol
      await expect(passing.quoteSwidge(EXACT_IN)).rejects.toBe(typed)
    })

    test('the referral returned by the API is checked in direct mode too', async () => {
      const { protocol, account } = setup({
        api: { quote: (request) => echoQuote('quote-live-base-usdc-arb-usdc.json', { ...request, referral: 'someone-else' }) }
      })

      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ reason: 'QUOTE_MISMATCH' })
      expect(account.transfer).not.toHaveBeenCalled()
    })

    test('custom fetch: used for every request', async () => {
      const { protocol, fetch } = setup()
      await protocol.getSupportedChains()
      expect(fetch).toHaveBeenCalled()
    })

    test('global fetch is used when no fetch is configured', async () => {
      const fake = createFakeApi()
      const spy = jest.spyOn(globalThis, 'fetch').mockImplementation(fake)
      try {
        const protocol = new NearIntentsSwidgeProtocol(createAccount(), { quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })
        await protocol.quoteSwidge(EXACT_IN)
        expect(spy).toHaveBeenCalled()
      } finally {
        spy.mockRestore()
      }
    })
  })

  describe('quoteSwidge', () => {
    test('quotes an exact-in swidge (A2) and returns the SwidgeQuote shape', async () => {
      const { protocol, fetch, account } = setup()
      const before = Date.now()

      const quote = await protocol.quoteSwidge(EXACT_IN)

      const request = fetch.callsTo('quote')[0].body
      expect(request).toMatchObject({
        dry: true,
        swapType: 'EXACT_INPUT',
        slippageTolerance: 100,
        originAsset: BASE_USDC_ASSET,
        destinationAsset: ARB_USDC_ASSET,
        amount: '5000000',
        depositType: 'ORIGIN_CHAIN',
        recipient: EVM_ADDRESS,
        recipientType: 'DESTINATION_CHAIN',
        refundTo: EVM_ADDRESS,
        refundType: 'ORIGIN_CHAIN',
        referral: 'tether-wdk',
        confidentiality: 'basic'
      })
      expect(request.appFees).toBeUndefined()
      const deadline = Date.parse(request.deadline)
      expect(deadline - before).toBeGreaterThanOrEqual(30 * 60 * 1000 - 50)
      expect(deadline - before).toBeLessThanOrEqual(30 * 60 * 1000 + 1000)

      expect(quote).toMatchObject({
        fromTokenAmount: 5_000_000n,
        toTokenAmount: 4_994_183n,
        toTokenAmountMin: 4_944_241n,
        minAmountIn: 5_000_000n,
        estimatedDuration: 34,
        swapType: 'EXACT_INPUT',
        correlationId: 'f428c837-f6de-4712-ae8a-cec721c0f3a2'
      })
      expect(quote.expiry).toBe(Math.floor(deadline / 1000))

      expect(quote.fees).toEqual([
        { type: 'network', amount: 2_000_000_000_000n, token: BASE_ETH_ASSET, chain: 'base', included: false, description: expect.any(String) },
        { type: 'protocol', amount: 5300n, token: ARB_USDC_ASSET, chain: 'arb', included: true, description: expect.any(String) }
      ])

      expect(account.quoteTransfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: EVM_ADDRESS, amount: 5_000_000n })
      expect(account.sendTransaction).not.toHaveBeenCalled()
      expect(account.transfer).not.toHaveBeenCalled()
    })

    test('quotes an exact-out swidge', async () => {
      const { protocol, fetch } = setup({
        api: { quote: (request) => echoQuote('quote-dry-base-usdc-arb-usdc.json', request, { quote: { amountIn: '4050000', minAmountIn: '4010000', amountOut: '4000000', minAmountOut: '4000000' } }) }
      })

      const quote = await protocol.quoteSwidge(EXACT_OUT)

      expect(fetch.callsTo('quote')[0].body).toMatchObject({ swapType: 'EXACT_OUTPUT', amount: '4000000' })
      expect(quote).toMatchObject({ fromTokenAmount: 4_050_000n, minAmountIn: 4_010_000n, toTokenAmount: 4_000_000n, swapType: 'EXACT_OUTPUT' })
    })

    test('works through the base quoteSwap and quoteBridge wrappers', async () => {
      const { protocol } = setup({ config: { fromChain: 'base' } })

      const swap = await protocol.quoteSwap({ tokenIn: BASE_USDC, tokenOut: 'native', tokenInAmount: 5_000_000n })
      expect(swap.tokenInAmount).toBe(5_000_000n)

      const bridge = await protocol.quoteBridge({ token: BASE_USDC, targetChain: 'arbitrum', recipient: EVM_ADDRESS, amount: 5_000_000n })
      expect(bridge).toEqual({ fee: 2_000_000_000_000n, bridgeFee: 5300n })
    })

    test('bridging maps the same token to its counterpart on the destination chain', async () => {
      const { protocol, fetch } = setup()

      await protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: BASE_USDC, toChain: 'arb', fromTokenAmount: 1_000_000n })
      await protocol.quoteSwidge({ fromToken: 'native', toToken: 'native', toChain: 'arb', fromTokenAmount: 10n ** 15n })

      expect(fetch.callsTo('quote').map(c => c.body.destinationAsset)).toEqual([ARB_USDC_ASSET, 'nep141:arb.omft.near'])
    })

    test('bridging fails with InvalidTokenError when the destination has no counterpart', async () => {
      const { protocol } = setup()
      await expect(protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: BASE_USDC, toChain: 'cardano', fromTokenAmount: 1_000_000n, recipient: 'addr1' })).rejects.toBeInstanceOf(InvalidTokenError)
    })

    test('accepts a FLEX_INPUT swap type', async () => {
      const { protocol, fetch } = setup()
      await protocol.quoteSwidge({ ...EXACT_IN, swapType: 'FLEX_INPUT' })
      expect(fetch.callsTo('quote')[0].body.swapType).toBe('FLEX_INPUT')
    })

    test.each([
      ['FLEX_INPUT with an exact-out amount', { ...EXACT_OUT, swapType: 'FLEX_INPUT' }],
      ['an ANY_INPUT swap type', { ...EXACT_IN, swapType: 'ANY_INPUT' }],
      ['both amounts', { ...EXACT_IN, toTokenAmount: 1n }],
      ['no amount', { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arb' }],
      ['a zero amount', { ...EXACT_IN, fromTokenAmount: 0n }],
      ['a negative amount', { ...EXACT_IN, fromTokenAmount: -5 }],
      ['a fractional amount', { ...EXACT_IN, fromTokenAmount: 1.5 }],
      ['a decimal string amount', { ...EXACT_IN, fromTokenAmount: '1.5' }],
      ['a zero minAmountOut', { ...EXACT_IN, minAmountOut: 0n }],
      ['a slippage of 1.5', { ...EXACT_IN, slippage: 1.5 }],
      ['a string slippage', { ...EXACT_IN, slippage: '0.01' }],
      ['an unknown destination chain', { ...EXACT_IN, toChain: 'spark' }],
      ['an empty recipient', { ...EXACT_IN, recipient: '' }],
      ['an empty refund address', { ...EXACT_IN, refundAddress: '  ' }],
      ['the same asset on both sides', { ...EXACT_IN, toToken: BASE_USDC, toChain: 'base' }],
      ['a non-boolean confidential option', { ...EXACT_IN, confidential: 1 }]
    ])('throws ValueError for %s', async (_, options) => {
      const { protocol, fetch } = setup()
      await expect(protocol.quoteSwidge(options)).rejects.toBeInstanceOf(ValueError)
      expect(fetch.callsTo('quote')).toHaveLength(0)
    })

    test('throws ValueError for non-object options', async () => {
      const { protocol } = setup()
      await expect(protocol.quoteSwidge(null)).rejects.toBeInstanceOf(ValueError)
    })

    test('accepts integer-string and number amounts', async () => {
      const { protocol, fetch } = setup()
      await protocol.quoteSwidge({ ...EXACT_IN, fromTokenAmount: '5000000' })
      await protocol.quoteSwidge({ ...EXACT_IN, fromTokenAmount: 5000000 })
      expect(fetch.callsTo('quote').map(c => c.body.amount)).toEqual(['5000000', '5000000'])
    })

    test('maps the slippage decimal to basis points, with config default and per-call override', async () => {
      const { protocol, fetch } = setup({ config: { defaultSlippage: 0.003 } })
      await protocol.quoteSwidge(EXACT_IN)
      await protocol.quoteSwidge({ ...EXACT_IN, slippage: 0.005 })
      await protocol.quoteSwidge({ ...EXACT_IN, slippage: 0 })
      expect(fetch.callsTo('quote').map(c => c.body.slippageTolerance)).toEqual([30, 50, 0])
    })

    test('confidential by default; off per call or by config (D8)', async () => {
      const a = setup()
      await a.protocol.quoteSwidge(EXACT_IN)
      await a.protocol.quoteSwidge({ ...EXACT_IN, confidential: false })
      expect(a.fetch.callsTo('quote').map(c => c.body.confidentiality)).toEqual(['basic', 'public'])

      const b = setup({ config: { confidential: false } })
      await b.protocol.quoteSwidge(EXACT_IN)
      await b.protocol.quoteSwidge({ ...EXACT_IN, confidential: true })
      expect(b.fetch.callsTo('quote').map(c => c.body.confidentiality)).toEqual(['public', 'basic'])
    })

    test('sends app fees and itemises them as affiliate fees (A4)', async () => {
      const appFees = [{ recipient: 'fees.near', fee: 50 }, { recipient: 'partner.near', fee: 25 }]
      const { protocol, fetch } = setup({ config: { appFees } })

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expect(fetch.callsTo('quote')[0].body.appFees).toEqual(appFees)
      expect(quote.appFeesEchoed).toEqual(appFees)
      expect(quote.fees.filter(f => f.type === 'affiliate')).toEqual([
        { type: 'affiliate', amount: 25_000n, token: BASE_USDC_ASSET, chain: 'base', included: true, description: 'App fee of 50 bps for fees.near.' },
        { type: 'affiliate', amount: 12_500n, token: BASE_USDC_ASSET, chain: 'base', included: true, description: expect.stringContaining('partner.near') }
      ])
    })

    test('forwards quoteWaitingTimeMs when configured', async () => {
      const { protocol, fetch } = setup({ config: { quoteWaitingTimeMs: 3000 } })
      await protocol.quoteSwidge(EXACT_IN)
      expect(fetch.callsTo('quote')[0].body.quoteWaitingTimeMs).toBe(3000)
    })

    test('uses explicit recipient and refund addresses', async () => {
      const { protocol, fetch } = setup()
      await protocol.quoteSwidge({ ...EXACT_IN, recipient: '0x000000000000000000000000000000000000bEEF', refundAddress: '0x000000000000000000000000000000000000cafe' })
      expect(fetch.callsTo('quote')[0].body).toMatchObject({ recipient: '0x000000000000000000000000000000000000bEEF', refundTo: '0x000000000000000000000000000000000000cafe' })
    })

    test('defaults to a same-chain swap when toChain is omitted', async () => {
      const { protocol, fetch } = setup()
      await protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: 'native', fromTokenAmount: 1_000_000n })
      expect(fetch.callsTo('quote')[0].body.destinationAsset).toBe(BASE_ETH_ASSET)
    })

    test('requires a recipient when the destination uses another address format', async () => {
      const { protocol, fetch } = setup()
      await expect(protocol.quoteSwidge({ ...EXACT_IN, toChain: 'solana', toToken: 'native' })).rejects.toThrow(/recipient/)

      await protocol.quoteSwidge({ ...EXACT_IN, toChain: 'solana', toToken: 'native', recipient: SOL_ADDRESS })
      expect(fetch.callsTo('quote')[0].body).toMatchObject({ destinationAsset: 'nep141:sol.omft.near', recipient: SOL_ADDRESS, refundTo: EVM_ADDRESS })
    })

    test('accepts 1Click asset ids and uppercase 0x addresses as tokens', async () => {
      const { protocol, fetch } = setup()
      await protocol.quoteSwidge({ ...EXACT_IN, fromToken: BASE_USDC.toUpperCase().replace('0X', '0x'), toToken: ARB_USDC_ASSET })
      expect(fetch.callsTo('quote')[0].body).toMatchObject({ originAsset: BASE_USDC_ASSET, destinationAsset: ARB_USDC_ASSET })
    })

    test('throws InvalidTokenError for tokens 1Click does not list on the chain', async () => {
      const { protocol } = setup()
      await expect(protocol.quoteSwidge({ ...EXACT_IN, fromToken: '0x0000000000000000000000000000000000000001' })).rejects.toBeInstanceOf(InvalidTokenError)
      await expect(protocol.quoteSwidge({ ...EXACT_IN, toToken: TON_USDT })).rejects.toBeInstanceOf(InvalidTokenError)
      await expect(protocol.quoteSwidge({ ...EXACT_IN, toToken: TON_USDT_ASSET })).rejects.toThrow(/is on chain 'ton'/)
    })

    test('a read-only account can quote (T4)', async () => {
      const account = createAccount({ readOnly: true })
      const { protocol } = setup({ account })

      const quote = await protocol.quoteSwidge(EXACT_IN)

      expect(quote.fromTokenAmount).toBe(5_000_000n)
      expect(quote.fees[0].type).toBe('network')
    })

    test('an account without fee quoting still quotes, without a network fee', async () => {
      const account = createAccount({ readOnly: true })
      delete account.quoteTransfer
      const { protocol } = setup({ account })

      const quote = await protocol.quoteSwidge(EXACT_IN)
      expect(quote.fees.map(f => f.type)).toEqual(['protocol'])
    })

    test('quotes without an account given fromChain, recipient and refundAddress', async () => {
      const fetch = createFakeApi()
      const protocol = new NearIntentsSwidgeProtocol(undefined, { fetch, fromChain: 'base', quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })

      await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toBeInstanceOf(ValueError)
      await expect(protocol.quoteSwidge({ ...EXACT_IN, recipient: EVM_ADDRESS })).rejects.toBeInstanceOf(ReadOnlyAccountRequiredError)

      const quote = await protocol.quoteSwidge({ ...EXACT_IN, recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS })
      expect(quote.fees.map(f => f.type)).toEqual(['protocol'])
    })

    test('throws ValueError without an account or fromChain', async () => {
      const protocol = new NearIntentsSwidgeProtocol(undefined, { fetch: createFakeApi(), quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })
      await expect(protocol.quoteSwidge({ ...EXACT_IN, recipient: EVM_ADDRESS, refundAddress: EVM_ADDRESS })).rejects.toThrow(/fromChain/)
    })

    test('throws SwidgeError when the quoted minimum is below minAmountOut', async () => {
      const { protocol } = setup()

      const error = await protocol.quoteSwidge({ ...EXACT_IN, minAmountOut: 4_944_242n }).catch(e => e)
      expect(error).toBeInstanceOf(SwidgeError)
      expect(error.reason).toBe('COULD_NOT_MET_THRESHOLD')

      await expect(protocol.quoteSwidge({ ...EXACT_IN, minAmountOut: 4_944_241n })).resolves.toBeDefined()
    })

    test('the base quoteSwap wrapper maps SwidgeError to SwapError', async () => {
      const { protocol } = setup({ config: { fromChain: 'base' } })
      await expect(protocol.quoteSwap({ tokenIn: BASE_USDC, tokenOut: 'native', tokenInAmount: 5_000_000n, minAmountOut: 10n ** 30n })).rejects.toBeInstanceOf(SwapError)
    })

    test('the base quoteBridge wrapper maps SwidgeError to BridgeError', async () => {
      const { protocol } = setup({ api: { quote: () => { throw new Error('unused') } } })
      jest.spyOn(protocol, 'quoteSwidge').mockRejectedValue(new SwidgeError('x', { reason: 'SLIPPAGE_TOO_HIGH' }))
      await expect(protocol.quoteBridge({ token: BASE_USDC, targetChain: 'arb', recipient: EVM_ADDRESS, amount: 1n })).rejects.toBeInstanceOf(BridgeError)
    })

    describe('1Click quote errors (E1)', () => {
      test('maps "recipient is not valid" to a clear OneClickRequestError', async () => {
        const body = loadFixture('error-recipient-not-valid.json')
        const { protocol } = setup({ api: { quote: () => httpError(400, body) } })

        const error = await protocol.quoteSwidge({ ...EXACT_IN, recipient: '0x000000000000000000000000000000000000dEaD' }).catch(e => e)

        expect(error).toBeInstanceOf(OneClickRequestError)
        expect(error).toBeInstanceOf(ValueError)
        expect(error.message).toMatch(/rejected the recipient '0x000000000000000000000000000000000000dEaD'.*'arb'/)
        expect(error.status).toBe(400)
        expect(error.correlationId).toBe(body.correlationId)
        expect(error.apiMessage).toBe('recipient is not valid')
        expect(error.cause).toBeInstanceOf(OneClickRequestError)
      })

      test.each([
        ['Amount is too low for bridge, try at least 1000000', /amount is too low for USDC on 'base' -> USDC on 'arb'/],
        ['tokenOut is not valid', /cannot quote USDC on 'base' -> USDC on 'arb'/],
        ['Failed to get quote', /no quote for USDC on 'base' -> USDC on 'arb'\. The amount may be below the route minimum, or the pair may not be supported.*: Failed to get quote/],
        ['Failed to get quote for this route', /cannot quote/],
        ['Incorrect depositMode', /needs a memo deposit \(depositMode MEMO\) for USDC on 'base'.*memo deposit chains are not supported as a source.*: Incorrect depositMode/],
        ['refundTo is not valid', /rejected the refund address/],
        ['Something else', /rejected the quote request for .*Something else/]
      ])('maps %p', async (message, pattern) => {
        const { protocol } = setup({ api: { quote: () => httpError(400, { message, correlationId: 'c-1' }) } })
        const error = await protocol.quoteSwidge(EXACT_IN).catch(e => e)
        expect(error).toBeInstanceOf(OneClickRequestError)
        expect(error.message).toMatch(new RegExp(pattern.source, 'i'))
        expect(error.message).toContain('c-1')
      })

      test('maps the live "Incorrect depositMode" 400 (fixture) to a clear ValueError, raw message kept', async () => {
        const body = loadFixture('error-incorrect-deposit-mode.json')
        const { protocol, account } = setup({ api: { quote: () => httpError(400, body) } })
        const error = await protocol.swidge(EXACT_IN).catch(e => e)
        expect(error).toBeInstanceOf(OneClickRequestError)
        expect(error).toBeInstanceOf(ValueError)
        expect(error.message).toMatch(/memo deposit chains are not supported as a source/)
        expect(error.apiMessage).toBe('Incorrect depositMode')
        expect(error.correlationId).toBe(body.correlationId)
        expect(account.sendTransaction).not.toHaveBeenCalled()
      })

      test('maps a 400 without a message', async () => {
        const { protocol } = setup({ api: { quote: () => httpError(400, '') } })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toThrow(/HTTP 400/)
      })

      test('a 5xx on a quote is a ProviderError and is not retried', async () => {
        const { protocol, fetch } = setup({ api: { quote: () => httpError(503, { message: 'busy' }) } })

        const error = await protocol.quoteSwidge(EXACT_IN).catch(e => e)

        expect(error).toBeInstanceOf(OneClickApiError)
        expect(error).toBeInstanceOf(ProviderError)
        expect(error.status).toBe(503)
        expect(fetch.callsTo('quote')).toHaveLength(1)
      })

      test('a 401 on a quote is a ProviderError with reason UNAUTHORIZED', async () => {
        const { protocol } = setup({ config: { apiKey: SECRET_KEY }, api: { quote: () => httpError(401, { message: 'Unauthorized' }) } })
        const error = await protocol.quoteSwidge(EXACT_IN).catch(e => e)
        expect(error.reason).toBe('UNAUTHORIZED')
        expect(error.message).not.toContain(SECRET_KEY)
      })

      test.each([
        ['no quote object', () => ({ quoteRequest: {} })],
        ['no quoteRequest', (request) => ({ quote: echoQuote('quote-dry-base-usdc-arb-usdc.json', request).quote })],
        ['a non-integer amountOut', (request) => echoQuote('quote-dry-base-usdc-arb-usdc.json', request, { quote: { amountOut: '4.99' } })],
        ['a null body', () => null]
      ])('a quote with %s is a ProviderError', async (_, quote) => {
        const { protocol } = setup({ api: { quote } })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ name: 'QuoteVerificationError', reason: 'INVALID_RESPONSE' })
      })
    })

    describe('source chain (A6)', () => {
      test('is detected from an EVM account provider and cached', async () => {
        const account = createAccount({ chainId: 42161n })
        const { protocol, fetch } = setup({ account })

        await protocol.quoteSwidge({ fromToken: ARB_USDC, toToken: BASE_USDC, toChain: 'base', fromTokenAmount: 1_000_000n })
        await protocol.quoteSwidge({ fromToken: ARB_USDC, toToken: BASE_USDC, toChain: 'base', fromTokenAmount: 1_000_000n })

        expect(fetch.callsTo('quote')[0].body.originAsset).toBe(ARB_USDC_ASSET)
        expect(account._provider.getNetwork).toHaveBeenCalledTimes(1)
      })

      test.each(['base', 'Base', 8453, '8453'])('can be configured as %p', async (fromChain) => {
        const account = createAccount({ chainId: 1n })
        const { protocol, fetch } = setup({ account, config: { fromChain } })

        await protocol.quoteSwidge(EXACT_IN)

        expect(fetch.callsTo('quote')[0].body.originAsset).toBe(BASE_USDC_ASSET)
        expect(account._provider.getNetwork).not.toHaveBeenCalled()
      })

      test('a per-call fromChain overrides the configuration', async () => {
        const { protocol, fetch } = setup({ config: { fromChain: 'eth' } })
        await protocol.quoteSwidge({ ...EXACT_IN, fromChain: 'base' })
        expect(fetch.callsTo('quote')[0].body.originAsset).toBe(BASE_USDC_ASSET)
      })

      test('is detected from a TON account class', async () => {
        const account = createAccount({ className: 'WalletAccountTon', address: TON_ADDRESS })
        const { protocol, fetch } = setup({ account, api: { quote: (r) => echoQuote('quote-live-ton-usdt-arb-usdc.json', r) } })

        await protocol.quoteSwidge({ fromToken: TON_USDT, toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS })

        expect(fetch.callsTo('quote')[0].body).toMatchObject({ originAsset: TON_USDT_ASSET, refundTo: TON_ADDRESS, recipient: EVM_ADDRESS })
      })

      test('throws ValueError when the configured chain does not match the account family', async () => {
        const account = createAccount({ className: 'WalletAccountTon', address: TON_ADDRESS })
        const { protocol } = setup({ account, config: { fromChain: 'base' } })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toThrow(/does not match the account's chain family 'ton'/)

        const evm = setup({ config: { fromChain: 'solana' } }).protocol
        await expect(evm.quoteSwidge({ ...EXACT_IN, fromToken: 'native' })).rejects.toThrow(/chain family 'evm'/)
      })

      test.each([
        ['a chain that is not a source chain (near)', { fromChain: 'near' }, /not supported as a source chain/],
        ['an unknown chain', { fromChain: 'spark' }, /not a chain supported by 1Click/]
      ])('throws ValueError for %s', async (_, config, pattern) => {
        const { protocol } = setup({ account: createAccount({ className: 'Custom' }), config })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toThrow(pattern)
      })

      test('throws ValueError for an EVM chain id 1Click does not support', async () => {
        const { protocol } = setup({ account: createAccount({ chainId: 31337n }) })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toThrow(/chain id 31337/)
      })

      test('throws ValueError for a listed chain id that is not in the live token list', async () => {
        const tokens = loadFixture('tokens.json').filter(t => t.blockchain !== 'base')
        const { protocol } = setup({ api: { tokens: () => tokens } })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toThrow(/not currently listed/)
      })

      test('throws ValueError for an account with no detectable chain and no fromChain', async () => {
        const { protocol } = setup({ account: createAccount({ className: 'Custom' }) })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toThrow(/set the 'fromChain' option/)
      })
    })

    describe('deadlines (D10)', () => {
      test('BTC source chains get 2 hours', async () => {
        const account = createAccount({ className: 'WalletAccountBtc', address: BTC_ADDRESS })
        const { protocol, fetch } = setup({ account })
        const before = Date.now()

        await protocol.quoteSwidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 100_000n, recipient: EVM_ADDRESS })
        const after = Date.now()

        const request = fetch.callsTo('quote')[0].body
        expect(request.originAsset).toBe(BTC_ASSET)
        // Exactly 2 h after the moment the request was built (between 'before' and 'after').
        const deadline = Date.parse(request.deadline)
        expect(deadline).toBeGreaterThanOrEqual(before + 2 * 60 * 60 * 1000)
        expect(deadline).toBeLessThanOrEqual(after + 2 * 60 * 60 * 1000)
        expect(account.quoteSendTransaction).toHaveBeenCalledWith({ to: BTC_ADDRESS, value: 100_000n })
      })

      test('the deadline is overridable', async () => {
        const { protocol, fetch } = setup({ config: { deadlineMs: 5 * 60 * 1000 } })
        const before = Date.now()
        await protocol.quoteSwidge(EXACT_IN)
        const delta = Date.parse(fetch.callsTo('quote')[0].body.deadline) - before
        expect(delta).toBeGreaterThanOrEqual(5 * 60 * 1000 - 50)
        expect(delta).toBeLessThan(6 * 60 * 1000)
      })
    })
  })

  describe('swidge', () => {
    test('executes an exact-in token swidge: live quote, transfer of amountIn, deposit submit (A3)', async () => {
      const { protocol, fetch, account } = setup()

      const result = await protocol.swidge(EXACT_IN)

      expect(fetch.callsTo('quote')[0].body.dry).toBe(false)
      expect(account.quoteTransfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DEPOSIT_ADDRESS, amount: 5_000_000n })
      expect(account.transfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DEPOSIT_ADDRESS, amount: 5_000_000n })
      expect(account.sendTransaction).not.toHaveBeenCalled()
      expect(fetch.callsTo('submit')[0].body).toEqual({ txHash: '0xdeposit-hash', depositAddress: DEPOSIT_ADDRESS })

      expect(result).toMatchObject({
        id: DEPOSIT_ADDRESS,
        hash: '0xdeposit-hash',
        transactions: [{ hash: '0xdeposit-hash', chain: 'base', type: 'source' }],
        fromTokenAmount: 5_000_000n,
        toTokenAmount: 4_994_183n,
        toTokenAmountMin: 4_944_241n,
        depositAddress: DEPOSIT_ADDRESS,
        depositSubmitted: true,
        correlationId: 'f3e6595b-af7d-47a5-978c-1d64a2064fa2',
        quoteSignature: expect.stringMatching(/^ed25519:/),
        estimatedDuration: 34
      })
      expect(result.depositSubmitError).toBeUndefined()
      expect(result.depositMemo).toBeUndefined()
      expect(result.quoteResponse.quote.depositAddress).toBe(DEPOSIT_ADDRESS)
      expect(result.expiry).toBe(Math.floor(Date.parse(result.quoteResponse.quote.deadline) / 1000))
      expect(result.fees.map(f => f.type)).toEqual(['network', 'protocol'])
      expect(result.fees[0].description).toBe('Network fee of the deposit.')
    })

    test('executes a native TON swidge with sendTransaction', async () => {
      const account = createAccount({ className: 'WalletAccountTon', address: TON_ADDRESS, fee: 5_000_000n, hash: 'ton-hash' })
      const { protocol, fetch } = setup({ account, api: { quote: (r) => echoQuote('quote-live-ton-native-arb-usdc.json', r) } })

      const result = await protocol.swidge({ fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000_000n, recipient: EVM_ADDRESS })

      const deposit = 'UQCjsms__4E3wagiq7ET6p99vJ-_IkAtVDhVAAjH-OAKcVnI'
      expect(fetch.callsTo('quote')[0].body.originAsset).toBe(TON_NATIVE_ASSET)
      expect(account.sendTransaction).toHaveBeenCalledWith({ to: deposit, value: 5_000_000_000n })
      expect(account.transfer).not.toHaveBeenCalled()
      expect(result).toMatchObject({ id: deposit, hash: 'ton-hash', fromTokenAmount: 5_000_000_000n })
      expect(result.fees[0]).toMatchObject({ type: 'network', amount: 5_000_000n, token: TON_NATIVE_ASSET, chain: 'ton' })
    })

    test('executes an exact-out swidge and deposits the quoted amountIn (M1)', async () => {
      const { protocol, account } = setup({
        api: { quote: (r) => echoQuote('quote-live-base-usdc-arb-usdc.json', r, { quote: { amountIn: '4050000', minAmountIn: '4010000', amountOut: '4000000', minAmountOut: '4000000' } }) }
      })

      const result = await protocol.swidge(EXACT_OUT)

      expect(account.transfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DEPOSIT_ADDRESS, amount: 4_050_000n })
      expect(result.fromTokenAmount).toBe(4_050_000n)
    })

    test('works through the base swap and bridge wrappers', async () => {
      const { protocol } = setup()

      const swap = await protocol.swap({ tokenIn: BASE_USDC, tokenOut: 'native', tokenInAmount: 5_000_000n })
      expect(swap.hash).toBe(DEPOSIT_ADDRESS)
      expect(swap.tokenInAmount).toBe(5_000_000n)

      // M6: the fake API reuses the fixture deposit address; a real second quote has a new one.
      clearUsedDeposits()
      const bridge = await setup().protocol.bridge({ token: BASE_USDC, targetChain: 'arbitrum', recipient: EVM_ADDRESS, amount: 5_000_000n })
      expect(bridge.hash).toBe(DEPOSIT_ADDRESS)
      expect(bridge.fee).toBe(2_000_000_000_000n)
      expect(bridge.bridgeFee).toBe(5300n)
    })

    test('throws AccountRequiredError with a read-only account or no account', async () => {
      const readOnly = setup({ account: createAccount({ readOnly: true }) })
      await expect(readOnly.protocol.swidge(EXACT_IN)).rejects.toBeInstanceOf(AccountRequiredError)
      expect(readOnly.fetch).not.toHaveBeenCalled()

      const none = new NearIntentsSwidgeProtocol(undefined, { fetch: createFakeApi(), fromChain: 'base', quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })
      await expect(none.swidge(EXACT_IN)).rejects.toBeInstanceOf(AccountRequiredError)
    })

    test('throws AccountRequiredError for a token deposit from an account without transfer()', async () => {
      const account = createAccount()
      delete account.transfer
      const { protocol } = setup({ account })
      await expect(protocol.swidge(EXACT_IN)).rejects.toBeInstanceOf(AccountRequiredError)
    })

    describe('deposit submit (S4)', () => {
      test('a failed submit is reported on the result and keeps hash and deposit address', async () => {
        const { protocol, account } = setup({ api: { submit: () => httpError(500, { message: 'boom', correlationId: 'sub-1' }) } })

        const result = await protocol.swidge(EXACT_IN)

        expect(account.transfer).toHaveBeenCalledTimes(1)
        expect(result.depositSubmitted).toBe(false)
        expect(result.depositSubmitError).toBeInstanceOf(OneClickApiError)
        expect(result.depositSubmitError.correlationId).toBe('sub-1')
        expect(result.hash).toBe('0xdeposit-hash')
        expect(result.id).toBe(DEPOSIT_ADDRESS)
        expect(result.depositAddress).toBe(DEPOSIT_ADDRESS)
      })

      test('a network failure on submit is reported too', async () => {
        const { protocol } = setup({ api: { submit: () => { throw new TypeError('socket hang up') } } })
        const result = await protocol.swidge(EXACT_IN)
        expect(result.depositSubmitted).toBe(false)
        expect(result.depositSubmitError.reason).toBe('NETWORK_ERROR')
      })

      test('a wallet result without a hash skips the submit and says why', async () => {
        const account = createAccount()
        account.transfer.mockResolvedValue({})
        const { protocol, fetch } = setup({ account })

        const result = await protocol.swidge(EXACT_IN)

        expect(fetch.callsTo('submit')).toHaveLength(0)
        expect(result.hash).toBeUndefined()
        expect(result.transactions).toEqual([])
        expect(result.depositSubmitted).toBe(false)
        expect(result.depositSubmitError.reason).toBe('MISSING_TX_HASH')
        expect(result.id).toBe(DEPOSIT_ADDRESS)
      })
    })

    describe('refusals before any deposit', () => {
      test.each([
        ['a deposit memo (D11)', { quote: { depositMemo: '12345' } }, ValueError, /memo/],
        ['an expired deadline', { quote: { deadline: new Date(Date.now() - 1000).toISOString() } }, ProviderError, /expired/],
        ['a missing deadline', { quote: { deadline: undefined } }, ProviderError, /deadline/],
        ['a missing deposit address', { quote: { depositAddress: '' } }, ProviderError, /deposit address/],
        ['an amountIn that differs from the request', { quote: { amountIn: '5000001' } }, ProviderError, /differs/]
      ])('refuses %s', async (_, overrides, ErrorClass, pattern) => {
        const { protocol, account, fetch } = setup({ api: { quote: (r) => echoQuote('quote-live-base-usdc-arb-usdc.json', r, overrides) } })

        const error = await protocol.swidge(EXACT_IN).catch(e => e)

        expect(error).toBeInstanceOf(ErrorClass)
        expect(error.message).toMatch(pattern)
        expect(account.transfer).not.toHaveBeenCalled()
        expect(account.sendTransaction).not.toHaveBeenCalled()
        expect(fetch.callsTo('submit')).toHaveLength(0)
      })

      test('refuses a quote below minAmountOut with SwidgeError, and swap() maps it to SwapError', async () => {
        const { protocol, account } = setup()
        await expect(protocol.swidge({ ...EXACT_IN, minAmountOut: 5_000_000n })).rejects.toMatchObject({ name: 'SwidgeError', reason: 'COULD_NOT_MET_THRESHOLD' })
        await expect(protocol.swap({ tokenIn: BASE_USDC, tokenOut: 'native', tokenInAmount: 5_000_000n, minAmountOut: 10n ** 30n })).rejects.toBeInstanceOf(SwapError)
        expect(account.transfer).not.toHaveBeenCalled()
      })

      test('the base bridge wrapper maps SwidgeError to BridgeError', async () => {
        const { protocol } = setup()
        jest.spyOn(protocol, 'swidge').mockRejectedValue(new SwidgeError('x', { reason: 'INSUFFICIENT_BALANCE' }))
        await expect(protocol.bridge({ token: BASE_USDC, targetChain: 'arb', recipient: EVM_ADDRESS, amount: 1n })).rejects.toBeInstanceOf(BridgeError)
      })
    })

    describe('fee caps (D15)', () => {
      // Network fee: 2e12 wei of base ETH ($1458.56) on 5 USDC ($0.9999) = ~5.835 bps.
      // Protocol fee: 5300 arb USDC base units on 5 USDC = 10.6 bps.

      test('no cap by default, however large the fee', async () => {
        const account = createAccount({ fee: 10n ** 18n })
        const { protocol } = setup({ account })
        await expect(protocol.swidge(EXACT_IN)).resolves.toBeDefined()
      })

      test('throws MaximumFeeExceededError when the network fee exceeds the per-call cap', async () => {
        const { protocol, account } = setup()

        const error = await protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 5 }).catch(e => e)

        expect(error).toBeInstanceOf(MaximumFeeExceededError)
        expect(error.message).toMatch(/network fee \(5\.8\d bps/)
        expect(account.transfer).not.toHaveBeenCalled()
      })

      test('passes when the network fee is under the cap', async () => {
        const { protocol } = setup()
        await expect(protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 6 })).resolves.toBeDefined()
      })

      test('throws when the protocol fee exceeds the cap; the boundary (equal) passes', async () => {
        const over = setup()
        await expect(over.protocol.swidge(EXACT_IN, { maxProtocolFeeBps: 10 })).rejects.toBeInstanceOf(MaximumFeeExceededError)
        expect(over.account.transfer).not.toHaveBeenCalled()

        const equal = setup({ api: { quote: (r) => echoQuote('quote-live-base-usdc-arb-usdc.json', r, { quote: { withdrawFee: '5000' } }) } })
        const tokens = loadFixture('tokens.json').map(t => t.assetId === ARB_USDC_ASSET || t.assetId === BASE_USDC_ASSET ? { ...t, price: 1 } : t)
        const exact = setup({ api: { tokens: () => tokens, quote: (r) => echoQuote('quote-live-base-usdc-arb-usdc.json', r, { quote: { withdrawFee: '5000' } }) } })
        await expect(exact.protocol.swidge(EXACT_IN, { maxProtocolFeeBps: 10 })).resolves.toBeDefined()
        clearUsedDeposits()
        await expect(equal.protocol.swidge(EXACT_IN, { maxProtocolFeeBps: 10n })).resolves.toBeDefined()
      })

      test('same-token network fee: exact boundary on a native deposit', async () => {
        const account = createAccount({ className: 'WalletAccountTon', address: TON_ADDRESS, fee: 5_000_000n })
        const make = () => setup({ account, api: { quote: (r) => echoQuote('quote-live-ton-native-arb-usdc.json', r) } }).protocol
        const options = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000_000n, recipient: EVM_ADDRESS }

        // 5e6 / 5e9 = 10 bps exactly.
        await expect(make().swidge(options, { maxNetworkFeeBps: 10 })).resolves.toBeDefined()
        clearUsedDeposits()
        await expect(make().swidge(options, { maxNetworkFeeBps: 9.99 })).rejects.toBeInstanceOf(MaximumFeeExceededError)
      })

      test('the constructor caps apply when the call sets none; the call overrides them', async () => {
        const capped = setup({ config: { maxNetworkFeeBps: 1 } })
        await expect(capped.protocol.swidge(EXACT_IN)).rejects.toBeInstanceOf(MaximumFeeExceededError)

        const overridden = setup({ config: { maxNetworkFeeBps: 1 } })
        await expect(overridden.protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 100 })).resolves.toBeDefined()
      })

      test('fails closed when a fee cannot be priced', async () => {
        const tokens = loadFixture('tokens.json').map(t => t.assetId === BASE_ETH_ASSET ? { ...t, price: undefined } : t)
        const { protocol, account } = setup({ api: { tokens: () => tokens } })

        await expect(protocol.swidge(EXACT_IN, { maxNetworkFeeBps: 1000 })).rejects.toThrow(/no USD price/)
        expect(account.transfer).not.toHaveBeenCalled()
      })

      test('throws ValueError for an invalid per-call cap', async () => {
        const { protocol } = setup()
        await expect(protocol.swidge(EXACT_IN, { maxNetworkFeeBps: -5 })).rejects.toBeInstanceOf(ValueError)
      })
    })

    describe('policy-wrapped and disposed accounts (A9, A10)', () => {
      test('a PolicyViolationError from the deposit is a SwidgeError POLICY_VIOLATION', async () => {
        const violation = new PolicyViolationError('denied by policy')
        const account = createAccount()
        account.transfer.mockRejectedValue(violation)
        const { protocol, fetch } = setup({ account })

        await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'POLICY_VIOLATION', cause: violation })
        expect(fetch.callsTo('submit')).toHaveLength(0)
      })

      test('a PolicyViolationError from the fee estimate is a SwidgeError POLICY_VIOLATION', async () => {
        const violation = new PolicyViolationError('denied')
        const account = createAccount()
        account.quoteTransfer.mockRejectedValue(violation)
        const { protocol } = setup({ account })

        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'POLICY_VIOLATION', cause: violation })
      })

      test('a PolicyViolationError from a quoteProvider is a ProviderError QUOTE_PROVIDER_ERROR', async () => {
        const violation = new PolicyViolationError('denied')
        const { protocol } = setup({ config: { quoteProvider: async () => { throw violation } } })
        await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ name: 'ProviderError', reason: 'QUOTE_PROVIDER_ERROR', cause: violation })
      })

      test('a DisposalError from the account passes through unchanged', async () => {
        const disposed = new DisposalError('The account has been disposed.')
        const account = createAccount()
        account.getAddress.mockRejectedValue(disposed)
        const { protocol } = setup({ account })

        await expect(protocol.swidge(EXACT_IN)).rejects.toBe(disposed)
      })

      test('works with a Proxy-wrapped account, without relying on identity', async () => {
        const target = createAccount()
        const proxy = new Proxy(target, {})
        const { protocol } = setup({ account: proxy })

        const result = await protocol.swidge(EXACT_IN)

        expect(result.hash).toBe('0xdeposit-hash')
        expect(target.transfer).toHaveBeenCalledTimes(1)
      })
    })
  })

  describe('getSwidgeStatus (A5)', () => {
    test.each([
      ['PENDING_DEPOSIT', 'pending'],
      ['KNOWN_DEPOSIT_TX', 'pending'],
      ['PROCESSING', 'pending'],
      ['INCOMPLETE_DEPOSIT', 'action-required'],
      ['SUCCESS', 'completed'],
      ['REFUNDED', 'refunded'],
      ['FAILED', 'failed'],
      ['SOMETHING_NEW', 'pending']
    ])('maps %s to %s', async (raw, expected) => {
      const { protocol } = setup({ api: { status: () => statusResponse(raw) } })

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(result.status).toBe(expected)
      expect(result.rawStatus).toBe(raw)
      // Every status 1Click reports is passed through, never marked as derived.
      expect(result.derived).toBeUndefined()
    })

    test("never maps any raw status to 'cancelled', 'refund-pending' or 'partial' (README claim)", async () => {
      const raws = ['PENDING_DEPOSIT', 'KNOWN_DEPOSIT_TX', 'PROCESSING', 'INCOMPLETE_DEPOSIT', 'SUCCESS', 'REFUNDED', 'FAILED', 'CANCELLED', 'REFUND_PENDING', 'PARTIAL', 'SOMETHING_NEW', '']
      const past = { quote: { deadline: new Date(Date.now() - 1000).toISOString() } }
      for (const raw of raws) {
        for (const overrides of [{}, past]) {
          const { protocol } = setup({ api: { status: () => statusResponse(raw, overrides) } })
          const { status } = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)
          expect(['cancelled', 'refund-pending', 'partial']).not.toContain(status)
        }
      }
    })

    test('maps the live PENDING_DEPOSIT fixture (deadline in the future)', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-08T00:00:00Z'), doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] })
      try {
        const { protocol, fetch } = setup()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(fetch.callsTo('status')[0].query).toEqual({ depositAddress: DEPOSIT_ADDRESS })
        expect(result).toMatchObject({
          status: 'pending',
          transactions: [],
          rawStatus: 'PENDING_DEPOSIT',
          updatedAt: '2026-12-07T20:47:06.086Z',
          correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
          refundedAmount: 0n
        })
        expect(result.actionRequired).toBeUndefined()
      } finally {
        jest.useRealTimers()
      }
    })

    test('maps PENDING_DEPOSIT past the deadline to expired, marked as derived by the module (not a 1Click status)', async () => {
      const { protocol } = setup({ api: { status: () => statusResponse('PENDING_DEPOSIT', { quote: { deadline: new Date(Date.now() - 1000).toISOString() } }) } })
      await expect(protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).resolves.toMatchObject({ status: 'expired', rawStatus: 'PENDING_DEPOSIT', derived: true })
    })

    test('a status other than PENDING_DEPOSIT past the deadline is passed through, not derived', async () => {
      const { protocol } = setup({ api: { status: () => statusResponse('PROCESSING', { quote: { deadline: new Date(Date.now() - 1000).toISOString() } }) } })
      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)
      expect(result).toMatchObject({ status: 'pending', rawStatus: 'PROCESSING' })
      expect(result.derived).toBeUndefined()
    })

    test('INCOMPLETE_DEPOSIT (exact-in) reports the shortfall against amountIn and the deadline (D9)', async () => {
      const deadline = new Date(Date.now() + 600_000)
      deadline.setMilliseconds(0)
      const { protocol } = setup({
        api: {
          status: () => statusResponse('INCOMPLETE_DEPOSIT', {
            swapDetails: { depositedAmount: '3000000' },
            quote: { amountIn: '5000000', minAmountIn: '5000000', deadline: deadline.toISOString() },
            quoteRequest: { swapType: 'EXACT_INPUT' }
          })
        }
      })

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(result.status).toBe('action-required')
      expect(result.actionRequired).toEqual({
        reason: 'INCOMPLETE_DEPOSIT',
        requiredAmount: 5_000_000n,
        depositedAmount: 3_000_000n,
        shortfall: 2_000_000n,
        deadline: deadline.getTime() / 1000,
        depositAddress: DEPOSIT_ADDRESS,
        depositMemo: undefined
      })
    })

    test('INCOMPLETE_DEPOSIT (exact-out) reports the shortfall against minAmountIn', async () => {
      const { protocol } = setup({
        api: {
          status: () => statusResponse('INCOMPLETE_DEPOSIT', {
            swapDetails: { depositedAmount: '4000000' },
            quote: { amountIn: '4050000', minAmountIn: '4010000' },
            quoteRequest: { swapType: 'EXACT_OUTPUT' }
          })
        }
      })

      const { actionRequired } = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)
      expect(actionRequired).toMatchObject({ requiredAmount: 4_010_000n, depositedAmount: 4_000_000n, shortfall: 10_000n })
    })

    test('INCOMPLETE_DEPOSIT with a missing deposited amount reports the full amount as shortfall', async () => {
      const { protocol } = setup({ api: { status: () => statusResponse('INCOMPLETE_DEPOSIT', { swapDetails: { depositedAmount: null } }) } })
      const { actionRequired } = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)
      expect(actionRequired).toMatchObject({ depositedAmount: 0n, shortfall: 5_000_000n })
    })

    test('maps origin and destination transactions, labelled with the quoted chains', async () => {
      const { protocol } = setup({
        api: {
          status: () => statusResponse('SUCCESS', {
            swapDetails: {
              originChainTxHashes: [{ hash: '0xorigin', explorerUrl: '' }],
              destinationChainTxHashes: [{ hash: '0xdest', explorerUrl: '' }, { nope: true }]
            }
          })
        }
      })

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(result.transactions).toEqual([
        { hash: '0xorigin', chain: 'base', type: 'source' },
        { hash: '0xdest', chain: 'arb', type: 'destination' }
      ])
    })

    test('uses the chain hints when given, without fetching the token list', async () => {
      const { protocol, fetch } = setup({
        api: { status: () => statusResponse('SUCCESS', { swapDetails: { originChainTxHashes: [{ hash: '0x1' }] } }) }
      })

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, { fromChain: 'ethereum', toChain: 'arbitrum' })

      expect(result.transactions[0].chain).toBe('ethereum')
      expect(fetch.callsTo('tokens')).toHaveLength(0)
    })

    test('a token list failure does not hide the status', async () => {
      const { protocol } = setup({
        api: {
          tokens: () => httpError(500, {}),
          status: () => statusResponse('SUCCESS', { swapDetails: { originChainTxHashes: [{ hash: '0x1' }] } })
        }
      })

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)
      expect(result).toMatchObject({ status: 'completed', transactions: [{ hash: '0x1', chain: undefined, type: 'source' }] })
    })

    test('reports refunds', async () => {
      const { protocol } = setup({ api: { status: () => statusResponse('REFUNDED', { swapDetails: { refundedAmount: '4997600', refundReason: 'PARTIAL_DEPOSIT' } }) } })
      await expect(protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).resolves.toMatchObject({ status: 'refunded', refundedAmount: 4_997_600n, refundReason: 'PARTIAL_DEPOSIT' })
    })

    test('passes the memo of an id with memo', async () => {
      const { protocol, fetch } = setup()
      await protocol.getSwidgeStatus(encodeSwidgeId('GABC', '42'))
      expect(fetch.callsTo('status')[0].query).toEqual({ depositAddress: 'GABC', depositMemo: '42' })
    })

    test('throws NoSuchElementError on 404 (S9), with status and correlationId', async () => {
      const { protocol } = setup({ api: { status: () => httpError(404, { message: 'Deposit address not found', correlationId: 'nf-1' }) } })

      const error = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS).catch(e => e)

      expect(error).toBeInstanceOf(NoSuchElementError)
      expect(error.status).toBe(404)
      expect(error.correlationId).toBe('nf-1')
      expect(error.cause).toBeInstanceOf(OneClickApiError)
    })

    test('retries a 5xx and then succeeds', async () => {
      const { protocol, fetch } = setup({ api: { status: (_, n) => (fetch.callsTo('status').length === 1 ? httpError(502, {}) : statusResponse('SUCCESS')) } })

      await expect(protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).resolves.toMatchObject({ status: 'completed' })
      expect(fetch.callsTo('status')).toHaveLength(2)
    })

    test('throws ProviderError for other failures', async () => {
      const { protocol } = setup({ config: { retries: 0 }, api: { status: () => httpError(500, {}) } })
      await expect(protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).rejects.toBeInstanceOf(ProviderError)
    })

    test('throws ProviderError for a response without a status', async () => {
      const { protocol } = setup({ api: { status: () => ({ correlationId: 'x' }) } })
      await expect(protocol.getSwidgeStatus(DEPOSIT_ADDRESS)).rejects.toMatchObject({ name: 'OneClickApiError', reason: 'INVALID_RESPONSE' })
    })

    test.each([undefined, '', '   ', 42, '#memo', 'addr#'])('throws ValueError for the id %p', async (id) => {
      const { protocol, fetch } = setup()
      await expect(protocol.getSwidgeStatus(id)).rejects.toBeInstanceOf(ValueError)
      expect(fetch).not.toHaveBeenCalled()
    })

    test('encodes and decodes ids', () => {
      expect(encodeSwidgeId('addr')).toBe('addr')
      expect(encodeSwidgeId('addr', '7')).toBe('addr#7')
      expect(decodeSwidgeId(' addr ')).toEqual({ depositAddress: 'addr' })
      expect(decodeSwidgeId('addr#7')).toEqual({ depositAddress: 'addr', depositMemo: '7' })
    })
  })

  describe('getSupportedChains (A11)', () => {
    test('lists every chain of the live token list, flagging source chains', async () => {
      const { protocol, fetch } = setup()

      const chains = await protocol.getSupportedChains()

      expect(chains).toHaveLength(39)
      expect(chains.find(c => c.id === 'base')).toEqual({ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true })
      expect(chains.find(c => c.id === 'btc')).toMatchObject({ type: 'utxo', nativeToken: 'BTC', sourceSupported: true })
      expect(chains.find(c => c.id === 'ton')).toMatchObject({ nativeToken: 'TON', sourceSupported: true })
      expect(chains.find(c => c.id === 'near')).toMatchObject({ sourceSupported: false })
      expect(chains.find(c => c.id === 'xrp')).toMatchObject({ sourceSupported: false })
      expect(chains.find(c => c.id === 'spark')).toBeUndefined()

      const sources = chains.filter(c => c.sourceSupported).map(c => c.id)
      for (const id of ['btc', 'sol', 'ton', 'tron', 'aptos', 'eth', 'arb']) expect(sources).toContain(id)
      expect(chains.filter(c => c.sourceSupported && c.type !== 'evm').map(c => c.id).sort()).toEqual(['aptos', 'btc', 'sol', 'ton', 'tron'])
      expect(fetch.callsTo('tokens')).toHaveLength(1)
    })

    test('includes chains it does not know with generic data', async () => {
      const { protocol } = setup({ api: { tokens: () => [{ assetId: 'x:1', decimals: 6, blockchain: 'newchain', symbol: 'NEW' }] } })
      await expect(protocol.getSupportedChains()).resolves.toEqual([{ id: 'newchain', name: 'newchain', type: 'other', nativeToken: 'NEW', sourceSupported: false }])
    })

    test('shares the token list between instances (one fetch per ttl)', async () => {
      const fetch = createFakeApi()
      await new NearIntentsSwidgeProtocol(createAccount(), { fetch }).getSupportedChains()
      await new NearIntentsSwidgeProtocol(createAccount(), { fetch }).getSupportedChains()
      expect(fetch.callsTo('tokens')).toHaveLength(1)
    })

    test('throws ProviderError when the token list cannot be fetched', async () => {
      const { protocol } = setup({ config: { retries: 0 }, api: { tokens: () => httpError(503, {}) } })
      await expect(protocol.getSupportedChains()).rejects.toBeInstanceOf(ProviderError)
    })
  })

  describe('getSupportedTokens', () => {
    test('lists every token with the SwidgeSupportedToken shape', async () => {
      const { protocol } = setup()

      const tokens = await protocol.getSupportedTokens()

      expect(tokens).toHaveLength(loadFixture('tokens.json').length)
      expect(tokens.find(t => t.token === BASE_USDC_ASSET)).toEqual({
        token: BASE_USDC_ASSET, chain: 'base', symbol: 'USDC', decimals: 6, address: BASE_USDC, assetId: BASE_USDC_ASSET, priceUsd: 0.9999
      })
      expect(tokens.find(t => t.token === BASE_ETH_ASSET).address).toBeUndefined()
    })

    test('filters by destination chain', async () => {
      const { protocol } = setup()
      const tokens = await protocol.getSupportedTokens({ toChain: 'arbitrum' })
      expect(tokens.length).toBeGreaterThan(0)
      expect(new Set(tokens.map(t => t.chain))).toEqual(new Set(['arb']))
    })

    test('filters by source chain, and validates the source token', async () => {
      const { protocol } = setup()

      const tokens = await protocol.getSupportedTokens({ fromChain: 8453, fromToken: BASE_USDC })
      expect(new Set(tokens.map(t => t.chain))).toEqual(new Set(['base']))

      const route = await protocol.getSupportedTokens({ fromChain: 'base', fromToken: BASE_USDC, toChain: 'sol' })
      expect(new Set(route.map(t => t.chain))).toEqual(new Set(['sol']))
    })

    test('resolves fromToken on the account chain when fromChain is omitted', async () => {
      const { protocol } = setup()
      const tokens = await protocol.getSupportedTokens({ fromToken: BASE_USDC })
      expect(new Set(tokens.map(t => t.chain))).toEqual(new Set(['base']))
    })

    test('throws ProviderError UNSUPPORTED_CHAIN for unknown chains and non-source fromChain', async () => {
      const { protocol } = setup()
      await expect(protocol.getSupportedTokens({ toChain: 'spark' })).rejects.toMatchObject({ name: 'ProviderError', reason: 'UNSUPPORTED_CHAIN' })
      await expect(protocol.getSupportedTokens({ fromChain: 'near' })).rejects.toMatchObject({ reason: 'UNSUPPORTED_CHAIN', message: "The chain 'near' is not supported as a source chain." })
    })

    test('throws ProviderError UNSUPPORTED_TOKEN for an unknown fromToken', async () => {
      const { protocol } = setup()
      const error = await protocol.getSupportedTokens({ fromChain: 'base', fromToken: '0x0000000000000000000000000000000000000001' }).catch(e => e)
      expect(error).toBeInstanceOf(ProviderError)
      expect(error.reason).toBe('UNSUPPORTED_TOKEN')
      expect(error.cause).toBeInstanceOf(InvalidTokenError)
    })
  })

  test('uses the token cache ttl from the configuration', async () => {
    const fetch = createFakeApi()
    const protocol = new NearIntentsSwidgeProtocol(createAccount(), { fetch, tokenCacheTtlMs: 0 })
    await protocol.getSupportedChains()
    await protocol.getSupportedChains()
    expect(fetch.callsTo('tokens')).toHaveLength(2)
  })

  test('jsonResponse helper sanity', async () => {
    expect(await jsonResponse({ a: 1 }).json()).toEqual({ a: 1 })
  })
})
