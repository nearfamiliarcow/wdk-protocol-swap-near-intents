// Bare runtime smoke test (T5). Run with `npm run test:bare` (the `bare` binary from
// node_modules/.bin). Loads the module through its Bare entry (bare.js: bare-wdk-runtime
// globals and import map), then runs discovery, a dry quote and a swidge against a fake 1Click
// API and a fake account. No network: every request goes to the in-memory fake fetch.

// The Bare entry must be imported first: it installs the bare-wdk-runtime globals
// (TextEncoder, AbortController, fetch, ...) that @noble needs at module evaluation.
import NearIntentsSwidgeProtocol, { verifyQuoteSignature } from '../../bare.js'

import { ed25519 } from '@noble/curves/ed25519.js'
import { base58 } from '@scure/base'

import { quoteHash } from '../../src/quote-signature.js'

const SEED = new Uint8Array(32).fill(7)
const PUBLIC_KEY = `ed25519:${base58.encode(ed25519.getPublicKey(SEED))}`

const ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'
const DEPOSIT = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'

const TOKENS = [
  { assetId: `nep141:base-${BASE_USDC}.omft.near`, decimals: 6, blockchain: 'base', symbol: 'USDC', price: 1, contractAddress: BASE_USDC },
  { assetId: 'nep141:base.omft.near', decimals: 18, blockchain: 'base', symbol: 'ETH', price: 3000 },
  { assetId: `nep141:arb-${ARB_USDC}.omft.near`, decimals: 6, blockchain: 'arb', symbol: 'USDC', price: 1, contractAddress: ARB_USDC },
  { assetId: 'nep141:arb.omft.near', decimals: 18, blockchain: 'arb', symbol: 'ETH', price: 3000 }
]

function sign (response) {
  const signature = ed25519.sign(new TextEncoder().encode(quoteHash(response)), SEED)
  response.signature = `ed25519:${base58.encode(signature)}`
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
      ...(live ? { depositAddress: DEPOSIT, deadline: new Date(Date.now() + 3_600_000).toISOString() } : {})
    },
    quoteRequest: { ...request, depositMode: 'SIMPLE' },
    timestamp: new Date().toISOString(),
    correlationId: 'bare-smoke'
  })
}

const calls = []

async function fakeFetch (url, init = {}) {
  const { pathname } = new URL(url)
  const body = init.body ? JSON.parse(init.body) : undefined
  calls.push(pathname)

  let result = { message: 'not found' }
  let status = 200
  if (pathname.endsWith('/v0/tokens')) result = TOKENS
  else if (pathname.endsWith('/v0/quote')) result = quote(body)
  else if (pathname.endsWith('/v0/deposit/submit')) result = { status: 'PENDING_DEPOSIT' }
  else status = 404

  return { status, headers: { get: () => null }, text: async () => JSON.stringify(result) }
}

class WalletAccountEvm {
  constructor () {
    this._provider = { getNetwork: async () => ({ chainId: 8453n }) }
    this.sent = []
  }

  async getAddress () { return ADDRESS }
  async getBalance () { return 10n ** 18n }
  async getTokenBalance () { return 10n ** 12n }
  async quoteTransfer () { return { fee: 1000n } }
  async quoteSendTransaction () { return { fee: 1000n } }
  async sendTransaction () { throw new Error('unexpected native send') }
  async transfer (options) { this.sent.push(options); return { hash: '0xbare', fee: 1000n } }
}

function check (condition, message) {
  if (!condition) throw new Error(`Bare smoke test failed: ${message}`)
}

async function main () {
  check(typeof Bare !== 'undefined', 'not running under Bare') // eslint-disable-line no-undef
  check(typeof AbortSignal.timeout === 'function', 'AbortSignal.timeout missing')

  const account = new WalletAccountEvm()
  const protocol = new NearIntentsSwidgeProtocol(account, { fetch: fakeFetch, quoteSigningPublicKey: PUBLIC_KEY, appName: 'bare-smoke' })

  const chains = await protocol.getSupportedChains()
  check(chains.some(c => c.id === 'base' && c.sourceSupported), 'base not listed as a source chain')

  const options = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

  const dry = await protocol.quoteSwidge(options)
  check(dry.fromTokenAmount === 5_000_000n && dry.toTokenAmount === 4_990_000n, 'dry quote amounts')
  check(dry.confidential === false && dry.confidentiality === 'public', 'a custom fetch alone is keyless: public by default')

  const result = await protocol.swidge(options)
  check(result.depositAddress === DEPOSIT && result.depositSubmitted === true, 'swidge result')
  check(account.sent.length === 1 && account.sent[0].amount === 5_000_000n, 'deposit transfer')

  check(verifyQuoteSignature(result.quoteResponse, PUBLIC_KEY), 'signature re-check')

  console.log(`bare smoke test passed (Bare ${Bare.version}; ${calls.length} fake API calls)`) // eslint-disable-line no-undef
}

main().catch((error) => {
  console.error(error)
  Bare.exit(1) // eslint-disable-line no-undef
})
