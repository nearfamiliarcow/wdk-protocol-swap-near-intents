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

// NEAR Confidential Balance, slice 1: owner id, authentication and balance read. 1Click is the
// fetch router of support.js; the wallets are dummy accounts whose signatures were made offline
// with throwaway keys (sha256 of 'dummy-evm-key', 'dummy-tron-key', 'dummy-solana-key'). Every
// signature the module submits is checked with @noble/curves, independently of src/: here, and
// by the fake 1Click sign-in of support.js, which checks like intents.near. The
// random bytes of the nonce come from a mocked randomBytes; the clock is fixed. No network.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import * as nobleUtils from '@noble/hashes/utils.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { base58, base64, hex } from '@scure/base'

import {
  DEFAULT_BASE_URL,
  DUMMY_API_KEY,
  DUMMY_CURRENT_SALT,
  DUMMY_RANDOM_BYTES,
  NEAR_RPC_FALLBACK_URL,
  NEAR_RPC_URL,
  STALE_SALT,
  evmSignedData,
  saltRpcInit,
  viewCallResponse,
  OTHER_API_KEY,
  OTHER_PROXY_URL,
  DUMMY_PROXY_URL,
  NOW,
  PolicyViolationError,
  REFRESHED_ACCESS_TOKEN,
  fetchInit,
  jsonResponse,
  loadFixture,
  postedBodies,
  recoverSigner,
  routeFetch,
  signAsEvmWallet,
  signInPayload,
  useFixedClock
} from './support.js'

const randomBytesMock = jest.fn()

jest.unstable_mockModule('@noble/hashes/utils.js', () => ({
  ...nobleUtils,
  randomBytes: randomBytesMock
}))

const {
  default: NearIntentsSwidgeProtocol,
  AccountRequiredError,
  ConfidentialSwapError,
  DEFAULT_QUOTE_SIGNING_PUBLIC_KEY,
  DisposalError,
  OneClickApiError,
  ProviderError,
  ReadOnlyAccountRequiredError,
  SwidgeError,
  UnsupportedOperationError,
  ValueError
} = await import('../index.js')

const fetchMock = jest.fn()
const getAddressMock = jest.fn()
const signMock = jest.fn()
const getUserOperationReceiptMock = jest.fn()

// Dummy wallet accounts: the module detects the family from the class name.

class DummyAccount {
  constructor () { this.disposed = false }
  getAddress () { return getAddressMock() }
  sign (message) { return signMock(message) }
}

class WalletAccountEvm extends DummyAccount {}
class WalletAccountSolana extends DummyAccount {}
class WalletAccountTron extends DummyAccount {}
class WalletAccountBtc extends DummyAccount {}
class WalletAccountTon extends DummyAccount {}
class WalletAccountAptos extends DummyAccount {}
class DummyWalletAccount extends DummyAccount {}

/** An ERC-4337 account (`@tetherto/wdk-wallet-evm-erc-4337`). */
class WalletAccountEvmErc4337 extends DummyAccount {
  getUserOperationReceipt (hash) { return getUserOperationReceiptMock(hash) }
}

/** Why an ERC-4337 account cannot own a NEAR Confidential Balance, in the UnsupportedOperationError. */
const SMART_ACCOUNT_REASON = 'an ERC-4337 smart account cannot own a NEAR Confidential Balance: its address is a smart contract (a Safe), not the key it signs with. Register the plain EVM wallet (@tetherto/wdk-wallet-evm) of the same seed for the owner, and keep this account for funding: a shield from it is a normal send.'

class WalletAccountReadOnlyEvm {
  getAddress () { return getAddressMock() }
}

/** The nonce of every default payload: the current salt 252812b3, deadline NOW + 5 min, start NOW, DUMMY_RANDOM_BYTES. */
const NONCE = 'Vij2xgAlKBKzADi5KGy68RgAgFRPJrrxGBESExQVFhc='

const AUTH_RESPONSE = loadFixture('confidential/auth-response.json')
const DUMMY_ACCESS_TOKEN = AUTH_RESPONSE.accessToken

/** NOW + 3600 s, the expiry of the fixture's access token, in unix seconds. */
const EXPIRES_AT = 1_797_426_000

const DUMMY_REFRESH_TOKEN = AUTH_RESPONSE.refreshToken

/** The lifetime of the fixture's refresh token (refreshExpiresIn 2592000 s, 30 days), in ms. */
const REFRESH_LIFETIME_MS = 2_592_000_000

const AUTH_URL = `${DEFAULT_BASE_URL}/v0/auth/authenticate`
const REFRESH_URL = `${DEFAULT_BASE_URL}/v0/auth/refresh`
const BALANCES_URL = `${DEFAULT_BASE_URL}/v0/account/balances`

/** The owners of the throwaway keys, with the payload each signs and the wallet's signature of it. */
const EVM = {
  address: '0x724ADE1293E8D4EA213920C2983B59B78BAB8FAD',
  accountId: '0x724ade1293e8d4ea213920c2983b59b78bab8fad',
  payload: '{"signer_id":"0x724ade1293e8d4ea213920c2983b59b78bab8fad","verifying_contract":"intents.near","deadline":"2026-12-16T12:05:00.000Z","nonce":"' + NONCE + '","intents":[]}',
  walletSignature: '0xa20025ad86471cc688bbb8f78262acfa3bc6b41029e70ed452cfeb257a4331c0454042a5caf25e59fc4739d0d4ca513428a6844c68339dd0872a1607447231161c',
  signature: 'secp256k1:FJALntLcYnDa6rqoooJFx3Neqbf3kZy2pVy8TfERv2FqNi6KapWDGzDVerbEdYSBnw3udqGzJZgEG7cGCY1TngkKz'
}

const TRON = {
  address: 'TYMwLWunNTpkJVrqmezAqo8y532H1ntbtT',
  accountId: '0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326',
  payload: '{"signer_id":"0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326","verifying_contract":"intents.near","deadline":"2026-12-16T12:05:00.000Z","nonce":"' + NONCE + '","intents":[]}',
  walletSignature: '0xd7ee7529aa37c129c73176ab741daa4793ba7f9063aa4749037614cd82d81b6579b4a35fd2321ef30a80eecc30569518254a2d4df45d34ba5e470fca48a888bb1c',
  signature: 'secp256k1:L4CDgD2wQWo1a4WYfPhwrd3RwPPRKKrEHERhopCf1N6McGfHZQrSBcYUYH3RJEAr2MpJ9AKThJKxQ9KFCLb7zuQZN'
}

const SOLANA = {
  address: 'DRbjaXa5TakWeswRReorQsYRGqVCqYY4bdsG3jvwarnm',
  accountId: 'b89974dde84f7be5b7866e9194918464fea5465ed0cb47f76bf4d9dc5c58f76a',
  payload: '{"signer_id":"b89974dde84f7be5b7866e9194918464fea5465ed0cb47f76bf4d9dc5c58f76a","verifying_contract":"intents.near","deadline":"2026-12-16T12:05:00.000Z","nonce":"' + NONCE + '","intents":[]}',
  walletSignature: '039c6a9dbbff70aecbcc4b7b700f726c135874e3f1403f587b43883d70e330ee2e4aeeae70d2526be20da6cdbb596c28bd7ed00c9b67c3167189fcd66817240f',
  signature: 'ed25519:5BsD19JsES92kEWDtPiLPnYtN5d85JoJgC6zV56VYug1r4T4md9zaS5G5m1Md31zTjKDZ6fSKvpxrTNy4z9rBAN'
}

const EVM_SIGNED_DATA = { standard: 'erc191', payload: EVM.payload, signature: EVM.signature }

const utf8 = (text) => new TextEncoder().encode(text)

/** The hint of a sign-in refused as 'signature verification failed' or 'invalid salt'. */
const SALT_HINT = " The nonce salt may be stale (a wrong 'confidentialBalance.nonceSalt', or intents.near rotated its salt: sign in again to read it anew), or intents.near does not know the signer's public key or has locked the account."

const SESSION_REQUIRED_MESSAGE = 'There is no NEAR Confidential Balance session for this base url and API key. Call ensureConfidentialSession() on the protocol of this account (one wallet signature, at a moment the app chooses) and try again. Nothing was sent.'

/** Asserts that a balance read rejects for lack of a session: the account has none (any more). */
async function expectSessionRequired (promise) {
  await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
  await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED', message: SESSION_REQUIRED_MESSAGE })
}

/**
 * The fetch function of the current test: it forwards to fetchMock. The module caches the
 * intents.near salt per fetch function, so a new one per test keeps each test's salt reads its own.
 */
let testFetch

function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, { fetch: testFetch, retryDelayMs: 0, ...config })
}

