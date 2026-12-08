import { afterEach, describe, expect, jest, test } from '@jest/globals'

import { AccountRequiredError, NoSuchElementError, SwidgeError, ValueError } from '@tetherto/wdk-wallet/protocols'
import { AssertionError, TimeoutError } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol, {
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationError
} from '../index.js'

import {
  ARB_USDC,
  AUTH_PROXY,
  BASE_ETH_ASSET,
  BASE_USDC,
  EVM_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  TON_ADDRESS,
  TON_USDT,
  createAccount,
  createFakeApi,
  echoQuote,
  httpError,
  loadFixture,
  signQuote
} from './helpers.js'
import { clearUsedDeposits } from '../src/deposit-registry.js'

const LIVE = 'quote-live-base-usdc-arb-usdc.json'
const TON_LIVE = 'quote-live-ton-native-arb-usdc.json'
const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const TON_DEPOSIT = 'UQCjsms__4E3wagiq7ET6p99vJ-_IkAtVDhVAAjH-OAKcVnI'
const TRON_ADDRESS = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }
const EXACT_OUT = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', toTokenAmount: 4_000_000n }
const NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arbitrum' }
const TON_NATIVE = { fromToken: 'native', toToken: ARB_USDC, toChain: 'arb', fromTokenAmount: 5_000_000_000n, recipient: EVM_ADDRESS }

const FEE = 2_000_000_000_000n
const BALANCE = 10n ** 18n

function setup ({ account = createAccount(), api = {}, config = {} } = {}) {
  const fetch = createFakeApi(api)
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch, baseUrl: AUTH_PROXY, retryDelayMs: 1, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY, ...config })
  return { protocol, fetch, account }
}

function tonAccount (options = {}) {
  return createAccount({ className: 'WalletAccountTon', address: TON_ADDRESS, fee: 5_000_000n, hash: 'ton-hash', ...options })
}

/** A quote handler that echoes the request, applies a change, then signs (so only S1 can catch it). */
function tampered (change, fixture = LIVE) {
  return (request) => {
    const response = echoQuote(fixture, request, { sign: false })
    change(response, request)
    return signQuote(response)
  }
}

function nothingSent (account, fetch) {
  expect(account.transfer).not.toHaveBeenCalled()
  expect(account.sendTransaction).not.toHaveBeenCalled()
  if (fetch) expect(fetch.callsTo('submit')).toHaveLength(0)
}

function statusResponse (status, { swapDetails = {}, quote = {} } = {}) {
  const fixture = loadFixture('status-pending-deposit.json')
  return {
    ...fixture,
    status,
    swapDetails: { ...fixture.swapDetails, ...swapDetails },
    quoteResponse: {
      ...fixture.quoteResponse,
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

afterEach(() => {
  jest.restoreAllMocks()
})

describe('configuration of the safety options', () => {
  test.each([
    [{ quoteSigningPublicKey: 'ed25519:abc' }],
    [{ quoteSigningPublicKey: 42 }],
    [{ maxQuoteAgeMs: 0 }],
    [{ maxQuoteAgeMs: 1.5 }],
    [{ maxAmountFeeMultiplier: 0.5 }],
    [{ maxAmountFeeMultiplier: '1.5' }],
    [{ maxAmountFeeMultiplier: Infinity }]
  ])('rejects %o', (config) => {
    expect(() => new NearIntentsSwidgeProtocol(createAccount(), config)).toThrow(ValueError)
  })

  test('uses the built-in 1Click key by default: quotes signed with another key are refused (S2, K7)', async () => {
    const account = createAccount()
    const protocol = new NearIntentsSwidgeProtocol(account, { fetch: createFakeApi() })
    await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'QuoteVerificationError', reason: 'INVALID_SIGNATURE' })
    nothingSent(account)
  })
})

describe('quote signature (S2)', () => {
  test('an unsigned live quote is refused; nothing is sent', async () => {
    const unsigned = (r) => { const response = echoQuote(LIVE, r, { sign: false }); delete response.signature; return response }
    const { protocol, account, fetch } = setup({ api: { quote: unsigned } })
    const error = await protocol.swidge(EXACT_IN).catch(e => e)
    expect(error).toBeInstanceOf(QuoteVerificationError)
    expect(error).toMatchObject({ reason: 'INVALID_SIGNATURE', correlationId: expect.any(String) })
    expect(error.message).toMatch(/not signed/)
    nothingSent(account, fetch)
  })

  test.each([
    ['deposit address', (r) => { r.quote.depositAddress = '0x000000000000000000000000000000000000dEaD' }],
    ['amountIn', (r) => { r.quote.amountIn = '4000000' }],
    ['minAmountOut', (r) => { r.quote.minAmountOut = '1' }],
    ['recipient', (r) => { r.quoteRequest.recipient = '0x000000000000000000000000000000000000dEaD' }]
  ])('a live quote with the %s changed after signing is refused; nothing is sent', async (_, change) => {
    const { protocol, account, fetch } = setup({
      api: { quote: (request) => { const response = echoQuote(LIVE, request); change(response); return response } }
    })
    await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'QuoteVerificationError', reason: 'INVALID_SIGNATURE' })
    nothingSent(account, fetch)
  })

  test('dry quotes are verified too', async () => {
    const { protocol } = setup({ api: { quote: (r) => echoQuote('quote-dry-base-usdc-arb-usdc.json', r, { sign: false }) } })
    await expect(protocol.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ reason: 'INVALID_SIGNATURE' })
  })

  test('quotes from a quoteProvider are verified', async () => {
    const quoteProvider = jest.fn(async (r) => echoQuote(LIVE, r, { sign: false }))
    const { protocol, account } = setup({ config: { quoteProvider } })
    await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ reason: 'INVALID_SIGNATURE' })
    nothingSent(account)
  })
})

