// Copyright 2026 Defuse Labs
//
// Licensed under the Apache License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
// You may obtain a copy of the License at
//
//     http://www.apache.org/licenses/LICENSE-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.

// Shared test data and stubs for the unit tests. Nothing here imports the module's src/: the
// quote signature below is an independent implementation of the 1Click SDK algorithm, so the
// tests do not check the module against itself.

import { readFileSync } from 'fs'

import { expect, jest } from '@jest/globals'

/** The fixed clock of the unit tests: 2026-12-16 12:00:00 UTC. */
export const NOW = Date.parse('2026-12-16T12:00:00.000Z')

/** The deadline of every stubbed live quote: one hour after NOW. */
export const DUMMY_QUOTE_DEADLINE = '2026-12-16T13:00:00.000Z'

/** The deadline the module sends with a quote request for EVM source chains: NOW + 30 minutes. */
export const REQUEST_DEADLINE = '2026-12-16T12:30:00.000Z'

/**
 * Fakes Date (not the timers) at NOW. Timers stay real, so request timeouts and polling work.
 */
export function useFixedClock () {
  jest.useFakeTimers({ now: NOW, doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate', 'queueMicrotask', 'nextTick', 'hrtime', 'performance'] })
}

// --- 1Click quote signatures (test key) ---------------------------------------------------

import { TEST_SIGNING_PUBLIC_KEY, signQuote } from './quote-signer.js'

export { TEST_SIGNING_PUBLIC_KEY, signQuote }

// --- fixtures ------------------------------------------------------------------------------

export function loadFixture (name) {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'))
}

/** The 1Click token list recorded on 2026-12-08. */
export const TOKENS = loadFixture('tokens.json')

export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const BASE_USDC_ASSET = 'nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near'
export const BASE_ETH_ASSET = 'nep141:base.omft.near'
export const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
export const ARB_USDC_ASSET = 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near'
export const TON_USDT = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
export const TON_USDT_ASSET = 'nep245:v2_1.omni.hot.tg:1117_3tsdfyziyc7EJbP2aULWSKU4toBaAcN4FdTgfm5W1mC4ouR'
export const TON_NATIVE_ASSET = 'nep245:v2_1.omni.hot.tg:1117_'
export const BTC_ASSET = 'nep141:btc.omft.near'

export const EVM_ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'
export const TON_ADDRESS = 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N'
export const BTC_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
export const SOL_ADDRESS = '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV'

export const DUMMY_API_KEY = 'dummy-api-key-0123456789'
export const DUMMY_PROXY_URL = 'https://dummy-proxy.example'
export const DEFAULT_BASE_URL = 'https://1click.chaindefuser.com'

let depositAddressCounter = 0

/**
 * Returns a fresh EVM deposit address. Each live quote of a test needs its own: the module
 * refuses a second deposit to an address for the whole process.
 */
export function nextDepositAddress () {
  depositAddressCounter += 1
  return `0x${depositAddressCounter.toString(16).padStart(40, 'a')}`
}

// --- 1Click responses ----------------------------------------------------------------------

/**
 * Builds a signed 1Click quote response that echoes the request, from the recorded Base USDC to
 * Arbitrum USDC quote (amountOut 4986117, minAmountOut 4936256, withdrawFee 7000). Exact-in and
 * flex-input requests are quoted with amountIn = minAmountIn = the requested amount. Live
 * requests get the given deposit address and DUMMY_QUOTE_DEADLINE.
 *
 * @param {object} request - The quote request body the module sent.
 * @param {object} [options] - depositAddress (live quotes), quote (field overrides), quoteRequest (echo overrides), sign (default true).
 */
export function quoteResponse (request, { depositAddress, quote = {}, quoteRequest = {}, sign = true, ...rest } = {}) {
  const fixture = loadFixture(request.dry ? 'quote-dry-base-usdc-arb-usdc.json' : 'quote-live-base-usdc-arb-usdc.json')
  const base = { ...fixture.quote }

  if (request.swapType !== 'EXACT_OUTPUT') {
    base.amountIn = request.amount
    base.minAmountIn = request.amount
  }

  if (request.dry) {
    delete base.depositAddress
    delete base.deadline
    delete base.timeWhenInactive
  } else {
    base.depositAddress = depositAddress ?? base.depositAddress
    base.deadline = DUMMY_QUOTE_DEADLINE
    base.timeWhenInactive = DUMMY_QUOTE_DEADLINE
  }

  const response = {
    correlationId: fixture.correlationId,
    timestamp: new Date(Date.now()).toISOString(),
    signature: '',
    quoteRequest: { ...request, depositMode: 'SIMPLE', ...quoteRequest },
    quote: { ...base, ...quote },
    ...rest
  }

  return sign ? signQuote(response) : response
}

/** A 1Click status response (GET /v0/status) built from the recorded PENDING_DEPOSIT status. */
export function statusResponse (status, { swapDetails = {}, quote = {}, quoteRequest = {} } = {}) {
  const fixture = loadFixture('status-pending-deposit.json')
  return {
    ...fixture,
    status,
    swapDetails: { ...fixture.swapDetails, ...swapDetails },
    quoteResponse: {
      ...fixture.quoteResponse,
      quoteRequest: { ...fixture.quoteResponse.quoteRequest, ...quoteRequest },
      quote: { ...fixture.quoteResponse.quote, deadline: DUMMY_QUOTE_DEADLINE, ...quote }
    }
  }
}

export function jsonResponse (body, status = 200, headers = {}) {
  return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers }
  })
}