/** The fetch calls to 1Click: every call but the salt reads of the default NEAR RPCs. */
function oneClickCalls () {
  return fetchMock.mock.calls.filter(([url]) => url !== NEAR_RPC_URL && url !== NEAR_RPC_FALLBACK_URL)
}

/** Asserts the module's fetch calls: the salt read of the NEAR RPC first, then the sign-in. */
function expectSaltThenAuth (body) {
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(fetchMock).toHaveBeenNthCalledWith(1, NEAR_RPC_URL, saltRpcInit())
  expect(fetchMock).toHaveBeenNthCalledWith(2, AUTH_URL, fetchInit('POST', { body }))
}

function evmAccount () {
  getAddressMock.mockResolvedValue(EVM.address)
  signMock.mockResolvedValue(EVM.walletSignature)
  return new WalletAccountEvm()
}

/** An EVM account whose wallet signs any payload with the throwaway key, like wdk-wallet-evm (0x r s v). */
function signingEvmAccount () {
  getAddressMock.mockResolvedValue(EVM.address)
  signMock.mockImplementation(async (text) => signAsEvmWallet(text))
  return new WalletAccountEvm()
}

beforeEach(() => {
  fetchMock.mockReset()
  testFetch = (url, init) => fetchMock(url, init)
  getAddressMock.mockReset()
  signMock.mockReset()
  randomBytesMock.mockReset()
  randomBytesMock.mockImplementation((length) => DUMMY_RANDOM_BYTES.slice(0, length))
  routeFetch(fetchMock)
  useFixedClock()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  describe('getConfidentialAccountId', () => {
    test.each([
      ['an EVM account (lowercase address)', WalletAccountEvm, EVM],
      ['a read-only EVM account', WalletAccountReadOnlyEvm, EVM],
      ['a Solana account (hex of the public key)', WalletAccountSolana, SOLANA],
      ['a Tron account (0x and the 20 address bytes)', WalletAccountTron, TRON]
    ])('should return the owner id of %s without any request', async (_, Account, owner) => {
      getAddressMock.mockResolvedValue(owner.address)
      const protocol = createProtocol(new Account())

      const accountId = await protocol.getConfidentialAccountId()

      expect(accountId).toBe(owner.accountId)
      expect(getAddressMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw a ReadOnlyAccountRequiredError if no account is bound', async () => {
      const protocol = createProtocol(undefined)

      const promise = protocol.getConfidentialAccountId()

      await expect(promise).rejects.toBeInstanceOf(ReadOnlyAccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'getConfidentialAccountId() requires a wallet account.' })
    })

    test.each([
      ['a Bitcoin account', WalletAccountBtc],
      ['a TON account', WalletAccountTon],
      ['an Aptos account', WalletAccountAptos],
      ['an ERC-4337 account', WalletAccountEvmErc4337, SMART_ACCOUNT_REASON],
      ['an unknown account', DummyWalletAccount]
    ])('should throw an UnsupportedOperationError for %s, with zero requests', async (_, Account, reason = 'only EVM, Solana and Tron accounts own a NEAR Confidential Balance') => {
      const protocol = createProtocol(new Account())

      const promise = protocol.getConfidentialAccountId()

      await expect(promise).rejects.toBeInstanceOf(UnsupportedOperationError)
      await expect(promise).rejects.toMatchObject({
        message: `Method 'getConfidentialAccountId (${reason})' is not supported.`
      })
      expect(getAddressMock).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('authenticateConfidentialBalance', () => {
    test('should sign the payload with an EVM account (erc191) and open a session', async () => {
      const protocol = createProtocol(evmAccount())

      const session = await protocol.authenticateConfidentialBalance()

      expect(session).toEqual({ accountId: EVM.accountId, standard: 'erc191', expiresAt: EXPIRES_AT })
      expect(signMock).toHaveBeenCalledTimes(1)
      expect(signMock).toHaveBeenCalledWith(EVM.payload)
      expect(randomBytesMock).toHaveBeenCalledWith(7)
      expectSaltThenAuth({ signedData: EVM_SIGNED_DATA })
      // The submitted signature recovers to the account (recovery byte 27 sent as 0).
      expect(recoverSigner('Ethereum', EVM.payload, EVM.signature)).toBe(EVM.accountId)
    })

    test('should sign the payload with a Tron account (tip191) and open a session', async () => {
      getAddressMock.mockResolvedValue(TRON.address)
      signMock.mockResolvedValue(TRON.walletSignature)
      const protocol = createProtocol(new WalletAccountTron())

      const session = await protocol.authenticateConfidentialBalance()

      expect(session).toEqual({ accountId: TRON.accountId, standard: 'tip191', expiresAt: EXPIRES_AT })
      expect(signMock).toHaveBeenCalledWith(TRON.payload)
      expectSaltThenAuth({ signedData: { standard: 'tip191', payload: TRON.payload, signature: TRON.signature } })
      // The submitted signature recovers to the account (recovery byte 28 sent as 1).
      expect(recoverSigner('TRON', TRON.payload, TRON.signature)).toBe(TRON.accountId)
    })

    test('should sign the payload with a Solana account (raw_ed25519) and send its public key', async () => {
      getAddressMock.mockResolvedValue(SOLANA.address)
      signMock.mockResolvedValue(SOLANA.walletSignature)
      const protocol = createProtocol(new WalletAccountSolana())

      const session = await protocol.authenticateConfidentialBalance()

      expect(session).toEqual({ accountId: SOLANA.accountId, standard: 'raw_ed25519', expiresAt: EXPIRES_AT })
      expect(signMock).toHaveBeenCalledWith(SOLANA.payload)
      expectSaltThenAuth({ signedData: { standard: 'raw_ed25519', payload: SOLANA.payload, public_key: `ed25519:${SOLANA.address}`, signature: SOLANA.signature } })
      // ed25519 over the UTF-8 payload, with the public key of the owner id.
      expect(ed25519.verify(base58.decode(SOLANA.signature.slice('ed25519:'.length)), utf8(SOLANA.payload), hex.decode(SOLANA.accountId))).toBe(true)
    })

    test('should write the nonce as magic, version, salt, deadline, start time and 7 random bytes', async () => {
      const protocol = createProtocol(evmAccount())

      await protocol.authenticateConfidentialBalance()

      const [{ signedData }] = postedBodies(fetchMock, '/v0/auth/authenticate')
      const nonce = Array.from(base64.decode(JSON.parse(signedData.payload).nonce))
      expect(nonce).toEqual([
        0x56, 0x28, 0xf6, 0xc6, // magic
        0x00, // version
        0x25, 0x28, 0x12, 0xb3, // salt: the current_salt of intents.near, 252812b3
        0x00, 0x38, 0xb9, 0x28, 0x6c, 0xba, 0xf1, 0x18, // deadline: NOW + 5 min, ns, u64 LE
        0x00, 0x80, 0x54, 0x4f, 0x26, 0xba, 0xf1, 0x18, // start: NOW, ns, u64 LE
        0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17 // random
      ])
    })

    test("should use the 'nonceSalt' and 'sessionDeadlineMs' configuration, without reading the salt", async () => {
      const PAYLOAD = '{"signer_id":"0x724ade1293e8d4ea213920c2983b59b78bab8fad","verifying_contract":"intents.near","deadline":"2026-12-16T12:01:00.000Z","nonce":"Vij2xgAKCwwNANibRzS68RgAgFRPJrrxGBESExQVFhc=","intents":[]}'
      const DUMMY_SIGNATURE = '0x285c575468954d08296f5eae51cf1a4f2f2bd77a92223d9d8dfed97646a278335a6d780124b92776e6f24bb00ddf0fab70338866cec7d8539594b3621066de901b'
      const SIGNATURE = 'secp256k1:4ZaSfGSWsZQxRrqmJuhT74H4WjNzjgKsZsFLMJwLofGJ8oATEHDZFEBSyLPHXngTGsEdms9REf19y69rHS3FTXzqD'
      // The fake intents.near has salt 0a0b0c0d: the override is the valid salt here.
      routeFetch(fetchMock, {}, { currentSalt: '0a0b0c0d' })
      const account = evmAccount()
      signMock.mockResolvedValue(DUMMY_SIGNATURE)
      const protocol = createProtocol(account, { confidentialBalance: { nonceSalt: '0A0B0C0D', sessionDeadlineMs: 60_000 } })

      await protocol.authenticateConfidentialBalance()

      expect(signMock).toHaveBeenCalledWith(PAYLOAD)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(AUTH_URL, fetchInit('POST', { body: { signedData: { standard: 'erc191', payload: PAYLOAD, signature: SIGNATURE } } }))
      expect(recoverSigner('Ethereum', PAYLOAD, SIGNATURE)).toBe(EVM.accountId)
    })

    describe('nonce salt', () => {
      /** The salt bytes (5 to 8) of the nonce of the n-th sign-in the fetch mock received. */
      function signedSalt (index = 0) {
        const { signedData } = postedBodies(fetchMock, '/v0/auth/authenticate')[index]
        return hex.encode(base64.decode(JSON.parse(signedData.payload).nonce).subarray(5, 9))
      }

      /** Asserts that the fetch mock received exactly `count` salt reads of the default NEAR RPC, each the exact view call. */
      function expectSaltReads (count) {
        const reads = fetchMock.mock.calls.filter(([url]) => url === NEAR_RPC_URL)
        expect(reads).toEqual(Array.from({ length: count }, () => [NEAR_RPC_URL, saltRpcInit()]))
      }

      test("should read the salt from the 'nearRpcUrl' configuration", async () => {
        const RPC_URL = 'https://dummy-near-rpc.example/mainnet'
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { nearRpcUrl: RPC_URL } })

        await protocol.authenticateConfidentialBalance()

        expect(fetchMock).toHaveBeenCalledTimes(2)
        expect(fetchMock).toHaveBeenNthCalledWith(1, RPC_URL, saltRpcInit())
        expect(fetchMock).toHaveBeenNthCalledWith(2, AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } }))
        expect(signMock).toHaveBeenCalledWith(EVM.payload)
      })

      /** The message of a sign-in the fake intents.near refuses. */
      const REFUSED_MESSAGE = `1Click refused the signed NEAR Confidential Balance authentication (signature verification failed). No session was opened.${SALT_HINT}`

      /** The salt the fake intents.near rotates to. */
      const DUMMY_NEW_SALT = '0badc0de'

      test('should reuse the salt for 5 minutes across protocol instances', async () => {
        const FIRST = signInPayload(EVM.accountId)
        const SECOND = signInPayload(EVM.accountId, { at: NOW + 299_999 })
        const account = signingEvmAccount()
        await createProtocol(account).authenticateConfidentialBalance()
        jest.setSystemTime(NOW + 299_999)

        await createProtocol(account).authenticateConfidentialBalance()

        expectSaltReads(1)
        expect(signMock.mock.calls).toEqual([[FIRST], [SECOND]])
        expect(fetchMock).toHaveBeenCalledTimes(3)
        expect(fetchMock).toHaveBeenNthCalledWith(2, AUTH_URL, fetchInit('POST', { body: { signedData: evmSignedData(FIRST) } }))
        expect(fetchMock).toHaveBeenNthCalledWith(3, AUTH_URL, fetchInit('POST', { body: { signedData: evmSignedData(SECOND) } }))
      })

      test('should read the salt again once the cached one is 5 minutes old, and sign with the rotated salt', async () => {
        const protocol = createProtocol(signingEvmAccount())
        await protocol.authenticateConfidentialBalance()
        routeFetch(fetchMock, {}, { currentSalt: DUMMY_NEW_SALT })
        jest.setSystemTime(NOW + 300_000)

        const session = await protocol.authenticateConfidentialBalance()

        expect(session).toEqual({ accountId: EVM.accountId, standard: 'erc191', expiresAt: EXPIRES_AT + 300 })
        expectSaltReads(2)
        expect(signedSalt(1)).toBe(DUMMY_NEW_SALT)
      })

      test('should fail a sign-in with a cached salt that intents.near rotated within the 5 minutes', async () => {
        const protocol = createProtocol(signingEvmAccount())
        await protocol.authenticateConfidentialBalance()
        routeFetch(fetchMock, {}, { currentSalt: DUMMY_NEW_SALT })

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_AUTH_REJECTED', message: REFUSED_MESSAGE, status: 401 })
        expectSaltReads(1)
        expect(signedSalt(1)).toBe(DUMMY_CURRENT_SALT)
      })

      test('should read the salt again on the sign-in after a refused one', async () => {
        const protocol = createProtocol(signingEvmAccount())
        await protocol.authenticateConfidentialBalance()
        routeFetch(fetchMock, {}, { currentSalt: DUMMY_NEW_SALT })
        await protocol.authenticateConfidentialBalance().catch(() => {})

        const session = await protocol.authenticateConfidentialBalance()

        expect(session).toEqual({ accountId: EVM.accountId, standard: 'erc191', expiresAt: EXPIRES_AT })
        expectSaltReads(2)
        expect(signedSalt(2)).toBe(DUMMY_NEW_SALT)
      })

      test('should keep the cached salt when the sign-in fails for another reason', async () => {
        const protocol = createProtocol(evmAccount())
        await protocol.authenticateConfidentialBalance()
        routeFetch(fetchMock, { auth: () => jsonResponse({ message: 'dummy-server-error' }, 500) })
        await protocol.authenticateConfidentialBalance().catch(() => {})
        routeFetch(fetchMock)

        await protocol.authenticateConfidentialBalance()

        expectSaltReads(1)
        expect(postedBodies(fetchMock, '/v0/auth/authenticate')).toEqual(Array(3).fill({ signedData: EVM_SIGNED_DATA }))
      })

      test('should keep the salt cache per NEAR RPC url', async () => {
        const account = evmAccount()
        await createProtocol(account).authenticateConfidentialBalance()

        await createProtocol(account, { confidentialBalance: { nearRpcUrl: 'https://dummy-near-rpc.example' } }).authenticateConfidentialBalance()

        expect(fetchMock).toHaveBeenCalledTimes(4)
        expect(fetchMock).toHaveBeenNthCalledWith(1, NEAR_RPC_URL, saltRpcInit())
        expect(fetchMock).toHaveBeenNthCalledWith(2, AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } }))
        expect(fetchMock).toHaveBeenNthCalledWith(3, 'https://dummy-near-rpc.example', saltRpcInit())
        expect(fetchMock).toHaveBeenNthCalledWith(4, AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } }))
      })

      test('should fail a sign-in with the stale salt e110f317, as intents.near does, with a valid signature', async () => {
        const protocol = createProtocol(signingEvmAccount(), { confidentialBalance: { nonceSalt: STALE_SALT } })

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_AUTH_REJECTED', message: REFUSED_MESSAGE, status: 401, apiMessage: 'signature verification failed' })
        const [{ signedData }] = postedBodies(fetchMock, '/v0/auth/authenticate')
        expect(recoverSigner('Ethereum', signedData.payload, signedData.signature)).toBe(EVM.accountId)
        expect(signedSalt()).toBe(STALE_SALT)
        expectSaltReads(0)
      })

      test('should read no salt for a refused sign-in with a configured salt, nor for the next one', async () => {
        routeFetch(fetchMock, { auth: () => jsonResponse({ message: 'invalid salt' }, 401) })
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { nonceSalt: STALE_SALT } })
        await protocol.authenticateConfidentialBalance().catch(() => {})

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_AUTH_REJECTED',
          message: `1Click refused the signed NEAR Confidential Balance authentication (invalid salt). No session was opened.${SALT_HINT}`
        })
        expectSaltReads(0)
      })

      const SALT_ERROR_ADVICE = "Nothing was signed. Retry later, set 'confidentialBalance.nearRpcUrl' to another NEAR RPC, or set 'confidentialBalance.nonceSalt'."

      /** The message of NONCE_SALT_READ_FAILED for a report of the urls tried. */
      const saltReadFailed = (report) => `Could not read the current nonce salt of intents.near from the NEAR RPC (${report}). ${SALT_ERROR_ADVICE}`

      /** The urls of the fetch calls, in order. */
      const fetchedUrls = () => fetchMock.mock.calls.map(([url]) => url)

      /** Asserts that every fetch call to a url other than 1Click's was the exact salt view call. */
      function expectExactSaltReads () {
        for (const [url, init] of fetchMock.mock.calls) {
          if (!url.startsWith(DEFAULT_BASE_URL)) expect(init).toEqual(saltRpcInit())
        }
      }

      /** Asserts that the only request was one salt read of the first NEAR RPC: nothing went to 1Click. */
      function expectOnlySaltRead () {
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(fetchMock).toHaveBeenCalledWith(NEAR_RPC_URL, saltRpcInit())
      }

      /** A NEAR RPC handler that answers the first default url with `first` and the second with `second`. */
      const byUrl = (first, second) => (_, url) => url === NEAR_RPC_URL ? first() : second()

      const rateLimited = () => jsonResponse({ message: 'dummy-rate-limited' }, 429)
      const currentSalt = () => viewCallResponse(DUMMY_CURRENT_SALT)

      test('should read the salt from the second default NEAR RPC when the first answers HTTP 429 twice', async () => {
        routeFetch(fetchMock, { nearRpc: byUrl(rateLimited, currentSalt) })
        const protocol = createProtocol(evmAccount())

        const session = await protocol.authenticateConfidentialBalance()

        expect(session).toEqual({ accountId: EVM.accountId, standard: 'erc191', expiresAt: EXPIRES_AT })
        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, AUTH_URL])
        expectExactSaltReads()
        expect(signedSalt()).toBe(DUMMY_CURRENT_SALT)
      })

      test.each([
        ['an HTTP 500', () => jsonResponse({}, 500)],
        ['an HTTP 502', () => jsonResponse({}, 502)],
        ['a network error', () => { throw new TypeError('fetch failed') }]
      ])('should try the second default NEAR RPC after %s twice on the first', async (_, failure) => {
        routeFetch(fetchMock, { nearRpc: byUrl(failure, currentSalt) })

        await createProtocol(evmAccount()).authenticateConfidentialBalance()

        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, AUTH_URL])
        expect(signedSalt()).toBe(DUMMY_CURRENT_SALT)
      })

      test('should try the second default NEAR RPC, without a retry, when the first does not answer within its share of the time budget', async () => {
        routeFetch(fetchMock, { nearRpc: byUrl(() => new Promise(() => {}), currentSalt) })

        await createProtocol(evmAccount(), { timeoutMs: 40 }).authenticateConfidentialBalance()

        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, AUTH_URL])
        expect(signedSalt()).toBe(DUMMY_CURRENT_SALT)
      })

      test("should read the salt from the same NEAR RPC after an HTTP 429 and a wait of 'retryDelayMs'", async () => {
        const RETRY_DELAY_MS = 50
        let reads = 0
        routeFetch(fetchMock, { nearRpc: () => ++reads === 1 ? rateLimited() : currentSalt() })
        jest.useFakeTimers({ now: NOW })
        // A wallet that signs any payload: the sign-in happens RETRY_DELAY_MS after NOW.
        const protocol = createProtocol(signingEvmAccount(), { retryDelayMs: RETRY_DELAY_MS })

        const promise = protocol.authenticateConfidentialBalance()
        await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS - 1)
        const urlsBeforeTheDelay = fetchedUrls()
        await jest.advanceTimersByTimeAsync(1)
        await promise

        expect(urlsBeforeTheDelay).toEqual([NEAR_RPC_URL])
        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_URL, AUTH_URL])
        expectExactSaltReads()
        expect(signedSalt()).toBe(DUMMY_CURRENT_SALT)
      })

      test('should throw a ProviderError NONCE_SALT_READ_FAILED naming every NEAR RPC tried and each status when all fail, before anything is signed', async () => {
        routeFetch(fetchMock, { nearRpc: byUrl(rateLimited, () => jsonResponse({}, 503)) })
        const protocol = createProtocol(evmAccount())

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed('https://rpc.fastnear.com: HTTP 429, then HTTP 429; https://rpc.mainnet.near.org: HTTP 503, then HTTP 503')
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, NEAR_RPC_FALLBACK_URL])
        expectExactSaltReads()
      })

      test("should end the read within 'timeoutMs', the wait before a retry included", async () => {
        const TIMEOUT_MS = 40
        routeFetch(fetchMock, { nearRpc: rateLimited })
        jest.useFakeTimers({ now: NOW })
        // The time budget is an AbortSignal.timeout, which fake timers do not drive: the same signal on the fake setTimeout.
        const timeoutSpy = jest.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
          const controller = new AbortController()
          setTimeout(() => controller.abort(), ms)
          return controller.signal
        })
        const protocol = createProtocol(evmAccount(), { timeoutMs: TIMEOUT_MS, retryDelayMs: 5_000 })

        const promise = protocol.authenticateConfidentialBalance()
        const settled = promise.then(() => 'resolved', () => 'rejected')
        await jest.advanceTimersByTimeAsync(TIMEOUT_MS)
        const timeouts = timeoutSpy.mock.calls
        timeoutSpy.mockRestore()

        // One equal slice of the budget per NEAR RPC url: 40 ms / 2.
        expect(timeouts).toEqual([[TIMEOUT_MS / 2], [TIMEOUT_MS / 2]])

        await expect(Promise.race([settled, 'pending'])).resolves.toBe('rejected')
        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed('https://rpc.fastnear.com: HTTP 429; https://rpc.mainnet.near.org: HTTP 429')
        })
        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL])
      })

      test('should neither retry nor try another NEAR RPC after a malformed answer, even after a failure that may pass', async () => {
        const URLS = ['https://dummy-near-rpc-1.example', 'https://dummy-near-rpc-2.example', 'https://dummy-near-rpc-3.example']
        routeFetch(fetchMock, {
          nearRpc: (_, url) => url === URLS[0] ? jsonResponse({}, 503) : new Response('dummy-not-json', { status: 200 })
        })
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { nearRpcUrl: URLS } })

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed('https://dummy-near-rpc-1.example: HTTP 503, then HTTP 503; https://dummy-near-rpc-2.example: the answer is not JSON')
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URLS[0], URLS[0], URLS[1]])
      })

      test('should name only the origin of a NEAR RPC url, never its path or query, and not retry an HTTP 401', async () => {
        const URL_WITH_KEY = 'https://dummy-near-rpc.example/v3/dummy-secret-key?apiKey=dummy-secret-key'
        routeFetch(fetchMock, { nearRpc: () => jsonResponse({ message: 'dummy-unauthorized' }, 401) })
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { nearRpcUrl: [URL_WITH_KEY, NEAR_RPC_URL] } })

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed('https://dummy-near-rpc.example: HTTP 401')
        })
        expect(fetchedUrls()).toEqual([URL_WITH_KEY])
      })

      test('should keep the salt cache per NEAR RPC url list: one url and a list of it share it, another order does not', async () => {
        const [A, B] = ['https://dummy-near-rpc-a.example', 'https://dummy-near-rpc-b.example']
        const account = evmAccount()
        await createProtocol(account, { confidentialBalance: { nearRpcUrl: A } }).authenticateConfidentialBalance()
        await createProtocol(account, { confidentialBalance: { nearRpcUrl: [A] } }).authenticateConfidentialBalance()
        await createProtocol(account, { confidentialBalance: { nearRpcUrl: [A, B] } }).authenticateConfidentialBalance()
        await createProtocol(account, { confidentialBalance: { nearRpcUrl: [A, B] } }).authenticateConfidentialBalance()

        await createProtocol(account, { confidentialBalance: { nearRpcUrl: [B, A] } }).authenticateConfidentialBalance()

        expect(fetchedUrls().filter(url => url !== AUTH_URL)).toEqual([A, A, B])
      })

      test('should keep the salt cache per fetch function, with the same NEAR RPC url list', async () => {
        const account = evmAccount()
        await createProtocol(account).authenticateConfidentialBalance()

        await createProtocol(account, { fetch: (url, init) => fetchMock(url, init) }).authenticateConfidentialBalance()

        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, AUTH_URL, NEAR_RPC_URL, AUTH_URL])
      })

      test.each([
        ['an HTTP 404', () => jsonResponse({ message: 'dummy-not-found' }, 404), 'HTTP 404'],
        ['an answer that is not JSON', () => new Response('dummy-not-json', { status: 200 }), 'the answer is not JSON'],
        ['a JSON-RPC error', () => ({ jsonrpc: '2.0', id: 'wdk-near-intents-salt', error: { name: 'HANDLER_ERROR', cause: { name: 'UNKNOWN_ACCOUNT' } } }), 'the answer holds no salt of 8 hex characters'],
        ['a view error', () => ({ jsonrpc: '2.0', id: 'wdk-near-intents-salt', result: { error: 'wasm execution failed', logs: [] } }), 'the answer holds no salt of 8 hex characters'],
        ['a salt of 6 hex characters', () => viewCallResponse('252812'), 'the answer holds no salt of 8 hex characters'],
        ['an uppercase salt', () => viewCallResponse('252812B3'), 'the answer holds no salt of 8 hex characters'],
        ['a salt that is not a string', () => viewCallResponse(12345678), 'the answer holds no salt of 8 hex characters'],
        ['bytes that are not JSON', () => ({ result: { result: Array.from(new TextEncoder().encode('252812b3')) } }), 'the answer holds no salt of 8 hex characters'],
        ['bytes that are not UTF-8', () => ({ result: { result: [0x22, 0xff, 0x22] } }), 'the answer holds no salt of 8 hex characters'],
        ['a value that is not a byte', () => ({ result: { result: [0x22, 256, 0x22] } }), 'the answer holds no salt of 8 hex characters'],
        ['a result that is not a list', () => ({ result: { result: '"252812b3"' } }), 'the answer holds no salt of 8 hex characters'],
        ['a result of more than 64 bytes', () => viewCallResponse('a'.repeat(63)), 'the answer holds no salt of 8 hex characters']
      ])('should throw a ProviderError NONCE_SALT_READ_FAILED for %s from the first NEAR RPC, with no retry nor other url (fail closed), before anything is signed', async (_, answer, problem) => {
        routeFetch(fetchMock, { nearRpc: answer })
        const protocol = createProtocol(evmAccount())

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed(`https://rpc.fastnear.com: ${problem}`)
        })
        expect(signMock).not.toHaveBeenCalled()
        expectOnlySaltRead()
      })

      test('should keep the network error as the cause of NONCE_SALT_READ_FAILED', async () => {
        const DUMMY_ERROR = new TypeError('fetch failed')
        routeFetch(fetchMock, { nearRpc: () => { throw DUMMY_ERROR } })
        const protocol = createProtocol(evmAccount())

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed('https://rpc.fastnear.com: the request failed, then the request failed; https://rpc.mainnet.near.org: the request failed, then the request failed'),
          cause: DUMMY_ERROR
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, NEAR_RPC_FALLBACK_URL])
      })

      test('should not cache a failed salt read: the next sign-in reads the salt again', async () => {
        routeFetch(fetchMock, { nearRpc: () => jsonResponse({}, 503) })
        const protocol = createProtocol(evmAccount())
        await protocol.authenticateConfidentialBalance().catch(() => {})
        routeFetch(fetchMock)

        await protocol.authenticateConfidentialBalance()

        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, NEAR_RPC_FALLBACK_URL, NEAR_RPC_URL, AUTH_URL])
        expect(signedSalt()).toBe(DUMMY_CURRENT_SALT)
      })

      test("should throw a ProviderError NONCE_SALT_READ_FAILED when no NEAR RPC answers within 'timeoutMs', shared between them", async () => {
        routeFetch(fetchMock, { nearRpc: () => new Promise(() => {}) })
        const protocol = createProtocol(evmAccount(), { timeoutMs: 20 })

        const promise = protocol.authenticateConfidentialBalance()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed('https://rpc.fastnear.com: timed out after 10 ms; https://rpc.mainnet.near.org: timed out after 10 ms')
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL])
      })

      test("should throw NONCE_SALT_READ_FAILED from getConfidentialBalances with 'cacheSession' false, before anything is signed", async () => {
        routeFetch(fetchMock, { nearRpc: () => jsonResponse({}, 502) })
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { cacheSession: false } })

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: saltReadFailed('https://rpc.fastnear.com: HTTP 502, then HTTP 502; https://rpc.mainnet.near.org: HTTP 502, then HTTP 502')
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([NEAR_RPC_URL, NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, NEAR_RPC_FALLBACK_URL])
      })
    })

    test('should keep the access token out of the result and the serialised protocol', async () => {
      const protocol = createProtocol(evmAccount())

      const session = await protocol.authenticateConfidentialBalance()

      expect(JSON.stringify(session)).toBe(`{"accountId":"${EVM.accountId}","standard":"erc191","expiresAt":${EXPIRES_AT}}`)
      expect(JSON.stringify(protocol)).toBe('{"_account":{"disposed":false},"_config":{"retryDelayMs":0},' +
        `"_client":{"baseUrl":"${DEFAULT_BASE_URL}","timeoutMs":15000,"retries":2,"retryDelayMs":0},` +
        '"_referral":"tether-wdk","_authenticated":false,"_feeCaps":{},' +
        `"_quoteSigningPublicKey":"${DEFAULT_QUOTE_SIGNING_PUBLIC_KEY}","_sourceChainCache":{},"_supportUrl":"https://near.com/support"}`)
    })

    test('should throw an AccountRequiredError for a read-only account, with zero requests', async () => {
      getAddressMock.mockResolvedValue(EVM.address)
      const protocol = createProtocol(new WalletAccountReadOnlyEvm())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(AccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'authenticateConfidentialBalance() requires a wallet account that can sign (not read-only).' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw an AccountRequiredError if no account is bound', async () => {
      const protocol = createProtocol(undefined)

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(AccountRequiredError)
      await expect(promise).rejects.toMatchObject({ message: 'authenticateConfidentialBalance() requires a wallet account that can sign (not read-only).' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw a DisposalError before signing if the account has been disposed', async () => {
      const account = evmAccount()
      account.disposed = true
      const protocol = createProtocol(account)

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({ message: 'The account has been disposed. Nothing was signed.' })
      expect(signMock).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should pass a disposal error of the wallet through unchanged', async () => {
      const DUMMY_ERROR = new DisposalError('The signer has been disposed.')
      const account = evmAccount()
      signMock.mockRejectedValue(DUMMY_ERROR)
      const protocol = createProtocol(account)

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBe(DUMMY_ERROR)
      expect(oneClickCalls()).toEqual([])
    })

    test.each([
      ['a Bitcoin account', WalletAccountBtc, 'only EVM, Solana and Tron accounts own a NEAR Confidential Balance'],
      ['an ERC-4337 account', WalletAccountEvmErc4337, SMART_ACCOUNT_REASON]
    ])('should throw an UnsupportedOperationError for %s before signing', async (_, Account, reason) => {
      const protocol = createProtocol(new Account())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(UnsupportedOperationError)
      await expect(promise).rejects.toMatchObject({
        message: `Method 'authenticateConfidentialBalance (${reason})' is not supported.`
      })
      expect(signMock).not.toHaveBeenCalled()
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw a SwidgeError POLICY_VIOLATION if a wallet policy denies the signature', async () => {
      const DUMMY_ERROR = new PolicyViolationError('Signing is not allowed.')
      const account = evmAccount()
      signMock.mockRejectedValue(DUMMY_ERROR)
      const protocol = createProtocol(account)

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'POLICY_VIOLATION',
        message: 'A wallet policy denied the request to sign the NEAR Confidential Balance payload (Signing is not allowed.). Nothing was sent.',
        cause: DUMMY_ERROR
      })
      expect(oneClickCalls()).toEqual([])
    })

    test('should throw a ProviderError INTENT_SIGN_FAILED if the wallet fails to sign', async () => {
      const DUMMY_ERROR = new Error('The device was unplugged.')
      const account = evmAccount()
      signMock.mockRejectedValue(DUMMY_ERROR)
      const protocol = createProtocol(account)

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTENT_SIGN_FAILED',
        message: 'The wallet failed to sign the NEAR Confidential Balance payload (The device was unplugged.). Nothing was sent.',
        cause: DUMMY_ERROR
      })
      expect(oneClickCalls()).toEqual([])
    })

    test.each([
      ['a recovery byte of 29', WalletAccountEvm, EVM.address, EVM.walletSignature.slice(0, -2) + '1d', 'recovery byte 29, expected 27 or 28'],
      ['a recovery byte of 0', WalletAccountTron, TRON.address, TRON.walletSignature.slice(0, -2) + '00', 'recovery byte 0, expected 27 or 28'],
      ['a 64-byte secp256k1 signature', WalletAccountEvm, EVM.address, EVM.walletSignature.slice(0, -2), 'expected 65 bytes as hex'],
      ['a signature that is not hex', WalletAccountEvm, EVM.address, `0x${'zz'.repeat(65)}`, 'expected 65 bytes as hex'],
      ['a 65-byte ed25519 signature', WalletAccountSolana, SOLANA.address, `${SOLANA.walletSignature}00`, 'expected 64 bytes as hex']
    ])('should throw a ProviderError INTENT_SIGN_FAILED for %s, with zero requests', async (_, Account, address, signature, problem) => {
      getAddressMock.mockResolvedValue(address)
      signMock.mockResolvedValue(signature)
      const protocol = createProtocol(new Account())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(ProviderError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTENT_SIGN_FAILED',
        message: `The wallet returned a signature in an unexpected format (${problem}). Nothing was sent.`
      })
      expect(oneClickCalls()).toEqual([])
    })

    test.each([
      [
        'HTTP 401 signature verification failed',
        401, 'Signature verification failed', SALT_HINT
      ],
      [
        'HTTP 401 invalid salt',
        401, 'invalid salt', SALT_HINT
      ],
      [
        'HTTP 400 invalid salt',
        400, 'Invalid salt', SALT_HINT
      ],
      [
        'HTTP 400 invalid nonce',
        400, 'invalid nonce', " Check the 'confidentialBalance.nonceSalt' configuration."
      ],
      [
        'HTTP 400 timestamp validation failed',
        400, 'timestamp validation failed', ' Check the device clock: the payload start time must be within 5 minutes of the 1Click clock.'
      ]
    ])('should throw a ConfidentialSwapError CONFIDENTIAL_AUTH_REJECTED for %s', async (_, status, apiMessage, hint) => {
      const DUMMY_BODY = { message: apiMessage, correlationId: 'dummy-correlation-id' }
      routeFetch(fetchMock, { auth: () => jsonResponse(DUMMY_BODY, status) })
      const protocol = createProtocol(evmAccount())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_AUTH_REJECTED',
        message: `1Click refused the signed NEAR Confidential Balance authentication (${apiMessage}) (correlationId: dummy-correlation-id). No session was opened.${hint}`,
        method: 'POST',
        path: '/v0/auth/authenticate',
        status,
        correlationId: 'dummy-correlation-id',
        body: JSON.stringify(DUMMY_BODY),
        apiMessage
      })
      await expect(promise).rejects.toMatchObject({ cause: { status, apiMessage } })
      expect(oneClickCalls()).toEqual([[AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } })]])
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_AUTH_REJECTED for an HTTP 401 without a message', async () => {
      routeFetch(fetchMock, { auth: () => jsonResponse('', 401) })
      const protocol = createProtocol(evmAccount())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_AUTH_REJECTED',
        message: '1Click refused the signed NEAR Confidential Balance authentication. No session was opened.',
        status: 401
      })
    })

    test('should remove the signature from an error that echoes it', async () => {
      const DUMMY_BODY = { message: `bad signature ${EVM.signature}` }
      routeFetch(fetchMock, { auth: () => jsonResponse(DUMMY_BODY, 401) })
      const protocol = createProtocol(evmAccount())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_AUTH_REJECTED',
        message: '1Click refused the signed NEAR Confidential Balance authentication (bad signature [redacted]). No session was opened.',
        body: '{"message":"bad signature [redacted]"}',
        apiMessage: 'bad signature [redacted]'
      })
    })

    test('should throw a OneClickApiError for a server error, without a retry', async () => {
      routeFetch(fetchMock, { auth: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
      const protocol = createProtocol(evmAccount())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTERNAL_SERVER_ERROR',
        message: '1Click API POST /v0/auth/authenticate failed with HTTP 500: dummy-internal-error.',
        status: 500
      })
      expect(oneClickCalls()).toEqual([[AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } })]])
    })

    // Red-team F11: the lifetime must be 1 minute to 24 hours (the message named only a positive
    // lifetime before s5).
    const INVALID_AUTH_RESPONSES = [
      ['no access token', { refreshToken: 'dummy-refresh-token', expiresIn: 3600 }],
      ['no positive lifetime', { accessToken: DUMMY_ACCESS_TOKEN, refreshToken: 'dummy-refresh-token', expiresIn: 0 }],
      ['no lifetime', { accessToken: DUMMY_ACCESS_TOKEN, refreshToken: 'dummy-refresh-token' }],
      ['a lifetime under 1 minute', { accessToken: DUMMY_ACCESS_TOKEN, expiresIn: 59 }],
      ['a lifetime over 24 hours', { accessToken: DUMMY_ACCESS_TOKEN, expiresIn: 86_401 }],
      ['an infinite lifetime (1e400)', `{"accessToken":"${DUMMY_ACCESS_TOKEN}","expiresIn":1e400}`],
      ['a lifetime as a string', { accessToken: DUMMY_ACCESS_TOKEN, expiresIn: '3600' }]
    ]

    /** Routes the sign-in to answer with `body`: a JSON text as is, else serialised. */
    const routeAuth = (body) => routeFetch(fetchMock, { auth: () => typeof body === 'string' ? new Response(body, { status: 200 }) : body })

    test.each(INVALID_AUTH_RESPONSES)('should throw a OneClickApiError INVALID_RESPONSE for a response with %s, without its body', async (_, DUMMY_BODY) => {
      routeAuth(DUMMY_BODY)
      const protocol = createProtocol(evmAccount())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API POST /v0/auth/authenticate returned a malformed response: expected an access token and an expiresIn from 60 to 86400 seconds.',
        body: undefined,
        cause: undefined
      })
    })

    test.each(INVALID_AUTH_RESPONSES)('should keep no session after a sign-in response with %s', async (_, DUMMY_BODY) => {
      routeAuth(DUMMY_BODY)
      const account = evmAccount()
      await createProtocol(account).authenticateConfidentialBalance().catch(() => {})
      fetchMock.mockClear()

      const promise = createProtocol(account).getConfidentialBalances()

      await expectSessionRequired(promise)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test.each([
      ['1 minute', 60, 1_797_422_460],
      ['24 hours', 86_400, 1_797_508_800]
    ])('should accept a token lifetime of %s', async (_, expiresIn, expiresAt) => {
      routeFetch(fetchMock, { auth: () => ({ ...AUTH_RESPONSE, expiresIn }) })
      const protocol = createProtocol(evmAccount())

      const session = await protocol.authenticateConfidentialBalance()

      expect(session).toEqual({ accountId: EVM.accountId, standard: 'erc191', expiresAt })
      expectSaltThenAuth({ signedData: EVM_SIGNED_DATA })
    })

    test('should throw a OneClickApiError INVALID_RESPONSE for a body that is not JSON, without the body or the parse error', async () => {
      routeFetch(fetchMock, { auth: () => new Response(`accessToken=${DUMMY_ACCESS_TOKEN}`, { status: 200 }) })
      const protocol = createProtocol(evmAccount())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API POST /v0/auth/authenticate returned a malformed response: the body is not valid JSON.',
        status: 200,
        body: undefined,
        cause: undefined
      })
    })

    test("should keep no session with 'cacheSession' false", async () => {
      const account = evmAccount()
      const protocol = createProtocol(account, { confidentialBalance: { cacheSession: false } })

      const session = await protocol.authenticateConfidentialBalance()

      expect(session).toEqual({ accountId: EVM.accountId, standard: 'erc191', expiresAt: EXPIRES_AT })
    })

    test("should leave no session for the other protocol instances after a sign-in with 'cacheSession' false", async () => {
      const account = evmAccount()
      await createProtocol(account, { confidentialBalance: { cacheSession: false } }).authenticateConfidentialBalance()
      fetchMock.mockClear()

      const promise = createProtocol(account).getConfidentialBalances()

      await expectSessionRequired(promise)
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('getConfidentialBalances', () => {
    const BALANCES = [
      { token: 'nep141:usdt.tether-token.near', amount: 5_000_000n },
      { token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', amount: 1_250_000n }
    ]

    test('should read the balance with the session token as Bearer', async () => {
      const account = evmAccount()
      await createProtocol(account).authenticateConfidentialBalance()
      fetchMock.mockClear()
      const protocol = createProtocol(account)

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should send the API key along with the Bearer token when one is configured', async () => {
      const account = evmAccount()
      const protocol = createProtocol(account, { apiKey: DUMMY_API_KEY })
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenCalledWith(BALANCES_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
    })

    test.each([
      ['another base url', {}, { baseUrl: OTHER_PROXY_URL }],
      ['another base url and the same API key', { apiKey: DUMMY_API_KEY }, { apiKey: DUMMY_API_KEY, baseUrl: OTHER_PROXY_URL }],
      ['an API key, where the sign-in had none', {}, { apiKey: DUMMY_API_KEY }],
      ['no API key, where the sign-in had one', { apiKey: DUMMY_API_KEY }, {}],
      ['another API key', { apiKey: DUMMY_API_KEY }, { apiKey: OTHER_API_KEY }]
    ])('should not give the session to a protocol of the same account with %s, with zero requests', async (_, signInConfig, readConfig) => {
      const account = evmAccount()
      await createProtocol(account, signInConfig).authenticateConfidentialBalance()
      fetchMock.mockClear()

      await expectSessionRequired(createProtocol(account, readConfig).getConfidentialBalances())
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should share the session between protocols of the same account, base url and API key', async () => {
      const CONFIG = { baseUrl: `${DUMMY_PROXY_URL}/`, apiKey: DUMMY_API_KEY }
      const account = evmAccount()
      await createProtocol(account, CONFIG).authenticateConfidentialBalance()
      fetchMock.mockClear()

      const balances = await createProtocol(account, { ...CONFIG, baseUrl: DUMMY_PROXY_URL }).getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(`${DUMMY_PROXY_URL}/v0/account/balances`, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should keep the API key and any fingerprint of it out of the serialised protocol and of errors', async () => {
      const account = evmAccount()
      await createProtocol(account, { apiKey: DUMMY_API_KEY }).authenticateConfidentialBalance()
      const protocol = createProtocol(account, { baseUrl: OTHER_PROXY_URL, apiKey: DUMMY_API_KEY })

      const error = await protocol.getConfidentialBalances().catch(caught => caught)

      // The refusal itself is tested above ('another base url and the same API key').
      expect(JSON.stringify(error)).toBe(`{"name":"ConfidentialSwapError","reason":"CONFIDENTIAL_SESSION_REQUIRED","reauth":{"ownerId":"${EVM.accountId}","family":"evm"}}`)
      expect(JSON.stringify(protocol)).toBe('{"_account":{"disposed":false},' +
        `"_config":{"retryDelayMs":0,"baseUrl":"${OTHER_PROXY_URL}"},` +
        `"_client":{"baseUrl":"${OTHER_PROXY_URL}","timeoutMs":15000,"retries":2,"retryDelayMs":0},` +
        '"_referral":"tether-wdk","_authenticated":true,"_feeCaps":{},' +
        `"_quoteSigningPublicKey":"${DEFAULT_QUOTE_SIGNING_PUBLIC_KEY}","_sourceChainCache":{},"_supportUrl":"https://near.com/support"}`)
    })

    test("should return only the entries with source 'private', and an empty list for an empty balance", async () => {
      routeFetch(fetchMock, {
        balances: () => ({ balances: [{ tokenId: 'nep141:wrap.near', available: '7', source: 'dummy-source' }] })
      })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual([])
    })

    test('should read fresh on every call', async () => {
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      await protocol.getConfidentialBalances()
      routeFetch(fetchMock, { balances: () => ({ balances: [] }) })

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual([])
      expect(oneClickCalls()).toEqual([
        [AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } })],
        [BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })],
        [BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })]
      ])
    })

    test('should retry a failed read like every GET request', async () => {
      let calls = 0
      routeFetch(fetchMock, {
        balances: () => ++calls === 1 ? jsonResponse({ message: 'dummy-unavailable' }, 503) : loadFixture('confidential/balances.json')
      })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenCalledTimes(4)
      expect(fetchMock).toHaveBeenNthCalledWith(3, BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
      expect(fetchMock).toHaveBeenNthCalledWith(4, BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_REQUIRED without a session, with zero requests', async () => {
      const protocol = createProtocol(evmAccount())

      const promise = protocol.getConfidentialBalances()

      await expectSessionRequired(promise)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_REQUIRED if no account is bound', async () => {
      const protocol = createProtocol(undefined)

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_REQUIRED',
        message: 'There is no NEAR Confidential Balance session for this base url and API key. Nothing was sent.',
        reauth: undefined
      })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should use the session as stored until 5 minutes before it expires, with no refresh', async () => {
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()
      jest.setSystemTime(NOW + 3_299_999)

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(oneClickCalls()).toEqual([[BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })]])
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_EXPIRED with reauth once the access and refresh tokens expire, drop the session, and send nothing', async () => {
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()
      signMock.mockClear()
      jest.setSystemTime(NOW + REFRESH_LIFETIME_MS - 30_000)

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: 'The NEAR Confidential Balance session has expired and its refresh token too. Call ensureConfidentialSession() on the protocol of this account (one wallet signature, at a moment the app chooses) and try again. Nothing was sent.',
        reauth: { ownerId: EVM.accountId, family: 'evm' }
      })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should have dropped the session once its access and refresh tokens expired', async () => {
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      jest.setSystemTime(NOW + REFRESH_LIFETIME_MS - 30_000)
      await protocol.getConfidentialBalances().catch(() => {})
      fetchMock.mockClear()
      signMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expectSessionRequired(promise)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should renew a token 1Click refuses (HTTP 401) once with the refresh token, without a signature, and read again', async () => {
      let reads = 0
      routeFetch(fetchMock, { balances: () => ++reads === 1 ? jsonResponse({ message: 'Unauthorized' }, 401) : loadFixture('confidential/balances.json') })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()
      signMock.mockClear()

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(signMock).not.toHaveBeenCalled()
      expect(oneClickCalls()).toEqual([
        [BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })],
        [REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } })],
        [BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN })]
      ])
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_EXPIRED with reauth if 1Click refuses the renewed token too, and drop the session', async () => {
      routeFetch(fetchMock, { balances: (_, url) => jsonResponse({ message: `Unauthorized ${url}` }, 401) })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      signMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: '1Click no longer accepts the NEAR Confidential Balance session, even renewed. Call ensureConfidentialSession() on the protocol of this account (one wallet signature, at a moment the app chooses) and try again. The request was refused.',
        reauth: { ownerId: EVM.accountId, family: 'evm' },
        method: 'GET',
        path: '/v0/account/balances',
        status: 401,
        cause: { reason: 'UNAUTHORIZED', status: 401 }
      })
      expect(postedBodies(fetchMock, '/v0/auth/refresh')).toEqual([{ refreshToken: DUMMY_REFRESH_TOKEN }])
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should have dropped the session after 1Click refused the renewed token too', async () => {
      routeFetch(fetchMock, { balances: () => jsonResponse({ message: 'Unauthorized' }, 401) })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      await protocol.getConfidentialBalances().catch(() => {})
      fetchMock.mockClear()
      signMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expectSessionRequired(promise)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should throw a OneClickApiError without the token if 1Click keeps failing', async () => {
      routeFetch(fetchMock, { balances: () => jsonResponse({ message: `upstream failed for ${DUMMY_ACCESS_TOKEN}` }, 500) })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTERNAL_SERVER_ERROR',
        message: '1Click API GET /v0/account/balances failed with HTTP 500: upstream failed for [redacted].',
        body: '{"message":"upstream failed for [redacted]"}'
      })
      expect(oneClickCalls()).toEqual([
        [AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } })],
        ...Array(3).fill([BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })])
      ])
    })

    test('should remove the token from a transport error', async () => {
      routeFetch(fetchMock, { balances: () => { throw new TypeError(`fetch failed: ${DUMMY_ACCESS_TOKEN}`) } })
      const protocol = createProtocol(evmAccount(), { retries: 0 })
      await protocol.authenticateConfidentialBalance()

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'NETWORK_ERROR',
        message: '1Click API GET /v0/account/balances could not be reached.',
        cause: { message: 'fetch failed: [redacted]' }
      })
    })

    test.each([
      ['no balance list', { balances: 'dummy-balances' }],
      ['an entry without an integer amount', { balances: [{ tokenId: 'nep141:wrap.near', available: '1.5', source: 'private' }] }],
      ['an entry without a token id', { balances: [{ tokenId: '', available: '1', source: 'private' }] }],
      ['an entry without a source', { balances: [{ tokenId: 'nep141:wrap.near', available: '1' }] }]
    ])('should throw a OneClickApiError INVALID_RESPONSE for %s, without the body', async (_, DUMMY_BODY) => {
      routeFetch(fetchMock, { balances: () => DUMMY_BODY })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API GET /v0/account/balances returned a malformed response: expected a list of balance entries.',
        body: undefined
      })
    })

    test('should throw a DisposalError once the account is disposed, and drop the session', async () => {
      const account = evmAccount()
      const protocol = createProtocol(account)
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()
      account.disposed = true

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({
        message: 'The account has been disposed; its NEAR Confidential Balance session was dropped. Nothing was sent.'
      })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should have dropped the session of an account read while it was disposed', async () => {
      const account = evmAccount()
      const protocol = createProtocol(account)
      await protocol.authenticateConfidentialBalance()
      account.disposed = true
      await protocol.getConfidentialBalances().catch(() => {})
      account.disposed = false
      fetchMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expectSessionRequired(promise)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_OWNER_UNSUPPORTED for a Bitcoin account, with zero requests', async () => {
      const protocol = createProtocol(new WalletAccountBtc())

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
        message: 'This account has no NEAR Confidential Balance: only EVM, Solana and Tron accounts can own one. Nothing was sent.'
      })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    describe("with 'cacheSession' false", () => {
      test('should sign a new session for every read and keep no token', async () => {
        const account = evmAccount()
        const protocol = createProtocol(account, { confidentialBalance: { cacheSession: false } })

        await protocol.getConfidentialBalances()
        const balances = await protocol.getConfidentialBalances()

        expect(balances).toEqual(BALANCES)
        expect(signMock).toHaveBeenCalledTimes(2)
        expect(signMock).toHaveBeenNthCalledWith(2, EVM.payload)
        // One salt read: the second sign-in reuses the cached salt.
        expect(fetchMock).toHaveBeenCalledTimes(5)
        expect(fetchMock).toHaveBeenNthCalledWith(1, NEAR_RPC_URL, saltRpcInit())
        expect(fetchMock).toHaveBeenNthCalledWith(4, AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } }))
        expect(fetchMock).toHaveBeenNthCalledWith(5, BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
      })

      test('should keep no session of its reads for the other protocol instances of the account', async () => {
        const account = evmAccount()
        await createProtocol(account, { confidentialBalance: { cacheSession: false } }).getConfidentialBalances()
        fetchMock.mockClear()
        signMock.mockClear()

        const promise = createProtocol(account).getConfidentialBalances()

        await expectSessionRequired(promise)
        expect(fetchMock).not.toHaveBeenCalled()
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_EXPIRED if 1Click refuses the session of the read, and renew nothing', async () => {
        routeFetch(fetchMock, { balances: () => jsonResponse({ message: 'Unauthorized' }, 401) })
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { cacheSession: false } })

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          message: "1Click no longer accepts the NEAR Confidential Balance session of this read ('cacheSession' false keeps no session to renew).",
          reauth: undefined,
          method: 'GET',
          path: '/v0/account/balances',
          status: 401,
          cause: { reason: 'UNAUTHORIZED', status: 401 }
        })
        expect(fetchMock.mock.calls).toEqual([
          [NEAR_RPC_URL, saltRpcInit()],
          [AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } })],
          [BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })]
        ])
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(EVM.payload)
      })

      test('should throw an AccountRequiredError for a read-only account', async () => {
        getAddressMock.mockResolvedValue(EVM.address)
        const protocol = createProtocol(new WalletAccountReadOnlyEvm(), { confidentialBalance: { cacheSession: false } })

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(AccountRequiredError)
        await expect(promise).rejects.toMatchObject({ message: 'getConfidentialBalances() requires a wallet account that can sign (not read-only).' })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should throw a SwidgeError POLICY_VIOLATION if a wallet policy denies the signature', async () => {
        const account = evmAccount()
        signMock.mockRejectedValue(new PolicyViolationError('Signing is not allowed.'))
        const protocol = createProtocol(account, { confidentialBalance: { cacheSession: false } })

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(SwidgeError)
        await expect(promise).rejects.toMatchObject({
          reason: 'POLICY_VIOLATION',
          message: 'A wallet policy denied the request to sign the NEAR Confidential Balance payload (Signing is not allowed.). Nothing was sent.'
        })
        expect(oneClickCalls()).toEqual([])
      })

      test('should throw a ProviderError INTENT_SIGN_FAILED if the wallet fails to sign', async () => {
        const account = evmAccount()
        signMock.mockRejectedValue(new Error('The device was unplugged.'))
        const protocol = createProtocol(account, { confidentialBalance: { cacheSession: false } })

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INTENT_SIGN_FAILED',
          message: 'The wallet failed to sign the NEAR Confidential Balance payload (The device was unplugged.). Nothing was sent.'
        })
        expect(oneClickCalls()).toEqual([])
      })

      test('should throw a ConfidentialSwapError CONFIDENTIAL_AUTH_REJECTED if 1Click refuses the payload', async () => {
        routeFetch(fetchMock, { auth: () => jsonResponse({ message: 'Signature verification failed' }, 401) })
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { cacheSession: false } })

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_AUTH_REJECTED',
          message: `1Click refused the signed NEAR Confidential Balance authentication (Signature verification failed). No session was opened.${SALT_HINT}`
        })
        expect(oneClickCalls()).toEqual([[AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } })]])
      })
    })
  })

  describe('clearConfidentialSession', () => {
    test('should drop the session for every protocol instance of the account', async () => {
      const account = evmAccount()
      await createProtocol(account).authenticateConfidentialBalance()
      fetchMock.mockClear()

      createProtocol(account).clearConfidentialSession()

      await expectSessionRequired(createProtocol(account).getConfidentialBalances())
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should drop the sessions of every base url and API key, from a protocol with yet another one', async () => {
      const OTHER = { baseUrl: OTHER_PROXY_URL }
      const account = evmAccount()
      await createProtocol(account).authenticateConfidentialBalance()
      await createProtocol(account, OTHER).authenticateConfidentialBalance()
      fetchMock.mockClear()

      createProtocol(account, { apiKey: DUMMY_API_KEY }).clearConfidentialSession()

      await expectSessionRequired(createProtocol(account).getConfidentialBalances())
      await expectSessionRequired(createProtocol(account, OTHER).getConfidentialBalances())
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should do nothing without a session or an account', () => {
      const account = evmAccount()

      createProtocol(account).clearConfidentialSession()
      createProtocol(account).clearConfidentialSession()
      createProtocol(undefined).clearConfidentialSession()

      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('constructor', () => {
    test.each([
      ['sessionDeadlineMs is zero', { sessionDeadlineMs: 0 }, "The 'confidentialBalance.sessionDeadlineMs' option must be an integer from 1 to 3600000 (ms)."],
      ['sessionDeadlineMs is above 1 hour', { sessionDeadlineMs: 3_600_001 }, "The 'confidentialBalance.sessionDeadlineMs' option must be an integer from 1 to 3600000 (ms)."],
      ['sessionDeadlineMs is not an integer', { sessionDeadlineMs: 1.5 }, "The 'confidentialBalance.sessionDeadlineMs' option must be an integer from 1 to 3600000 (ms)."],
      ['nonceSalt is not hex', { nonceSalt: '252812bz' }, "The 'confidentialBalance.nonceSalt' option must be 8 hex characters, e.g. '0a0b0c0d'."],
      ['nonceSalt is too short', { nonceSalt: '252812' }, "The 'confidentialBalance.nonceSalt' option must be 8 hex characters, e.g. '0a0b0c0d'."],
      ['maxIntentLifetimeMs is zero', { maxIntentLifetimeMs: 0 }, "The 'confidentialBalance.maxIntentLifetimeMs' option must be an integer from 1 to 345600000 (ms)."],
      ['maxIntentLifetimeMs is above 96 hours', { maxIntentLifetimeMs: 345_600_001 }, "The 'confidentialBalance.maxIntentLifetimeMs' option must be an integer from 1 to 345600000 (ms)."],
      ['maxIntentLifetimeMs is not an integer', { maxIntentLifetimeMs: 1.5 }, "The 'confidentialBalance.maxIntentLifetimeMs' option must be an integer from 1 to 345600000 (ms)."],
      ['verifyingContracts is empty', { verifyingContracts: [] }, "The 'confidentialBalance.verifyingContracts' option must list at least one of 'intents.near' and 'intents.far'."]
    ])('should throw a ValueError if %s', (_, CONFIDENTIAL_BALANCE, MESSAGE) => {
      let error
      try {
        createProtocol(new WalletAccountEvm(), { confidentialBalance: CONFIDENTIAL_BALANCE })
      } catch (caught) {
        error = caught
      }

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: MESSAGE })
    })

    test('should accept a session deadline of 1 hour and an uppercase salt', async () => {
      const PAYLOAD = '{"signer_id":"0x724ade1293e8d4ea213920c2983b59b78bab8fad","verifying_contract":"intents.near","deadline":"2026-12-16T13:00:00.000Z","nonce":"Vij2xgAKCwwNACANgGy98RgAgFRPJrrxGBESExQVFhc=","intents":[]}'
      routeFetch(fetchMock, {}, { currentSalt: '0a0b0c0d' })
      const protocol = createProtocol(signingEvmAccount(), { confidentialBalance: { sessionDeadlineMs: 3_600_000, nonceSalt: '0A0B0C0D' } })

      await protocol.authenticateConfidentialBalance()

      expect(signMock).toHaveBeenCalledWith(PAYLOAD)
    })

    test.each([
      ['nearRpcUrl is not a url', { nearRpcUrl: 'dummy-not-a-url' }, "The 'confidentialBalance.nearRpcUrl' option must be a valid https url."],
      ['nearRpcUrl is http', { nearRpcUrl: 'http://rpc.mainnet.near.org' }, "The 'confidentialBalance.nearRpcUrl' option must be a valid https url."],
      ['nearRpcUrl has credentials', { nearRpcUrl: 'https://dummy-user:dummy-password@dummy-near-rpc.example' }, "The 'confidentialBalance.nearRpcUrl' option must not contain credentials."],
      ['nearRpcUrl is an empty list', { nearRpcUrl: [] }, "The 'confidentialBalance.nearRpcUrl' option must be an https url or a list of 1 to 5 https urls."],
      ['nearRpcUrl lists 6 urls', { nearRpcUrl: Array.from({ length: 6 }, (_, i) => `https://dummy-near-rpc-${i}.example`) }, "The 'confidentialBalance.nearRpcUrl' option must be an https url or a list of 1 to 5 https urls."],
      ['nearRpcUrl lists an http url', { nearRpcUrl: ['https://rpc.fastnear.com', 'http://rpc.mainnet.near.org'] }, "The 'confidentialBalance.nearRpcUrl' option must be a valid https url."],
      ['nearRpcUrl lists a url with credentials', { nearRpcUrl: ['https://dummy-user:dummy-password@dummy-near-rpc.example'] }, "The 'confidentialBalance.nearRpcUrl' option must not contain credentials."]
    ])('should throw a ValueError if %s', (_, CONFIDENTIAL_BALANCE, MESSAGE) => {
      let error
      try {
        createProtocol(new WalletAccountEvm(), { confidentialBalance: CONFIDENTIAL_BALANCE })
      } catch (caught) {
        error = caught
      }

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: MESSAGE })
    })
  })
})
