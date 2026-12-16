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
// signature the module submits is checked here with @noble/curves, independently of src/. The
// random bytes of the nonce come from a mocked randomBytes; the clock is fixed. No network.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import * as nobleUtils from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { ed25519 } from '@noble/curves/ed25519.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import { base58, base64, hex } from '@scure/base'

import {
  DEFAULT_BASE_URL,
  NOW,
  PolicyViolationError,
  fetchInit,
  jsonResponse,
  loadFixture,
  postedBodies,
  routeFetch,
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

class WalletAccountReadOnlyEvm {
  getAddress () { return getAddressMock() }
}

/** The random bytes of every nonce. */
const DUMMY_RANDOM_BYTES = Uint8Array.of(0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17)

/** The nonce of every default payload: salt e110f317, deadline NOW + 5 min, start NOW, DUMMY_RANDOM_BYTES. */
const NONCE = 'Vij2xgDhEPMXADi5KGy68RgAgFRPJrrxGBESExQVFhc='

const AUTH_RESPONSE = loadFixture('confidential/auth-response.json')
const DUMMY_ACCESS_TOKEN = AUTH_RESPONSE.accessToken

/** NOW + 3600 s, the expiry of the fixture's access token, in unix seconds. */
const EXPIRES_AT = 1_797_426_000

const AUTH_URL = `${DEFAULT_BASE_URL}/v0/auth/authenticate`
const BALANCES_URL = `${DEFAULT_BASE_URL}/v0/account/balances`

/** The owners of the throwaway keys, with the payload each signs and the wallet's signature of it. */
const EVM = {
  address: '0x724ADE1293E8D4EA213920C2983B59B78BAB8FAD',
  accountId: '0x724ade1293e8d4ea213920c2983b59b78bab8fad',
  payload: '{"signer_id":"0x724ade1293e8d4ea213920c2983b59b78bab8fad","verifying_contract":"intents.near","deadline":"2026-12-16T12:05:00.000Z","nonce":"' + NONCE + '","intents":[]}',
  walletSignature: '0xeb5f90960f8eaeff79a3245fdedf6802d4d4c5164e88321856656bc6a43d30657824f86eb245f77f0de7b23563c8fe852fc3dd0ac023a76f2db4dad10fdfa69c1b',
  signature: 'secp256k1:Mmhhe9K7UzfD8vcQ96RXZQPK5uGLfgvHtPr9HLwkYB81cde1wQJykzrs8tVmFPyryKEY8AxVmLtG4U8ky8bzVarCP'
}

const TRON = {
  address: 'TYMwLWunNTpkJVrqmezAqo8y532H1ntbtT',
  accountId: '0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326',
  payload: '{"signer_id":"0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326","verifying_contract":"intents.near","deadline":"2026-12-16T12:05:00.000Z","nonce":"' + NONCE + '","intents":[]}',
  walletSignature: '0x0486d3169ea8649e428435c470bea06d702900362b4f9d2fa23f9e87fb4173a7572c4f4acbc507f6ddb15c84abbb14b2748a9624d08b2f7ffe074de56cb94c801c',
  signature: 'secp256k1:QAnDkZBwy5fnNhDyM952cmH4HGe4EUWyh7QtSYZJ9SPHCSusJSYVR2abcCMzThf9vvCeSCaoEkg6djDMtsgHsVJ8'
}

const SOLANA = {
  address: 'DRbjaXa5TakWeswRReorQsYRGqVCqYY4bdsG3jvwarnm',
  accountId: 'b89974dde84f7be5b7866e9194918464fea5465ed0cb47f76bf4d9dc5c58f76a',
  payload: '{"signer_id":"b89974dde84f7be5b7866e9194918464fea5465ed0cb47f76bf4d9dc5c58f76a","verifying_contract":"intents.near","deadline":"2026-12-16T12:05:00.000Z","nonce":"' + NONCE + '","intents":[]}',
  walletSignature: '9c79b3ec804d7b262451bffc2969226ec6f1bae8073a4d102d2433a8f1526f76081710dbfde78b3e0a6d9cbd116eaed10ea63ff0cdc1c82b5eefcdf11ff2860f',
  signature: 'ed25519:48T64FsWXYK8LaVUjAe9btt2CdF828thsePYtaMWvtt3G93ZJTLYwCXVaj5biABhrSQy6DXJ6tdSLertW8ci1Ej8'
}

const EVM_SIGNED_DATA = { standard: 'erc191', payload: EVM.payload, signature: EVM.signature }

const utf8 = (text) => new TextEncoder().encode(text)

/**
 * Recovers the 0x address that made a 'secp256k1:' MultiPayload signature over an EIP-191 style
 * message ('Ethereum' or 'TRON' prefix), with @noble/curves.
 */
function recoverSigner (prefix, payload, signature) {
  const bytes = base58.decode(signature.slice('secp256k1:'.length))
  const message = utf8(payload)
  const hash = keccak256(new Uint8Array([...utf8(`\x19${prefix} Signed Message:\n${message.length}`), ...message]))
  const recovered = new Uint8Array([bytes[64], ...bytes.subarray(0, 64)])
  const publicKey = secp256k1.Point.fromBytes(secp256k1.recoverPublicKey(recovered, hash, { prehash: false })).toBytes(false)
  return `0x${hex.encode(keccak256(publicKey.subarray(1)).subarray(12))}`
}

const SESSION_REQUIRED_MESSAGE = 'This account has no NEAR Confidential Balance session: call authenticateConfidentialBalance() first. Nothing was sent.'

/** Asserts that a balance read rejects for lack of a session: the account has none (any more). */
async function expectSessionRequired (promise) {
  await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
  await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED', message: SESSION_REQUIRED_MESSAGE })
}

function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, { fetch: fetchMock, retryDelayMs: 0, ...config })
}

