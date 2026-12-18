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

import { ed25519 } from '@noble/curves/ed25519.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import { base58, base64, hex } from '@scure/base'

/** The fixed clock of the unit tests: 2026-12-16 12:00:00 UTC. */
export const NOW = Date.parse('2026-12-16T12:00:00.000Z')

/** The deadline of every stubbed live quote: one hour after NOW. */
export const DUMMY_QUOTE_DEADLINE = '2026-12-16T13:00:00.000Z'

/** The deadline the module sends with a quote request for EVM source chains: NOW + 30 minutes. */
export const REQUEST_DEADLINE = '2026-12-16T12:30:00.000Z'

/**
 * How much later than the requested deadline 1Click sets the deadline of a live quote whose
 * deposit comes from a NEAR Confidential Balance: 72 hours (mainnet T4, 2026-12-17; inferred from
 * the exact timestamps, not documented).
 */
export const CONFIDENTIAL_DEADLINE_EXTENSION_MS = 72 * 3_600_000

/** The deadline of a stubbed live spend quote for REQUEST_DEADLINE: NOW + 72 hours 30 minutes. */
export const DUMMY_SPEND_QUOTE_DEADLINE = '2026-12-19T12:30:00.000Z'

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
 * requests get the given deposit address and DUMMY_QUOTE_DEADLINE; a live spend from a NEAR
 * Confidential Balance (depositType CONFIDENTIAL_INTENTS) gets, like 1Click, the requested
 * deadline plus CONFIDENTIAL_DEADLINE_EXTENSION_MS.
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
    const deadline = request.depositType === 'CONFIDENTIAL_INTENTS'
      ? new Date(Date.parse(request.deadline) + CONFIDENTIAL_DEADLINE_EXTENSION_MS).toISOString()
      : DUMMY_QUOTE_DEADLINE
    base.depositAddress = depositAddress ?? base.depositAddress
    base.deadline = deadline
    base.timeWhenInactive = deadline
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

/** The deposit address of the recorded status (tests/fixtures/status-pending-deposit.json). */
export const RECORDED_STATUS_DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'

/**
 * Answers a status for the deposit address (and memo) asked for, as 1Click does: an answer built
 * from the recorded status gets the asked deposit address and memo. Any other answer (a Response,
 * or a status that names another address on purpose) is left as it is.
 */
