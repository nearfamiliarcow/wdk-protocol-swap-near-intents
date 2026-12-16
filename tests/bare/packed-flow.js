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
import NearIntentsSwidgeProtocol, { verifyQuoteSignature } from '@defuse-protocol/wdk-protocol-swidge-near-intents'

import { ed25519 } from '@noble/curves/ed25519.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base58 } from '@scure/base'

const SIGNING_SEED = new Uint8Array(32).fill(7)
const PUBLIC_KEY = `ed25519:${base58.encode(ed25519.getPublicKey(SIGNING_SEED))}`

const ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'
const DUMMY_DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const DUMMY_TX_HASH = '0x5f2b1c4e8d7a6b3c9e0f1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d7e8f9a0b1c2d'
const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'

const DUMMY_TOKENS = [
  { assetId: `nep141:eth-${ETH_USDT}.omft.near`, decimals: 6, blockchain: 'eth', symbol: 'USDT', price: 1, contractAddress: ETH_USDT },
  { assetId: 'nep141:eth.omft.near', decimals: 18, blockchain: 'eth', symbol: 'ETH', price: 3000 },
  { assetId: `nep141:arb-${ARB_USDT0}.omft.near`, decimals: 6, blockchain: 'arb', symbol: 'USDT0', price: 1, contractAddress: ARB_USDT0 },
  { assetId: 'nep141:arb.omft.near', decimals: 18, blockchain: 'arb', symbol: 'ETH', price: 3000 }
]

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

function quote (request) {
  const live = !request.dry
  return sign({
    quote: {
      amountIn: request.amount,
      minAmountIn: request.amount,
      amountOut: '4990000',
      minAmountOut: '4940000',
      withdrawFee: '5300',
      timeEstimate: 30,
      ...(live ? { depositAddress: DUMMY_DEPOSIT_ADDRESS, deadline: new Date(Date.now() + 3_600_000).toISOString() } : {})
    },
    quoteRequest: { ...request, depositMode: 'SIMPLE' },
    timestamp: new Date().toISOString(),
    correlationId: 'dummy-correlation-id'
  })
}

const DUMMY_STATUS = {
  status: 'SUCCESS',
  updatedAt: '2026-12-16T12:00:00.000Z',
  correlationId: 'dummy-correlation-id',
  swapDetails: {
    originChainTxHashes: [{ hash: DUMMY_TX_HASH, explorerUrl: '' }],
    destinationChainTxHashes: [{ hash: '0x9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6f5e4d3c2b1a0f9e8d', explorerUrl: '' }]
  }
}

const calls = []

async function fakeFetch (url, init = {}) {
  const { pathname } = new URL(url)
  const body = init.body ? JSON.parse(init.body) : undefined
  calls.push(`${init.method ?? 'GET'} ${pathname}`)

  let result = { message: 'not found' }
  let status = 200
  if (pathname.endsWith('/v0/tokens')) result = DUMMY_TOKENS
  else if (pathname.endsWith('/v0/quote')) result = quote(body)
  else if (pathname.endsWith('/v0/deposit/submit')) result = { status: 'KNOWN_DEPOSIT_TX' }
  else if (pathname.endsWith('/v0/status')) result = DUMMY_STATUS
  else status = 404

  return { status, headers: { get: () => null }, text: async () => JSON.stringify(result) }
}

/** A dummy EVM account on Ethereum (chain id 1). */
class WalletAccountEvm {
  constructor () {
    this._provider = { getNetwork: async () => ({ chainId: 1n }) }
    this.sent = []
  }

  async getAddress () { return ADDRESS }
  async getBalance () { return 10n ** 18n }
  async getTokenBalance () { return 10n ** 12n }
  async quoteTransfer () { return { fee: 1000n } }
  async quoteSendTransaction () { return { fee: 1000n } }
  async sendTransaction () { throw new Error('unexpected native send') }
  async transfer (options) { this.sent.push(options); return { hash: DUMMY_TX_HASH, fee: 1000n } }
}

function check (condition, message) {
  if (!condition) throw new Error(`Bare packed flow failed: ${message}`)
}

async function main () {
  check(typeof Bare !== 'undefined', 'not running under Bare') // eslint-disable-line no-undef

  const account = new WalletAccountEvm()
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch: fakeFetch, quoteSigningPublicKey: PUBLIC_KEY })

  const options = { fromToken: ETH_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

  const dry = await protocol.quoteSwidge(options)
  check(dry.fromTokenAmount === 5_000_000n && dry.toTokenAmount === 4_990_000n && dry.toTokenAmountMin === 4_940_000n, 'dry quote amounts')

  const result = await protocol.swidge(options)
  check(result.id === DUMMY_DEPOSIT_ADDRESS && result.hash === DUMMY_TX_HASH && result.depositSubmitted === true, 'swidge result')
  check(account.sent.length === 1 && account.sent[0].token === ETH_USDT && account.sent[0].recipient === DUMMY_DEPOSIT_ADDRESS && account.sent[0].amount === 5_000_000n, 'deposit transfer')
  check(verifyQuoteSignature(result.quoteResponse, PUBLIC_KEY), 'signature re-check')

  const status = await protocol.getSwidgeStatus(result.id)
  check(status.status === 'completed' && status.rawStatus === 'SUCCESS', 'status')

  const expectedCalls = ['GET /v0/tokens', 'POST /v0/quote', 'POST /v0/quote', 'POST /v0/deposit/submit', 'GET /v0/status']
  check(JSON.stringify(calls) === JSON.stringify(expectedCalls), `fake API calls: ${calls.join(', ')}`)

  console.log(`bare packed flow passed (Bare ${Bare.version}): quote, swidge, status from the packed bare entry`) // eslint-disable-line no-undef
}

main().catch((error) => {
  console.error(error)
  Bare.exit(1) // eslint-disable-line no-undef
})
