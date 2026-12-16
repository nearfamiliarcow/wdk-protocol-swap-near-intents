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

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { InvalidTokenError, ProviderError, ValueError } from '@tetherto/wdk-wallet/protocols'

import NearIntentsSwidgeProtocol, { OneClickApiError, OneClickRequestError } from '../index.js'

import {
  ARB_USDC,
  ARB_USDC_ASSET,
  BASE_ETH_ASSET,
  BASE_USDC,
  BASE_USDC_ASSET,
  BTC_ASSET,
  DEFAULT_BASE_URL,
  DUMMY_API_KEY,
  DUMMY_PROXY_URL,
  NOW,
  TON_ADDRESS,
  TON_NATIVE_ASSET,
  TON_USDT,
  TON_USDT_ASSET,
  fetchInit,
  jsonResponse,
  useFixedClock
} from './support.js'

const fetchMock = jest.fn()
const otherFetchMock = jest.fn()

const TOKENS_URL = `${DEFAULT_BASE_URL}/v0/tokens`
const SUBMIT_URL = `${DEFAULT_BASE_URL}/v0/deposit/submit`

const PRICE_UPDATED_AT = '2026-12-07T20:46:01.410Z'

const DUMMY_BASE_ETH = { assetId: BASE_ETH_ASSET, decimals: 18, blockchain: 'base', symbol: 'ETH', price: 1458.56, priceUpdatedAt: PRICE_UPDATED_AT, coingeckoId: 'ethereum' }
const DUMMY_BASE_USDC = { assetId: BASE_USDC_ASSET, decimals: 6, blockchain: 'base', symbol: 'USDC', price: 0.9999, priceUpdatedAt: PRICE_UPDATED_AT, contractAddress: BASE_USDC, coingeckoId: 'usd-coin' }
const DUMMY_ARB_USDC = { assetId: ARB_USDC_ASSET, decimals: 6, blockchain: 'arb', symbol: 'USDC', price: 0.9999, priceUpdatedAt: PRICE_UPDATED_AT, contractAddress: ARB_USDC, coingeckoId: 'usd-coin' }
const DUMMY_BTC = { assetId: BTC_ASSET, decimals: 8, blockchain: 'btc', symbol: 'BTC', price: 87012.5, priceUpdatedAt: PRICE_UPDATED_AT, coingeckoId: 'bitcoin' }
const DUMMY_TON = { assetId: TON_NATIVE_ASSET, decimals: 9, blockchain: 'ton', symbol: 'TON', price: 1.52, priceUpdatedAt: PRICE_UPDATED_AT, coingeckoId: 'the-open-network' }
const DUMMY_TON_USDT = { assetId: TON_USDT_ASSET, decimals: 6, blockchain: 'ton', symbol: 'USDT', price: 1, priceUpdatedAt: PRICE_UPDATED_AT, contractAddress: TON_USDT, coingeckoId: 'tether' }
const DUMMY_WNEAR = { assetId: 'nep141:wrap.near', decimals: 24, blockchain: 'near', symbol: 'wNEAR', price: 2.87, priceUpdatedAt: PRICE_UPDATED_AT, contractAddress: 'wrap.near', coingeckoId: 'wrapped-near' }
const DUMMY_HYPERCORE_USDC = { assetId: '1cs_v1:hypercore:hip1:0x6d1e7cde53ba9467b783cb7c530ce054', decimals: 8, blockchain: 'hypercore', symbol: 'USDC', contractAddress: '0x6d1e7cde53ba9467b783cb7c530ce054' }
const DUMMY_NEW_CHAIN_NATIVE = { assetId: 'nep141:dummychain.omft.near', decimals: 18, blockchain: 'dummychain', symbol: 'DUM', price: 0.5, priceUpdatedAt: PRICE_UPDATED_AT }

const DUMMY_TOKENS = [
  DUMMY_BASE_ETH,
  DUMMY_BASE_USDC,
  DUMMY_ARB_USDC,
  DUMMY_BTC,
  DUMMY_TON,
  DUMMY_TON_USDT,
  DUMMY_WNEAR,
  DUMMY_HYPERCORE_USDC,
  DUMMY_NEW_CHAIN_NATIVE
]

const BASE_ETH_TOKEN = { token: BASE_ETH_ASSET, chain: 'base', symbol: 'ETH', decimals: 18, address: undefined, assetId: BASE_ETH_ASSET, priceUsd: 1458.56 }
const BASE_USDC_TOKEN = { token: BASE_USDC_ASSET, chain: 'base', symbol: 'USDC', decimals: 6, address: BASE_USDC, assetId: BASE_USDC_ASSET, priceUsd: 0.9999 }
const ARB_USDC_TOKEN = { token: ARB_USDC_ASSET, chain: 'arb', symbol: 'USDC', decimals: 6, address: ARB_USDC, assetId: ARB_USDC_ASSET, priceUsd: 0.9999 }
const BTC_TOKEN = { token: BTC_ASSET, chain: 'btc', symbol: 'BTC', decimals: 8, address: undefined, assetId: BTC_ASSET, priceUsd: 87012.5 }
const TON_TOKEN = { token: TON_NATIVE_ASSET, chain: 'ton', symbol: 'TON', decimals: 9, address: undefined, assetId: TON_NATIVE_ASSET, priceUsd: 1.52 }
const TON_USDT_TOKEN = { token: TON_USDT_ASSET, chain: 'ton', symbol: 'USDT', decimals: 6, address: TON_USDT, assetId: TON_USDT_ASSET, priceUsd: 1 }
const WNEAR_TOKEN = { token: 'nep141:wrap.near', chain: 'near', symbol: 'wNEAR', decimals: 24, address: 'wrap.near', assetId: 'nep141:wrap.near', priceUsd: 2.87 }
const HYPERCORE_USDC_TOKEN = { token: DUMMY_HYPERCORE_USDC.assetId, chain: 'hypercore', symbol: 'USDC', decimals: 8, address: '0x6d1e7cde53ba9467b783cb7c530ce054', assetId: DUMMY_HYPERCORE_USDC.assetId, priceUsd: undefined }
const NEW_CHAIN_TOKEN = { token: 'nep141:dummychain.omft.near', chain: 'dummychain', symbol: 'DUM', decimals: 18, address: undefined, assetId: 'nep141:dummychain.omft.near', priceUsd: 0.5 }