function forAskedDeposit (answer, { depositAddress, depositMemo }) {
  const quote = answer?.quoteResponse?.quote
  if (quote?.depositAddress !== RECORDED_STATUS_DEPOSIT_ADDRESS) return answer
  const asked = { ...quote, depositAddress }
  if (depositMemo !== undefined) asked.depositMemo = depositMemo
  return { ...answer, quoteResponse: { ...answer.quoteResponse, quote: asked } }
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

// --- NEAR RPC and the intents.near sign-in check -------------------------------------------

/** The first default NEAR RPC of the module. */
export const NEAR_RPC_URL = 'https://rpc.fastnear.com'

/** The second default NEAR RPC of the module, tried when the first fails for a reason that may pass. */
export const NEAR_RPC_FALLBACK_URL = 'https://rpc.mainnet.near.org'

/**
 * The current salt of the fake intents.near: the salt mainnet answered on 2026-12-17, which
 * replaced e110f317 (the salt the module once hardcoded, now refused).
 */
export const DUMMY_CURRENT_SALT = '252812b3'

/** The salt intents.near used before 2026-12-17: a sign-in with it fails. */
export const STALE_SALT = 'e110f317'

/** The body of the NEAR RPC view call of 'current_salt' on intents.near, as the module sends it. */
export const SALT_RPC_REQUEST = {
  jsonrpc: '2.0',
  id: 'wdk-near-intents-salt',
  method: 'query',
  params: { request_type: 'call_function', finality: 'final', account_id: 'intents.near', method_name: 'current_salt', args_base64: 'e30=' }
}

/**
 * A NEAR RPC answer of a view call (query call_function) that returned a JSON value: the bytes
 * of its JSON text, in the shape of the NEAR RPC docs.
 */
export function viewCallResponse (value) {
  return {
    jsonrpc: '2.0',
    id: 'wdk-near-intents-salt',
    result: { result: Array.from(new TextEncoder().encode(JSON.stringify(value))), logs: [], block_height: 170000000, block_hash: 'dummy-block-hash' }
  }
}

/** The fetch init of the NEAR RPC salt read: exact headers and body, any abort signal. */
export function saltRpcInit () {
  return {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(SALT_RPC_REQUEST),
    signal: expect.any(AbortSignal)
  }
}

const utf8 = (text) => new TextEncoder().encode(text)

/** The magic and version 0 of a versioned intents nonce. */
const NONCE_MAGIC_VERSION = '5628f6c600'

/** The keccak256 hash of an EIP-191 style message with the 'Ethereum' or 'TRON' prefix. */
function prefixedHash (prefix, text) {
  const message = utf8(text)
  return keccak256(new Uint8Array([...utf8(`\x19${prefix} Signed Message:\n${message.length}`), ...message]))
}

/**
 * The bytes the tests' mock of randomBytes (@noble/hashes/utils.js, the entropy source of the
 * sign-in nonce) returns: 0x11 to 0x17.
 */
export const DUMMY_RANDOM_BYTES = Uint8Array.of(0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17)

/** How many random bytes the sign-in nonce asks the entropy source for (the module's nonce layout). */
export const NONCE_RANDOM_LENGTH = 7

/** Writes a time in ms as nanoseconds, u64 little endian. */
function nanosLE (ms) {
  const bytes = new Uint8Array(8)
  new DataView(bytes.buffer).setBigUint64(0, BigInt(ms) * 1_000_000n, true)
  return bytes
}

/**
 * The sign-in payload string an owner signs (intents.near MultiPayload, no intents), built here
 * from the documented nonce layout: magic 5628f6c6, version 0, the salt, the deadline and the
 * start time (ns, u64 little endian), then DUMMY_RANDOM_BYTES.
 *
 * @param {string} signerId - The owner id.
 * @param {object} [options] - at: the time of the sign-in (ms, default NOW); salt: hex (default DUMMY_CURRENT_SALT); lifetimeMs: the deadline after 'at' (default 5 minutes).
 */
export function signInPayload (signerId, { at = NOW, salt = DUMMY_CURRENT_SALT, lifetimeMs = 300_000 } = {}) {
  const deadline = at + lifetimeMs
  const nonce = new Uint8Array([...hex.decode(NONCE_MAGIC_VERSION + salt), ...nanosLE(deadline), ...nanosLE(at), ...DUMMY_RANDOM_BYTES])
  return JSON.stringify({ signer_id: signerId, verifying_contract: 'intents.near', deadline: new Date(deadline).toISOString(), nonce: base64.encode(nonce), intents: [] })
}

/** The throwaway key of the EVM owner 0x724ade1293e8d4ea213920c2983b59b78bab8fad: sha256 of 'dummy-evm-key'. */
const DUMMY_EVM_KEY = sha256(utf8('dummy-evm-key'))

/** The address of the EVM owner of DUMMY_EVM_KEY, as an EVM wallet returns it. */
export const DUMMY_EVM_OWNER_ADDRESS = '0x724ADE1293E8D4EA213920C2983B59B78BAB8FAD'

/** Signs a message like wdk-wallet-evm `sign`, with the throwaway EVM key: EIP-191, 0x r s v, v 27 or 28. */
export function signAsEvmWallet (text) {
  const recovered = secp256k1.sign(prefixedHash('Ethereum', text), DUMMY_EVM_KEY, { prehash: false, format: 'recovered' })
  return `0x${hex.encode(recovered.subarray(1))}${(recovered[0] + 27).toString(16)}`
}

/** The throwaway key of the Tron owner TYMwLWunNTpkJVrqmezAqo8y532H1ntbtT: sha256 of 'dummy-tron-key'. */
const DUMMY_TRON_KEY = sha256(utf8('dummy-tron-key'))

/** The throwaway seed of the Solana owner DRbjaXa5TakWeswRReorQsYRGqVCqYY4bdsG3jvwarnm: sha256 of 'dummy-solana-key'. */
const DUMMY_SOLANA_SEED = sha256(utf8('dummy-solana-key'))

/** Signs a message like wdk-wallet-tron `sign`, with the throwaway Tron key: the 'TRON' prefix, 0x r s v, v 27 or 28. */
export function signAsTronWallet (text) {
  const recovered = secp256k1.sign(prefixedHash('TRON', text), DUMMY_TRON_KEY, { prehash: false, format: 'recovered' })
  return `0x${hex.encode(recovered.subarray(1))}${(recovered[0] + 27).toString(16)}`
}

/** Signs a message like wdk-wallet-solana `sign` (and wdk-wallet-solana-gasless, which shares its signer), with the throwaway Solana seed: ed25519 over the UTF-8 message, hex. */
export function signAsSolanaWallet (text) {
  return hex.encode(ed25519.sign(utf8(text), DUMMY_SOLANA_SEED))
}

/**
 * The erc191 signed data the module sends for a payload the throwaway EVM key signed: the wallet
 * signature as base58 of r, s and v - 27.
 */
export function evmSignedData (payload) {
  const bytes = hex.decode(signAsEvmWallet(payload).slice(2))
  bytes[64] -= 27
  return { standard: 'erc191', payload, signature: `secp256k1:${base58.encode(bytes)}` }
}

/** The signed data 1Click receives for a payload the throwaway Tron key signs (tip191, v - 27). */
export function tronSignedData (payload) {
  const bytes = hex.decode(signAsTronWallet(payload).slice(2))
  bytes[64] -= 27
  return { standard: 'tip191', payload, signature: `secp256k1:${base58.encode(bytes)}` }
}

/**
 * Recovers the 0x address that made a 'secp256k1:' MultiPayload signature over an EIP-191 style
 * message ('Ethereum' or 'TRON' prefix), with @noble/curves.
 */
export function recoverSigner (prefix, payload, signature) {
  const bytes = base58.decode(signature.slice('secp256k1:'.length))
  const recovered = new Uint8Array([bytes[64], ...bytes.subarray(0, 64)])
  const publicKey = secp256k1.Point.fromBytes(secp256k1.recoverPublicKey(recovered, prefixedHash(prefix, payload), { prehash: false })).toBytes(false)
  return `0x${hex.encode(keccak256(publicKey.subarray(1)).subarray(12))}`
}

/**
 * Returns the owner id that signed a MultiPayload, checked as intents.near checks it: erc191 and
 * tip191 recover the signer from the prefixed keccak256 hash; raw_ed25519 verifies ed25519 over
 * the UTF-8 payload with 'public_key'. Undefined if the signature does not verify.
 */
function verifiedSigner ({ standard, payload, signature, public_key: publicKey }) {
  try {
    if (standard === 'erc191') return recoverSigner('Ethereum', payload, signature)
    if (standard === 'tip191') return recoverSigner('TRON', payload, signature)
    if (standard === 'raw_ed25519') {
      const key = base58.decode(publicKey.slice('ed25519:'.length))
      return ed25519.verify(base58.decode(signature.slice('ed25519:'.length)), utf8(payload), key) ? hex.encode(key) : undefined
    }
  } catch { }
  return undefined
}

/**
 * The fake 1Click sign-in (POST /v0/auth/authenticate), checking like intents.near
 * simulate_intents: the signature verifies for its standard, the signer is the payload's
 * 'signer_id', the verifying contract is intents.near, and the nonce is a versioned nonce whose
 * salt (bytes 5 to 8) is the contract's current salt. Anything else gets HTTP 401 'signature
 * verification failed', the message 1Click gives for every simulate_intents rejection.
 */
export function contractAuth ({ signedData }, currentSalt = DUMMY_CURRENT_SALT) {
  const refused = jsonResponse({ message: 'signature verification failed' }, 401)
  let payload
  try {
    payload = JSON.parse(signedData.payload)
  } catch {
    return refused
  }

  const nonce = hex.encode(base64.decode(payload.nonce))
  if (verifiedSigner(signedData) !== payload.signer_id || payload.verifying_contract !== 'intents.near' ||
    nonce.length !== 64 || nonce.slice(0, 10) !== NONCE_MAGIC_VERSION || nonce.slice(10, 18) !== currentSalt) return refused

  return loadFixture('confidential/auth-response.json')
}

/** The access token the fake 1Click refresh issues (POST /v0/auth/refresh). */
export const REFRESHED_ACCESS_TOKEN = 'dummy-refreshed-access-token-eyJhbGciOiJFUzI1NiJ9.e30.bmV3'

/** The lifetime of a renewed access token, in seconds: 15 minutes, as measured on mainnet 2026-12-18. */
export const REFRESHED_EXPIRES_IN = 900

/**
 * The fake 1Click refresh (POST /v0/auth/refresh), shaped like the live answer of 2026-12-18:
 * the refresh token of the sign-in fixture gets HTTP 201 with exactly REFRESHED_ACCESS_TOKEN and
 * an expiresIn of 900 s (RefreshResponseDto; the refresh token is not rotated); any other gets
 * HTTP 401 'invalid refresh token'.
 */
export function contractRefresh ({ refreshToken }) {
  if (refreshToken !== loadFixture('confidential/auth-response.json').refreshToken) {
    return jsonResponse({ message: 'invalid refresh token' }, 401)
  }
  return jsonResponse({ accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: REFRESHED_EXPIRES_IN }, 201)
}

/**
 * Stubs a fetch mock with a 1Click router: GET /v0/tokens, POST /v0/quote, GET /v0/status,
 * POST /v0/deposit/submit, POST /v0/auth/authenticate, POST /v0/auth/refresh ('refresh'), GET
 * /v0/account/balances, POST /v0/generate-intent and POST /v0/submit-intent call the matching handler with the parsed body
 * (POST) or query (GET), and the url, and answer with what it returns: a Response, or a JSON body (status 200).
 * A status body built from the recorded status answers for the deposit address and memo asked for.
 * A JSON-RPC POST to any url is the NEAR RPC ('nearRpc').
 * Default handlers: the recorded token list, quoteResponse(request), the recorded status and
 * deposit submit, contractAuth (the sign-in checked like intents.near, with 'currentSalt'), the
 * balance fixture, a 404 for generate-intent (tests of a spend build the intent from their
 * quote), the submit-intent fixture, and a NEAR RPC whose intents.near 'current_salt' is
 * 'currentSalt' (default: DUMMY_CURRENT_SALT).
 */
export function routeFetch (fetchMock, handlers = {}, { currentSalt = DUMMY_CURRENT_SALT } = {}) {
  const routes = {
    tokens: () => TOKENS,
    quote: (request) => quoteResponse(request, { depositAddress: request.dry ? undefined : nextDepositAddress() }),
    status: () => loadFixture('status-pending-deposit.json'),
    submit: () => loadFixture('deposit-submit.json'),
    auth: (body) => contractAuth(body, currentSalt),
    refresh: (body) => contractRefresh(body),
    nearRpc: () => viewCallResponse(currentSalt),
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
    else if (method === 'POST' && pathname.endsWith('/v0/auth/refresh')) route = 'refresh'
    else if (method === 'GET' && pathname.endsWith('/v0/account/balances')) route = 'balances'
    else if (method === 'POST' && pathname.endsWith('/v0/generate-intent')) route = 'generateIntent'
    else if (method === 'POST' && pathname.endsWith('/v0/submit-intent')) route = 'submitIntent'
    else if (method === 'POST' && typeof init.body === 'string' && init.body.startsWith('{"jsonrpc":')) route = 'nearRpc'
    if (!route) return jsonResponse({ message: 'dummy-not-found' }, 404)

    const request = init.body ? JSON.parse(init.body) : Object.fromEntries(searchParams)
    const result = await routes[route](request, url)
    if (result instanceof Response) return result
    return jsonResponse(route === 'status' ? forAskedDeposit(result, request) : result)
  })
}

