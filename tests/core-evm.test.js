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

// The Core path with the real wdk core and wdk-wallet-evm, and an unfunded account (phase 11).
// The EVM node is an in-process EIP-1193 stub; 1Click is the fetch router of support.js. No
// network.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import WDK from '@tetherto/wdk'
import { DisposalError } from '@tetherto/wdk-wallet'
import { SwidgeError } from '@tetherto/wdk-wallet/protocols'
// The README tests map '@tetherto/wdk-wallet-evm' to a stub (jest moduleNameMapper); this test
// needs the real package, so it imports it by path.
import WalletManagerEvm from '../node_modules/@tetherto/wdk-wallet-evm/index.js'

import NearIntentsSwidgeProtocol from '../index.js'

import {
  ARB_USDC,
  BASE_USDC,
  DEFAULT_BASE_URL,
  EVM_ADDRESS,
  TEST_SIGNING_PUBLIC_KEY,
  fetchInit,
  quoteRequestBody,
  routeFetch,
  useFixedClock
} from './support.js'

const SEED = 'cook voyage document eight skate token alien guide drink uncle term abuse'

const fetchMock = jest.fn()
const requestMock = jest.fn()
const getTokenBalanceMock = jest.fn()

/** The address of the seed's first account (m/44'/60'/0'/0/0), derived with ethers. */
const ACCOUNT_ADDRESS = '0x405005C7c4422390F4B334F64Cf20E0b767131d0'

const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n, recipient: EVM_ADDRESS }

const TOKENS_URL = `${DEFAULT_BASE_URL}/v0/tokens`
const QUOTE_URL = `${DEFAULT_BASE_URL}/v0/quote`

let wdk

beforeEach(() => {
  fetchMock.mockReset()
  requestMock.mockReset()
  getTokenBalanceMock.mockReset()
  useFixedClock()

  // Base (chain id 8453) with an unfunded account: zero native and token balances, and
  // eth_estimateGas reverts without data, as a node does for an ERC-20 transfer the sender
  // cannot pay.
  requestMock.mockImplementation(async ({ method }) => {
    switch (method) {
      case 'eth_chainId': return '0x2105'
      case 'net_version': return '8453'
      case 'eth_blockNumber': return '0x1'
      case 'eth_getBalance': return '0x0'
      case 'eth_call': return '0x' + '0'.repeat(64)
      case 'eth_estimateGas': throw Object.assign(new Error('execution reverted'), { code: -32000 })
      default: throw Object.assign(new Error(`unsupported method ${method}`), { code: 4200 })
    }
  })
  routeFetch(fetchMock)

  wdk = new WDK(SEED)
    .registerWallet('base', WalletManagerEvm, { provider: { request: requestMock } })
    .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, { fetch: fetchMock, tokenCacheTtlMs: 0, quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY })
})