const ALL_TOKENS = [BASE_ETH_TOKEN, BASE_USDC_TOKEN, ARB_USDC_TOKEN, BTC_TOKEN, TON_TOKEN, TON_USDT_TOKEN, WNEAR_TOKEN, HYPERCORE_USDC_TOKEN, NEW_CHAIN_TOKEN]

const ALL_CHAINS = [
  { id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true },
  { id: 'arb', name: 'Arbitrum One', type: 'evm', nativeToken: 'ETH', sourceSupported: true },
  { id: 'btc', name: 'Bitcoin', type: 'utxo', nativeToken: 'BTC', sourceSupported: true },
  { id: 'ton', name: 'TON', type: 'ton', nativeToken: 'TON', sourceSupported: true },
  { id: 'near', name: 'NEAR', type: 'near', nativeToken: 'NEAR', sourceSupported: false },
  { id: 'hypercore', name: 'HyperCore', type: 'hypercore', nativeToken: '', sourceSupported: false },
  { id: 'dummychain', name: 'dummychain', type: 'other', nativeToken: 'DUM', sourceSupported: false }
]

// The account family is detected from the class name, as for the real wdk-wallet-ton account.
class WalletAccountReadOnlyTon {
  async getAddress () {
    return TON_ADDRESS
  }
}

const getNetworkMock = jest.fn()

// An EVM account: the source chain is read from its provider, as for the real wdk-wallet-evm account.
class WalletAccountReadOnlyEvm {
  constructor () {
    this._provider = { getNetwork: getNetworkMock }
  }
}

/** A protocol without an account; the token cache is disabled unless the config sets a ttl. */
function createProtocol (config = {}, account = undefined) {
  return new NearIntentsSwidgeProtocol(account, { fetch: fetchMock, tokenCacheTtlMs: 0, ...config })
}

function catchError (fn) {
  try {
    fn()
  } catch (error) {
    return error
  }
}

