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

// Bare runtime smoke test (T5). Run with `npm run test:bare` (the `bare` binary from
// node_modules/.bin). Loads the module through its Bare entry (bare.js: bare-wdk-runtime
// globals and import map), then runs discovery, a dry quote and a swidge against a fake 1Click
// API and a fake account. No network: every request goes to the in-memory fake fetch.

// The Bare entry must be imported first: it installs the bare-wdk-runtime globals
// (TextEncoder, AbortController, fetch, ...) that @noble needs at module evaluation.
import NearIntentsSwidgeProtocol from '../../bare.js'

import { TEST_SIGNING_PUBLIC_KEY as PUBLIC_KEY, signQuote as sign } from '../quote-signer.js'

/** The fixed clock of the smoke test: 2026-12-16 12:00:00 UTC. */
const NOW = Date.parse('2026-12-16T12:00:00.000Z')

const ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'
const DUMMY_DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const DUMMY_TX_HASH = '0x8b1f3e2a97c04d6f5e18a3b7c29d40e6f1a57b83c6d204e9f7a1b05c38e6d924'
const DUMMY_FEE = 1000n
const DUMMY_BALANCE = 10n ** 18n
const DUMMY_TOKEN_BALANCE = 10n ** 12n
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const BASE_USDC_ASSET = `nep141:base-${BASE_USDC}.omft.near`
const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
const ARB_USDC_ASSET = `nep141:arb-${ARB_USDC}.omft.near`

const DUMMY_TOKENS = [
  { assetId: BASE_USDC_ASSET, decimals: 6, blockchain: 'base', symbol: 'USDC', price: 1, contractAddress: BASE_USDC },
  { assetId: 'nep141:base.omft.near', decimals: 18, blockchain: 'base', symbol: 'ETH', price: 3000 },
  { assetId: ARB_USDC_ASSET, decimals: 6, blockchain: 'arb', symbol: 'USDC', price: 1, contractAddress: ARB_USDC },
  { assetId: 'nep141:arb.omft.near', decimals: 18, blockchain: 'arb', symbol: 'ETH', price: 3000 }
]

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

const calls = []

async function fakeFetch (url, init = {}) {
  const { pathname } = new URL(url)
  const body = init.body ? JSON.parse(init.body) : undefined
  calls.push({ method: init.method ?? 'GET', url, headers: init.headers, body })

  let result = { message: 'dummy-not-found' }
  let status = 200
  if (pathname.endsWith('/v0/tokens')) result = DUMMY_TOKENS
  else if (pathname.endsWith('/v0/quote')) result = quote(body)
  else if (pathname.endsWith('/v0/deposit/submit')) result = { status: 'PENDING_DEPOSIT' }
  else status = 404

  return { status, headers: { get: () => null }, text: async () => JSON.stringify(result) }
}

/** The calls the module made to the account, in order: [method, ...args]. */
const accountCalls = []

/** A dummy EVM account on Base (chain id 8453) that records every call. */
class WalletAccountEvm {
  constructor () {
    this._provider = { getNetwork: async () => { accountCalls.push(['getNetwork']); return { chainId: 8453n } } }
  }

  async getAddress () { accountCalls.push(['getAddress']); return ADDRESS }
  async getBalance () { accountCalls.push(['getBalance']); return DUMMY_BALANCE }
  async getTokenBalance (token) { accountCalls.push(['getTokenBalance', token]); return DUMMY_TOKEN_BALANCE }
  async quoteTransfer (options) { accountCalls.push(['quoteTransfer', options]); return { fee: DUMMY_FEE } }
  async quoteSendTransaction (tx) { accountCalls.push(['quoteSendTransaction', tx]); return { fee: DUMMY_FEE } }
  async sendTransaction (tx) { accountCalls.push(['sendTransaction', tx]); return { hash: DUMMY_TX_HASH, fee: DUMMY_FEE } }
  async transfer (options) { accountCalls.push(['transfer', options]); return { hash: DUMMY_TX_HASH, fee: DUMMY_FEE } }
}