function evmAccount () {
  getAddressMock.mockResolvedValue(EVM.address)
  signMock.mockResolvedValue(EVM.walletSignature)
  return new WalletAccountEvm()
}

beforeEach(() => {
  fetchMock.mockReset()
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
      ['an ERC-4337 account', WalletAccountEvmErc4337],
      ['an unknown account', DummyWalletAccount]
    ])('should throw an UnsupportedOperationError for %s, with zero requests', async (_, Account) => {
      const protocol = createProtocol(new Account())

      const promise = protocol.getConfidentialAccountId()

      await expect(promise).rejects.toBeInstanceOf(UnsupportedOperationError)
      await expect(promise).rejects.toMatchObject({
        message: "Method 'getConfidentialAccountId (only EVM, Solana and Tron accounts own a NEAR Confidential Balance)' is not supported."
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
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } }))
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
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(AUTH_URL, fetchInit('POST', {
        body: { signedData: { standard: 'tip191', payload: TRON.payload, signature: TRON.signature } }
      }))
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
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(AUTH_URL, fetchInit('POST', {
        body: { signedData: { standard: 'raw_ed25519', payload: SOLANA.payload, public_key: `ed25519:${SOLANA.address}`, signature: SOLANA.signature } }
      }))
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
        0xe1, 0x10, 0xf3, 0x17, // salt e110f317
        0x00, 0x38, 0xb9, 0x28, 0x6c, 0xba, 0xf1, 0x18, // deadline: NOW + 5 min, ns, u64 LE
        0x00, 0x80, 0x54, 0x4f, 0x26, 0xba, 0xf1, 0x18, // start: NOW, ns, u64 LE
        0x11, 0x12, 0x13, 0x14, 0x15, 0x16, 0x17 // random
      ])
    })

    test("should use the 'nonceSalt' and 'sessionDeadlineMs' configuration", async () => {
      const PAYLOAD = '{"signer_id":"0x724ade1293e8d4ea213920c2983b59b78bab8fad","verifying_contract":"intents.near","deadline":"2026-12-16T12:01:00.000Z","nonce":"Vij2xgAKCwwNANibRzS68RgAgFRPJrrxGBESExQVFhc=","intents":[]}'
      const DUMMY_SIGNATURE = '0x285c575468954d08296f5eae51cf1a4f2f2bd77a92223d9d8dfed97646a278335a6d780124b92776e6f24bb00ddf0fab70338866cec7d8539594b3621066de901b'
      const SIGNATURE = 'secp256k1:4ZaSfGSWsZQxRrqmJuhT74H4WjNzjgKsZsFLMJwLofGJ8oATEHDZFEBSyLPHXngTGsEdms9REf19y69rHS3FTXzqD'
      const account = evmAccount()
      signMock.mockResolvedValue(DUMMY_SIGNATURE)
      const protocol = createProtocol(account, { confidentialBalance: { nonceSalt: '0A0B0C0D', sessionDeadlineMs: 60_000 } })

      await protocol.authenticateConfidentialBalance()

      expect(signMock).toHaveBeenCalledWith(PAYLOAD)
      expect(fetchMock).toHaveBeenCalledWith(AUTH_URL, fetchInit('POST', { body: { signedData: { standard: 'erc191', payload: PAYLOAD, signature: SIGNATURE } } }))
      expect(recoverSigner('Ethereum', PAYLOAD, SIGNATURE)).toBe(EVM.accountId)
    })

    test('should keep the access token out of the result and the serialised protocol', async () => {
      const protocol = createProtocol(evmAccount())

      const session = await protocol.authenticateConfidentialBalance()

      expect(JSON.stringify(session)).toBe(`{"accountId":"${EVM.accountId}","standard":"erc191","expiresAt":${EXPIRES_AT}}`)
      expect(JSON.stringify(protocol)).toBe('{"_account":{"disposed":false},"_config":{"retryDelayMs":0},' +
        `"_client":{"baseUrl":"${DEFAULT_BASE_URL}","timeoutMs":15000,"retries":2,"retryDelayMs":0},` +
        '"_referral":"tether-wdk","_authenticated":false,"_feeCaps":{},' +
        `"_quoteSigningPublicKey":"${DEFAULT_QUOTE_SIGNING_PUBLIC_KEY}","_sourceChainCache":{}}`)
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
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test.each([
      ['a Bitcoin account', WalletAccountBtc],
      ['an ERC-4337 account', WalletAccountEvmErc4337]
    ])('should throw an UnsupportedOperationError for %s before signing', async (_, Account) => {
      const protocol = createProtocol(new Account())

      const promise = protocol.authenticateConfidentialBalance()

      await expect(promise).rejects.toBeInstanceOf(UnsupportedOperationError)
      await expect(promise).rejects.toMatchObject({
        message: "Method 'authenticateConfidentialBalance (only EVM, Solana and Tron accounts own a NEAR Confidential Balance)' is not supported."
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
      expect(fetchMock).not.toHaveBeenCalled()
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
      expect(fetchMock).not.toHaveBeenCalled()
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
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test.each([
      [
        'HTTP 401 signature verification failed',
        401, 'Signature verification failed', ''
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
      expect(fetchMock).toHaveBeenCalledTimes(1)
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
      expect(fetchMock).toHaveBeenCalledTimes(1)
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
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } }))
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
      await expectSessionRequired(createProtocol(account).getConfidentialBalances())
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
      const DUMMY_API_KEY = 'dummy-api-key-0123456789'
      const account = evmAccount()
      const protocol = createProtocol(account, { apiKey: DUMMY_API_KEY })
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenCalledWith(BALANCES_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
    })

    test.each([
      ['another base url', {}, { baseUrl: 'https://dummy-other-proxy.example.com' }],
      ['another base url and the same API key', { apiKey: 'dummy-api-key-0123456789' }, { apiKey: 'dummy-api-key-0123456789', baseUrl: 'https://dummy-other-proxy.example.com' }],
      ['an API key, where the sign-in had none', {}, { apiKey: 'dummy-api-key-0123456789' }],
      ['no API key, where the sign-in had one', { apiKey: 'dummy-api-key-0123456789' }, {}],
      ['another API key', { apiKey: 'dummy-api-key-0123456789' }, { apiKey: 'dummy-api-key-9876543210' }]
    ])('should not give the session to a protocol of the same account with %s, with zero requests (red-team F3)', async (_, signInConfig, readConfig) => {
      const account = evmAccount()
      await createProtocol(account, signInConfig).authenticateConfidentialBalance()
      fetchMock.mockClear()

      await expectSessionRequired(createProtocol(account, readConfig).getConfidentialBalances())
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should share the session between protocols of the same account, base url and API key', async () => {
      const CONFIG = { baseUrl: 'https://dummy-proxy.example.com/', apiKey: 'dummy-api-key-0123456789' }
      const account = evmAccount()
      await createProtocol(account, CONFIG).authenticateConfidentialBalance()
      fetchMock.mockClear()

      const balances = await createProtocol(account, { ...CONFIG, baseUrl: 'https://dummy-proxy.example.com' }).getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith('https://dummy-proxy.example.com/v0/account/balances', fetchInit('GET', { apiKey: CONFIG.apiKey, bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should keep the API key and any fingerprint of it out of the serialised protocol and of errors', async () => {
      const API_KEY = 'dummy-api-key-0123456789'
      const OTHER_PROXY_URL = 'https://dummy-other-proxy.example.com'
      const account = evmAccount()
      await createProtocol(account, { apiKey: API_KEY }).authenticateConfidentialBalance()
      const protocol = createProtocol(account, { baseUrl: OTHER_PROXY_URL, apiKey: API_KEY })

      const error = await protocol.getConfidentialBalances().catch(caught => caught)

      // The refusal itself is tested above ('another base url and the same API key').
      expect(JSON.stringify(error)).toBe('{"name":"ConfidentialSwapError","reason":"CONFIDENTIAL_SESSION_REQUIRED"}')
      expect(JSON.stringify(protocol)).toBe('{"_account":{"disposed":false},' +
        `"_config":{"retryDelayMs":0,"baseUrl":"${OTHER_PROXY_URL}"},` +
        `"_client":{"baseUrl":"${OTHER_PROXY_URL}","timeoutMs":15000,"retries":2,"retryDelayMs":0},` +
        '"_referral":"tether-wdk","_authenticated":true,"_feeCaps":{},' +
        `"_quoteSigningPublicKey":"${DEFAULT_QUOTE_SIGNING_PUBLIC_KEY}","_sourceChainCache":{}}`)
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
      expect(fetchMock).toHaveBeenCalledTimes(3)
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
      expect(fetchMock).toHaveBeenCalledTimes(3)
      expect(fetchMock).toHaveBeenNthCalledWith(2, BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
      expect(fetchMock).toHaveBeenNthCalledWith(3, BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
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

      await expectSessionRequired(promise)
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should use the session until 30 seconds before it expires', async () => {
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      jest.setSystemTime(NOW + 3_569_999)

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_EXPIRED once the session expires, and drop it', async () => {
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()
      jest.setSystemTime(NOW + 3_570_000)

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: 'The NEAR Confidential Balance session of this account has expired: call authenticateConfidentialBalance() again. Nothing was sent.'
      })
      await expectSessionRequired(protocol.getConfidentialBalances())
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_EXPIRED if 1Click refuses the token, and drop the session', async () => {
      routeFetch(fetchMock, { balances: () => jsonResponse({ message: `Unauthorized ${DUMMY_ACCESS_TOKEN}` }, 401) })
      const protocol = createProtocol(evmAccount())
      await protocol.authenticateConfidentialBalance()

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: '1Click no longer accepts the NEAR Confidential Balance session of this account: call authenticateConfidentialBalance() again.',
        method: 'GET',
        path: '/v0/account/balances',
        status: 401,
        body: '{"message":"Unauthorized [redacted]"}',
        apiMessage: 'Unauthorized [redacted]',
        cause: { reason: 'UNAUTHORIZED', status: 401 }
      })
      await expectSessionRequired(protocol.getConfidentialBalances())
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
      expect(fetchMock).toHaveBeenCalledTimes(4)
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
      account.disposed = false
      await expectSessionRequired(protocol.getConfidentialBalances())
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
        expect(fetchMock).toHaveBeenCalledTimes(4)
        expect(fetchMock).toHaveBeenNthCalledWith(3, AUTH_URL, fetchInit('POST', { body: { signedData: EVM_SIGNED_DATA } }))
        expect(fetchMock).toHaveBeenNthCalledWith(4, BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
        await expectSessionRequired(createProtocol(account).getConfidentialBalances())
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
        expect(fetchMock).not.toHaveBeenCalled()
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
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should throw a ConfidentialSwapError CONFIDENTIAL_AUTH_REJECTED if 1Click refuses the payload', async () => {
        routeFetch(fetchMock, { auth: () => jsonResponse({ message: 'Signature verification failed' }, 401) })
        const protocol = createProtocol(evmAccount(), { confidentialBalance: { cacheSession: false } })

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_AUTH_REJECTED',
          message: '1Click refused the signed NEAR Confidential Balance authentication (Signature verification failed). No session was opened.'
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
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
      const OTHER = { baseUrl: 'https://dummy-other-proxy.example.com' }
      const account = evmAccount()
      await createProtocol(account).authenticateConfidentialBalance()
      await createProtocol(account, OTHER).authenticateConfidentialBalance()
      fetchMock.mockClear()

      createProtocol(account, { apiKey: 'dummy-api-key-0123456789' }).clearConfidentialSession()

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
      ['nonceSalt is not hex', { nonceSalt: 'e110f31z' }, "The 'confidentialBalance.nonceSalt' option must be 8 hex characters, e.g. 'e110f317'."],
      ['nonceSalt is too short', { nonceSalt: 'e110f3' }, "The 'confidentialBalance.nonceSalt' option must be 8 hex characters, e.g. 'e110f317'."],
      ['maxIntentLifetimeMs is zero', { maxIntentLifetimeMs: 0 }, "The 'confidentialBalance.maxIntentLifetimeMs' option must be an integer from 1 to 3600000 (ms)."],
      ['maxIntentLifetimeMs is above 1 hour', { maxIntentLifetimeMs: 3_600_001 }, "The 'confidentialBalance.maxIntentLifetimeMs' option must be an integer from 1 to 3600000 (ms)."],
      ['maxIntentLifetimeMs is not an integer', { maxIntentLifetimeMs: 1.5 }, "The 'confidentialBalance.maxIntentLifetimeMs' option must be an integer from 1 to 3600000 (ms)."],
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
      const PAYLOAD = '{"signer_id":"0x724ade1293e8d4ea213920c2983b59b78bab8fad","verifying_contract":"intents.near","deadline":"2026-12-16T13:00:00.000Z","nonce":"Vij2xgDhEPMXACANgGy98RgAgFRPJrrxGBESExQVFhc=","intents":[]}'
      const protocol = createProtocol(evmAccount(), { confidentialBalance: { sessionDeadlineMs: 3_600_000, nonceSalt: 'E110F317' } })

      await protocol.authenticateConfidentialBalance()

      expect(signMock).toHaveBeenCalledWith(PAYLOAD)
    })
  })
})
