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

// Main flow from the PACKED package under Bare (WDK review M19). Not run from this folder:
// `npm run test:bare-packed` (scripts/test-bare-packed.mjs) packs the package, installs the
// tarball into tmp/bare-packed, copies this file there and runs it with `bare packed-flow.js`.
// The package resolves through its `bare` export condition (bare.js, bare-wdk-runtime).
// No network: 1Click is an in-memory fake behind the injected `fetch`, the wallet is a fake
// account, and quotes are signed with a test key set as 'quoteSigningPublicKey'.

// The package must be imported first: its Bare entry installs the bare-wdk-runtime globals
// (TextEncoder, AbortController, ...) that @noble needs when it loads.
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

import { ed25519 } from '@noble/curves/ed25519.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import { base58, base64, hex } from '@scure/base'

const SIGNING_SEED = new Uint8Array(32).fill(7)
const PUBLIC_KEY = `ed25519:${base58.encode(ed25519.getPublicKey(SIGNING_SEED))}`

/** The fixed clock of the flow: 2026-12-16 12:00:00 UTC. */
const NOW = Date.parse('2026-12-16T12:00:00.000Z')

const ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'
const DUMMY_DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const DUMMY_TX_HASH = '0x2d7e91a4c50b3f68e1d79a2c4b8f05e63a91d7c2f4086be35a1c9d70e2b84f16'
const DUMMY_PAYOUT_HASH = '0xc41a7e05b92d38f6a1e04c7b59d23f81e6a0b74c9d52e18f3a6b07d4c91e25a8'
const DUMMY_FEE = 1000n
const DUMMY_BALANCE = 10n ** 18n
const DUMMY_TOKEN_BALANCE = 10n ** 12n
const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ETH_USDT_ASSET = `nep141:eth-${ETH_USDT}.omft.near`
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'
const ARB_USDT0_ASSET = `nep141:arb-${ARB_USDT0}.omft.near`

const NEAR_USDT_ASSET = 'nep141:usdt.tether-token.near'

const DUMMY_TOKENS = [
  { assetId: ETH_USDT_ASSET, decimals: 6, blockchain: 'eth', symbol: 'USDT', price: 1, contractAddress: ETH_USDT },
  { assetId: 'nep141:eth.omft.near', decimals: 18, blockchain: 'eth', symbol: 'ETH', price: 3000 },
  { assetId: ARB_USDT0_ASSET, decimals: 6, blockchain: 'arb', symbol: 'USDT0', price: 1, contractAddress: ARB_USDT0 },
  { assetId: 'nep141:arb.omft.near', decimals: 18, blockchain: 'arb', symbol: 'ETH', price: 3000 },
  { assetId: NEAR_USDT_ASSET, decimals: 6, blockchain: 'near', symbol: 'USDT', price: 1, contractAddress: 'usdt.tether-token.near' }
]

/** The deposit address of a spend from the NEAR Confidential Balance: a NEAR implicit account. */
const DUMMY_SPEND_DEPOSIT_ADDRESS = 'd'.repeat(64)

/** The NEAR Confidential Balance treasury on intents.near. */
const TREASURY = '51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe'

const DUMMY_INTENT_HASH = 'dummy-intent-hash'

/** The first NEAR RPC the module reads the intents.near salt from by default. */
const NEAR_RPC_URL = 'https://rpc.fastnear.com'

/** The second default NEAR RPC, read when the first fails for a reason that may pass. */
const NEAR_RPC_FALLBACK_URL = 'https://rpc.mainnet.near.org'

/** The current salt of the fake intents.near (mainnet's on 2026-12-17). */
const DUMMY_CURRENT_SALT = '252812b3'

/** The first bytes of a versioned intents nonce, as hex: magic 5628f6c6, version 0, the current salt. */
const VERSIONED_NONCE_HEADER = `5628f6c600${DUMMY_CURRENT_SALT}`

/** The bytes of VERSIONED_NONCE_HEADER. */
const NONCE_HEADER_BYTES = hex.decode(VERSIONED_NONCE_HEADER)

/** The length of an intents nonce, in bytes. */
const NONCE_LENGTH = 32

/**
 * How much later than the requested deadline 1Click sets the deadline of a spend quote, which it
 * also writes into the intent and its nonce: 72 hours (mainnet T4, 2026-12-17).
 */