/** Canonical serialisation (sorted keys, bigints and undefined values kept) for exact comparisons. */
function serialise (value) {
  if (value === undefined) return 'undefined'
  if (typeof value === 'bigint') return `${value}n`
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(serialise).join(',')}]`
  return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${serialise(value[key])}`).join(',')}}`
}

function check (condition, message) {
  if (!condition) throw new Error(`Bare smoke test failed: ${message}`)
}

function checkEqual (actual, expected, message) {
  const [a, e] = [serialise(actual), serialise(expected)]
  check(a === e, `${message}\n  expected: ${e}\n  actual:   ${a}`)
}

const BASE_URL = 'https://1click.chaindefuser.com'
const GET_HEADERS = { Accept: 'application/json' }
const POST_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' }

const NETWORK_FEE = { type: 'network', amount: DUMMY_FEE, token: 'nep141:base.omft.near', chain: 'base', included: false, description: 'Estimated network fee of the deposit.' }
const WITHDRAW_FEE = { type: 'protocol', amount: 5_300n, token: ARB_USDC_ASSET, chain: 'arb', included: true, description: '1Click withdrawal fee.' }

const EXPECTED_CHAINS = [
  { id: 'base', name: 'Base', nativeToken: 'ETH', sourceSupported: true, type: 'evm' },
  { id: 'arb', name: 'Arbitrum One', nativeToken: 'ETH', sourceSupported: true, type: 'evm' }
]

/** The quote request the module sends for the options of main(). */
function quoteRequest (overrides = {}) {
  return {
    dry: true,
    swapType: 'EXACT_INPUT',
    slippageTolerance: 100,
    originAsset: BASE_USDC_ASSET,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: ARB_USDC_ASSET,
    amount: '5000000',
    refundTo: ADDRESS,
    refundType: 'ORIGIN_CHAIN',
    recipient: ADDRESS,
    recipientType: 'DESTINATION_CHAIN',
    deadline: '2026-12-16T12:30:00.000Z',
    referral: 'dummy-app-tether-wdk',
    confidentiality: 'public',
    ...overrides
  }
}

async function main () {
  check(typeof Bare !== 'undefined', 'not running under Bare') // eslint-disable-line no-undef
  check(typeof AbortSignal.timeout === 'function', 'AbortSignal.timeout missing')

  const account = new WalletAccountEvm()
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch: fakeFetch, quoteSigningPublicKey: PUBLIC_KEY, appName: 'dummy-app' })

  const chains = await protocol.getSupportedChains()
  checkEqual(chains, EXPECTED_CHAINS, 'supported chains')

  const options = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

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
    confidential: false, // a custom fetch alone is keyless: public by default
    confidentiality: 'public',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    networkFeeEstimate: { available: true },
    correlationId: 'dummy-correlation-id'
  }, 'dry quote')

  const result = await protocol.swidge(options)
  const DUMMY_LIVE_QUOTE = quote(quoteRequest({ dry: false }))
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
    transactions: [{ type: 'source', chain: 'base', hash: DUMMY_TX_HASH }]
  }, 'swidge result')
  checkEqual(accountCalls, [
    ['getNetwork'],
    ['getAddress'],
    ['quoteTransfer', { token: BASE_USDC, recipient: ADDRESS, amount: 5_000_000n }],
    ['getAddress'],
    ['getTokenBalance', BASE_USDC],
    ['quoteTransfer', { token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }],
    ['getTokenBalance', BASE_USDC],
    ['getBalance'],
    ['transfer', { token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]
  ], 'account calls')
  checkEqual(calls, [
    { method: 'GET', url: `${BASE_URL}/v0/tokens`, headers: GET_HEADERS, body: undefined },
    { method: 'POST', url: `${BASE_URL}/v0/quote`, headers: POST_HEADERS, body: quoteRequest() },
    { method: 'POST', url: `${BASE_URL}/v0/quote`, headers: POST_HEADERS, body: quoteRequest({ dry: false }) },
    { method: 'POST', url: `${BASE_URL}/v0/deposit/submit`, headers: POST_HEADERS, body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } }
  ], 'fake API calls')

  console.log(`bare smoke test passed (Bare ${Bare.version}; ${calls.length} fake API calls)`) // eslint-disable-line no-undef
}

main().catch((error) => {
  console.error(error)
  Bare.exit(1) // eslint-disable-line no-undef
})