beforeEach(() => {
  fetchMock.mockReset()
  otherFetchMock.mockReset()
  useFixedClock()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  describe('getSupportedChains', () => {
    test('should return the chains of the token list, in list order', async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const chains = await createProtocol().getSupportedChains()

      expect(chains).toEqual(ALL_CHAINS)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test('should ignore invalid token list entries', async () => {
      fetchMock.mockResolvedValue(jsonResponse([
        null,
        { ...DUMMY_BTC, assetId: '' },
        { ...DUMMY_BTC, blockchain: '' },
        { ...DUMMY_BTC, symbol: undefined },
        { ...DUMMY_BTC, decimals: 1.5 },
        { ...DUMMY_BTC, decimals: -1 },
        { ...DUMMY_BTC, decimals: '8' },
        DUMMY_BASE_USDC
      ]))

      const chains = await createProtocol().getSupportedChains()

      expect(chains).toEqual([{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    describe('native token ranking', () => {
      // 'dummychain' has no static native token symbol: the symbol of its native token list
      // entry is the 'nativeToken' of the chain.
      const DEPRECATED = { assetId: 'nep141:dummychain-old.omft.near', decimals: 18, blockchain: 'dummychain', symbol: 'DUM(DEPRECATED)' }
      const OMNI = { assetId: 'nep141:dummychain-omni.omft.near', decimals: 18, blockchain: 'dummychain', symbol: 'DUM(OMNI)' }
      const NEP245 = { assetId: 'nep245:v2_1.omni.hot.tg:999_11111111111111111111', decimals: 18, blockchain: 'dummychain', symbol: 'DUM.hot' }
      const NEP141 = { assetId: 'nep141:dummychain.omft.near', decimals: 18, blockchain: 'dummychain', symbol: 'DUM' }
      const NEP141_SECOND = { assetId: 'nep141:dummychain-2.omft.near', decimals: 18, blockchain: 'dummychain', symbol: 'DUM2' }

      test.each([
        ["an active entry over '(DEPRECATED)' and '(OMNI)' variants", [DEPRECATED, OMNI, NEP245], 'DUM.hot'],
        ["an active entry over '(DEPRECATED)' and '(OMNI)' variants, in any order", [NEP245, OMNI, DEPRECATED], 'DUM.hot'],
        ['a nep141 entry over a nep245 entry', [NEP245, NEP141], 'DUM'],
        ['the first of two equally ranked entries', [NEP141, NEP141_SECOND], 'DUM'],
        ["a '(DEPRECATED)' entry when there is no other", [DEPRECATED], 'DUM(DEPRECATED)']
      ])('should pick %s', async (_, tokens, nativeToken) => {
        fetchMock.mockResolvedValue(jsonResponse(tokens))

        const chains = await createProtocol().getSupportedChains()

        expect(chains).toEqual([{ id: 'dummychain', name: 'dummychain', type: 'other', nativeToken, sourceSupported: false }])
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })
    })

    describe('token cache', () => {
      const BASE_CHAINS = [{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }]

      test('should fetch the token list again on every call with a tokenCacheTtlMs of 0', async () => {
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        const protocol = createProtocol({ tokenCacheTtlMs: 0 })

        await protocol.getSupportedChains()
        const chains = await protocol.getSupportedChains()

        expect(chains).toEqual(BASE_CHAINS)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, TOKENS_URL, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, TOKENS_URL, fetchInit('GET'))
      })

      test('should reuse the token list within the default ttl', async () => {
        // A base url of its own: the cache outlives the test.
        const BASE_URL = 'https://dummy-cache-default-ttl.example'
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        const protocol = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: undefined })

        await protocol.getSupportedChains()
        jest.setSystemTime(NOW + 599_999)
        const chains = await protocol.getSupportedChains()

        expect(chains).toEqual(BASE_CHAINS)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/v0/tokens`, fetchInit('GET'))
      })

      test('should fetch the token list again once the default ttl has elapsed', async () => {
        const BASE_URL = 'https://dummy-cache-default-ttl-expiry.example'
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        const protocol = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: undefined })

        await protocol.getSupportedChains()
        jest.setSystemTime(NOW + 600_000)
        const chains = await protocol.getSupportedChains()

        expect(chains).toEqual(BASE_CHAINS)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
      })

      test('should fetch the token list again once a custom ttl has elapsed', async () => {
        const BASE_URL = 'https://dummy-cache-custom-ttl.example'
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        const protocol = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: 1_000 })

        await protocol.getSupportedChains()
        jest.setSystemTime(NOW + 999)
        await protocol.getSupportedChains()
        jest.setSystemTime(NOW + 1_000)
        const chains = await protocol.getSupportedChains()

        expect(chains).toEqual(BASE_CHAINS)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
      })

      test('should share the token list between protocols with the same fetch function and base url', async () => {
        const BASE_URL = 'https://dummy-cache-shared.example'
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        const first = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: undefined })
        const second = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: undefined })

        await first.getSupportedChains()
        const chains = await second.getSupportedChains()

        expect(chains).toEqual(BASE_CHAINS)
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/v0/tokens`, fetchInit('GET'))
      })

      test('should not share the token list between protocols with different base urls', async () => {
        const FIRST_BASE_URL = 'https://dummy-cache-first.example'
        const SECOND_BASE_URL = 'https://dummy-cache-second.example'
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        const first = createProtocol({ baseUrl: FIRST_BASE_URL, tokenCacheTtlMs: undefined })
        const second = createProtocol({ baseUrl: SECOND_BASE_URL, tokenCacheTtlMs: undefined })

        await first.getSupportedChains()
        const chains = await second.getSupportedChains()

        expect(chains).toEqual(BASE_CHAINS)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, `${FIRST_BASE_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, `${SECOND_BASE_URL}/v0/tokens`, fetchInit('GET'))
      })

      test('should not share the token list between protocols with different fetch functions', async () => {
        const BASE_URL = 'https://dummy-cache-fetch.example'
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        otherFetchMock.mockImplementation(async () => jsonResponse([DUMMY_ARB_USDC]))
        const first = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: undefined })
        const second = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: undefined, fetch: otherFetchMock })

        await first.getSupportedChains()
        const chains = await second.getSupportedChains()

        expect(chains).toEqual([{ id: 'arb', name: 'Arbitrum One', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(`${BASE_URL}/v0/tokens`, fetchInit('GET'))
        expect(otherFetchMock).toHaveBeenCalledTimes(1)
        expect(otherFetchMock).toHaveBeenCalledWith(`${BASE_URL}/v0/tokens`, fetchInit('GET'))
      })

      test('should send one request for concurrent calls', async () => {
        fetchMock.mockImplementation(async () => jsonResponse([DUMMY_BASE_USDC]))
        const protocol = createProtocol({ tokenCacheTtlMs: 0 })

        const results = await Promise.all([protocol.getSupportedChains(), protocol.getSupportedChains()])

        expect(results).toEqual([BASE_CHAINS, BASE_CHAINS])
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should not cache a failed token list request', async () => {
        const BASE_URL = 'https://dummy-cache-failure.example'
        fetchMock
          .mockResolvedValueOnce(jsonResponse({ message: 'dummy-not-found' }, 404))
          .mockResolvedValueOnce(jsonResponse([DUMMY_BASE_USDC]))
        const protocol = createProtocol({ baseUrl: BASE_URL, tokenCacheTtlMs: undefined })

        await protocol.getSupportedChains().catch(() => {})
        const chains = await protocol.getSupportedChains()

        expect(chains).toEqual(BASE_CHAINS)
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
      })
    })

    describe('1Click client', () => {
      test('should send the request to a custom base url without its trailing slashes', async () => {
        fetchMock.mockResolvedValue(jsonResponse([DUMMY_BASE_USDC]))

        await createProtocol({ baseUrl: 'https://dummy-proxy.example/1click///' }).getSupportedChains()

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith('https://dummy-proxy.example/1click/v0/tokens', fetchInit('GET'))
      })

      test('should send the request to an http base url', async () => {
        fetchMock.mockResolvedValue(jsonResponse([DUMMY_BASE_USDC]))

        await createProtocol({ baseUrl: 'http://localhost:3000' }).getSupportedChains()

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith('http://localhost:3000/v0/tokens', fetchInit('GET'))
      })

      test("should send the api key as the 'X-API-Key' header", async () => {
        fetchMock.mockResolvedValue(jsonResponse([DUMMY_BASE_USDC]))

        await createProtocol({ apiKey: ` ${DUMMY_API_KEY} ` }).getSupportedChains()

        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY }))
      })

      test("should send requests with the global fetch when no 'fetch' option is set", async () => {
        const realFetch = globalThis.fetch
        globalThis.fetch = fetchMock
        fetchMock.mockResolvedValue(jsonResponse([DUMMY_BASE_USDC]))

        let chains
        try {
          chains = await new NearIntentsSwidgeProtocol(undefined, { tokenCacheTtlMs: 0 }).getSupportedChains()
        } finally {
          globalThis.fetch = realFetch
        }

        expect(chains).toEqual([{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should redact the api key from an error response that echoes it', async () => {
        fetchMock.mockResolvedValue(jsonResponse({ message: `dummy-invalid-key ${DUMMY_API_KEY}` }, 401))

        const promise = createProtocol({ apiKey: DUMMY_API_KEY }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'UNAUTHORIZED',
          message: '1Click API GET /v0/tokens failed with HTTP 401: dummy-invalid-key [redacted]. Check the API key.',
          method: 'GET',
          path: '/v0/tokens',
          status: 401,
          correlationId: undefined,
          body: '{"message":"dummy-invalid-key [redacted]"}',
          apiMessage: 'dummy-invalid-key [redacted]'
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY }))
      })

      test('should scrub the api key from the message of a transport error', async () => {
        fetchMock.mockRejectedValue(new TypeError(`dummy-connect-failed ${DUMMY_API_KEY}`))

        const error = await createProtocol({ apiKey: DUMMY_API_KEY, retries: 0 }).getSupportedChains().catch(e => e)

        expect(error).toBeInstanceOf(OneClickApiError)
        expect(error).toMatchObject({
          reason: 'NETWORK_ERROR',
          message: '1Click API GET /v0/tokens could not be reached.',
          method: 'GET',
          path: '/v0/tokens',
          status: undefined
        })
        expect(error.cause.message).toBe('dummy-connect-failed [redacted]')
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY }))
      })

      test('should keep the cause of a transport error without the api key', async () => {
        const DUMMY_ERROR = new TypeError('dummy-fetch-failed')
        fetchMock.mockRejectedValue(DUMMY_ERROR)

        const promise = createProtocol({ apiKey: DUMMY_API_KEY, retries: 0 }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NETWORK_ERROR',
          message: '1Click API GET /v0/tokens could not be reached.',
          cause: DUMMY_ERROR
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY }))
      })

      test('should throw a REQUEST_TIMEOUT error when the request times out', async () => {
        fetchMock.mockImplementation(() => new Promise(() => {}))

        const promise = createProtocol({ timeoutMs: 20, retries: 0 }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'REQUEST_TIMEOUT',
          message: '1Click API GET /v0/tokens timed out after 20 ms.',
          method: 'GET',
          path: '/v0/tokens',
          status: undefined
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should throw a REQUEST_TIMEOUT error when the runtime has no AbortSignal.timeout', async () => {
        const realTimeout = AbortSignal.timeout
        AbortSignal.timeout = undefined
        fetchMock.mockImplementation(() => new Promise(() => {}))

        let error
        try {
          error = await createProtocol({ timeoutMs: 20, retries: 0 }).getSupportedChains().catch(e => e)
        } finally {
          AbortSignal.timeout = realTimeout
        }

        expect(error).toBeInstanceOf(OneClickApiError)
        expect(error).toMatchObject({ reason: 'REQUEST_TIMEOUT', message: '1Click API GET /v0/tokens timed out after 20 ms.' })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should retry a timed out request', async () => {
        fetchMock
          .mockImplementationOnce(() => new Promise(() => {}))
          .mockResolvedValueOnce(jsonResponse([DUMMY_BASE_USDC]))

        const chains = await createProtocol({ timeoutMs: 20, retries: 1, retryDelayMs: 0 }).getSupportedChains()

        expect(chains).toEqual([{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, TOKENS_URL, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, TOKENS_URL, fetchInit('GET'))
      })

      test('should retry a request that failed with a network error', async () => {
        fetchMock
          .mockRejectedValueOnce(new TypeError('dummy-fetch-failed'))
          .mockResolvedValueOnce(jsonResponse([DUMMY_BASE_USDC]))

        const chains = await createProtocol({ retryDelayMs: 0 }).getSupportedChains()

        expect(chains).toEqual([{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, TOKENS_URL, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, TOKENS_URL, fetchInit('GET'))
      })

      test.each([
        [401, { message: 'dummy-unauthorized' }, 'UNAUTHORIZED', '1Click API GET /v0/tokens failed with HTTP 401: dummy-unauthorized. Check the API key.'],
        [403, { message: 'dummy-forbidden' }, 'FORBIDDEN', '1Click API GET /v0/tokens failed with HTTP 403: dummy-forbidden.'],
        [404, { message: 'dummy-not-found' }, 'NOT_FOUND', '1Click API GET /v0/tokens failed with HTTP 404: dummy-not-found.'],
        [418, { message: 'dummy-teapot' }, 'INVALID_RESPONSE', '1Click API GET /v0/tokens failed with HTTP 418: dummy-teapot.']
      ])('should throw an error for HTTP %i without retrying', async (status, body, reason, message) => {
        fetchMock.mockResolvedValue(jsonResponse(body, status))

        const promise = createProtocol({ retryDelayMs: 0 }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason,
          message,
          method: 'GET',
          path: '/v0/tokens',
          status,
          correlationId: undefined,
          body: JSON.stringify(body),
          apiMessage: body.message,
          retryAfterMs: undefined
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test.each([
        [408, 'REQUEST_TIMEOUT'],
        [429, 'RATE_LIMITED'],
        [500, 'INTERNAL_SERVER_ERROR'],
        [503, 'INTERNAL_SERVER_ERROR']
      ])('should throw an error for HTTP %i once the retries are used up', async (status, reason) => {
        fetchMock.mockImplementation(async () => jsonResponse({ message: 'dummy-error', correlationId: 'dummy-correlation-id' }, status))

        const promise = createProtocol({ retries: 1, retryDelayMs: 0 }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason,
          message: `1Click API GET /v0/tokens failed with HTTP ${status}: dummy-error (correlationId: dummy-correlation-id).`,
          method: 'GET',
          path: '/v0/tokens',
          status,
          correlationId: 'dummy-correlation-id',
          body: '{"message":"dummy-error","correlationId":"dummy-correlation-id"}',
          apiMessage: 'dummy-error',
          retryAfterMs: undefined
        })
        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, TOKENS_URL, fetchInit('GET'))
        expect(fetchMock).toHaveBeenNthCalledWith(2, TOKENS_URL, fetchInit('GET'))
      })

      test('should throw an error without an api message for an empty error body', async () => {
        fetchMock.mockResolvedValue(jsonResponse('', 403))

        const promise = createProtocol().getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'FORBIDDEN',
          message: '1Click API GET /v0/tokens failed with HTTP 403.',
          status: 403,
          body: '',
          apiMessage: undefined
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should truncate a long error body and api message to 500 characters', async () => {
        fetchMock.mockResolvedValue(jsonResponse({ message: 'y'.repeat(600) }, 503))

        const promise = createProtocol({ retries: 0 }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INTERNAL_SERVER_ERROR',
          message: `1Click API GET /v0/tokens failed with HTTP 503: ${'y'.repeat(500)}…[truncated].`,
          status: 503,
          body: `{"message":"${'y'.repeat(488)}…[truncated]`,
          apiMessage: 'y'.repeat(600)
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should keep an error body of exactly 500 characters', async () => {
        fetchMock.mockResolvedValue(jsonResponse('x'.repeat(500), 500))

        const promise = createProtocol({ retries: 0 }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INTERNAL_SERVER_ERROR',
          message: '1Click API GET /v0/tokens failed with HTTP 500.',
          body: 'x'.repeat(500)
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should throw an INVALID_RESPONSE error for a body that is not valid JSON', async () => {
        fetchMock.mockResolvedValue(jsonResponse('<html>dummy-gateway</html>'))

        const promise = createProtocol().getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INVALID_RESPONSE',
          message: '1Click API GET /v0/tokens returned a malformed response: the body is not valid JSON.',
          method: 'GET',
          path: '/v0/tokens',
          status: 200,
          body: '<html>dummy-gateway</html>'
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test('should throw an INVALID_RESPONSE error for a token list that is not an array', async () => {
        fetchMock.mockResolvedValue(jsonResponse({ tokens: [] }))

        const promise = createProtocol().getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INVALID_RESPONSE',
          message: '1Click API GET /v0/tokens returned a malformed response: expected an array of tokens.',
          method: 'GET',
          path: '/v0/tokens',
          status: undefined,
          body: undefined
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      test.each([
        [429, '2', 'RATE_LIMITED', 2_000],
        [503, '1', 'INTERNAL_SERVER_ERROR', 1_000],
        [429, '0', 'RATE_LIMITED', undefined],
        [429, 'Wed, 16 Dec 2026 12:00:05 GMT', 'RATE_LIMITED', undefined]
      ])("should set 'retryAfterMs' of an HTTP %i error with the Retry-After header '%s'", async (status, retryAfter, reason, retryAfterMs) => {
        fetchMock.mockResolvedValue(jsonResponse({}, status, { 'retry-after': retryAfter }))

        const promise = createProtocol({ retries: 0 }).getSupportedChains()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason,
          message: `1Click API GET /v0/tokens failed with HTTP ${status}.`,
          status,
          retryAfterMs
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      })

      describe('retry delays', () => {
        // Fake timers drive the delays between attempts. Each test has a base url of its own: the
        // clock moves forward, and a token list cached in the future would serve later tests.
        function useFakeDelays () {
          jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'hrtime', 'performance'] })
        }

        test('should wait the exponential backoff between attempts', async () => {
          useFakeDelays()
          const BASE_URL = 'https://dummy-retry-backoff.example'
          fetchMock.mockImplementation(async () => jsonResponse({ message: 'dummy-unavailable' }, 503))

          const promise = createProtocol({ baseUrl: BASE_URL, retries: 2, retryDelayMs: 100 }).getSupportedChains()
          promise.catch(() => {})

          await jest.advanceTimersByTimeAsync(99)
          expect(fetchMock).toHaveBeenCalledTimes(1)
          await jest.advanceTimersByTimeAsync(1)
          expect(fetchMock).toHaveBeenCalledTimes(2)
          await jest.advanceTimersByTimeAsync(199)
          expect(fetchMock).toHaveBeenCalledTimes(2)
          await jest.advanceTimersByTimeAsync(1)

          await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
          await expect(promise).rejects.toMatchObject({
            reason: 'INTERNAL_SERVER_ERROR',
            message: '1Click API GET /v0/tokens failed with HTTP 503: dummy-unavailable.'
          })
          expect(fetchMock).toHaveBeenCalledTimes(3)
          expect(fetchMock).toHaveBeenNthCalledWith(1, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
          expect(fetchMock).toHaveBeenNthCalledWith(2, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
          expect(fetchMock).toHaveBeenNthCalledWith(3, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
        })

        test('should wait the delay of the Retry-After header when it is longer than the backoff', async () => {
          useFakeDelays()
          const BASE_URL = 'https://dummy-retry-after.example'
          fetchMock
            .mockResolvedValueOnce(jsonResponse({}, 429, { 'retry-after': '2' }))
            .mockResolvedValueOnce(jsonResponse([DUMMY_BASE_USDC]))

          const promise = createProtocol({ baseUrl: BASE_URL, retries: 1, retryDelayMs: 100 }).getSupportedChains()

          await jest.advanceTimersByTimeAsync(1_999)
          expect(fetchMock).toHaveBeenCalledTimes(1)
          await jest.advanceTimersByTimeAsync(1)

          await expect(promise).resolves.toEqual([{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
          expect(fetchMock).toHaveBeenCalledTimes(2)
          expect(fetchMock).toHaveBeenNthCalledWith(1, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
          expect(fetchMock).toHaveBeenNthCalledWith(2, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
        })

        test('should cap the delay between attempts at 5 seconds', async () => {
          useFakeDelays()
          const BASE_URL = 'https://dummy-retry-cap.example'
          fetchMock
            .mockResolvedValueOnce(jsonResponse({}, 429, { 'retry-after': '60' }))
            .mockResolvedValueOnce(jsonResponse([DUMMY_BASE_USDC]))

          const promise = createProtocol({ baseUrl: BASE_URL, retries: 1, retryDelayMs: 100 }).getSupportedChains()

          await jest.advanceTimersByTimeAsync(4_999)
          expect(fetchMock).toHaveBeenCalledTimes(1)
          await jest.advanceTimersByTimeAsync(1)

          await expect(promise).resolves.toEqual([{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
          expect(fetchMock).toHaveBeenCalledTimes(2)
          expect(fetchMock).toHaveBeenNthCalledWith(1, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
          expect(fetchMock).toHaveBeenNthCalledWith(2, `${BASE_URL}/v0/tokens`, fetchInit('GET'))
        })
      })
    })
  })

  describe('getSupportedTokens', () => {
    async function catchRejection (promise) {
      return promise.then(() => undefined, error => error)
    }

    test('should return every listed token without a filter', async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol().getSupportedTokens()

      expect(tokens).toEqual(ALL_TOKENS)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test.each([
      ['a 1Click chain id', 'arb'],
      ['a WDK blockchain name', 'arbitrum'],
      ['an EVM chain id', 42161],
      ['an EVM chain id string', '42161']
    ])("should return the tokens of the 'toChain' chain given as %s", async (_, toChain) => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol().getSupportedTokens({ toChain })

      expect(tokens).toEqual([ARB_USDC_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should return the tokens of a 'toChain' chain that is not a source chain", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol().getSupportedTokens({ toChain: 'hypercore' })

      expect(tokens).toEqual([HYPERCORE_USDC_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should return the tokens of the 'fromChain' chain", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol().getSupportedTokens({ fromChain: 'base' })

      expect(tokens).toEqual([BASE_ETH_TOKEN, BASE_USDC_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should return the tokens of the 'toChain' chain when 'fromChain' is set too", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol().getSupportedTokens({ fromChain: 'base', toChain: 'ton' })

      expect(tokens).toEqual([TON_TOKEN, TON_USDT_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test.each([
      ['a contract address', BASE_USDC],
      ['a contract address in another letter case', '0x833589FCD6EDB6E08F4C7C32D4F71B54BDA02913'],
      ["'native'", 'native'],
      ["'NATIVE'", 'NATIVE'],
      ['a 1Click asset id', BASE_USDC_ASSET]
    ])("should return the tokens of the 'fromChain' chain for a 'fromToken' given as %s", async (_, fromToken) => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol().getSupportedTokens({ fromChain: 8453, fromToken })

      expect(tokens).toEqual([BASE_ETH_TOKEN, BASE_USDC_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should return the tokens of the 'toChain' chain for a 'fromToken' on the 'fromChain' chain", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol().getSupportedTokens({ fromChain: 'base', fromToken: BASE_USDC, toChain: 'arbitrum' })

      expect(tokens).toEqual([ARB_USDC_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should take the source chain of 'fromToken' from the 'fromChain' configuration", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol({ fromChain: 'bitcoin' }).getSupportedTokens({ fromToken: 'native' })

      expect(tokens).toEqual([BTC_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should take the source chain of 'fromToken' from the account's chain family", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol({}, new WalletAccountReadOnlyTon()).getSupportedTokens({ fromToken: TON_USDT })

      expect(tokens).toEqual([TON_TOKEN, TON_USDT_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should take the source chain of 'fromToken' from the 'fromChain' configuration for an account of an unknown family", async () => {
      class DummyWalletAccount {
        async getAddress () {
          return TON_ADDRESS
        }
      }
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const tokens = await createProtocol({ fromChain: 'ton' }, new DummyWalletAccount()).getSupportedTokens({ fromToken: 'native' })

      expect(tokens).toEqual([TON_TOKEN, TON_USDT_TOKEN])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test.each([
      ['an unknown chain', { toChain: 'dummy-unknown-chain' }, "The 'toChain' option 'dummy-unknown-chain' is not a chain supported by 1Click."],
      ['a known chain that is not listed', { toChain: 'polygon' }, "The 'toChain' option 'polygon' is not a chain supported by 1Click."],
      ['an unknown EVM chain id', { toChain: 999_999 }, "The 'toChain' option '999999' is not a chain supported by 1Click."],
      ['a blank chain', { toChain: '  ' }, "The 'toChain' option '  ' is not a chain supported by 1Click."],
      ["an unknown 'fromChain'", { fromChain: 'dummy-unknown-chain' }, "The 'fromChain' option 'dummy-unknown-chain' is not a chain supported by 1Click."],
      ["a 'fromChain' that is not a source chain", { fromChain: 'near' }, "The chain 'near' is not supported as a source chain."],
      ["a 'fromToken' without a source chain", { fromToken: 'native' }, "Cannot determine the source chain: set the 'fromChain' option (e.g. 'arbitrum', 'bitcoin', 'solana')."]
    ])('should throw an UNSUPPORTED_CHAIN error for %s', async (_, options, message) => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const error = await catchRejection(createProtocol().getSupportedTokens(options))

      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'UNSUPPORTED_CHAIN', message })
      expect(error.cause).toBeInstanceOf(ValueError)
      expect(error.cause.message).toBe(message)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should throw an UNSUPPORTED_CHAIN error for a 'fromChain' configuration that does not match the account's chain family", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const error = await catchRejection(createProtocol({ fromChain: 'base' }, new WalletAccountReadOnlyTon()).getSupportedTokens({ fromToken: 'native' }))

      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'UNSUPPORTED_CHAIN', message: "The source chain 'base' does not match the account's chain family 'ton'." })
      expect(error.cause).toBeInstanceOf(ValueError)
      expect(error.cause.message).toBe("The source chain 'base' does not match the account's chain family 'ton'.")
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should throw a CHAIN_ID_READ_FAILED error when the EVM account's provider fails to return its chain id", async () => {
      const DUMMY_ERROR = new Error('dummy-rpc-down')
      getNetworkMock.mockReset()
      getNetworkMock.mockRejectedValue(DUMMY_ERROR)
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const error = await catchRejection(createProtocol({}, new WalletAccountReadOnlyEvm()).getSupportedTokens({ fromToken: 'native' }))

      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({
        reason: 'CHAIN_ID_READ_FAILED',
        message: "The account's provider failed to return its chain id (dummy-rpc-down); set the 'fromChain' option or retry.",
        cause: DUMMY_ERROR
      })
      expect(getNetworkMock).toHaveBeenCalledTimes(1)
      expect(getNetworkMock).toHaveBeenCalledWith()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test("should throw an UNSUPPORTED_CHAIN error for a 'fromChain' configuration that is not a source chain", async () => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const error = await catchRejection(createProtocol({ fromChain: 'near' }).getSupportedTokens({ fromToken: 'native' }))

      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({
        reason: 'UNSUPPORTED_CHAIN',
        message: "The chain 'near' is not supported as a source chain (supported: EVM chains, Bitcoin, Solana, TON, Tron, Aptos)."
      })
      expect(error.cause).toBeInstanceOf(ValueError)
      expect(error.cause.message).toBe("The chain 'near' is not supported as a source chain (supported: EVM chains, Bitcoin, Solana, TON, Tron, Aptos).")
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test.each([
      ['an unknown token', { fromChain: 'base', fromToken: '0x0000000000000000000000000000000000000001' }, "The token '0x0000000000000000000000000000000000000001' is not supported by 1Click on chain 'base'."],
      ['a case-sensitive address in another letter case', { fromChain: 'ton', fromToken: TON_USDT.toLowerCase() }, `The token '${TON_USDT.toLowerCase()}' is not supported by 1Click on chain 'ton'.`],
      ['an asset id on another chain', { fromChain: 'arb', fromToken: BASE_USDC_ASSET }, `The 1Click asset '${BASE_USDC_ASSET}' is on chain 'base', not 'arb'.`],
      ["'native' on a chain without a native token", { fromChain: 'arb', fromToken: 'native' }, "1Click lists no native token on chain 'arb'."]
    ])('should throw an UNSUPPORTED_TOKEN error for %s', async (_, options, message) => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const error = await catchRejection(createProtocol().getSupportedTokens(options))

      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'UNSUPPORTED_TOKEN', message })
      expect(error.cause).toBeInstanceOf(InvalidTokenError)
      expect(error.cause.message).toBe(message)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test.each([
      ['a malformed asset id', 'nep141:dummy token', "The 1Click asset id 'nep141:dummy token' is not well-formed (expected 'nep141:...', 'nep245:...' or 'nep171:...')."],
      ['a blank token', '  ', "A token must not be empty (contract address, 'native' or 1Click asset id)."]
    ])('should throw an UNSUPPORTED_TOKEN error for %s', async (_, fromToken, message) => {
      fetchMock.mockResolvedValue(jsonResponse(DUMMY_TOKENS))

      const error = await catchRejection(createProtocol().getSupportedTokens({ fromChain: 'base', fromToken }))

      expect(error).toBeInstanceOf(ProviderError)
      expect(error).toMatchObject({ reason: 'UNSUPPORTED_TOKEN', message })
      expect(error.cause).toBeInstanceOf(ValueError)
      expect(error.cause.message).toBe(message)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })

    test('should pass a failed token list request through', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ message: 'dummy-forbidden' }, 403))

      const promise = createProtocol().getSupportedTokens({ toChain: 'arb' })

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({ reason: 'FORBIDDEN', message: '1Click API GET /v0/tokens failed with HTTP 403: dummy-forbidden.' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
    })
  })

  describe('reportDepositTransaction', () => {
    const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'
    const TX_HASH = '0x6d2f0a3c9e1b4f7a8d5c2e0b9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d'
    const BODY = { txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS }

    test("should send the api key as the 'X-API-Key' header", async () => {
      fetchMock.mockResolvedValue(jsonResponse({ status: 'KNOWN_DEPOSIT_TX' }))

      const result = await createProtocol({ apiKey: DUMMY_API_KEY }).reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      expect(result).toBeUndefined()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: BODY, apiKey: DUMMY_API_KEY }))
    })

    test('should send the request to a proxy base url', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ status: 'KNOWN_DEPOSIT_TX' }))

      await createProtocol({ baseUrl: `${DUMMY_PROXY_URL}/` }).reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(`${DUMMY_PROXY_URL}/v0/deposit/submit`, fetchInit('POST', { body: BODY }))
    })

    test.each([400, 422])('should throw a OneClickRequestError for HTTP %i', async (status) => {
      fetchMock.mockResolvedValue(jsonResponse({ message: 'dummy-invalid-tx-hash', correlationId: 'dummy-correlation-id' }, status))

      const promise = createProtocol().reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(OneClickRequestError)
      await expect(promise).rejects.toMatchObject({
        message: `1Click API rejected POST /v0/deposit/submit (HTTP ${status}): dummy-invalid-tx-hash (correlationId: dummy-correlation-id)`,
        method: 'POST',
        path: '/v0/deposit/submit',
        status,
        correlationId: 'dummy-correlation-id',
        body: '{"message":"dummy-invalid-tx-hash","correlationId":"dummy-correlation-id"}',
        apiMessage: 'dummy-invalid-tx-hash'
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: BODY }))
    })

    test('should join an api message array in a OneClickRequestError', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ message: ['dummy-first-problem', 'dummy-second-problem'] }, 400))

      const promise = createProtocol().reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(OneClickRequestError)
      await expect(promise).rejects.toMatchObject({
        message: '1Click API rejected POST /v0/deposit/submit (HTTP 400): dummy-first-problem; dummy-second-problem',
        status: 400,
        correlationId: undefined,
        apiMessage: 'dummy-first-problem; dummy-second-problem'
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: BODY }))
    })

    test('should not retry a request that failed with HTTP 503', async () => {
      fetchMock.mockResolvedValue(jsonResponse({ message: 'dummy-unavailable' }, 503))

      const promise = createProtocol({ retries: 2, retryDelayMs: 0 }).reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTERNAL_SERVER_ERROR',
        message: '1Click API POST /v0/deposit/submit failed with HTTP 503: dummy-unavailable.',
        method: 'POST',
        path: '/v0/deposit/submit',
        status: 503
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: BODY }))
    })

    test('should not retry a request that failed with a network error', async () => {
      const DUMMY_ERROR = new TypeError('dummy-fetch-failed')
      fetchMock.mockRejectedValue(DUMMY_ERROR)

      const promise = createProtocol({ retries: 2, retryDelayMs: 0 }).reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'NETWORK_ERROR',
        message: '1Click API POST /v0/deposit/submit could not be reached.',
        cause: DUMMY_ERROR
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: BODY }))
    })

    test('should not retry a request that timed out', async () => {
      fetchMock.mockImplementation(() => new Promise(() => {}))

      const promise = createProtocol({ timeoutMs: 20, retries: 2, retryDelayMs: 0 }).reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'REQUEST_TIMEOUT',
        message: '1Click API POST /v0/deposit/submit timed out after 20 ms.'
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: BODY }))
    })
  })

  describe('constructor', () => {
    test.each([
      ['a malformed base url', { baseUrl: 'dummy-not-a-url' }, "The 'baseUrl' option must be a valid http(s) url."],
      ['a non-http base url', { baseUrl: 'ftp://dummy-proxy.example' }, "The 'baseUrl' option must be a valid http(s) url."],
      ['a base url with credentials', { baseUrl: 'https://dummy-user:dummy-password@dummy-proxy.example' }, "The 'baseUrl' option must not contain credentials."],
      ['a base url with a user name only', { baseUrl: 'https://dummy-user@dummy-proxy.example' }, "The 'baseUrl' option must not contain credentials."],
      ['an empty api key', { apiKey: '' }, "The 'apiKey' option must not be empty."],
      ['a blank api key', { apiKey: '   ' }, "The 'apiKey' option must not be empty."],
      ['a negative timeoutMs', { timeoutMs: -1 }, "The 'timeoutMs' option must be a non-negative integer."],
      ['a fractional timeoutMs', { timeoutMs: 1.5 }, "The 'timeoutMs' option must be a non-negative integer."],
      ['a negative retries', { retries: -1 }, "The 'retries' option must be a non-negative integer."],
      ['a fractional retries', { retries: 1.5 }, "The 'retries' option must be a non-negative integer."],
      ['a negative retryDelayMs', { retryDelayMs: -1 }, "The 'retryDelayMs' option must be a non-negative integer."],
      ['a fractional retryDelayMs', { retryDelayMs: 0.5 }, "The 'retryDelayMs' option must be a non-negative integer."]
    ])('should throw a ValueError for %s', (_, config, message) => {
      const error = catchError(() => new NearIntentsSwidgeProtocol(undefined, { fetch: fetchMock, ...config }))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test("should throw a ValueError without a global fetch and a 'fetch' option", () => {
      const realFetch = globalThis.fetch
      globalThis.fetch = undefined

      let error
      try {
        error = catchError(() => new NearIntentsSwidgeProtocol(undefined, {}))
      } finally {
        globalThis.fetch = realFetch
      }

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: "No global 'fetch' is available in this runtime; pass the 'fetch' option." })
    })
  })
})