describe('quote cross-check (S1)', () => {
  test.each([
    ['originAsset', (r) => { r.quoteRequest.originAsset = BASE_ETH_ASSET }],
    ['destinationAsset', (r) => { r.quoteRequest.destinationAsset = 'nep141:eth.omft.near' }],
    ['recipient', (r) => { r.quoteRequest.recipient = '0x000000000000000000000000000000000000dEaD' }],
    ['refundTo', (r) => { r.quoteRequest.refundTo = '0x000000000000000000000000000000000000dEaD' }],
    ['swapType', (r) => { r.quoteRequest.swapType = 'FLEX_INPUT' }],
    ['referral', (r) => { r.quoteRequest.referral = 'someone-else' }],
    ['confidentiality', (r) => { r.quoteRequest.confidentiality = 'public' }],
    ['confidentiality', (r) => { delete r.quoteRequest.confidentiality }],
    ['depositType', (r) => { r.quoteRequest.depositType = 'INTENTS' }],
    ['recipientType', (r) => { r.quoteRequest.recipientType = 'INTENTS' }],
    ['refundType', (r) => { r.quoteRequest.refundType = 'INTENTS' }],
    ['amount', (r) => { r.quoteRequest.amount = '5000001' }],
    ['slippageTolerance', (r) => { r.quoteRequest.slippageTolerance = 5000 }],
    ['dry', (r) => { r.quoteRequest.dry = true }],
    ['app fees', (r) => { r.quoteRequest.appFees = [{ recipient: 'evil.near', fee: 100 }] }],
    ['input', (r) => { r.quote.amountIn = '5000001' }],
    ['input', (r) => { r.quote.amountIn = '0'; r.quote.minAmountIn = '0' }],
    ['output', (r) => { r.quote.minAmountOut = String(BigInt(r.quote.amountOut) + 1n) }]
  ])('a signed quote whose %s differs from the request is refused; nothing is sent', async (field, change) => {
    const { protocol, account, fetch } = setup({ api: { quote: tampered(change) } })

    const error = await protocol.swidge(EXACT_IN).catch(e => e)

    expect(error).toBeInstanceOf(QuoteVerificationError)
    expect(error.reason).toBe('QUOTE_MISMATCH')
    expect(error.message).toMatch(new RegExp(field === 'app fees' ? 'app fees' : field === 'input' ? 'input' : field === 'output' ? 'output' : field))
    expect(error.message).toMatch(/Nothing was sent/)
    nothingSent(account, fetch)
  })

  test('an echoed 0x recipient in another letter case is accepted (checksum-agnostic)', async () => {
    const { protocol, account } = setup({
      api: { quote: tampered((r) => { r.quoteRequest.recipient = r.quoteRequest.recipient.toLowerCase() }) }
    })
    await protocol.swidge(EXACT_IN)
    expect(account.transfer).toHaveBeenCalledTimes(1)
  })

  test('the echoed app fees must match the configured ones', async () => {
    const appFees = [{ recipient: 'app.near', fee: 50 }]
    const ok = setup({ config: { appFees } })
    await expect(ok.protocol.quoteSwidge(EXACT_IN)).resolves.toBeDefined()

    const dropped = setup({ config: { appFees }, api: { quote: tampered((r) => { r.quoteRequest.appFees = [] }) } })
    await expect(dropped.protocol.quoteSwidge(EXACT_IN)).rejects.toMatchObject({ reason: 'QUOTE_MISMATCH' })
  })

  test('confidentiality off is checked as well', async () => {
    const { protocol } = setup({ api: { quote: tampered((r) => { r.quoteRequest.confidentiality = 'basic' }) } })
    await expect(protocol.quoteSwidge({ ...EXACT_IN, confidential: false })).rejects.toMatchObject({ reason: 'QUOTE_MISMATCH' })
  })

  describe('exact-out', () => {
    const exactOut = (quote) => tampered((r) => Object.assign(r.quote, quote))

    test('accepts an input within the quoted max and deposits amountIn', async () => {
      const { protocol, account } = setup({ api: { quote: exactOut({ amountIn: '4050000', minAmountIn: '4010000', amountOut: '4000000', minAmountOut: '4000000' }) } })
      await protocol.swidge(EXACT_OUT)
      expect(account.transfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DEPOSIT_ADDRESS, amount: 4_050_000n })
    })

    test.each([
      ['an output below the requested amount', { amountIn: '4050000', minAmountIn: '4010000', amountOut: '3999999', minAmountOut: '3999999' }, /output/],
      ['a min. input above the max. input', { amountIn: '4050000', minAmountIn: '4050001', amountOut: '4000000', minAmountOut: '4000000' }, /min\. input/]
    ])('refuses %s', async (_, quote, pattern) => {
      const { protocol, account } = setup({ api: { quote: exactOut(quote) } })
      await expect(protocol.swidge(EXACT_OUT)).rejects.toThrow(pattern)
      nothingSent(account)
    })
  })

  test('a deposit address that is not valid on the source chain is refused', async () => {
    const { protocol, account } = setup({ api: { quote: tampered((r) => { r.quote.depositAddress = TON_DEPOSIT }) } })
    await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'QuoteVerificationError', reason: 'INVALID_DEPOSIT_ADDRESS' })
    nothingSent(account)
  })
})

