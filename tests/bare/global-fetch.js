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

// Bare runtime check of the default fetch. Run with `npm run test:bare`. smoke.js and
// packed-flow.js inject a fake fetch, so they never reach the global fetch that bare-wdk-runtime
// installs (bare-fetch), which is the one HTTP path that differs from Node. This test passes no
// 'fetch' option: the module sends real requests with bare-fetch to a fake 1Click API on a
// loopback server (bare-http1, 127.0.0.1 only, no outside network). It checks what the server
// receives (method, path, JSON body, API key and content type headers) and what the module reads
// back (status, body, the Retry-After header), and that the timeout signal aborts a request the
// server never answers.

// The Bare entry must be imported first: it installs the bare-wdk-runtime globals.
import NearIntentsSwidgeProtocol, { NearIntentsErrorReason, OneClickApiError, ProviderErrorReason } from '../../bare.js'

import http from 'bare-http1'

import { TEST_SIGNING_PUBLIC_KEY as PUBLIC_KEY, signQuote as sign } from '../quote-signer.js'

const ADDRESS = '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'
const DUMMY_API_KEY = 'dummy-api-key'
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

/** A dummy EVM account on Base (chain id 8453): only what a dry quote reads. */
class WalletAccountEvm {
  constructor () {
    this._provider = { getNetwork: async () => ({ chainId: 8453n }) }
  }

  async getAddress () { return ADDRESS }
  async quoteTransfer () { return { fee: 1000n } }
}

/** The requests the fake 1Click server received, in order. */
const received = []

/** Responses the server never sends: their sockets are destroyed when the test ends. */
const held = []

function respond (res, status, body, headers = {}) {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'content-type': 'application/json', 'content-length': text.length, ...headers })
  res.end(text)
}

const server = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (chunk) => chunks.push(chunk))
  req.on('end', () => {
    const text = Buffer.concat(chunks).toString()
    const body = text === '' ? undefined : JSON.parse(text)
    received.push({ method: req.method, url: req.url, apiKey: req.headers['x-api-key'], contentType: req.headers['content-type'], body })

    if (req.url === '/limited/v0/tokens') return respond(res, 429, { message: 'dummy-rate-limited' }, { 'retry-after': '7' })
    if (req.url === '/silent/v0/tokens') return held.push(res)
    if (req.url === '/v0/tokens') return respond(res, 200, DUMMY_TOKENS)
    if (req.url === '/v0/quote') {
      return respond(res, 200, sign({
        quote: { amountIn: body.amount, minAmountIn: body.amount, amountOut: '4990000', minAmountOut: '4940000', withdrawFee: '5300', timeEstimate: 30 },
        quoteRequest: { ...body, depositMode: 'SIMPLE' },
        timestamp: new Date().toISOString(),
        correlationId: 'dummy-correlation-id'
      }))
    }
    respond(res, 404, { message: 'dummy-not-found' })
  })
})

function check (condition, message) {
  if (!condition) throw new Error(`Bare global fetch test failed: ${message}`)
}

/** Runs `operation` and returns the OneClickApiError it throws. */
async function apiError (operation, message) {
  try {
    await operation()
  } catch (error) {
    check(error instanceof OneClickApiError, `${message}: expected a OneClickApiError, got ${error}`)
    return error
  }
  check(false, `${message}: expected a OneClickApiError, got none`)
}

async function main () {
  check(typeof Bare !== 'undefined', 'not running under Bare') // eslint-disable-line no-undef
  check(typeof globalThis.fetch === 'function', 'bare-wdk-runtime installed no global fetch')

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const account = new WalletAccountEvm()
  const config = { baseUrl, apiKey: DUMMY_API_KEY, quoteSigningPublicKey: PUBLIC_KEY, retries: 0 }

  // A GET and a POST with JSON bodies, sent and read by bare-fetch.
  const protocol = new NearIntentsSwidgeProtocol(account, config)
  const chains = await protocol.getSupportedChains()
  check(chains.map(chain => chain.id).join() === 'base,arb', `supported chains: ${JSON.stringify(chains)}`)

  const dry = await protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n })
  check(dry.toTokenAmount === 4_990_000n && dry.toTokenAmountMin === 4_940_000n, `dry quote amounts: ${dry.toTokenAmount}, ${dry.toTokenAmountMin}`)
  check(dry.correlationId === 'dummy-correlation-id', 'dry quote correlation id')

  const [tokens, quote] = received
  check(received.length === 2, `requests: ${received.length}`)
  check(tokens.method === 'GET' && tokens.url === '/v0/tokens' && tokens.apiKey === DUMMY_API_KEY && tokens.body === undefined, `tokens request: ${JSON.stringify(tokens)}`)
  check(quote.method === 'POST' && quote.url === '/v0/quote' && quote.apiKey === DUMMY_API_KEY, `quote request: ${JSON.stringify(quote)}`)
  check(quote.contentType === 'application/json', `quote content type: ${quote.contentType}`)
  check(quote.body.dry === true && quote.body.amount === '5000000' && quote.body.originAsset === BASE_USDC_ASSET && quote.body.destinationAsset === ARB_USDC_ASSET, `quote body: ${JSON.stringify(quote.body)}`)

  // An HTTP error: the status, the body and the Retry-After header read through bare-fetch.
  const limited = new NearIntentsSwidgeProtocol(account, { ...config, baseUrl: `${baseUrl}/limited` })
  const rateLimited = await apiError(() => limited.getSupportedChains(), 'rate limited request')
  check(rateLimited.reason === NearIntentsErrorReason.RATE_LIMITED, `rate limited reason: ${rateLimited.reason}`)
  check(rateLimited.retryAfterMs === 7000, `retry after: ${rateLimited.retryAfterMs}`)
  check(rateLimited.message === '1Click API GET /v0/tokens failed with HTTP 429: dummy-rate-limited.', `rate limited message: ${rateLimited.message}`)

  // A request the server never answers: the runtime's AbortSignal.timeout ends it.
  const silent = new NearIntentsSwidgeProtocol(account, { ...config, baseUrl: `${baseUrl}/silent`, timeoutMs: 100 })
  const started = Date.now()
  const timedOut = await apiError(() => silent.getSupportedChains(), 'unanswered request')
  check(timedOut.reason === ProviderErrorReason.REQUEST_TIMEOUT, `timeout reason: ${timedOut.reason}`)
  check(Date.now() - started < 5_000, `timeout took ${Date.now() - started} ms`)

  for (const res of held) res.socket.destroy()
  server.close()

  console.log(`bare global fetch test passed (Bare ${Bare.version}; ${received.length} requests to a loopback fake 1Click with bare-fetch)`) // eslint-disable-line no-undef
}

main().catch((error) => {
  console.error(error)
  Bare.exit(1) // eslint-disable-line no-undef
})