/**
 * A 'balances' handler for routeFetch that answers each GET /v0/account/balances with the next
 * read, then repeats the last one. A read is a Response, or an object of private amounts by
 * token id, e.g. { 'nep141:usdt.tether-token.near': '5000000' }.
 */
export function balanceReads (...reads) {
  let index = 0
  return () => {
    const read = reads[Math.min(index, reads.length - 1)]
    index += 1
    if (read instanceof Response) return read.clone()
    return { balances: Object.entries(read).map(([tokenId, available]) => ({ tokenId, available, source: 'private' })) }
  }
}

/**
 * Routes a fetch mock like routeFetch, with one NEAR Confidential Balance per owner: a sign-in
 * checked like intents.near gets the access token 'dummy-session-<owner id>', and GET
 * /v0/account/balances answers the private amounts of the owner whose token it carries (an owner
 * not listed has an empty balance), e.g. { '0x724a...': { 'nep141:usdt.tether-token.near': '5' } }.
 */
export function routeOwnerBalances (fetchMock, balancesByOwner, handlers = {}) {
  routeFetch(fetchMock, {
    auth: (body) => {
      const answer = contractAuth(body)
      if (answer instanceof Response) return answer
      return { ...answer, accessToken: `dummy-session-${JSON.parse(body.signedData.payload).signer_id}` }
    },
    ...handlers
  })
  const route = fetchMock.getMockImplementation()
  fetchMock.mockImplementation(async (url, init = {}) => {
    if (!new URL(url).pathname.endsWith('/v0/account/balances')) return route(url, init)
    const owner = (init.headers?.Authorization ?? '').replace('Bearer dummy-session-', '')
    return jsonResponse(balanceReads(balancesByOwner[owner] ?? {})())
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

/** The sentence a session error adds to tell the app how to sign in again. */
export const ENSURE_HINT = ' Call ensureConfidentialSession() on the protocol of this account (one wallet signature, at a moment the app chooses) and try again.'

/** A second proxy base url, for the session scope tests. */
export const OTHER_PROXY_URL = 'https://dummy-other-proxy.example.com'

/** A second partner key, for the session scope tests. */
export const OTHER_API_KEY = 'dummy-api-key-9876543210'

// --- NEAR Confidential Balance spends ----------------------------------------------------

/** The NEAR Confidential Balance treasury on intents.near (docs.near-intents.org, confidential intents). */
export const CONFIDENTIAL_TREASURY = '51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe'

/** The length of an intents nonce, in bytes. */
const NONCE_LENGTH = 32

/** The first bytes of a versioned intents nonce: magic 5628f6c6, version 0, the current salt (spends do not check it: 1Click builds their nonce). */
const VERSIONED_NONCE_HEADER = Buffer.from(NONCE_MAGIC_VERSION + DUMMY_CURRENT_SALT, 'hex')

// Before s5 the nonce was the bytes 0 to 31, which the nonce check refuses (red-team F8).
/**
 * Builds the nonce of a generated intent: the versioned nonce header, the deadline (u64 little
 * endian, ns), then filler the module does not read (NOW in ns and the bytes 1 to 7; 1Click's
 * nonce had random bytes there on mainnet). A deadline that is not a date string (the refusal
 * tests) gives a deadline field of 0.
 *
 * @param {unknown} deadline - The deadline to write into the nonce, as an RFC 3339 string.
 */
export function intentNonce (deadline) {
  const deadlineMs = typeof deadline === 'string' ? Date.parse(deadline) : NaN
  const times = Buffer.alloc(NONCE_LENGTH - VERSIONED_NONCE_HEADER.length - NONCE_RANDOM_LENGTH)
  times.writeBigUInt64LE(Number.isFinite(deadlineMs) ? BigInt(deadlineMs) * 1_000_000n : 0n, 0)
  times.writeBigUInt64LE(BigInt(NOW) * 1_000_000n, 8)
  const random = Buffer.from(Array.from({ length: NONCE_RANDOM_LENGTH }, (_, index) => index + 1))
  return Buffer.concat([VERSIONED_NONCE_HEADER, times, random]).toString('base64')
}

let spendAddressCounter = 0

/**
 * Returns a fresh deposit address of a spend from a NEAR Confidential Balance: a NEAR implicit
 * account (64 hex characters), one per live quote.
 */
export function nextSpendDepositAddress () {
  spendAddressCounter += 1
  return spendAddressCounter.toString(16).padStart(64, 'd')
}

// Mainnet T4 (2026-12-17): 1Click writes the quote deadline into the intent and its nonce.
/**
 * Builds the payload object 1Click generates for a spend, in the shape near.com checks before it
 * signs (shielding-research2.md 1.4): one transfer of the quoted input, as the treasury's imt token
 * of the origin asset, to the quote's deposit address. Like 1Click, the intent deadline is the
 * quote deadline (for a spend quote, the requested deadline plus 72 hours), and the nonce carries
 * the payload deadline (intentNonce), also when `overrides` sets another deadline.
 *
 * @param {object} quote - The verified live quote response.
 * @param {string} signerId - The owner id.
 * @param {object} [overrides] - Fields replacing those of the payload.
 */
export function spendPayload (quote, signerId, overrides = {}) {
  const deadline = overrides.deadline ?? quote.quote.deadline
  return {
    deadline,
    intents: [{
      intent: 'transfer',
      receiver_id: quote.quote.depositAddress,
      tokens: { [`imt:${CONFIDENTIAL_TREASURY}:${quote.quoteRequest.originAsset}`]: quote.quote.amountIn }
    }],
    nonce: intentNonce(deadline),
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