afterEach(() => {
  wdk.dispose()
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  describe('quoteSwidge', () => {
    // The amounts and the withdrawal fee are those of the recorded dry quote.
    const QUOTE = {
      fromTokenAmount: 5_000_000n,
      toTokenAmount: 4_994_183n,
      toTokenAmountMin: 4_944_241n,
      fees: [
        { type: 'protocol', amount: 5_300n, token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', chain: 'arb', included: true, description: '1Click withdrawal fee.' }
      ],
      estimatedDuration: 34,
      expiry: 1_797_424_200, // REQUEST_DEADLINE, in unix seconds
      minAmountIn: 5_000_000n,
      swapType: 'EXACT_INPUT',
      confidential: false,
      confidentiality: 'public',
      networkFeeMode: 'native',
      appFeesEchoed: [],
      correlationId: 'f428c837-f6de-4712-ae8a-cec721c0f3a2'
    }

    const ESTIMATE_GAS = {
      method: 'eth_estimateGas',
      params: [{
        value: '0x0',
        from: ACCOUNT_ADDRESS.toLowerCase(),
        to: BASE_USDC,
        // transfer(ACCOUNT_ADDRESS, 5000000): the fee estimate simulates a deposit to the account itself.
        data: '0xa9059cbb000000000000000000000000405005c7c4422390f4b334f64cf20e0b767131d000000000000000000000000000000000000000000000000000000000004c4b40'
      }]
    }

    test('should return a quote without the network fee, with the ethers error as the cause', async () => {
      const swidge = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')

      const { networkFeeEstimate: { cause, ...networkFeeEstimate }, ...quote } = await swidge.quoteSwidge(EXACT_IN)

      expect(quote).toEqual(QUOTE)
      expect(networkFeeEstimate).toEqual({ available: false, reason: 'ESTIMATE_FAILED' })
      expect(cause).toMatchObject({ code: 'CALL_EXCEPTION', shortMessage: 'missing revert data' })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock).toHaveBeenNthCalledWith(1, TOKENS_URL, fetchInit('GET'))
      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', {
        body: quoteRequestBody({ refundTo: ACCOUNT_ADDRESS, confidentiality: 'public' })
      }))
      expect(requestMock).toHaveBeenCalledTimes(3)
      expect(requestMock).toHaveBeenNthCalledWith(1, { method: 'eth_chainId', params: [] })
      expect(requestMock).toHaveBeenNthCalledWith(2, { method: 'eth_chainId', params: [] })
      expect(requestMock).toHaveBeenNthCalledWith(3, ESTIMATE_GAS)
    })

    test('should return a quote without the network fee once wdk is disposed', async () => {
      const swidge = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')
      wdk.dispose()

      const { networkFeeEstimate: { cause, ...networkFeeEstimate }, ...quote } = await swidge.quoteSwidge(EXACT_IN)

      expect(quote).toEqual(QUOTE)
      expect(networkFeeEstimate).toEqual({ available: false, reason: 'ESTIMATE_FAILED' })
      expect(cause).toMatchObject({ code: 'CALL_EXCEPTION', shortMessage: 'missing revert data' })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(fetchMock).toHaveBeenNthCalledWith(1, TOKENS_URL, fetchInit('GET'))
      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', {
        body: quoteRequestBody({ refundTo: ACCOUNT_ADDRESS, confidentiality: 'public' })
      }))
      expect(requestMock).toHaveBeenCalledTimes(3)
      expect(requestMock).toHaveBeenNthCalledWith(1, { method: 'eth_chainId', params: [] })
      expect(requestMock).toHaveBeenNthCalledWith(2, { method: 'eth_chainId', params: [] })
      expect(requestMock).toHaveBeenNthCalledWith(3, ESTIMATE_GAS)
    })
  })

  describe('swidge', () => {
    test('should throw INSUFFICIENT_TOKEN_BALANCE before any live quote', async () => {
      const swidge = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')

      const promise = swidge.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_TOKEN_BALANCE',
        message: 'Insufficient USDC balance: 0 < 5000000 (input). Nothing was sent and no deposit address was requested.'
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      expect(requestMock).toHaveBeenCalledTimes(3)
      expect(requestMock).toHaveBeenNthCalledWith(1, { method: 'eth_chainId', params: [] })
      expect(requestMock).toHaveBeenNthCalledWith(2, { method: 'eth_chainId', params: [] })
      // balanceOf(ACCOUNT_ADDRESS)
      expect(requestMock).toHaveBeenNthCalledWith(3, {
        method: 'eth_call',
        params: [{ to: BASE_USDC, data: '0x70a08231000000000000000000000000405005c7c4422390f4b334f64cf20e0b767131d0' }, 'latest']
      })
    })

    test('should throw a DisposalError before any request once wdk is disposed', async () => {
      const swidge = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')
      wdk.dispose()

      const promise = swidge.swidge(EXACT_IN)

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({ message: 'The account has been disposed. Nothing was sent.' })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(requestMock).not.toHaveBeenCalled()
    })

    test('should pass a disposal error of the wallet through unchanged', async () => {
      const DUMMY_ERROR = new DisposalError('The signer has been disposed.')
      getTokenBalanceMock.mockRejectedValue(DUMMY_ERROR)
      const account = await wdk.getAccount('base', 0)
      // The wallet's own guard (e.g. a disposed signer) throws while 'disposed' is not yet set.
      account.getTokenBalance = getTokenBalanceMock
      const swidge = account.getSwidgeProtocol('near-intents')

      const promise = swidge.swidge(EXACT_IN)

      await expect(promise).rejects.toBe(DUMMY_ERROR)
      expect(getTokenBalanceMock).toHaveBeenCalledTimes(1)
      expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(TOKENS_URL, fetchInit('GET'))
      expect(requestMock).toHaveBeenCalledTimes(1)
      expect(requestMock).toHaveBeenCalledWith({ method: 'eth_chainId', params: [] })
    })
  })
})