/**
 * Stubs a fetch mock with a 1Click router: GET /v0/tokens, POST /v0/quote, GET /v0/status,
 * POST /v0/deposit/submit, POST /v0/auth/authenticate, GET /v0/account/balances, POST
 * /v0/generate-intent and POST /v0/submit-intent call the matching handler with the parsed body
 * (POST) or query (GET) and answer with what it returns: a Response, or a JSON body (status 200).
 * Default handlers: the recorded token list, quoteResponse(request), the recorded status and
 * deposit submit, the NEAR Confidential Balance fixtures, a 404 for generate-intent (tests of a
 * spend build the intent from their quote) and the submit-intent fixture.
 */
export function routeFetch (fetchMock, handlers = {}) {
  const routes = {
    tokens: () => TOKENS,
    quote: (request) => quoteResponse(request, { depositAddress: request.dry ? undefined : nextDepositAddress() }),
    status: () => loadFixture('status-pending-deposit.json'),
    submit: () => loadFixture('deposit-submit.json'),
    auth: () => loadFixture('confidential/auth-response.json'),
    balances: () => loadFixture('confidential/balances.json'),
    generateIntent: () => jsonResponse({ message: 'dummy-not-found' }, 404),
    submitIntent: () => loadFixture('confidential/submit-intent.json'),
    ...handlers
  }

  fetchMock.mockImplementation(async (url, init = {}) => {
    const { pathname, searchParams } = new URL(url)
    const method = init.method ?? 'GET'
    let route
    if (method === 'GET' && pathname.endsWith('/v0/tokens')) route = 'tokens'
    else if (method === 'POST' && pathname.endsWith('/v0/quote')) route = 'quote'
    else if (method === 'GET' && pathname.endsWith('/v0/status')) route = 'status'
    else if (method === 'POST' && pathname.endsWith('/v0/deposit/submit')) route = 'submit'
    else if (method === 'POST' && pathname.endsWith('/v0/auth/authenticate')) route = 'auth'
    else if (method === 'GET' && pathname.endsWith('/v0/account/balances')) route = 'balances'
    else if (method === 'POST' && pathname.endsWith('/v0/generate-intent')) route = 'generateIntent'
    else if (method === 'POST' && pathname.endsWith('/v0/submit-intent')) route = 'submitIntent'
    if (!route) return jsonResponse({ message: 'dummy-not-found' }, 404)

    const result = await routes[route](init.body ? JSON.parse(init.body) : Object.fromEntries(searchParams))
    return result instanceof Response ? result : jsonResponse(result)
  })
}

/**
 * The fetch init the module sends: exact headers and body, any abort signal (its identity cannot
 * be known).
 */
export function fetchInit (method, { body, apiKey, bearer } = {}) {
  const headers = { Accept: 'application/json' }
  if (apiKey !== undefined) headers['X-API-Key'] = apiKey
  if (bearer !== undefined) headers.Authorization = `Bearer ${bearer}`
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const init = { method, headers, signal: expect.any(AbortSignal) }
  if (body !== undefined) init.body = JSON.stringify(body)
  return init
}

/**
 * Returns the parsed bodies of the POST requests a fetch mock received for a path.
 */
