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

// The protocol without a 'fetch' option uses the global fetch. Jest gives every test file a global
// object of its own, and no test of this file uses the real fetch: the hooks replace it and need
// not restore it.

import { beforeEach, describe, expect, jest, test } from '@jest/globals'

import NearIntentsSwidgeProtocol, { ValueError } from '../index.js'

import { BASE_USDC, BASE_USDC_ASSET, DEFAULT_BASE_URL, fetchInit, jsonResponse } from './support.js'

const fetchMock = jest.fn()

const DUMMY_BASE_USDC = { assetId: BASE_USDC_ASSET, decimals: 6, blockchain: 'base', symbol: 'USDC', price: 0.9999, priceUpdatedAt: '2026-12-07T20:46:01.410Z', contractAddress: BASE_USDC, coingeckoId: 'usd-coin' }

describe('NearIntentsSwidgeProtocol', () => {
  describe('with a global fetch', () => {
    beforeEach(() => {
      fetchMock.mockReset()
      globalThis.fetch = fetchMock
    })

    test("should send requests with the global fetch when no 'fetch' option is set", async () => {
      fetchMock.mockResolvedValue(jsonResponse([DUMMY_BASE_USDC]))
      const protocol = new NearIntentsSwidgeProtocol(undefined, { tokenCacheTtlMs: 0 })

      const chains = await protocol.getSupportedChains()

      expect(chains).toEqual([{ id: 'base', name: 'Base', type: 'evm', nativeToken: 'ETH', sourceSupported: true }])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(`${DEFAULT_BASE_URL}/v0/tokens`, fetchInit('GET'))
    })
  })

  describe('without a global fetch', () => {
    beforeEach(() => {
      globalThis.fetch = undefined
    })

    test("should throw a ValueError without a global fetch and a 'fetch' option", () => {
      let error
      try {
        new NearIntentsSwidgeProtocol(undefined, {}) // eslint-disable-line no-new
      } catch (e) {
        error = e
      }

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: "No global 'fetch' is available in this runtime; pass the 'fetch' option." })
    })
  })
})
