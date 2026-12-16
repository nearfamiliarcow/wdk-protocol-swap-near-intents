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

// Registration through the real wdk core (T1, A8). The wallet manager is a dummy: wdk core only
// needs a constructor, getAccount and dispose. No network: 1Click is the fetch router of
// support.js.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import WDK from '@tetherto/wdk'
import { SwidgeProtocol } from '@tetherto/wdk-wallet/protocols'

import NearIntentsSwidgeProtocol from '../index.js'

import {
  ARB_USDC,
  BASE_USDC,
  DEFAULT_BASE_URL,
  DUMMY_API_KEY,
  EVM_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  TOKENS,
  fetchInit,
  quoteRequestBody,
  routeFetch,
  useFixedClock
} from './support.js'

const SEED = 'cook voyage document eight skate token alien guide drink uncle term abuse'

const fetchMock = jest.fn()
const getAddressMock = jest.fn()
const quoteTransferMock = jest.fn()

// The account family is detected from the class name, as for the real wdk-wallet-evm account.
class WalletAccountEvm {
  constructor (index) {
    this.path = `m/44'/60'/0'/0/${index}`
  }

  async getAddress () {
    return getAddressMock()
  }

  async quoteTransfer (options) {
    return quoteTransferMock(options)
  }

  dispose () {}
}

class DummyWalletManagerEvm {
  async getAccount (index = 0) {
    return new WalletAccountEvm(index)
  }

  dispose () {}
}

beforeEach(() => {
  fetchMock.mockReset()
  getAddressMock.mockReset()
  quoteTransferMock.mockReset()
  useFixedClock()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  test('should be a swidge protocol of the single installed wdk-wallet copy', () => {
    expect(Object.getPrototypeOf(NearIntentsSwidgeProtocol)).toBe(SwidgeProtocol)
  })

  describe('quoteSwidge', () => {
    test("should quote through the instance that wdk core registers as 'near-intents'", async () => {
      const DUMMY_FEE = 2_000_000_000_000n
      routeFetch(fetchMock)
      getAddressMock.mockResolvedValue(EVM_ADDRESS)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const wdk = new WDK(SEED)
        .registerWallet('base', DummyWalletManagerEvm, {})
        .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, {
          fetch: fetchMock,
          apiKey: DUMMY_API_KEY,
          appName: 'Registry Test',
          fromChain: 'base',
          tokenCacheTtlMs: 0,
          quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY
        })
      const protocol = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')

      const quote = await protocol.quoteSwidge({ fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n })

      // The amounts and the withdrawal fee are those of the recorded dry quote.
      expect(quote).toEqual({
        fromTokenAmount: 5_000_000n,
        toTokenAmount: 4_994_183n,
        toTokenAmountMin: 4_944_241n,
        fees: [
          { type: 'network', amount: DUMMY_FEE, token: 'nep141:base.omft.near', chain: 'base', included: false, description: 'Estimated network fee of the deposit.' },
          { type: 'protocol', amount: 5_300n, token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', chain: 'arb', included: true, description: '1Click withdrawal fee.' }
        ],
        estimatedDuration: 34,
        expiry: 1_797_424_200, // REQUEST_DEADLINE, in unix seconds
        minAmountIn: 5_000_000n,
        swapType: 'EXACT_INPUT',
        confidential: true,
        confidentiality: 'basic',
        networkFeeMode: 'native',
        appFeesEchoed: [],
        networkFeeEstimate: { available: true },
        correlationId: 'f428c837-f6de-4712-ae8a-cec721c0f3a2'
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock).toHaveBeenNthCalledWith(1, `${DEFAULT_BASE_URL}/v0/tokens`, fetchInit('GET', { apiKey: DUMMY_API_KEY }))
      expect(fetchMock).toHaveBeenNthCalledWith(2, `${DEFAULT_BASE_URL}/v0/quote`, fetchInit('POST', {
        body: quoteRequestBody({ referral: 'registry-test-tether-wdk' }),
        apiKey: DUMMY_API_KEY
      }))
      expect(getAddressMock).toHaveBeenCalledWith()
      expect(quoteTransferMock).toHaveBeenCalledTimes(1)
      expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: EVM_ADDRESS, amount: 5_000_000n })
      expect(JSON.stringify(protocol).includes(DUMMY_API_KEY)).toBe(false)

      wdk.dispose()
    })
  })

  describe('getSupportedChains', () => {
    test('should work on an instance registered on the account', async () => {
      routeFetch(fetchMock, { tokens: () => [TOKENS[0]] })
      const wdk = new WDK(SEED).registerWallet('base', DummyWalletManagerEvm, {})
      const account = await wdk.getAccount('base', 0)
      account.registerProtocol('near-intents', NearIntentsSwidgeProtocol, { fetch: fetchMock, tokenCacheTtlMs: 0 })

      const chains = await account.getSwidgeProtocol('near-intents').getSupportedChains()

      expect(chains).toEqual([{ id: 'near', name: 'NEAR', type: 'near', nativeToken: 'NEAR', sourceSupported: false }])
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(`${DEFAULT_BASE_URL}/v0/tokens`, fetchInit('GET'))

      wdk.dispose()
    })
  })

  describe('swap', () => {
    test('should not be returned by the swap protocol getter of wdk core', async () => {
      const wdk = new WDK(SEED)
        .registerWallet('base', DummyWalletManagerEvm, {})
        .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, { fetch: fetchMock })
      const account = await wdk.getAccount('base', 0)

      let error
      try {
        account.getSwapProtocol('near-intents')
      } catch (e) {
        error = e
      }

      expect(error).toBeInstanceOf(Error)
      expect(error.message).toBe("No swap protocol registered for label: near-intents.")
      expect(fetchMock).not.toHaveBeenCalled()

      wdk.dispose()
    })
  })
})