const CONFIDENTIAL_DEADLINE_EXTENSION_MS = 72 * 3_600_000

/** Fakes Date at NOW (Bare has no jest clock). */
class FixedDate extends Date {
  constructor (...args) {
    super(...(args.length > 0 ? args : [NOW]))
  }

  static now () {
    return NOW
  }
}

globalThis.Date = FixedDate

/** Canonical JSON with sorted keys, as 1Click signs it (json-stable-stringify). */
function canonicalJson (value) {
  if (value === undefined || typeof value === 'function') return undefined
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item) ?? 'null').join(',')}]`
  const parts = []
  for (const key of Object.keys(value).sort()) {
    const json = canonicalJson(value[key])
    if (json !== undefined) parts.push(`${JSON.stringify(key)}:${json}`)
  }
  return `{${parts.join(',')}}`
}

/** Signs a quote response the way 1Click does (the signed request and quote fields, and the timestamp). */
function sign (response) {
  const r = response.quoteRequest
  const q = response.quote
  const signed = {
    dry: r.dry,
    swapType: r.swapType,
    slippageTolerance: r.slippageTolerance,
    originAsset: r.originAsset,
    depositType: r.depositType,
    destinationAsset: r.destinationAsset,
    amount: r.amount,
    refundTo: r.refundTo,
    refundType: r.refundType,
    recipient: r.recipient,
    recipientType: r.recipientType,
    deadline: r.deadline,
    quoteWaitingTimeMs: r.quoteWaitingTimeMs || undefined,
    referral: r.referral || undefined,
    amountIn: q.amountIn,
    minAmountIn: q.minAmountIn,
    amountOut: q.amountOut,
    minAmountOut: q.minAmountOut,
    ...(r.dry
      ? {}
      : {
          depositAddress: q.depositAddress || undefined,
          deadline: q.deadline || undefined,
          timeEstimate: q.timeEstimate || undefined,
          withdrawFee: q.withdrawFee || undefined
        }),
    timestamp: response.timestamp
  }
  const hash = base58.encode(sha256(new TextEncoder().encode(canonicalJson(signed))))
  response.signature = `ed25519:${base58.encode(ed25519.sign(new TextEncoder().encode(hash), SIGNING_SEED))}`
  return response
}

/** The last live spend quote the fake 1Click answered: generate-intent builds the transfer from it. */
let spendQuote

function quote (request) {
  const live = !request.dry
  const spend = request.depositType === 'CONFIDENTIAL_INTENTS'
  const depositAddress = spend ? DUMMY_SPEND_DEPOSIT_ADDRESS : DUMMY_DEPOSIT_ADDRESS
  const deadline = spend ? Date.parse(request.deadline) + CONFIDENTIAL_DEADLINE_EXTENSION_MS : Date.now() + 3_600_000
  const response = sign({
    quote: {
      amountIn: request.amount,
      minAmountIn: request.amount,
      amountOut: '4990000',
      minAmountOut: '4940000',
      withdrawFee: '5300',
      timeEstimate: 30,
      ...(live ? { depositAddress, deadline: new Date(deadline).toISOString() } : {})
    },
    quoteRequest: { ...request, depositMode: 'SIMPLE' },
    timestamp: new Date().toISOString(),
    correlationId: 'dummy-correlation-id'
  })
  if (live && spend) spendQuote = response
  return response
}

/**
 * The payload 1Click generates for the last live spend quote: one transfer of its input to its
 * deposit address, due at the quote deadline, with a nonce that carries that deadline (u64 little
 * endian, ns) and then the bytes 9.
 */
function spendPayload () {
  const nonce = new Uint8Array(NONCE_LENGTH).fill(9)
  nonce.set(NONCE_HEADER_BYTES, 0)
  new DataView(nonce.buffer).setBigUint64(NONCE_HEADER_BYTES.length, BigInt(Date.parse(spendQuote.quote.deadline)) * 1_000_000n, true)
  return JSON.stringify({
    deadline: spendQuote.quote.deadline,
    intents: [{ intent: 'transfer', receiver_id: spendQuote.quote.depositAddress, tokens: { [`imt:${TREASURY}:${spendQuote.quoteRequest.originAsset}`]: spendQuote.quote.amountIn } }],
    nonce: base64.encode(nonce),
    signer_id: OWNER_ID,
    verifying_contract: 'intents.far'
  })
}

const DUMMY_STATUS = {
  status: 'SUCCESS',
  updatedAt: '2026-12-16T12:00:00.000Z',
  correlationId: 'dummy-correlation-id',
  swapDetails: {
    originChainTxHashes: [{ hash: DUMMY_TX_HASH, explorerUrl: '' }],
    destinationChainTxHashes: [{ hash: DUMMY_PAYOUT_HASH, explorerUrl: '' }]
  }
}

const calls = []

async function fakeFetch (url, init = {}) {
  const { pathname } = new URL(url)
  const body = init.body ? JSON.parse(init.body) : undefined
  calls.push({ method: init.method ?? 'GET', url, headers: init.headers, body })

  let result = { message: 'dummy-not-found' }
  let status = 200
  if (body?.jsonrpc === '2.0' && url === NEAR_RPC_URL) {
    // The first default NEAR RPC is rate limited: the module retries it once, then reads the second.
    result = { message: 'dummy-rate-limited' }
    status = 429
  } else if (body?.jsonrpc === '2.0') result = { jsonrpc: '2.0', id: body.id, result: { result: Array.from(new TextEncoder().encode(JSON.stringify(DUMMY_CURRENT_SALT))), logs: [] } }
  else if (pathname.endsWith('/v0/auth/authenticate') && !signedByOwnerWithCurrentSalt(body.signedData)) {
    result = { message: 'signature verification failed' }
    status = 401
  } else if (pathname.endsWith('/v0/tokens')) result = DUMMY_TOKENS
  else if (pathname.endsWith('/v0/quote')) result = quote(body)
  else if (pathname.endsWith('/v0/deposit/submit')) result = { status: 'KNOWN_DEPOSIT_TX' }
  else if (pathname.endsWith('/v0/status')) result = DUMMY_STATUS
  else if (pathname.endsWith('/v0/auth/authenticate')) result = { accessToken: DUMMY_ACCESS_TOKEN, refreshToken: 'dummy-refresh-token', expiresIn: 3600, refreshExpiresIn: 2592000 }
  else if (pathname.endsWith('/v0/account/balances')) result = { balances: [{ tokenId: 'nep141:usdt.tether-token.near', available: '5000000', source: 'private' }] }
  else if (pathname.endsWith('/v0/generate-intent')) result = { intent: { standard: 'erc191', payload: spendPayload() }, correlationId: 'dummy-generate-correlation-id' }
  else if (pathname.endsWith('/v0/submit-intent')) result = { intentHash: DUMMY_INTENT_HASH, correlationId: 'dummy-submit-correlation-id' }
  else status = 404

  return { status, headers: { get: () => null }, text: async () => JSON.stringify(result) }
}

/** The calls the module made to the account, in order: [method, ...args]. */
const accountCalls = []

/** A dummy EVM account on Ethereum (chain id 1) that records every call. */
class WalletAccountEvm {
  constructor () {
    this._provider = { getNetwork: async () => { accountCalls.push(['getNetwork']); return { chainId: 1n } } }
  }

  async getAddress () { accountCalls.push(['getAddress']); return ADDRESS }
  async getBalance () { accountCalls.push(['getBalance']); return DUMMY_BALANCE }
  async getTokenBalance (token) { accountCalls.push(['getTokenBalance', token]); return DUMMY_TOKEN_BALANCE }
  async quoteTransfer (options) { accountCalls.push(['quoteTransfer', options]); return { fee: DUMMY_FEE } }
  async quoteSendTransaction (tx) { accountCalls.push(['quoteSendTransaction', tx]); return { fee: DUMMY_FEE } }
  async sendTransaction (tx) { accountCalls.push(['sendTransaction', tx]); return { hash: DUMMY_TX_HASH, fee: DUMMY_FEE } }
  async transfer (options) { accountCalls.push(['transfer', options]); return { hash: DUMMY_TX_HASH, fee: DUMMY_FEE } }
}

const DUMMY_ACCESS_TOKEN = 'dummy-access-token'

/** The throwaway key of the NEAR Confidential Balance owner. */
const OWNER_KEY = sha256(new TextEncoder().encode('dummy-evm-key'))
const OWNER_ID = '0x724ade1293e8d4ea213920c2983b59b78bab8fad'

/** The keccak256 hash of an EIP-191 personal message. */
function personalMessageHash (text) {
  const message = new TextEncoder().encode(text)
  return keccak256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${message.length}`), ...message]))
}

