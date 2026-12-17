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

// The NEAR Confidential Balance through the real wdk core and wdk-wallet-evm: the real
// account.sign() makes the erc191 signature. Core builds a new protocol instance on every
// getSwidgeProtocol call, so the session must be found by account, and disposal through the
// account or the wallet manager must drop it (WDK M20). 1Click is the fetch router of
// support.js; the random bytes of the nonce come from a mocked randomBytes. No network.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import * as nobleUtils from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import { base58, hex } from '@scure/base'

import WDK from '@tetherto/wdk'
// The README tests map '@tetherto/wdk-wallet-evm' to a stub (jest moduleNameMapper); this test
// needs the real package, so it imports it by path.
import WalletManagerEvm from '../node_modules/@tetherto/wdk-wallet-evm/index.js'

import { DEFAULT_BASE_URL, NEAR_RPC_URL, fetchInit, loadFixture, routeFetch, saltRpcInit, useFixedClock } from './support.js'

const randomBytesMock = jest.fn()

jest.unstable_mockModule('@noble/hashes/utils.js', () => ({
  ...nobleUtils,
  randomBytes: randomBytesMock
}))

const { default: NearIntentsSwidgeProtocol, DisposalError } = await import('../index.js')

const SEED = 'cook voyage document eight skate token alien guide drink uncle term abuse'

const fetchMock = jest.fn()
const requestMock = jest.fn()

/** The owner id of the seed's first account (m/44'/60'/0'/0/0, 0x405005C7c4422390F4B334F64Cf20E0b767131d0). */
const ACCOUNT_ID = '0x405005c7c4422390f4b334f64cf20e0b767131d0'

/** The authentication payload of the account at the fixed clock, with the current salt 252812b3 and random bytes 11 to 17. */
const PAYLOAD = '{"signer_id":"0x405005c7c4422390f4b334f64cf20e0b767131d0","verifying_contract":"intents.near","deadline":"2026-12-16T12:05:00.000Z","nonce":"Vij2xgAlKBKzADi5KGy68RgAgFRPJrrxGBESExQVFhc=","intents":[]}'

/** The wallet's signature of PAYLOAD, as 1Click wants it (recovery byte 0 or 1, base58). */
const SIGNATURE = 'secp256k1:HwkzQBCUV4tbFBLeDgjKtjWYQoGuxF8uFXCR9stGoqNNVpHsGAc1SAXh3wUVHj1aydh9AzxFwfnS28Sft3FV3m3ju'

const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken

const AUTH_URL = `${DEFAULT_BASE_URL}/v0/auth/authenticate`
const BALANCES_URL = `${DEFAULT_BASE_URL}/v0/account/balances`

let wdk

beforeEach(() => {
  fetchMock.mockReset()
  requestMock.mockReset()
  randomBytesMock.mockReset()
  randomBytesMock.mockImplementation((length) => Uint8Array.of(0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17).slice(0, length))
  useFixedClock()
  routeFetch(fetchMock)

  wdk = new WDK(SEED)
    .registerWallet('base', WalletManagerEvm, { provider: { request: requestMock } })
    // A new fetch function per test: the module caches the intents.near salt per fetch function.
    .registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, { fetch: (url, init) => fetchMock(url, init) })
})

afterEach(() => {
  wdk.dispose()
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  describe('getConfidentialAccountId', () => {
    test('should return the lowercase address of the Core account', async () => {
      const protocol = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')

      const accountId = await protocol.getConfidentialAccountId()

      expect(accountId).toBe(ACCOUNT_ID)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(requestMock).not.toHaveBeenCalled()
    })
  })

  describe('getConfidentialBalances', () => {
    test('should use the session that another protocol instance of the account opened', async () => {
      await (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents').authenticateConfidentialBalance()
      const protocol = (await wdk.getAccount('base', 0)).getSwidgeProtocol('near-intents')

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual([
        { token: 'nep141:usdt.tether-token.near', amount: 5_000_000n },
        { token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', amount: 1_250_000n }
      ])
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(fetchMock).toHaveBeenNthCalledWith(1, NEAR_RPC_URL, saltRpcInit())
      expect(fetchMock).toHaveBeenNthCalledWith(2, AUTH_URL, fetchInit('POST', {
        body: { signedData: { standard: 'erc191', payload: PAYLOAD, signature: SIGNATURE } }
      }))
      expect(fetchMock).toHaveBeenNthCalledWith(3, BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
      expect(requestMock).not.toHaveBeenCalled()

      // The real wallet's signature, as submitted, recovers to the account.
      const bytes = base58.decode(SIGNATURE.slice('secp256k1:'.length))
      const message = new TextEncoder().encode(PAYLOAD)
      const hash = keccak256(new Uint8Array([...new TextEncoder().encode(`\x19Ethereum Signed Message:\n${message.length}`), ...message]))
      const publicKey = secp256k1.Point.fromBytes(secp256k1.recoverPublicKey(new Uint8Array([bytes[64], ...bytes.subarray(0, 64)]), hash, { prehash: false })).toBytes(false)
      expect(`0x${hex.encode(keccak256(publicKey.subarray(1)).subarray(12))}`).toBe(ACCOUNT_ID)
    })

    test('should drop the session when the account is disposed', async () => {
      const account = await wdk.getAccount('base', 0)
      await account.getSwidgeProtocol('near-intents').authenticateConfidentialBalance()
      fetchMock.mockClear()
      account.dispose()

      const promise = account.getSwidgeProtocol('near-intents').getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({
        message: 'The account has been disposed; its NEAR Confidential Balance session was dropped. Nothing was sent.'
      })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should drop the session when the wallet manager is disposed', async () => {
      const account = await wdk.getAccount('base', 0)
      await account.getSwidgeProtocol('near-intents').authenticateConfidentialBalance()
      fetchMock.mockClear()
      wdk.dispose()

      const promise = account.getSwidgeProtocol('near-intents').getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({
        message: 'The account has been disposed; its NEAR Confidential Balance session was dropped. Nothing was sent.'
      })
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })
})