describe('address and asset id validation (S7, S8)', () => {
  test.each([
    ['a recipient for another chain', { ...EXACT_IN, recipient: TON_ADDRESS }, /recipient/],
    ['a recipient with a typo', { ...EXACT_IN, recipient: '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f9' }, /recipient/],
    ['a refund address for another chain', { ...EXACT_IN, refundAddress: TON_ADDRESS }, /refund address/],
    ['a BTC recipient with a bad checksum', { ...EXACT_IN, toToken: 'nep141:btc.omft.near', toChain: 'btc', recipient: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx' }, /recipient/],
    ['a malformed asset id', { ...EXACT_IN, fromToken: 'nep141:bad id' }, /not well-formed/]
  ])('refuses %s before requesting a quote', async (_, options, pattern) => {
    const { protocol, fetch } = setup()
    const error = await protocol.quoteSwidge(options).catch(e => e)
    expect(error).toBeInstanceOf(ValueError)
    expect(error.message).toMatch(pattern)
    expect(fetch.callsTo('quote')).toHaveLength(0)
  })

  test('a valid BTC recipient is accepted', async () => {
    const { protocol, fetch } = setup()
    await protocol.quoteSwidge({ ...EXACT_IN, toToken: 'nep141:btc.omft.near', toChain: 'btc', recipient: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq' })
    expect(fetch.callsTo('quote')[0].body.recipient).toBe('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')
  })

  test('base58 and TON addresses keep their case (S7)', async () => {
    const account = tonAccount()
    const { protocol, fetch } = setup({ account, api: { quote: (r) => echoQuote(TON_LIVE, r) } })
    await protocol.swidge(TON_NATIVE)
    expect(fetch.callsTo('quote')[0].body.refundTo).toBe(TON_ADDRESS)
  })
})

describe('deposit memos (S6, D11)', () => {
  test('a TON deposit without memo is a plain transfer (no comment)', async () => {
    const account = tonAccount()
    const { protocol } = setup({ account, api: { quote: (r) => echoQuote(TON_LIVE, r) } })
    await protocol.swidge(TON_NATIVE)
    expect(account.sendTransaction).toHaveBeenCalledWith({ to: TON_DEPOSIT, value: 5_000_000_000n })
    expect(account.sendTransaction.mock.calls[0][0]).not.toHaveProperty('body')
  })

  test('a native TON deposit memo is attached as the text comment (body), estimated, submitted and kept in the id', async () => {
    const account = tonAccount()
    const { protocol, fetch } = setup({ account, api: { quote: (r) => echoQuote(TON_LIVE, r, { quote: { depositMemo: '1234567' } }) } })

    const result = await protocol.swidge(TON_NATIVE)

    expect(account.quoteSendTransaction).toHaveBeenCalledWith({ to: TON_DEPOSIT, value: 5_000_000_000n, body: '1234567' })
    expect(account.sendTransaction).toHaveBeenCalledWith({ to: TON_DEPOSIT, value: 5_000_000_000n, body: '1234567' })
    expect(fetch.callsTo('submit')[0].body).toEqual({ txHash: 'ton-hash', depositAddress: TON_DEPOSIT, memo: '1234567' })
    expect(result).toMatchObject({ id: `${TON_DEPOSIT}#1234567`, depositMemo: '1234567' })
  })

  test.each([
    ['a jetton (TON token) deposit', tonAccount(), { ...TON_NATIVE, fromToken: TON_USDT, fromTokenAmount: 5_000_000n }, 'quote-live-ton-usdt-arb-usdc.json', '123', /cannot attach/],
    ['an EVM deposit', createAccount(), EXACT_IN, LIVE, '123', /cannot attach/],
    ['a TON memo that would be read as a serialized cell', tonAccount(), TON_NATIVE, TON_LIVE, 'te6cckEBAQEAAgAAAEysuc0=', /TON text comment/],
    ['a TON memo with control characters', tonAccount(), TON_NATIVE, TON_LIVE, 'a\nb', /TON text comment/]
  ])('refuses a memo on %s before sending', async (_, account, options, fixture, memo, pattern) => {
    const { protocol, fetch } = setup({ account, api: { quote: (r) => echoQuote(fixture, r, { quote: { depositMemo: memo } }) } })
    const error = await protocol.swidge(options).catch(e => e)
    expect(error).toBeInstanceOf(ValueError)
    expect(error.message).toMatch(pattern)
    nothingSent(account, fetch)
  })
})

describe('network fee notes (S10)', () => {
  test('Tron and TON fee estimates note the first-time recipient cost', async () => {
    const tron = setup({ account: createAccount({ className: 'WalletAccountTron', address: TRON_ADDRESS }) })
    const tronQuote = await tron.protocol.quoteSwidge({ ...NATIVE, fromTokenAmount: 10_000_000n, recipient: EVM_ADDRESS })
    expect(tronQuote.fees[0]).toMatchObject({ type: 'network', chain: 'tron', description: expect.stringMatching(/unactivated Tron address/) })

    const ton = setup({ account: tonAccount() })
    const tonQuote = await ton.protocol.quoteSwidge(TON_NATIVE)
    expect(tonQuote.fees[0].description).toMatch(/jetton wallet/)

    const evm = setup()
    const evmQuote = await evm.protocol.quoteSwidge(EXACT_IN)
    expect(evmQuote.fees[0].description).toBe('Estimated gas of the deposit transaction on the source chain.')
  })
})

describe('short-deposit protections (S12)', () => {
  describe('M1: the deposit is always quote.amountIn', () => {
    test('the deposit is asserted against the quote right before signing', async () => {
      const { protocol, account } = setup()
      const response = echoQuote(LIVE, { ...loadFixture(LIVE).quoteRequest, amount: '5000000' })
      const context = { originToken: { contractAddress: BASE_USDC } }

      await expect(protocol._sendDeposit(context, response, DEPOSIT_ADDRESS, undefined, 5_000_001n)).rejects.toBeInstanceOf(AssertionError)
      await expect(protocol._sendDeposit(context, response, EVM_ADDRESS, undefined, 5_000_000n)).rejects.toBeInstanceOf(AssertionError)
      nothingSent(account)
    })
  })

  describe('M2: balance check before sending', () => {
    test('a native deposit needs balance >= amountIn + fee', async () => {
      const amount = 10n ** 15n
      const enough = setup({ account: createAccount({ balance: amount + FEE }) })
      await enough.protocol.swidge({ ...NATIVE, fromTokenAmount: amount })
      expect(enough.account.sendTransaction).toHaveBeenCalledWith({ to: DEPOSIT_ADDRESS, value: amount })

      clearUsedDeposits()
      const short = setup({ account: createAccount({ balance: amount + FEE - 1n }) })
      const error = await short.protocol.swidge({ ...NATIVE, fromTokenAmount: amount }).catch(e => e)
      expect(error).toBeInstanceOf(SwidgeError)
      expect(error.reason).toBe('INSUFFICIENT_BALANCE')
      expect(error.message).toMatch(/Nothing was sent/)
      nothingSent(short.account, short.fetch)
    })

    test('a token deposit needs token balance >= amountIn', async () => {
      const { protocol, account, fetch } = setup({ account: createAccount({ tokenBalance: 4_999_999n }) })
      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_TOKEN_BALANCE' })
      expect(account.getTokenBalance).toHaveBeenCalledWith(BASE_USDC)
      nothingSent(account, fetch)
    })

    test('M8: insufficient gas for a token deposit', async () => {
      const { protocol, account, fetch } = setup({ account: createAccount({ tokenBalance: 5_000_000n, balance: FEE - 1n }) })
      const error = await protocol.swidge(EXACT_IN).catch(e => e)
      expect(error).toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_BALANCE' })
      expect(error.message).toMatch(/for gas/)
      nothingSent(account, fetch)
    })

    test('an account without balance methods is not blocked (the wallet refuses on its own)', async () => {
      const account = createAccount()
      delete account.getBalance
      delete account.getTokenBalance
      const { protocol } = setup({ account })
      await protocol.swidge(EXACT_IN)
      expect(account.transfer).toHaveBeenCalledTimes(1)
    })

    test('wallet errors while reading balances pass through; nothing is sent', async () => {
      const account = createAccount()
      account.getTokenBalance.mockRejectedValue(new PolicyViolationError('denied'))
      const { protocol } = setup({ account })
      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'PolicyViolationError' })
      nothingSent(account)
    })
  })

  describe('M3: getMaxSwidgeAmount', () => {
    test('M8: native max = balance - fee estimate x 1.5', async () => {
      const { protocol, account } = setup({ account: createAccount({ balance: BALANCE }) })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(BALANCE - 3_000_000_000_000n)
      expect(account.quoteSendTransaction).toHaveBeenCalledWith({ to: EVM_ADDRESS, value: BALANCE })
    })

    test('M8: token max = full token balance', async () => {
      const { protocol, account } = setup({ account: createAccount({ tokenBalance: 7_123_456n }) })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })).resolves.toBe(7_123_456n)
      expect(account.getTokenBalance).toHaveBeenCalledWith(BASE_USDC)
    })

    test('the multiplier is configurable, per instance and per call; the reserve rounds up', async () => {
      const account = createAccount({ balance: BALANCE, fee: 3n })
      expect(await setup({ account, config: { maxAmountFeeMultiplier: 2 } }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).toBe(BALANCE - 6n)
      expect(await setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native', feeMultiplier: 1 })).toBe(BALANCE - 3n)
      expect(await setup({ account }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).toBe(BALANCE - 5n)
    })

    test('never negative', async () => {
      const low = setup({ account: createAccount({ balance: FEE }) })
      await expect(low.protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(0n)

      const empty = setup({ account: createAccount({ balance: 0n }) })
      await expect(empty.protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(0n)
      expect(empty.account.quoteSendTransaction).not.toHaveBeenCalled()
    })

    test('falls back to estimating half the balance when the wallet refuses a full-balance estimate', async () => {
      const account = createAccount({ balance: BALANCE })
      account.quoteSendTransaction.mockImplementation(async ({ value }) => {
        if (value === BALANCE) throw new Error('insufficient funds for gas * price + value')
        return { fee: FEE }
      })
      const { protocol } = setup({ account })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(BALANCE - 3_000_000_000_000n)
      expect(account.quoteSendTransaction).toHaveBeenLastCalledWith({ to: EVM_ADDRESS, value: BALANCE / 2n })
    })

    test('estimate errors are thrown when no estimate works; policy errors pass through at once', async () => {
      const failing = createAccount()
      failing.quoteSendTransaction.mockRejectedValue(new Error('rpc down'))
      await expect(setup({ account: failing }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toThrow('rpc down')

      const denied = createAccount()
      denied.quoteSendTransaction.mockRejectedValue(new PolicyViolationError('denied'))
      await expect(setup({ account: denied }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toMatchObject({ name: 'PolicyViolationError' })
      expect(denied.quoteSendTransaction).toHaveBeenCalledTimes(1)
    })

    test('works with a read-only account', async () => {
      const { protocol } = setup({ account: createAccount({ readOnly: true, balance: BALANCE }) })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native' })).resolves.toBe(BALANCE - 3_000_000_000_000n)
    })

    test('errors', async () => {
      const none = new NearIntentsSwidgeProtocol(undefined, { fetch: createFakeApi() })
      await expect(none.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toBeInstanceOf(AccountRequiredError)

      const { protocol } = setup()
      await expect(protocol.getMaxSwidgeAmount(null)).rejects.toBeInstanceOf(ValueError)
      await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native', feeMultiplier: 0.9 })).rejects.toBeInstanceOf(ValueError)

      const noQuote = createAccount()
      delete noQuote.quoteSendTransaction
      await expect(setup({ account: noQuote }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toBeInstanceOf(AccountRequiredError)

      const noBalance = createAccount()
      delete noBalance.getBalance
      delete noBalance.getTokenBalance
      await expect(setup({ account: noBalance }).protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toBeInstanceOf(AccountRequiredError)
      await expect(setup({ account: noBalance }).protocol.getMaxSwidgeAmount({ fromToken: BASE_USDC })).rejects.toBeInstanceOf(AccountRequiredError)

      await expect(protocol.getMaxSwidgeAmount({ fromToken: '0x0000000000000000000000000000000000000001' })).rejects.toMatchObject({ name: 'InvalidTokenError' })
      await expect(protocol.getMaxSwidgeAmount({ fromToken: 'native', fromChain: 'near' })).rejects.toBeInstanceOf(ValueError)

      const noTokens = setup({ api: { tokens: () => httpError(404, { message: 'gone' }) } })
      await expect(noTokens.protocol.getMaxSwidgeAmount({ fromToken: 'native' })).rejects.toMatchObject({ name: 'OneClickApiError', status: 404 })
    })

    test('useMaxAmount quotes and swidges the max', async () => {
      const { protocol, account } = setup({ account: createAccount({ balance: BALANCE }) })
      const quote = await protocol.quoteSwidge({ ...NATIVE, useMaxAmount: true })
      expect(quote.fromTokenAmount).toBe(BALANCE - 3_000_000_000_000n)

      const result = await protocol.swidge({ ...NATIVE, useMaxAmount: true })
      expect(account.sendTransaction).toHaveBeenCalledWith({ to: DEPOSIT_ADDRESS, value: BALANCE - 3_000_000_000_000n })
      expect(result).toMatchObject({ fromTokenAmount: BALANCE - 3_000_000_000_000n, requoted: false })
    })

    test('useMaxAmount option errors', async () => {
      const { protocol } = setup()
      await expect(protocol.swidge({ ...EXACT_IN, useMaxAmount: true })).rejects.toThrow(/cannot be combined/)
      await expect(protocol.quoteSwidge({ ...NATIVE, useMaxAmount: 'yes' })).rejects.toBeInstanceOf(ValueError)

      const empty = setup({ account: createAccount({ balance: FEE }) })
      await expect(empty.protocol.swidge({ ...NATIVE, useMaxAmount: true })).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_BALANCE' })
      nothingSent(empty.account, empty.fetch)
    })
  })

  describe('M4: requote once on drift for max sends', () => {
    function spikingAccount (depositFees) {
      const account = createAccount({ balance: BALANCE })
      let call = 0
      account.quoteSendTransaction.mockImplementation(async ({ to }) => ({ fee: to === EVM_ADDRESS ? FEE : depositFees[Math.min(call++, depositFees.length - 1)] }))
      return account
    }

    test('M8: a fee spike between max and send requotes with a smaller max and reports it', async () => {
      const spike = 10_000_000_000_000n
      const { protocol, account, fetch } = setup({ account: spikingAccount([spike, spike]) })

      const result = await protocol.swidge({ ...NATIVE, useMaxAmount: true })

      const first = BALANCE - 3_000_000_000_000n
      const second = BALANCE - 15_000_000_000_000n
      expect(fetch.callsTo('quote').filter(c => !c.body.dry).map(c => c.body.amount)).toEqual([String(first), String(second)])
      expect(account.sendTransaction).toHaveBeenCalledTimes(1)
      expect(account.sendTransaction).toHaveBeenCalledWith({ to: DEPOSIT_ADDRESS, value: second })
      expect(result).toMatchObject({ requoted: true, initialFromTokenAmount: first, fromTokenAmount: second })
      expect(result.quoteResponse.quoteRequest.amount).toBe(String(second))
    })

    test('a token max requotes when the token balance dropped', async () => {
      const account = createAccount()
      account.getTokenBalance.mockResolvedValueOnce(7_000_000n).mockResolvedValue(6_000_000n)
      const { protocol } = setup({ account })

      const result = await protocol.swidge({ ...EXACT_IN, fromTokenAmount: undefined, useMaxAmount: true })

      expect(account.transfer).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DEPOSIT_ADDRESS, amount: 6_000_000n })
      expect(result).toMatchObject({ requoted: true, initialFromTokenAmount: 7_000_000n, fromTokenAmount: 6_000_000n })
    })

    test('requotes only once; a second shortfall throws and nothing is sent', async () => {
      const { protocol, account, fetch } = setup({ account: spikingAccount([10_000_000_000_000n, 100_000_000_000_000n]) })
      await expect(protocol.swidge({ ...NATIVE, useMaxAmount: true })).rejects.toMatchObject({ name: 'SwidgeError', reason: 'INSUFFICIENT_BALANCE' })
      expect(fetch.callsTo('quote').filter(c => !c.body.dry)).toHaveLength(2)
      nothingSent(account, fetch)
    })

    test('no requote for missing gas on a token max (a smaller amount would not help)', async () => {
      const { protocol, account, fetch } = setup({ account: createAccount({ tokenBalance: 5_000_000n, balance: 1n }) })
      await expect(protocol.swidge({ ...EXACT_IN, fromTokenAmount: undefined, useMaxAmount: true })).rejects.toMatchObject({ reason: 'INSUFFICIENT_BALANCE' })
      expect(fetch.callsTo('quote')).toHaveLength(1)
      nothingSent(account, fetch)
    })

    test('M8: a fee spike on an explicit amount is never requoted: it throws, nothing is sent', async () => {
      const { protocol, account, fetch } = setup({ account: spikingAccount([10_000_000_000_000n]) })
      const amount = await protocol.getMaxSwidgeAmount({ fromToken: 'native' })
      await expect(protocol.swidge({ ...NATIVE, fromTokenAmount: amount })).rejects.toMatchObject({ reason: 'INSUFFICIENT_BALANCE' })
      expect(fetch.callsTo('quote')).toHaveLength(1)
      nothingSent(account, fetch)
    })
  })

  describe('M5: stale and expired quotes', () => {
    test('M8: a quote past its deadline is refused with QuoteExpiredError', async () => {
      const { protocol, account } = setup({ api: { quote: (r) => echoQuote(LIVE, r, { quote: { deadline: new Date(Date.now() - 1).toISOString() } }) } })
      const error = await protocol.swidge(EXACT_IN).catch(e => e)
      expect(error).toBeInstanceOf(QuoteExpiredError)
      expect(error.reason).toBe('QUOTE_EXPIRED')
      expect(error.message).toMatch(/request a new quote/)
      nothingSent(account)
    })

    test('M8: a quote older than maxQuoteAgeMs (signed timestamp) is refused as stale', async () => {
      const old = new Date(Date.now() - 121_000).toISOString()
      const api = { quote: (r) => echoQuote(LIVE, r, { timestamp: old }) }

      const strict = setup({ api })
      await expect(strict.protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'QuoteExpiredError', reason: 'QUOTE_STALE' })
      nothingSent(strict.account)

      const relaxed = setup({ api, config: { maxQuoteAgeMs: 300_000 } })
      await relaxed.protocol.swidge(EXACT_IN)
      expect(relaxed.account.transfer).toHaveBeenCalledTimes(1)
    })

    test('a quote that goes stale during the checks is refused right before sending', async () => {
      const realNow = Date.now.bind(Date)
      let offset = 0
      jest.spyOn(Date, 'now').mockImplementation(() => realNow() + offset)

      const account = createAccount()
      account.getTokenBalance.mockImplementation(async () => { offset = 121_000; return 10n ** 15n })
      const { protocol } = setup({ account })

      await expect(protocol.swidge(EXACT_IN)).rejects.toMatchObject({ name: 'QuoteExpiredError', reason: 'QUOTE_STALE' })
      nothingSent(account)
    })
  })

  describe('M6: one quote, one send', () => {
    test('M8: a second swidge on the same quote throws QuoteAlreadyUsedError', async () => {
      let cached
      const quoteProvider = jest.fn(async (request) => { cached ??= echoQuote(LIVE, request); return cached })
      const { protocol, account } = setup({ config: { quoteProvider } })

      await protocol.swidge(EXACT_IN)
      const error = await protocol.swidge(EXACT_IN).catch(e => e)

      expect(error).toBeInstanceOf(QuoteAlreadyUsedError)
      expect(error.reason).toBe('QUOTE_ALREADY_USED')
      expect(account.transfer).toHaveBeenCalledTimes(1)
    })

    test('concurrent swidges on the same quote send once', async () => {
      let cached
      const quoteProvider = async (request) => { cached ??= echoQuote(LIVE, request); return cached }
      const { protocol, account } = setup({ config: { quoteProvider } })

      const results = await Promise.allSettled([protocol.swidge(EXACT_IN), protocol.swidge(EXACT_IN)])

      expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect(results.find(r => r.status === 'rejected').reason).toBeInstanceOf(QuoteAlreadyUsedError)
      expect(account.transfer).toHaveBeenCalledTimes(1)
    })

    test('a deposit address stays used after a failed send (it may have been broadcast)', async () => {
      let cached
      const quoteProvider = async (request) => { cached ??= echoQuote(LIVE, request); return cached }
      const account = createAccount()
      account.transfer.mockRejectedValueOnce(new Error('timeout after broadcast'))
      const { protocol } = setup({ account, config: { quoteProvider } })

      await expect(protocol.swidge(EXACT_IN)).rejects.toThrow('timeout after broadcast')
      await expect(protocol.swidge(EXACT_IN)).rejects.toBeInstanceOf(QuoteAlreadyUsedError)
      expect(account.transfer).toHaveBeenCalledTimes(1)
    })

    test('quotes with new deposit addresses go through', async () => {
      let n = 0
      const addresses = [DEPOSIT_ADDRESS, '0x1111111111111111111111111111111111111111']
      const { protocol, account } = setup({ api: { quote: (r) => echoQuote(LIVE, r, { quote: { depositAddress: addresses[n++ % 2] } }) } })
      await protocol.swidge(EXACT_IN)
      await protocol.swidge(EXACT_IN)
      expect(account.transfer).toHaveBeenCalledTimes(2)
    })
  })

  describe('M7: incomplete deposits', () => {
    test('M8: an incomplete deposit is action-required with the shortfall and deadline', async () => {
      const deadline = new Date(Date.now() + 600_000)
      const { protocol } = setup({
        api: { status: () => statusResponse('INCOMPLETE_DEPOSIT', { swapDetails: { depositedAmount: '3000000' }, quote: { amountIn: '5000000', deadline: deadline.toISOString() } }) }
      })

      const status = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })

      expect(status.status).toBe('action-required')
      expect(status.actionRequired).toMatchObject({
        reason: 'INCOMPLETE_DEPOSIT',
        requiredAmount: 5_000_000n,
        depositedAmount: 3_000_000n,
        shortfall: 2_000_000n,
        deadline: Math.floor(deadline.getTime() / 1000),
        depositAddress: DEPOSIT_ADDRESS
      })
    })
  })
})

describe('waitForCompletion (S9)', () => {
  function sequence (...steps) {
    let i = 0
    return () => {
      const step = steps[Math.min(i++, steps.length - 1)]
      return typeof step === 'string' ? statusResponse(step) : step
    }
  }

  test('polls until a final status and reports every status', async () => {
    const onStatus = jest.fn()
    const { protocol, fetch } = setup({ api: { status: sequence('PENDING_DEPOSIT', 'PROCESSING', 'SUCCESS') } })

    const status = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, onStatus })

    expect(status.status).toBe('completed')
    expect(onStatus.mock.calls.map(c => c[0].status)).toEqual(['pending', 'pending', 'completed'])
    expect(fetch.callsTo('status')).toHaveLength(3)
  })

  test.each([['REFUNDED', 'refunded'], ['FAILED', 'failed']])('%s is final', async (raw, mapped) => {
    const { protocol } = setup({ api: { status: sequence(raw) } })
    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })).resolves.toMatchObject({ status: mapped })
  })

  test('keeps polling on action-required when asked to', async () => {
    const { protocol } = setup({ api: { status: sequence('INCOMPLETE_DEPOSIT', 'SUCCESS') } })
    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, returnOnActionRequired: false })).resolves.toMatchObject({ status: 'completed' })
  })

  test('a 404 counts as not yet seen during the grace period', async () => {
    const { protocol } = setup({ api: { status: sequence(httpError(404, { message: 'not found' }), 'SUCCESS') } })
    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })).resolves.toMatchObject({ status: 'completed' })
  })

  test('a 404 after the grace period throws NoSuchElementError', async () => {
    const { protocol } = setup({ api: { status: () => httpError(404, { message: 'not found' }) } })
    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, notFoundGraceMs: 0 })).rejects.toBeInstanceOf(NoSuchElementError)
  })

  test('transient API failures are polled through; others are thrown', async () => {
    const transient = setup({ api: { status: sequence(httpError(503, {}), 'SUCCESS') }, config: { retries: 0 } })
    await expect(transient.protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })).resolves.toMatchObject({ status: 'completed' })

    const fatal = setup({ api: { status: () => httpError(401, { message: 'bad key' }) }, config: { retries: 0 } })
    await expect(fatal.protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })).rejects.toMatchObject({ reason: 'UNAUTHORIZED' })
  })

  test('network errors are polled through until a status arrives, or until timeoutMs', async () => {
    const api = createFakeApi({ status: sequence('SUCCESS') })
    let failures = 0
    const flaky = async (url, init) => {
      if (String(url).includes('/v0/status') && failures++ < 2) throw new TypeError('fetch failed')
      return api(url, init)
    }
    const recovering = setup({ config: { fetch: flaky, retries: 0 } })
    await expect(recovering.protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })).resolves.toMatchObject({ status: 'completed' })
    expect(failures).toBe(3)

    const down = setup({ config: { fetch: async () => { throw new TypeError('fetch failed') }, retries: 0 } })
    const error = await down.protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 5, timeoutMs: 20 }).catch(e => e)
    expect(error).toBeInstanceOf(TimeoutError)
  })

  test('statusOptions are passed to every getSwidgeStatus call', async () => {
    const { protocol } = setup({ api: { status: sequence('PROCESSING', 'SUCCESS') } })
    const spy = jest.spyOn(protocol, 'getSwidgeStatus')
    const statusOptions = { fromChain: 'base', toChain: 'arbitrum' }
    await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, statusOptions })
    expect(spy.mock.calls).toEqual([[DEPOSIT_ADDRESS, statusOptions], [DEPOSIT_ADDRESS, statusOptions]])
  })

  test('throws TimeoutError after timeoutMs', async () => {
    const { protocol } = setup({ api: { status: sequence('PROCESSING') } })
    const error = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 5, timeoutMs: 20 }).catch(e => e)
    expect(error).toBeInstanceOf(TimeoutError)
    expect(error.message).toMatch(/last status: pending/)
  })

  test('stops when the signal aborts, with its reason', async () => {
    const controller = new AbortController()
    const { protocol } = setup({ api: { status: sequence('PROCESSING') } })
    const reason = new Error('user left')

    const waiting = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 10_000, signal: controller.signal, onStatus: () => controller.abort(reason) })
    await expect(waiting).rejects.toBe(reason)

    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { signal: controller.signal })).rejects.toBe(reason)
  })

  test('validates its arguments', async () => {
    const { protocol } = setup()
    await expect(protocol.waitForCompletion('')).rejects.toBeInstanceOf(ValueError)
    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: -1 })).rejects.toBeInstanceOf(ValueError)
    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { timeoutMs: 1.5 })).rejects.toBeInstanceOf(ValueError)
    await expect(protocol.waitForCompletion(DEPOSIT_ADDRESS, { onStatus: 'x' })).rejects.toBeInstanceOf(ValueError)
  })
})