/**
 * Checks a sign-in like intents.near: the erc191 signature recovers to the owner and the nonce
 * carries the current salt.
 */
function signedByOwnerWithCurrentSalt ({ payload, signature }) {
  const bytes = base58.decode(signature.slice('secp256k1:'.length))
  const publicKey = secp256k1.recoverPublicKey(new Uint8Array([bytes[64], ...bytes.subarray(0, 64)]), personalMessageHash(payload), { prehash: false })
  const nonce = base64.decode(JSON.parse(payload).nonce)
  return hex.encode(publicKey) === hex.encode(secp256k1.getPublicKey(OWNER_KEY)) && hex.encode(nonce.subarray(0, 9)) === VERSIONED_NONCE_HEADER
}

/** A dummy EVM account that signs messages like wdk-wallet-evm (0x r s v, v 27 or 28). */
class WalletAccountEvmOwner extends WalletAccountEvm {
  async getAddress () { return OWNER_ID.toUpperCase().replace('0X', '0x') }
  async sign (message) {
    const recovered = secp256k1.sign(personalMessageHash(message), OWNER_KEY, { prehash: false, format: 'recovered' })
    return `0x${hex.encode(recovered.subarray(1))}${(recovered[0] + 27).toString(16)}`
  }
}

/** Authenticates the owner, reads its NEAR Confidential Balance, quotes a shield into it and withdraws from it, from the packed entry. */
async function confidentialBalance () {
  const owner = new WalletAccountEvmOwner()
  // retryDelayMs 0: bare-timers expire by Date.now(), which FixedDate freezes, so a timed wait
  // before the retry of the rate limited NEAR RPC would never end here.
  const protocol = new NearIntentsSwidgeProtocol(owner, { fetch: fakeFetch, retryDelayMs: 0 })
  const first = calls.length

  const session = await protocol.authenticateConfidentialBalance()
  checkEqual(session, { accountId: OWNER_ID, standard: 'erc191', expiresAt: 1_797_426_000 }, 'session')

  const balances = await protocol.getConfidentialBalances()
  checkEqual(balances, [{ token: 'nep141:usdt.tether-token.near', amount: 5_000_000n }], 'balances')

  const [limited, limitedRetry, saltRead, auth, read] = calls.slice(first)
  checkEqual([limited.url, limitedRetry.url], [NEAR_RPC_URL, NEAR_RPC_URL], 'rate limited salt read and its one retry')
  checkEqual(saltRead, {
    method: 'POST',
    url: NEAR_RPC_FALLBACK_URL,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: {
      jsonrpc: '2.0',
      id: 'wdk-near-intents-salt',
      method: 'query',
      params: { request_type: 'call_function', finality: 'final', account_id: 'intents.near', method_name: 'current_salt', args_base64: 'e30=' }
    }
  }, 'salt read of intents.near')
  checkEqual(read, { method: 'GET', url: `${BASE_URL}/v0/account/balances`, headers: { ...GET_HEADERS, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` }, body: undefined }, 'balances request')
  check(auth.url === `${BASE_URL}/v0/auth/authenticate` && auth.body.signedData.standard === 'erc191', 'authentication request')

  // The nonce has the runtime's random bytes: check its fixed fields, and the signature.
  const { payload, signature } = auth.body.signedData
  const fields = JSON.parse(payload)
  const nonce = base64.decode(fields.nonce)
  checkEqual([fields.signer_id, fields.verifying_contract, fields.deadline, nonce.length, hex.encode(nonce.subarray(0, 9))],
    [OWNER_ID, 'intents.near', '2026-12-16T12:05:00.000Z', 32, VERSIONED_NONCE_HEADER], 'payload')
  const bytes = base58.decode(signature.slice('secp256k1:'.length))
  const publicKey = secp256k1.recoverPublicKey(new Uint8Array([bytes[64], ...bytes.subarray(0, 64)]), personalMessageHash(payload), { prehash: false })
  check(hex.encode(publicKey) === hex.encode(secp256k1.getPublicKey(OWNER_KEY)), 'signature does not recover to the owner')

  // Shield: a dry quote into the owner's NEAR Confidential Balance, with the session as Bearer.
  // A shield needs a partner key path: the base url counts as one.
  const shielding = new NearIntentsSwidgeProtocol(owner, { fetch: fakeFetch, baseUrl: BASE_URL, quoteSigningPublicKey: PUBLIC_KEY, retryDelayMs: 0 })
  const shield = await shielding.quoteSwidge({ fromToken: ETH_USDT, toToken: ETH_USDT, fromTokenAmount: 5_000_000n, toConfidentialBalance: true })
  checkEqual(shield, {
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_990_000n,
    toTokenAmountMin: 4_940_000n,
    fees: [NETWORK_FEE, { ...WITHDRAW_FEE, token: ETH_USDT_ASSET, chain: 'eth' }],
    estimatedDuration: 30,
    expiry: 1_797_424_200,
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: true,
    confidentiality: 'basic',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    networkFeeEstimate: { available: true },
    correlationId: 'dummy-correlation-id'
  }, 'shield quote')
  checkEqual(calls.at(-1), {
    method: 'POST',
    url: `${BASE_URL}/v0/quote`,
    headers: { ...POST_HEADERS, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` },
    body: {
      ...LIVE_REQUEST,
      dry: true,
      destinationAsset: ETH_USDT_ASSET,
      refundTo: await owner.getAddress(),
      recipient: OWNER_ID,
      recipientType: 'CONFIDENTIAL_INTENTS',
      confidentiality: 'basic'
    }
  }, 'shield quote request')

  // Spend: withdraw 2 USDT from the balance to USDT0 on Arbitrum with one signed intent.
  const beforeSpend = calls.length
  const spend = await shielding.swidge({ fromConfidentialBalance: true, fromToken: NEAR_USDT_ASSET, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: 2_000_000n, recipient: ADDRESS })
  checkEqual(spend, {
    id: DUMMY_SPEND_DEPOSIT_ADDRESS,
    hash: undefined,
    hashType: 'intent',
    fees: [WITHDRAW_FEE],
    transactions: [],
    fromTokenAmount: 2_000_000n,
    toTokenAmount: 4_990_000n,
    toTokenAmountMin: 4_940_000n,
    depositAddress: DUMMY_SPEND_DEPOSIT_ADDRESS,
    depositMemo: undefined,
    swapType: 'EXACT_INPUT',
    minAmountIn: 2_000_000n,
    confidential: true,
    confidentiality: 'basic',
    networkFeeMode: 'sponsored',
    appFeesEchoed: [],
    depositSubmitted: true,
    depositSubmitError: undefined,
    correlationId: 'dummy-submit-correlation-id',
    quoteSignature: spendQuote.signature,
    quoteResponse: spendQuote,
    expiry: 1_797_683_400, // the requested NOW + 30 minutes plus 72 hours, in unix seconds
    estimatedDuration: 30,
    requoted: false,
    initialFromTokenAmount: undefined,
    intentHash: DUMMY_INTENT_HASH,
    confidentialBalanceBefore: [{ token: NEAR_USDT_ASSET, amount: 5_000_000n }, { token: spendQuote.quoteRequest.destinationAsset, amount: 0n }]
  }, 'spend result')

  const spendRequest = {
    ...LIVE_REQUEST,
    originAsset: NEAR_USDT_ASSET,
    depositType: 'CONFIDENTIAL_INTENTS',
    amount: '2000000',
    refundTo: OWNER_ID,
    refundType: 'CONFIDENTIAL_INTENTS',
    confidentiality: 'basic'
  }
  // The token list is still cached from the shield quote: the balance read comes first.
  const [balanceRead, live, generate, submit] = calls.slice(beforeSpend)
  checkEqual([balanceRead.url, balanceRead.headers.Authorization, calls.length - beforeSpend],
    [`${BASE_URL}/v0/account/balances`, `Bearer ${DUMMY_ACCESS_TOKEN}`, 4], 'spend requests')
  checkEqual(live, { method: 'POST', url: `${BASE_URL}/v0/quote`, headers: { ...POST_HEADERS, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` }, body: spendRequest }, 'spend quote request')
  checkEqual(generate, {
    method: 'POST',
    url: `${BASE_URL}/v0/generate-intent`,
    headers: POST_HEADERS,
    body: { type: 'swap_transfer', standard: 'erc191', signerId: OWNER_ID, depositAddress: DUMMY_SPEND_DEPOSIT_ADDRESS }
  }, 'generate-intent request')
  check(submit.url === `${BASE_URL}/v0/submit-intent` && submit.body.type === 'swap_transfer', 'submit-intent request')

  // The account signed exactly the generated payload; the signature recovers to the owner.
  const signed = submit.body.signedData
  check(signed.standard === 'erc191' && signed.payload === spendPayload(), 'signed payload is not the generated one')
  const intentBytes = base58.decode(signed.signature.slice('secp256k1:'.length))
  const signer = secp256k1.recoverPublicKey(new Uint8Array([intentBytes[64], ...intentBytes.subarray(0, 64)]), personalMessageHash(signed.payload), { prehash: false })
  check(hex.encode(signer) === hex.encode(secp256k1.getPublicKey(OWNER_KEY)), 'intent signature does not recover to the owner')

  // The fake balance never changes: the confirmation by balance reads once, then times out.
  const beforeWait = calls.length
  const settlement = await shielding.waitForConfidentialSettlement(spend, { timeoutMs: 0 })
  checkEqual([settlement.status, settlement.operation, settlement.debit, settlement.reads],
    ['TIMEOUT', 'withdraw', { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 0n }, 1], 'spend settlement')
  checkEqual(calls.slice(beforeWait).map(call => `${call.method} ${call.url}`), [`GET ${BASE_URL}/v0/account/balances`], 'spend settlement requests')

  // Private send: a dry quote of 1 USDT from the balance into another owner's (a Solana owner id).
  const OTHER_OWNER_ID = 'ab'.repeat(32)
  const beforeSend = calls.length
  const send = await shielding.quoteSwidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken: NEAR_USDT_ASSET, toToken: NEAR_USDT_ASSET, fromTokenAmount: 1_000_000n, recipient: OTHER_OWNER_ID })
  checkEqual([send.fromTokenAmount, send.swapType, send.confidential, send.networkFeeMode, send.fees],
    [1_000_000n, 'EXACT_INPUT', true, 'sponsored', [{ ...WITHDRAW_FEE, token: NEAR_USDT_ASSET, chain: 'near' }]], 'private send quote')
  checkEqual(calls.slice(beforeSend), [{
    method: 'POST',
    url: `${BASE_URL}/v0/quote`,
    headers: { ...POST_HEADERS, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` },
    body: { ...spendRequest, dry: true, destinationAsset: NEAR_USDT_ASSET, amount: '1000000', recipient: OTHER_OWNER_ID, recipientType: 'CONFIDENTIAL_INTENTS' }
  }], 'private send quote request')
}

