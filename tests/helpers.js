import { readFileSync } from 'fs'

import { jest } from '@jest/globals'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58 } from '@scure/base'

import { quoteHash } from '../src/quote-signature.js'

/**
 * A test-only quote signing key. Unit tests sign the quotes the fake API returns with it and
 * configure its public key ('quoteSigningPublicKey'); the live fixtures are checked against
 * the real 1Click key in quote-signature.test.js.
 */
const TEST_SIGNING_SEED = new Uint8Array(32).fill(7)
export const TEST_SIGNING_PUBLIC_KEY = `ed25519:${base58.encode(ed25519.getPublicKey(TEST_SIGNING_SEED))}`

/** Signs a quote response with the test key (sets 'timestamp' if missing). */
export function signQuote (response) {
  response.timestamp ??= new Date().toISOString()
  const signature = ed25519.sign(new TextEncoder().encode(quoteHash(response)), TEST_SIGNING_SEED)
  response.signature = `ed25519:${base58.encode(signature)}`
  return response
}

export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const BASE_USDC_ASSET = 'nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near'
export const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
export const ARB_USDC_ASSET = 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near'
export const BASE_ETH_ASSET = 'nep141:base.omft.near'
export const TON_USDT = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
export const TON_USDT_ASSET = 'nep245:v2_1.omni.hot.tg:1117_3tsdfyziyc7EJbP2aULWSKU4toBaAcN4FdTgfm5W1mC4ouR'
export const TON_NATIVE_ASSET = 'nep245:v2_1.omni.hot.tg:1117_'
export const BTC_ASSET = 'nep141:btc.omft.near'

export const EVM_ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'
export const TON_ADDRESS = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N'
export const BTC_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
export const SOL_ADDRESS = '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV'

export const SECRET_KEY = 'sk-test-0123456789-very-secret'

/** A proxy base url: the tests' stand-in for an authenticated path (D8a). */
export const AUTH_PROXY = 'https://proxy.example.com'

export function loadFixture (name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
}

export const TOKENS = loadFixture('tokens.json')

export function jsonResponse (body, status = 200, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })
}

/**
 * Builds a 1Click quote response from a live fixture, echoing the request the module sent
 * (as 1Click does), with a deadline in the future for live quotes.
 */
export function echoQuote (fixtureName, request, overrides = {}) {
  const fixture = loadFixture(fixtureName)
  const quote = { ...fixture.quote }

  if (request.swapType === 'EXACT_INPUT' || request.swapType === 'FLEX_INPUT') {
    quote.amountIn = request.amount
    quote.minAmountIn = request.amount
  }

  if (request.dry) {
    delete quote.depositAddress
    delete quote.deadline
    delete quote.timeWhenInactive
  } else {
    quote.depositAddress ??= '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
    quote.deadline = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    quote.timeWhenInactive = quote.deadline
  }

  const { sign = true, ...rest } = overrides

  const response = {
    ...fixture,
    quoteRequest: { ...fixture.quoteRequest, appFees: [], ...request, depositMode: 'SIMPLE' },
    timestamp: new Date().toISOString(),
    ...rest,
    quote: { ...quote, ...(rest.quote ?? {}) }
  }

  return sign ? signQuote(response) : response
}

/**
 * A fake 1Click API. Routes by method and path; records every call. Handlers receive the
 * parsed body (POST) or the query params (GET) and return { status, body, headers } or a body.
 */
export function createFakeApi (handlers = {}) {
  const calls = []

  const defaults = {
    tokens: () => TOKENS,
    quote: (request) => echoQuote(request.dry ? 'quote-dry-base-usdc-arb-usdc.json' : 'quote-live-base-usdc-arb-usdc.json', request),
    status: () => loadFixture('status-pending-deposit.json'),
    submit: () => loadFixture('deposit-submit.json')
  }

  const routes = { ...defaults, ...handlers }

  const fetch = jest.fn(async (url, init = {}) => {
    const parsed = new URL(url)
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    const headers = init.headers ?? {}

    let route
    if (method === 'GET' && parsed.pathname.endsWith('/v0/tokens')) route = 'tokens'
    else if (method === 'POST' && parsed.pathname.endsWith('/v0/quote')) route = 'quote'
    else if (method === 'GET' && parsed.pathname.endsWith('/v0/status')) route = 'status'
    else if (method === 'POST' && parsed.pathname.endsWith('/v0/deposit/submit')) route = 'submit'

    calls.push({ route, method, url: String(url), origin: parsed.origin, body, headers, query: Object.fromEntries(parsed.searchParams) })

    if (!route) return jsonResponse({ message: 'not found' }, 404)

    const result = await routes[route](body ?? Object.fromEntries(parsed.searchParams), calls.length)

    if (result instanceof Response) return result
    if (result && result.__status) return jsonResponse(result.body, result.__status, result.headers)
    return jsonResponse(result)
  })

  fetch.calls = calls
  fetch.callsTo = (route) => calls.filter(call => call.route === route)

  return fetch
}

export function httpError (status, body, headers) {
  return { __status: status, body, headers }
}

function namedClass (name) {
  return ({ [name]: class {} })[name]
}

/**
 * A mock wallet account. `className` drives chain-family detection (e.g. 'WalletAccountEvm').
 */
export function createAccount ({
  className = 'WalletAccountEvm',
  address = EVM_ADDRESS,
  chainId = 8453n,
  readOnly = false,
  fee = 2_000_000_000_000n,
  hash = '0xdeposit-hash',
  balance = 10n ** 21n,
  tokenBalance = 10n ** 15n
} = {}) {
  const Class = namedClass(className)
  const account = new Class()

  account.getAddress = jest.fn(async () => address)
  account.getBalance = jest.fn(async () => balance)
  account.getTokenBalance = jest.fn(async () => tokenBalance)
  account.quoteSendTransaction = jest.fn(async () => ({ fee }))
  account.quoteTransfer = jest.fn(async () => ({ fee }))

  if (className.includes('Evm')) {
    account._provider = { getNetwork: jest.fn(async () => ({ chainId })) }
  }

  if (!readOnly) {
    account.sendTransaction = jest.fn(async () => ({ hash, fee }))
    account.transfer = jest.fn(async () => ({ hash, fee }))
  }

  return account
}