export function postedBodies (fetchMock, path) {
  return fetchMock.mock.calls.filter(([url, init]) => init?.method === 'POST' && new URL(url).pathname.endsWith(path)).map(([, init]) => JSON.parse(init.body))
}

/** A quote request body as the module sends it for Base USDC to Arbitrum USDC (exact-in 5 USDC, authenticated: confidential). */
export function quoteRequestBody (overrides = {}) {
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
    deadline: REQUEST_DEADLINE,
    referral: 'tether-wdk',
    confidentiality: 'basic',
    ...overrides
  }
}

// --- NEAR Confidential Balance sessions ---------------------------------------------------

/** A second proxy base url, for the session scope tests. */
export const DUMMY_OTHER_PROXY_URL = 'https://dummy-other-proxy.example.com'

/** A second partner key, for the session scope tests. */
export const DUMMY_OTHER_API_KEY = 'dummy-api-key-9876543210'

// --- NEAR Confidential Balance spends ----------------------------------------------------

/** The NEAR Confidential Balance treasury on intents.near (docs.near-intents.org, confidential intents). */
export const CONFIDENTIAL_TREASURY = '51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe'

/** The length of an intents nonce, in bytes. */
const NONCE_LENGTH = 32

/** The first bytes of a versioned intents nonce: magic 5628f6c6, version 0, production salt e110f317. */
const VERSIONED_NONCE_HEADER = Buffer.from('5628f6c600e110f317', 'hex')

// Before s5 this was the bytes 0 to 31, which the nonce check now refuses (red-team F8).
/** The nonce of the generated intents: the versioned nonce header, then the dummy bytes 0, 1, 2 and so on. */
export const DUMMY_INTENT_NONCE = Buffer.concat([
  VERSIONED_NONCE_HEADER,
  Buffer.from(Array.from({ length: NONCE_LENGTH - VERSIONED_NONCE_HEADER.length }, (_, index) => index))
]).toString('base64')

/** How long the intents generate-intent answers with stay valid: 5 minutes, within the module's 10-minute cap. */
const INTENT_LIFETIME_MS = 300_000

/** The deadline of the intents generate-intent answers with: NOW + 5 minutes. */
export const DUMMY_INTENT_DEADLINE = new Date(NOW + INTENT_LIFETIME_MS).toISOString()

let spendAddressCounter = 0

/**
 * Returns a fresh deposit address of a spend from a NEAR Confidential Balance: a NEAR implicit
 * account (64 hex characters), one per live quote.
 */
export function nextSpendDepositAddress () {
  spendAddressCounter += 1
  return spendAddressCounter.toString(16).padStart(64, 'd')
}

// Before s5 the intent deadline was the quote deadline, which the 10-minute default of
// 'confidentialBalance.maxIntentLifetimeMs' now refuses (red-team F4).
/**
 * Builds the payload object 1Click generates for a spend, in the shape near.com checks before it
 * signs (shielding-research2.md 1.4): one transfer of the quoted input, as the treasury's imt token
 * of the origin asset, to the quote's deposit address. The intent deadline is DUMMY_INTENT_DEADLINE,
 * 5 minutes after NOW.
 *
 * @param {object} quote - The verified live quote response.
 * @param {string} signerId - The owner id.
 * @param {object} [overrides] - Fields replacing those of the payload.
 */
export function spendPayload (quote, signerId, overrides = {}) {
  return {
    deadline: DUMMY_INTENT_DEADLINE,
    intents: [{
      intent: 'transfer',
      receiver_id: quote.quote.depositAddress,
      tokens: { [`imt:${CONFIDENTIAL_TREASURY}:${quote.quoteRequest.originAsset}`]: quote.quote.amountIn }
    }],
    nonce: DUMMY_INTENT_NONCE,
    signer_id: signerId,
    verifying_contract: 'intents.far',
    ...overrides
  }
}

/**
 * A generate-intent response (POST /v0/generate-intent) for a payload: an object is serialised,
 * a string is returned as is.
 */
export function generateIntentResponse (payload, standard = 'erc191') {
  return {
    intent: { standard, payload: typeof payload === 'string' ? payload : JSON.stringify(payload) },
    correlationId: 'dummy-generate-correlation-id'
  }
}

/** A policy violation error, as `@tetherto/wdk-policies` throws it (matched by name). */
export class PolicyViolationError extends Error {
  constructor (message) {
    super(message)
    this.name = 'PolicyViolationError'
  }
}