const BASE_URL = 'https://1click.chaindefuser.com'
const GET_HEADERS = { Accept: 'application/json' }
const POST_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' }

/** Canonical serialisation (sorted keys, bigints and undefined values kept) for exact comparisons. */
function serialise (value) {
  if (value === undefined) return 'undefined'
  if (typeof value === 'bigint') return `${value}n`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(serialise).join(',')}]`
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${serialise(value[key])}`).join(',')}}`
}

function check (condition, message) {
  if (!condition) throw new Error(`Bare packed flow failed: ${message}`)
}

function checkEqual (actual, expected, message) {
  const [a, e] = [serialise(actual), serialise(expected)]
  check(a === e, `${message}\n  expected: ${e}\n  actual:   ${a}`)
}

const NETWORK_FEE = { type: 'network', amount: DUMMY_FEE, token: 'nep141:eth.omft.near', chain: 'eth', included: false, description: 'Estimated network fee of the deposit.' }
const WITHDRAW_FEE = { type: 'protocol', amount: 5_300n, token: ARB_USDT0_ASSET, chain: 'arb', included: true, description: '1Click withdrawal fee.' }

/** The live quote request the module sends for the options of main(). */
const LIVE_REQUEST = {
  dry: false,
  swapType: 'EXACT_INPUT',
  slippageTolerance: 100,
  originAsset: ETH_USDT_ASSET,
  depositType: 'ORIGIN_CHAIN',
  destinationAsset: ARB_USDT0_ASSET,
  amount: '5000000',
  refundTo: ADDRESS,
  refundType: 'ORIGIN_CHAIN',
  recipient: ADDRESS,
  recipientType: 'DESTINATION_CHAIN',
  deadline: '2026-12-16T12:30:00.000Z',
  referral: 'tether-wdk',
  confidentiality: 'public'
}

async function main () {
  check(typeof Bare !== 'undefined', 'not running under Bare') // eslint-disable-line no-undef

  const account = new WalletAccountEvm()
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch: fakeFetch, quoteSigningPublicKey: PUBLIC_KEY })

  const options = { fromToken: ETH_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

  const dry = await protocol.quoteSwidge(options)
  checkEqual(dry, {
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_990_000n,
    toTokenAmountMin: 4_940_000n,
    fees: [NETWORK_FEE, WITHDRAW_FEE],
    estimatedDuration: 30,
    expiry: 1_797_424_200, // NOW + 30 minutes, in unix seconds
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: false,
    confidentiality: 'public',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    networkFeeEstimate: { available: true },
    correlationId: 'dummy-correlation-id'
  }, 'dry quote')

  const result = await protocol.swidge(options)
  const DUMMY_LIVE_QUOTE = quote(LIVE_REQUEST)
  checkEqual(result, {
    id: DUMMY_DEPOSIT_ADDRESS,
    hash: DUMMY_TX_HASH,
    hashType: 'transaction',
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_990_000n,
    toTokenAmountMin: 4_940_000n,
    fees: [{ ...NETWORK_FEE, description: 'Network fee of the deposit.' }, WITHDRAW_FEE],
    estimatedDuration: 30,
    expiry: 1_797_426_000, // NOW + 1 hour, in unix seconds
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: false,
    confidentiality: 'public',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    correlationId: 'dummy-correlation-id',
    depositAddress: DUMMY_DEPOSIT_ADDRESS,
    depositMemo: undefined,
    depositSubmitted: true,
    depositSubmitError: undefined,
    initialFromTokenAmount: undefined,
    requoted: false,
    quoteResponse: DUMMY_LIVE_QUOTE,
    quoteSignature: DUMMY_LIVE_QUOTE.signature,
    transactions: [{ type: 'source', chain: 'eth', hash: DUMMY_TX_HASH }]
  }, 'swidge result')
  checkEqual(accountCalls, [
    ['getNetwork'],
    ['getAddress'],
    ['quoteTransfer', { token: ETH_USDT, recipient: ADDRESS, amount: 5_000_000n }],
    ['getAddress'],
    ['getTokenBalance', ETH_USDT],
    ['quoteTransfer', { token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }],
    ['getTokenBalance', ETH_USDT],
    ['getBalance'],
    ['transfer', { token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]
  ], 'account calls')

  const status = await protocol.getSwidgeStatus(DUMMY_DEPOSIT_ADDRESS)
  // DUMMY_STATUS has no quote response: the swap details and chains are unknown.
  checkEqual(status, {
    status: 'completed',
    rawStatus: 'SUCCESS',
    updatedAt: '2026-12-16T12:00:00.000Z',
    correlationId: 'dummy-correlation-id',
    swapType: undefined,
    minAmountIn: undefined,
    depositedAmount: undefined,
    refundedAmount: undefined,
    refundReason: undefined,
    transactions: [
      { type: 'source', chain: undefined, hash: DUMMY_TX_HASH },
      { type: 'destination', chain: undefined, hash: DUMMY_PAYOUT_HASH }
    ]
  }, 'status')

  checkEqual(calls, [
    { method: 'GET', url: `${BASE_URL}/v0/tokens`, headers: GET_HEADERS, body: undefined },
    { method: 'POST', url: `${BASE_URL}/v0/quote`, headers: POST_HEADERS, body: { ...LIVE_REQUEST, dry: true } },
    { method: 'POST', url: `${BASE_URL}/v0/quote`, headers: POST_HEADERS, body: LIVE_REQUEST },
    { method: 'POST', url: `${BASE_URL}/v0/deposit/submit`, headers: POST_HEADERS, body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } },
    { method: 'GET', url: `${BASE_URL}/v0/status?depositAddress=${DUMMY_DEPOSIT_ADDRESS}`, headers: GET_HEADERS, body: undefined }
  ], 'fake API calls')

  await confidentialBalance()

  console.log(`bare packed flow passed (Bare ${Bare.version}): quote, swidge, status, NEAR Confidential Balance session, balance, shield quote, spend and private send quote from the packed bare entry`) // eslint-disable-line no-undef
}

main().catch((error) => {
  console.error(error)
  Bare.exit(1) // eslint-disable-line no-undef
})
