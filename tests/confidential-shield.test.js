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

// NEAR Confidential Balance, slice 2: shield. 1Click is the fetch router of support.js and
// answers quotes with synthetic responses that echo the request, signed with the test key (no
// live shield quote was recorded). The owners are dummy accounts with the throwaway keys of
// confidential-balance.test.js. No network, nothing is signed for a shield.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { sha256 } from '@noble/hashes/sha2.js'
import * as nobleUtils from '@noble/hashes/utils.js'
import { base58check } from '@scure/base'

import {
  ARB_USDC,
  ARB_USDC_ASSET,
  BASE_ETH_ASSET,
  BASE_USDC,
  BASE_USDC_ASSET,
  BTC_ADDRESS,
  DUMMY_API_KEY,
  OTHER_API_KEY,
  OTHER_PROXY_URL,
  DUMMY_PROXY_URL,
  DUMMY_QUOTE_DEADLINE,
  DUMMY_RANDOM_BYTES,
  NONCE_RANDOM_LENGTH,
  ENSURE_HINT,
  EVM_ADDRESS,
  NEAR_RPC_FALLBACK_URL,
  NEAR_RPC_URL,
  NOW,
  REFRESHED_ACCESS_TOKEN,
  REQUEST_DEADLINE,
  TEST_SIGNING_PUBLIC_KEY,
  TON_ADDRESS,
  TON_NATIVE_ASSET,
  balanceReads,
  evmSignedData,
  fetchInit,
  jsonResponse,
  loadFixture,
  nextDepositAddress,
  postedBodies,
  quoteRequestBody,
  quoteResponse,
  routeFetch,
  saltRpcInit,
  signAsEvmWallet,
  signInPayload,
  statusResponse,
  useFixedClock
} from './support.js'

// The entropy of the sign-in nonce, like the clock: fixed (in beforeEach), so the signed payloads are exact.
const randomBytesMock = jest.fn()

jest.unstable_mockModule('@noble/hashes/utils.js', () => ({
  ...nobleUtils,
  randomBytes: randomBytesMock
}))

const {
  default: NearIntentsSwidgeProtocol,
  ConfidentialStatusUnavailableError,
  ConfidentialSwapError,
  DisposalError,
  InvalidTokenError,
  NoSuchElementError,
  OneClickApiError,
  OneClickRequestError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationError,
  ReadOnlyAccountRequiredError,
  SwidgeError,
  ValueError,
  WaitAbortedError,
  ProviderError
} = await import('../index.js')

const fetchMock = jest.fn()

const getNetworkMock = jest.fn()
const getAddressMock = jest.fn()
const getBalanceMock = jest.fn()
const getTokenBalanceMock = jest.fn()
const quoteTransferMock = jest.fn()
const sendTransactionMock = jest.fn()
const transferMock = jest.fn()
const signMock = jest.fn()
const quoteProviderMock = jest.fn()

const WALLET_MOCKS = [getNetworkMock, getAddressMock, getBalanceMock, getTokenBalanceMock, quoteTransferMock, sendTransactionMock, transferMock, signMock, quoteProviderMock]

// Dummy wallet accounts: the module detects the family from the class name.

class DummyWalletAccountReadOnly {
  constructor () {
    this.disposed = false
    this._provider = { getNetwork: getNetworkMock }
  }

  getAddress () { return getAddressMock() }
  getBalance () { return getBalanceMock() }
  getTokenBalance (token) { return getTokenBalanceMock(token) }
  quoteTransfer (options) { return quoteTransferMock(options) }
}

class DummyWalletAccount extends DummyWalletAccountReadOnly {
  sendTransaction (tx) { return sendTransactionMock(tx) }
  transfer (options) { return transferMock(options) }
  sign (message) { return signMock(message) }
}

class WalletAccountEvm extends DummyWalletAccount {}
class WalletAccountSolana extends DummyWalletAccount {}
class WalletAccountTron extends DummyWalletAccount {}
class WalletAccountBtc extends DummyWalletAccount {}
class WalletAccountReadOnlyEvm extends DummyWalletAccountReadOnly {}

/** An ERC-4337 account (`@tetherto/wdk-wallet-evm-erc-4337`). */
class WalletAccountEvmErc4337 extends DummyWalletAccount {
  getUserOperationReceipt () {}
}

/** The refusal of an ERC-4337 account as owner: its address is a Safe, not its signing key. */
const SMART_ACCOUNT_MESSAGE = 'This account is an ERC-4337 smart account: its address is a smart contract (a Safe), not the key it signs with, so it cannot own a NEAR Confidential Balance. Register the plain EVM wallet (@tetherto/wdk-wallet-evm) of the same seed for the owner, and keep this account for funding: a shield from it is a normal send. Nothing was sent.'

/** The owners of the throwaway keys of confidential-balance.test.js. */
const EVM = { address: '0x724ADE1293E8D4EA213920C2983B59B78BAB8FAD', accountId: '0x724ade1293e8d4ea213920c2983b59b78bab8fad' }
const TRON = { address: 'TYMwLWunNTpkJVrqmezAqo8y532H1ntbtT', accountId: '0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326' }
const SOLANA = { address: 'DRbjaXa5TakWeswRReorQsYRGqVCqYY4bdsG3jvwarnm', accountId: 'b89974dde84f7be5b7866e9194918464fea5465ed0cb47f76bf4d9dc5c58f76a' }

const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken
const DUMMY_REFRESH_TOKEN = loadFixture('confidential/auth-response.json').refreshToken

/** What a live quote refused for its session did not do. */
const LIVE_OUTCOME = 'Nothing was signed or sent, and the live quote was not asked again (each one opens a deposit address).'

const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
const TRON_USDT_ASSET = 'nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near'

const DUMMY_FEE = 2_000_000_000_000n

/** The recorded Base USDC to Arbitrum USDC live quote the router answers from. */
const LIVE_QUOTE = loadFixture('quote-live-base-usdc-arb-usdc.json')

/** The shield of 5 USDC on Base into the EVM owner's balance, as the module requests it. */
const SHIELD_REQUEST = quoteRequestBody({
  destinationAsset: BASE_USDC_ASSET,
  refundTo: EVM.address,
  recipient: EVM.accountId,
  recipientType: 'CONFIDENTIAL_INTENTS'
})

const SHIELD = { fromToken: BASE_USDC, toToken: BASE_USDC, fromTokenAmount: 5_000_000n, toConfidentialBalance: true }

const PROTOCOL_FEE = { type: 'protocol', amount: 5_300n, token: BASE_USDC_ASSET, chain: 'base', included: true, description: '1Click withdrawal fee.' }

const QUOTE_URL = `${DUMMY_PROXY_URL}/v0/quote`
const TOKENS_URL = `${DUMMY_PROXY_URL}/v0/tokens`
const REFRESH_URL = `${DUMMY_PROXY_URL}/v0/auth/refresh`
const AUTH_URL = `${DUMMY_PROXY_URL}/v0/auth/authenticate`
const STATUS_URL = (id) => `${DUMMY_PROXY_URL}/v0/status?depositAddress=${id}`

/** The sign-in payload the EVM owner signs at NOW (current salt, randomBytes mocked). */
const SIGN_IN_PAYLOAD = signInPayload(EVM.accountId)

/**
 * The token list cache is keyed by the fetch function, which every test shares: a zero ttl
 * makes each protocol fetch the token list, so that every test sees the same requests.
 */
function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, {
    fetch: fetchMock,
    baseUrl: DUMMY_PROXY_URL,
    quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY,
    retryDelayMs: 0,
    tokenCacheTtlMs: 0,
    ...config
  })
}

/** Stubs the EVM owner on Base (chain id 8453), whose wallet signs with the throwaway key (the fake 1Click verifies the sign-in). */
function evmOwner (Account = WalletAccountEvm) {
  getNetworkMock.mockResolvedValue({ chainId: 8453n })
  getAddressMock.mockResolvedValue(EVM.address)
  signMock.mockImplementation(async (text) => signAsEvmWallet(text))
  return new Account()
}

/** Opens a session for the account through a protocol of its own. */
async function signIn (account, config = {}) {
  await createProtocol(account, config).authenticateConfidentialBalance()
  fetchMock.mockClear()
}

function expectFetchCalls (...calls) {
  expect(fetchMock).toHaveBeenCalledTimes(calls.length)
  calls.forEach((call, index) => expect(fetchMock).toHaveBeenNthCalledWith(index + 1, ...call))
}

function expectNothingSent () {
  expect(sendTransactionMock).not.toHaveBeenCalled()
  expect(transferMock).not.toHaveBeenCalled()
}

/** Asserts that a balance read (the promise of getConfidentialBalances) rejects for lack of a session: the account has none (any more). */
async function expectNoSession (promise) {
  await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
  await expect(promise).rejects.toMatchObject({
    reason: 'CONFIDENTIAL_SESSION_REQUIRED',
    message: `There is no NEAR Confidential Balance session for this base url and API key.${ENSURE_HINT} Nothing was sent.`,
    reauth: { ownerId: EVM.accountId, family: 'evm' }
  })
}

/** Asserts a rejection made before any request: the error class, reason and message, zero requests, nothing sent. */
async function expectRefused (promise, ErrorClass, fields) {
  await expect(promise).rejects.toBeInstanceOf(ErrorClass)
  await expect(promise).rejects.toMatchObject(fields)
  expect(fetchMock).not.toHaveBeenCalled()
  expectNothingSent()
}

beforeEach(() => {
  useFixedClock()
  fetchMock.mockReset()
  for (const mock of WALLET_MOCKS) mock.mockReset()
  randomBytesMock.mockReset()
  randomBytesMock.mockImplementation((length) => DUMMY_RANDOM_BYTES.slice(0, length))
  routeFetch(fetchMock)
})

afterEach(() => {
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  describe('quoteSwidge with toConfidentialBalance', () => {
    /** The recorded Base USDC to Arbitrum USDC dry quote the router answers from. */
    const DRY_QUOTE = loadFixture('quote-dry-base-usdc-arb-usdc.json')

    const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    const SOL_USDC_ASSET = 'nep141:sol-5ce3bf3a31af18be40ba30f721101b4341690186.omft.near'
    test("should quote a shield into the account's NEAR Confidential Balance", async () => {
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(evmOwner())

      const quote = await protocol.quoteSwidge(SHIELD)

      expectFetchCalls([TOKENS_URL, fetchInit('GET')], [QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST })])
      expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: EVM.address, amount: 5_000_000n })
      expect(signMock).not.toHaveBeenCalled()
      expectNothingSent()
      expect(quote).toEqual({
        fromTokenAmount: 5_000_000n,
        toTokenAmount: BigInt(DRY_QUOTE.quote.amountOut),
        toTokenAmountMin: BigInt(DRY_QUOTE.quote.minAmountOut),
        fees: [
          { type: 'network', amount: DUMMY_FEE, token: BASE_ETH_ASSET, chain: 'base', included: false, description: 'Estimated network fee of the deposit.' },
          PROTOCOL_FEE
        ],
        estimatedDuration: 34,
        expiry: 1_797_424_200, // REQUEST_DEADLINE in unix seconds
        minAmountIn: 5_000_000n,
        swapType: 'EXACT_INPUT',
        confidential: true,
        confidentiality: 'basic',
        networkFeeMode: 'native',
        appFeesEchoed: [],
        networkFeeEstimate: { available: true },
        correlationId: DRY_QUOTE.correlationId
      })
    })

    test.each([
      ['an EVM owner (lowercase address)', WalletAccountEvm, EVM, BASE_USDC, BASE_USDC_ASSET],
      ['a Solana owner (hex of the public key)', WalletAccountSolana, SOLANA, SOL_USDC, SOL_USDC_ASSET],
      ['a Tron owner (0x and the 20 address bytes)', WalletAccountTron, TRON, TRON_USDT, TRON_USDT_ASSET]
    ])('should send the owner id of %s as the recipient', async (_, Account, owner, token, asset) => {
      getNetworkMock.mockResolvedValue({ chainId: 8453n })
      getAddressMock.mockResolvedValue(owner.address)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(new Account())

      await protocol.quoteSwidge({ fromToken: token, toToken: token, fromTokenAmount: 5_000_000n, toConfidentialBalance: true })

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', {
        body: quoteRequestBody({
          originAsset: asset,
          destinationAsset: asset,
          refundTo: owner.address,
          recipient: owner.accountId,
          recipientType: 'CONFIDENTIAL_INTENTS'
        })
      }))
    })

    test('should quote a shield into another asset on another chain', async () => {
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(evmOwner())

      await protocol.quoteSwidge({ ...SHIELD, toToken: ARB_USDC, toChain: 'arbitrum' })

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', { body: { ...SHIELD_REQUEST, destinationAsset: ARB_USDC_ASSET } }))
    })

    test('should accept the owner id as the recipient, in any letter case', async () => {
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(evmOwner())

      await protocol.quoteSwidge({ ...SHIELD, recipient: EVM.address })

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST }))
    })

    test("should use EXACT_INPUT even with the 'FLEX_INPUT' swap type configuration", async () => {
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(evmOwner(), { swapType: 'FLEX_INPUT' })

      await protocol.quoteSwidge(SHIELD)

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST }))
    })

    test('should quote a shield with a read-only account', async () => {
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(evmOwner(WalletAccountReadOnlyEvm))

      await protocol.quoteSwidge(SHIELD)

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST }))
    })

    test('should send the session token as Bearer when the account has a session', async () => {
      const account = evmOwner()
      await signIn(account)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(account)

      await protocol.quoteSwidge(SHIELD)

      expectFetchCalls([TOKENS_URL, fetchInit('GET')], [QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST, bearer: DUMMY_ACCESS_TOKEN })])
    })

    // Red-team F3: the session is opened with the same base url and API key (before s5 it was
    // opened through the proxy and then sent to the default base url).
    test('should send the API key along with the Bearer token when one is configured', async () => {
      const account = evmOwner()
      const CONFIG = { baseUrl: undefined, apiKey: DUMMY_API_KEY }
      await signIn(account, CONFIG)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(account, CONFIG)

      await protocol.quoteSwidge(SHIELD)

      expect(fetchMock).toHaveBeenNthCalledWith(2, 'https://1click.chaindefuser.com/v0/quote',
        fetchInit('POST', { body: SHIELD_REQUEST, apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
    })

    test.each([
      ['another base url', { baseUrl: OTHER_PROXY_URL }, OTHER_PROXY_URL, {}],
      ['the default base url with an API key', { baseUrl: undefined, apiKey: DUMMY_API_KEY }, 'https://1click.chaindefuser.com', { apiKey: DUMMY_API_KEY }],
      ['the same base url with an API key', { apiKey: DUMMY_API_KEY }, DUMMY_PROXY_URL, { apiKey: DUMMY_API_KEY }],
      ['the same base url with another API key', { apiKey: OTHER_API_KEY }, DUMMY_PROXY_URL, { apiKey: OTHER_API_KEY }]
    ])('should never send the session opened through the proxy to a protocol with %s', async (_, config, baseUrl, headers) => {
      const account = evmOwner()
      await signIn(account)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(account, config)

      await protocol.quoteSwidge(SHIELD)

      // No Authorization header on either request.
      expectFetchCalls(
        [`${baseUrl}/v0/tokens`, fetchInit('GET', headers)],
        [`${baseUrl}/v0/quote`, fetchInit('POST', { body: SHIELD_REQUEST, ...headers })]
      )
      expect(quoteTransferMock).toHaveBeenCalledTimes(1)
      expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: EVM.address, amount: 5_000_000n })
    })

    test('should keep the session of each base url apart, and use each with its own instances', async () => {
      const OTHER = { baseUrl: OTHER_PROXY_URL }
      const account = evmOwner()
      await signIn(account)
      routeFetch(fetchMock, { auth: () => ({ ...loadFixture('confidential/auth-response.json'), accessToken: 'dummy-other-access-token' }) })
      await signIn(account, OTHER)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })

      await createProtocol(account).quoteSwidge(SHIELD)
      await createProtocol(account, OTHER).quoteSwidge(SHIELD)

      expectFetchCalls(
        [`${DUMMY_PROXY_URL}/v0/tokens`, fetchInit('GET')],
        [`${DUMMY_PROXY_URL}/v0/quote`, fetchInit('POST', { body: SHIELD_REQUEST, bearer: DUMMY_ACCESS_TOKEN })],
        [`${OTHER.baseUrl}/v0/tokens`, fetchInit('GET')],
        [`${OTHER.baseUrl}/v0/quote`, fetchInit('POST', { body: SHIELD_REQUEST, bearer: 'dummy-other-access-token' })]
      )
      expect(quoteTransferMock).toHaveBeenCalledTimes(2)
      expect(quoteTransferMock).toHaveBeenNthCalledWith(1, { token: BASE_USDC, recipient: EVM.address, amount: 5_000_000n })
      expect(quoteTransferMock).toHaveBeenNthCalledWith(2, { token: BASE_USDC, recipient: EVM.address, amount: 5_000_000n })
    })

    test('should renew a session that expires within 5 minutes with its refresh token, without a signature, and send the new token', async () => {
      const account = evmOwner()
      await signIn(account)
      signMock.mockClear()
      jest.setSystemTime(NOW + 3_570_000)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      // Its own fetch function, so the token list cached at this later time stays out of the other tests.
      const protocol = createProtocol(account, { fetch: (url, init) => fetchMock(url, init) })

      await protocol.quoteSwidge(SHIELD)

      const request = { ...SHIELD_REQUEST, deadline: '2026-12-16T13:29:30.000Z' }
      expect(fetchMock).toHaveBeenNthCalledWith(2, REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
      expect(fetchMock).toHaveBeenNthCalledWith(3, QUOTE_URL, fetchInit('POST', { body: request, bearer: REFRESHED_ACCESS_TOKEN }))
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should send no session, and drop it, if 1Click refuses to renew it (HTTP 401): the session is optional for a shield quote', async () => {
      const account = evmOwner()
      await signIn(account)
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401) })
      jest.setSystemTime(NOW + 3_570_000)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(account, { fetch: (url, init) => fetchMock(url, init) })

      await protocol.quoteSwidge(SHIELD)

      const request = { ...SHIELD_REQUEST, deadline: '2026-12-16T13:29:30.000Z' }
      expect(fetchMock).toHaveBeenNthCalledWith(3, QUOTE_URL, fetchInit('POST', { body: request }))
    })

    test('should have dropped the session after 1Click refused to renew it for a shield quote', async () => {
      const account = evmOwner()
      await signIn(account)
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401) })
      jest.setSystemTime(NOW + 3_570_000)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(account, { fetch: (url, init) => fetchMock(url, init) })
      await protocol.quoteSwidge(SHIELD)
      fetchMock.mockClear()
      signMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expectNoSession(promise)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should not send the session of a disposed account', async () => {
      const account = evmOwner()
      await signIn(account)
      account.disposed = true
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(account)

      await protocol.quoteSwidge(SHIELD)

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST }))
    })

    test.each([
      ['an exact-out amount', { toTokenAmount: 4_000_000n, fromTokenAmount: undefined }, "A shield into a NEAR Confidential Balance is exact-in: use 'fromTokenAmount' or 'useMaxAmount', not 'toTokenAmount'."],
      ['the FLEX_INPUT swap type', { swapType: 'FLEX_INPUT' }, "A shield into a NEAR Confidential Balance supports only the swap type 'EXACT_INPUT', not 'FLEX_INPUT'."],
      ["'confidential: false'", { confidential: false }, "A shield into a NEAR Confidential Balance is always confidential: remove 'confidential: false'."]
    ])('should throw a ValueError for %s, with zero requests', async (_, OPTIONS, MESSAGE) => {
      const protocol = createProtocol(evmOwner())

      const promise = protocol.quoteSwidge({ ...SHIELD, ...OPTIONS })

      await expectRefused(promise, ValueError, { message: MESSAGE })
    })

    test('should throw a ValueError for a recipient other than the owner id, with zero requests', async () => {
      const protocol = createProtocol(evmOwner())

      const promise = protocol.quoteSwidge({ ...SHIELD, recipient: EVM_ADDRESS })

      await expectRefused(promise, ValueError, {
        message: `A shield delivers into the account's own NEAR Confidential Balance ('${EVM.accountId}'): remove the 'recipient' option '${EVM_ADDRESS}'.`
      })
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_AUTHENTICATION_REQUIRED keyless, with zero requests', async () => {
      const protocol = createProtocol(evmOwner(), { baseUrl: undefined })

      const promise = protocol.quoteSwidge(SHIELD)

      await expectRefused(promise, ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
        message: "quoteSwidge() needs a 1Click partner key to shield into a NEAR Confidential Balance: configure 'apiKey', or a 'baseUrl' proxy that adds one. Nothing was sent."
      })
    })

    test("should throw a ConfidentialSwapError CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED with a 'quoteProvider', with zero requests", async () => {
      const protocol = createProtocol(evmOwner(), { quoteProvider: quoteProviderMock })

      const promise = protocol.quoteSwidge(SHIELD)

      await expectRefused(promise, ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED',
        message: "quoteSwidge() cannot shield into a NEAR Confidential Balance with a 'quoteProvider': the session token is never handed to it. Configure 'apiKey' or a 'baseUrl' proxy instead. Nothing was sent."
      })
      expect(quoteProviderMock).not.toHaveBeenCalled()
    })

    test.each([
      ['a Bitcoin account', WalletAccountBtc, 'This account has no NEAR Confidential Balance: only EVM, Solana and Tron accounts can own one. Nothing was sent.'],
      ['an ERC-4337 account', WalletAccountEvmErc4337, SMART_ACCOUNT_MESSAGE]
    ])('should throw a ConfidentialSwapError CONFIDENTIAL_OWNER_UNSUPPORTED for %s, with zero requests', async (_, Account, message) => {
      const protocol = createProtocol(new Account())

      const promise = protocol.quoteSwidge(SHIELD)

      await expectRefused(promise, ConfidentialSwapError, { reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED', message })
      expect(getAddressMock).not.toHaveBeenCalled()
    })

    test('should throw a ReadOnlyAccountRequiredError if no account is bound, with zero requests', async () => {
      const protocol = createProtocol(undefined)

      const promise = protocol.quoteSwidge({ ...SHIELD, fromChain: 'base', refundAddress: EVM_ADDRESS })

      await expectRefused(promise, ReadOnlyAccountRequiredError, {
        message: 'quoteSwidge() requires a wallet account to shield into its NEAR Confidential Balance.'
      })
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_REQUIRED if 1Click requires user authentication', async () => {
      const DUMMY_BODY = loadFixture('error-confidential-unauthenticated.json')
      routeFetch(fetchMock, { quote: () => jsonResponse(DUMMY_BODY, 401) })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.quoteSwidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_REQUIRED',
        message: `1Click requires a NEAR Confidential Balance session for this quote (User authentication is required for confidential intent quotes).${ENSURE_HINT} Nothing was sent.`,
        method: 'POST',
        path: '/v0/quote',
        status: 401,
        body: JSON.stringify(DUMMY_BODY),
        apiMessage: 'User authentication is required for confidential intent quotes',
        cause: { reason: 'UNAUTHORIZED', status: 401 }
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    test('should renew a session 1Click refuses once (no signature), ask the dry quote once more, and if refused again throw CONFIDENTIAL_SESSION_EXPIRED with reauth, without the tokens, and drop it', async () => {
      // Each refusal echoes the token it got.
      const DUMMY_BODY = { message: `Confidential quotes need user authentication, got ${REFRESHED_ACCESS_TOKEN}`, correlationId: 'dummy-correlation-id' }
      routeFetch(fetchMock, { quote: () => jsonResponse(DUMMY_BODY, 403) })
      const account = evmOwner()
      await signIn(account)
      signMock.mockClear()
      const protocol = createProtocol(account)

      const promise = protocol.quoteSwidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: `1Click did not accept the NEAR Confidential Balance session for this quote (Confidential quotes need user authentication, got [redacted]) (correlationId: dummy-correlation-id).${ENSURE_HINT} Nothing was sent.`,
        reauth: { ownerId: EVM.accountId, family: 'evm' },
        status: 403,
        correlationId: 'dummy-correlation-id',
        body: '{"message":"Confidential quotes need user authentication, got [redacted]","correlationId":"dummy-correlation-id"}'
      })
      expectFetchCalls(
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST, bearer: DUMMY_ACCESS_TOKEN })],
        [REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } })],
        [QUOTE_URL, fetchInit('POST', { body: SHIELD_REQUEST, bearer: REFRESHED_ACCESS_TOKEN })]
      )
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should have dropped the session after 1Click refused the renewed token of a dry shield quote', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'Confidential quotes need user authentication' }, 403) })
      const account = evmOwner()
      await signIn(account)
      const protocol = createProtocol(account)
      await protocol.quoteSwidge(SHIELD).catch(() => {})
      fetchMock.mockClear()
      signMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expectNoSession(promise)
      expect(fetchMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
    })

    test('should never ask a live shield quote again after 1Click refuses its session: renew the session for the next attempt and throw CONFIDENTIAL_SESSION_EXPIRED', async () => {
      const DUMMY_BODY = { message: 'Confidential quotes need user authentication' }
      routeFetch(fetchMock, { quote: () => jsonResponse(DUMMY_BODY, 401) })
      const account = evmOwner()
      await signIn(account)
      signMock.mockClear()
      getBalanceMock.mockResolvedValue(10n ** 18n)
      getTokenBalanceMock.mockResolvedValue(100_000_000n)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(account)

      const promise = protocol.swidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: `1Click did not accept the NEAR Confidential Balance session for this quote (Confidential quotes need user authentication).${ENSURE_HINT} ${LIVE_OUTCOME}`,
        reauth: { ownerId: EVM.accountId, family: 'evm' }
      })
      const quotes = fetchMock.mock.calls.filter(([url]) => url === QUOTE_URL)
      expect(quotes).toEqual([[QUOTE_URL, fetchInit('POST', { body: { ...SHIELD_REQUEST, dry: false }, bearer: DUMMY_ACCESS_TOKEN })]])
      expect(fetchMock).toHaveBeenLastCalledWith(REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
      expect(signMock).not.toHaveBeenCalled()
      expectNothingSent()
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_REQUIRED for an HTTP 400 that asks for user authentication', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'User authentication is required for confidential intent quotes' }, 400) })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.quoteSwidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_REQUIRED',
        message: `1Click requires a NEAR Confidential Balance session for this quote (User authentication is required for confidential intent quotes).${ENSURE_HINT} Nothing was sent.`,
        reauth: { ownerId: EVM.accountId, family: 'evm' },
        status: 400
      })
    })

    test('should throw a OneClickApiError UNAUTHORIZED for an HTTP 401 that is not about confidential quotes', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'Invalid API key' }, 401) })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.quoteSwidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'UNAUTHORIZED',
        message: '1Click API POST /v0/quote failed with HTTP 401: Invalid API key. Check the API key.'
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    test('should throw a OneClickApiError NETWORK_ERROR without the token if 1Click cannot be reached, without a retry', async () => {
      routeFetch(fetchMock, { quote: () => { throw new TypeError(`fetch failed: ${DUMMY_ACCESS_TOKEN}`) } })
      const account = evmOwner()
      await signIn(account)
      const protocol = createProtocol(account)

      const promise = protocol.quoteSwidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'NETWORK_ERROR',
        message: '1Click API POST /v0/quote could not be reached.',
        cause: { message: 'fetch failed: [redacted]' }
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
    })

    test('should throw a OneClickRequestError if 1Click rejects the shield request', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'Amount is too low for bridge, try at least 1000000' }, 400) })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.quoteSwidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(OneClickRequestError)
      await expect(promise).rejects.toMatchObject({
        message: "The amount is too low for USDC on 'base' -> USDC on 'base': Amount is too low for bridge, try at least 1000000"
      })
    })

    test.each([
      ['recipient type', { recipientType: 'DESTINATION_CHAIN' }, "the quote's recipientType 'DESTINATION_CHAIN' is not the requested 'CONFIDENTIAL_INTENTS'"],
      ['recipient', { recipient: EVM_ADDRESS }, `the quote's recipient '${EVM_ADDRESS}' is not the requested '${EVM.accountId}'`]
    ])('should throw a QuoteVerificationError QUOTE_MISMATCH if the quote echoes another %s', async (_, ECHO, PROBLEM) => {
      routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { quoteRequest: ECHO }) })
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.quoteSwidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_MISMATCH',
        message: `Unusable 1Click quote: ${PROBLEM}. (correlationId: ${DRY_QUOTE.correlationId}) Nothing was sent.`
      })
    })
  })

  describe('swidge with toConfidentialBalance', () => {
    const DUMMY_TX_HASH = '0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060'
    const DUMMY_SEND_FEE = 1_900_000_000_000n
    const LIVE_REQUEST = { ...SHIELD_REQUEST, dry: false }

    /** Stubs the EVM owner, funded for a 5 USDC deposit. */
    function fundedOwner () {
      const account = evmOwner()
      getTokenBalanceMock.mockResolvedValue(100_000_000n)
      getBalanceMock.mockResolvedValue(10n ** 18n)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_SEND_FEE })
      return account
    }

    test("should send the quoted input from the account's chain to the deposit address of the shield quote, and report it", async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS }) })
      const protocol = createProtocol(fundedOwner())

      const result = await protocol.swidge(SHIELD)

      expectFetchCalls(
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: LIVE_REQUEST })],
        [`${DUMMY_PROXY_URL}/v0/deposit/submit`, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } })]
      )
      expect(getTokenBalanceMock).toHaveBeenCalledTimes(2)
      expect(getTokenBalanceMock).toHaveBeenCalledWith(BASE_USDC)
      expect(quoteTransferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
      expect(transferMock).toHaveBeenCalledTimes(1)
      expect(transferMock).toHaveBeenCalledWith({ token: BASE_USDC, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
      expect(sendTransactionMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
      const response = quoteResponse(LIVE_REQUEST, { depositAddress: DUMMY_DEPOSIT_ADDRESS })
      expect(result).toEqual({
        id: DUMMY_DEPOSIT_ADDRESS,
        hash: DUMMY_TX_HASH,
        hashType: 'transaction',
        fees: [
          { type: 'network', amount: DUMMY_SEND_FEE, token: BASE_ETH_ASSET, chain: 'base', included: false, description: 'Network fee of the deposit.' },
          PROTOCOL_FEE
        ],
        transactions: [{ hash: DUMMY_TX_HASH, chain: 'base', type: 'source' }],
        fromTokenAmount: 5_000_000n,
        toTokenAmount: BigInt(LIVE_QUOTE.quote.amountOut),
        toTokenAmountMin: BigInt(LIVE_QUOTE.quote.minAmountOut),
        depositAddress: DUMMY_DEPOSIT_ADDRESS,
        depositMemo: undefined,
        swapType: 'EXACT_INPUT',
        minAmountIn: 5_000_000n,
        confidential: true,
        confidentiality: 'basic',
        networkFeeMode: 'native',
        appFeesEchoed: [],
        depositSubmitted: true,
        depositSubmitError: undefined,
        correlationId: LIVE_QUOTE.correlationId,
        quoteSignature: response.signature,
        quoteResponse: response,
        expiry: 1_797_426_000, // DUMMY_QUOTE_DEADLINE in unix seconds
        estimatedDuration: LIVE_QUOTE.quote.timeEstimate,
        requoted: false,
        initialFromTokenAmount: undefined
      })
    })

    test('should send the session token as Bearer on the live quote', async () => {
      const account = fundedOwner()
      await signIn(account)
      const protocol = createProtocol(account)

      await protocol.swidge(SHIELD)

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', { body: LIVE_REQUEST, bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should throw a SwidgeError INSUFFICIENT_TOKEN_BALANCE before the live quote if the balance does not cover the input', async () => {
      const account = fundedOwner()
      getTokenBalanceMock.mockResolvedValue(4_999_999n)
      const protocol = createProtocol(account)

      const promise = protocol.swidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(SwidgeError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INSUFFICIENT_TOKEN_BALANCE',
        message: 'Insufficient USDC balance: 4999999 < 5000000 (input). Nothing was sent and no deposit address was requested.'
      })
      expectFetchCalls([TOKENS_URL, fetchInit('GET')])
      expectNothingSent()
    })

    test('should throw a QuoteAlreadyUsedError for a second shield to the same deposit address', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS }) })
      const protocol = createProtocol(fundedOwner())
      await protocol.swidge(SHIELD)

      const promise = protocol.swidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(QuoteAlreadyUsedError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_ALREADY_USED',
        message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
      })
      expect(transferMock).toHaveBeenCalledTimes(1)
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_AUTHENTICATION_REQUIRED keyless, with zero requests', async () => {
      const protocol = createProtocol(fundedOwner(), { baseUrl: undefined })

      const promise = protocol.swidge(SHIELD)

      await expectRefused(promise, ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
        message: "swidge() needs a 1Click partner key to shield into a NEAR Confidential Balance: configure 'apiKey', or a 'baseUrl' proxy that adds one. Nothing was sent."
      })
      expect(getTokenBalanceMock).not.toHaveBeenCalled()
    })

    test.each([
      ['an exact-out amount', { toTokenAmount: 4_000_000n, fromTokenAmount: undefined }, "A shield into a NEAR Confidential Balance is exact-in: use 'fromTokenAmount' or 'useMaxAmount', not 'toTokenAmount'."],
      ['the FLEX_INPUT swap type', { swapType: 'FLEX_INPUT' }, "A shield into a NEAR Confidential Balance supports only the swap type 'EXACT_INPUT', not 'FLEX_INPUT'."],
      ["'confidential: false'", { confidential: false }, "A shield into a NEAR Confidential Balance is always confidential: remove 'confidential: false'."],
      ['a recipient other than the owner id', { recipient: EVM_ADDRESS }, `A shield delivers into the account's own NEAR Confidential Balance ('${EVM.accountId}'): remove the 'recipient' option '${EVM_ADDRESS}'.`]
    ])('should throw a ValueError for %s, with zero requests', async (_, OPTIONS, MESSAGE) => {
      const protocol = createProtocol(fundedOwner())

      const promise = protocol.swidge({ ...SHIELD, ...OPTIONS })

      await expectRefused(promise, ValueError, { message: MESSAGE })
    })

    test("should throw a ConfidentialSwapError CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED with a 'quoteProvider', with zero requests", async () => {
      const protocol = createProtocol(fundedOwner(), { quoteProvider: quoteProviderMock })

      const promise = protocol.swidge(SHIELD)

      await expectRefused(promise, ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED',
        message: "swidge() cannot shield into a NEAR Confidential Balance with a 'quoteProvider': the session token is never handed to it. Configure 'apiKey' or a 'baseUrl' proxy instead. Nothing was sent."
      })
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_OWNER_UNSUPPORTED for an ERC-4337 account, with zero requests', async () => {
      const protocol = createProtocol(new WalletAccountEvmErc4337())

      const promise = protocol.swidge(SHIELD)

      await expectRefused(promise, ConfidentialSwapError, { reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED', message: SMART_ACCOUNT_MESSAGE })
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_REQUIRED if 1Click requires user authentication, and send nothing', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse(loadFixture('error-confidential-unauthenticated.json'), 401) })
      const protocol = createProtocol(fundedOwner())

      const promise = protocol.swidge(SHIELD)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_REQUIRED',
        message: `1Click requires a NEAR Confidential Balance session for this quote (User authentication is required for confidential intent quotes).${ENSURE_HINT} ${LIVE_OUTCOME}`,
        reauth: { ownerId: EVM.accountId, family: 'evm' }
      })
      expectNothingSent()
    })

    test('should report the status of a shield by its id', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      routeFetch(fetchMock, {
        quote: (request) => quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS }),
        status: () => ({ status: 'SUCCESS', updatedAt: '2026-12-16T12:05:00.000Z', correlationId: 'dummy-correlation-id', swapDetails: {} })
      })
      const protocol = createProtocol(fundedOwner())
      const { id } = await protocol.swidge(SHIELD)

      const status = await protocol.getSwidgeStatus(id)

      expect(status).toEqual({
        status: 'completed',
        rawStatus: 'SUCCESS',
        updatedAt: '2026-12-16T12:05:00.000Z',
        correlationId: 'dummy-correlation-id',
        swapType: undefined,
        minAmountIn: undefined,
        depositedAmount: undefined,
        refundedAmount: undefined,
        refundReason: undefined,
        transactions: []
      })
    })
  })

  describe('createShieldDeposit', () => {
    const TRON_PAYER = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'
    const DUMMY_TRON_DEPOSIT_ADDRESS = 'TKHuVq1oKVruCGLvqVexFs6dawKv6fQgFs'
    let tronDepositCount = 0

    /**
     * Returns a fresh Tron deposit address (base58check of 0x41 and 20 bytes). Each live quote
     * that reaches the end needs its own: the module marks the deposit address used.
     */
    function nextTronDepositAddress () {
      tronDepositCount += 1
      return base58check(sha256).encode(Uint8Array.of(0x41, ...new Uint8Array(19).fill(0xd0), tronDepositCount))
    }

    /** A shield of 5 USDT paid from a Tron account of the host. */
    const OPTIONS = { fromChain: 'tron', fromToken: TRON_USDT, toToken: TRON_USDT, fromTokenAmount: 5_000_000n, refundAddress: TRON_PAYER }

    const REQUEST = quoteRequestBody({
      dry: false,
      originAsset: TRON_USDT_ASSET,
      destinationAsset: TRON_USDT_ASSET,
      refundTo: TRON_PAYER,
      recipient: EVM.accountId,
      recipientType: 'CONFIDENTIAL_INTENTS',
      deadline: REQUEST_DEADLINE
    })

    /** Answers live quotes with the given deposit address and quoteResponse options. */
    function stubQuote (depositAddress, options = {}) {
      routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { depositAddress, ...options }) })
    }

    test('should return the deposit another account pays, without signing or sending anything', async () => {
      stubQuote(DUMMY_TRON_DEPOSIT_ADDRESS)
      const protocol = createProtocol(evmOwner())

      const deposit = await protocol.createShieldDeposit(OPTIONS)

      expectFetchCalls([TOKENS_URL, fetchInit('GET')], [QUOTE_URL, fetchInit('POST', { body: REQUEST })])
      expect(getAddressMock).toHaveBeenCalledWith()
      expect(getNetworkMock).not.toHaveBeenCalled()
      expect(getTokenBalanceMock).not.toHaveBeenCalled()
      expect(quoteTransferMock).not.toHaveBeenCalled()
      expect(signMock).not.toHaveBeenCalled()
      expectNothingSent()
      const response = quoteResponse(REQUEST, { depositAddress: DUMMY_TRON_DEPOSIT_ADDRESS })
      expect(deposit).toEqual({
        id: DUMMY_TRON_DEPOSIT_ADDRESS,
        depositAddress: DUMMY_TRON_DEPOSIT_ADDRESS,
        depositMemo: undefined,
        fromChain: 'tron',
        fromToken: TRON_USDT_ASSET,
        fromTokenAddress: TRON_USDT,
        amountIn: 5_000_000n,
        toToken: TRON_USDT_ASSET,
        toTokenAmount: BigInt(LIVE_QUOTE.quote.amountOut),
        toTokenAmountMin: BigInt(LIVE_QUOTE.quote.minAmountOut),
        recipient: EVM.accountId,
        fees: [{ type: 'protocol', amount: 5_300n, token: TRON_USDT_ASSET, chain: 'tron', included: true, description: '1Click withdrawal fee.' }],
        expiry: 1_797_426_000, // DUMMY_QUOTE_DEADLINE in unix seconds
        correlationId: LIVE_QUOTE.correlationId,
        quoteResponse: response
      })
    })

    test('should work with a read-only owner account', async () => {
      stubQuote(nextTronDepositAddress())
      const protocol = createProtocol(evmOwner(WalletAccountReadOnlyEvm))

      await protocol.createShieldDeposit(OPTIONS)

      expectFetchCalls([TOKENS_URL, fetchInit('GET')], [QUOTE_URL, fetchInit('POST', { body: REQUEST })])
    })

    test('should send the session token as Bearer when the owner has a session', async () => {
      const account = evmOwner()
      await signIn(account)
      stubQuote(nextTronDepositAddress())
      const protocol = createProtocol(account)

      await protocol.createShieldDeposit(OPTIONS)

      expect(fetchMock).toHaveBeenNthCalledWith(2, QUOTE_URL, fetchInit('POST', { body: REQUEST, bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should return the memo a native TON payment must carry', async () => {
      const DUMMY_TON_DEPOSIT_ADDRESS = `0:${'c'.repeat(64)}`
      stubQuote(DUMMY_TON_DEPOSIT_ADDRESS, { quote: { depositMemo: 'dummy-memo-1' } })
      const protocol = createProtocol(evmOwner())

      const deposit = await protocol.createShieldDeposit({ fromChain: 'ton', fromToken: 'native', toToken: 'native', fromTokenAmount: 5_000_000_000n, refundAddress: TON_ADDRESS })

      const request = quoteRequestBody({
        dry: false,
        originAsset: TON_NATIVE_ASSET,
        destinationAsset: TON_NATIVE_ASSET,
        amount: '5000000000',
        refundTo: TON_ADDRESS,
        recipient: EVM.accountId,
        recipientType: 'CONFIDENTIAL_INTENTS'
      })
      expect(deposit).toEqual({
        id: `${DUMMY_TON_DEPOSIT_ADDRESS}#dummy-memo-1`,
        depositAddress: DUMMY_TON_DEPOSIT_ADDRESS,
        depositMemo: 'dummy-memo-1',
        fromChain: 'ton',
        fromToken: TON_NATIVE_ASSET,
        fromTokenAddress: undefined,
        amountIn: 5_000_000_000n,
        toToken: TON_NATIVE_ASSET,
        toTokenAmount: BigInt(LIVE_QUOTE.quote.amountOut),
        toTokenAmountMin: BigInt(LIVE_QUOTE.quote.minAmountOut),
        recipient: EVM.accountId,
        fees: [{ type: 'protocol', amount: 5_300n, token: TON_NATIVE_ASSET, chain: 'ton', included: true, description: '1Click withdrawal fee.' }],
        expiry: 1_797_426_000,
        correlationId: LIVE_QUOTE.correlationId,
        quoteResponse: quoteResponse(request, { depositAddress: DUMMY_TON_DEPOSIT_ADDRESS, quote: { depositMemo: 'dummy-memo-1' } })
      })
    })

    test('should keep Bitcoin fail-closed: a Bitcoin quote whose signature does not verify is refused', async () => {
      stubQuote(BTC_ADDRESS)
      const protocol = createProtocol(evmOwner(), { quoteSigningPublicKey: undefined })

      const promise = protocol.createShieldDeposit({ fromChain: 'btc', fromToken: 'native', toToken: 'native', fromTokenAmount: 100_000n, refundAddress: BTC_ADDRESS })

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_SIGNATURE',
        message: `Unusable 1Click quote: its 1Click signature did not verify. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent. This is likely the known 1Click issue: quotes with Bitcoin as the source or the destination currently fail signature verification, so Bitcoin is blocked until 1Click fixes it.`
      })
    })

    test('should throw a QuoteAlreadyUsedError if 1Click returns a deposit address already used in this process', async () => {
      const DUMMY_DEPOSIT_ADDRESS = nextTronDepositAddress()
      stubQuote(DUMMY_DEPOSIT_ADDRESS)
      const protocol = createProtocol(evmOwner())
      await protocol.createShieldDeposit(OPTIONS)

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expect(promise).rejects.toBeInstanceOf(QuoteAlreadyUsedError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_ALREADY_USED',
        message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
      })
    })

    test.each([
      ['refundAddress is blank', { refundAddress: ' ' }, "The 'refundAddress' option of createShieldDeposit() must not be blank: it receives refunds on the paying chain."],
      ['fromTokenAmount is zero', { fromTokenAmount: 0n }, "The 'fromTokenAmount' option must be greater than zero."]
    ])('should throw a ValueError if %s, with zero requests', async (_, OVERRIDES, MESSAGE) => {
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit({ ...OPTIONS, ...OVERRIDES })

      await expectRefused(promise, ValueError, { message: MESSAGE })
    })

    test('should throw a ValueError if the slippage is out of range, before the token list', async () => {
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit({ ...OPTIONS, slippage: 1 })

      await expectRefused(promise, ValueError, { message: "The 'slippage' option must be a decimal between 0 and 1 (e.g. 0.01 for 1%)." })
    })

    test.each([
      ['fromChain is not a chain 1Click lists', { fromChain: 'dummy-chain' }, "The 'fromChain' option 'dummy-chain' is not a chain supported by 1Click."],
      ['fromChain is not a supported source chain', { fromChain: 'near' }, "The chain 'near' is not supported as a source chain (supported: EVM chains, Bitcoin, Solana, TON, Tron, Aptos)."],
      ['fromToken is a malformed 1Click asset id', { fromToken: 'nep141:' }, "The 1Click asset id 'nep141:' is not well-formed (expected 'nep141:...', 'nep245:...' or 'nep171:...')."]
    ])('should throw a ValueError if %s', async (_, OVERRIDES, MESSAGE) => {
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit({ ...OPTIONS, ...OVERRIDES })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: MESSAGE })
      expectFetchCalls([TOKENS_URL, fetchInit('GET')])
    })

    test('should throw a OneClickRequestError if 1Click rejects the request', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'Temporary swap limits: minimum swap amount is $100' }, 400) })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expect(promise).rejects.toBeInstanceOf(OneClickRequestError)
      await expect(promise).rejects.toMatchObject({
        message: "The amount is too low for USDT on 'tron' -> USDT on 'tron': Temporary swap limits: minimum swap amount is $100"
      })
    })

    test('should throw a OneClickApiError for a server error, without a retry', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTERNAL_SERVER_ERROR',
        message: '1Click API POST /v0/quote failed with HTTP 500: dummy-internal-error.'
      })
      expectFetchCalls([TOKENS_URL, fetchInit('GET')], [QUOTE_URL, fetchInit('POST', { body: REQUEST })])
    })

    test('should throw a ValueError if the refund address is not valid on the paying chain', async () => {
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit({ ...OPTIONS, refundAddress: EVM_ADDRESS })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: `The refund address '${EVM_ADDRESS}' is not a valid address on 'tron'.` })
      expectFetchCalls([TOKENS_URL, fetchInit('GET')])
    })

    test('should throw an InvalidTokenError if the token is not listed on the paying chain', async () => {
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit({ ...OPTIONS, fromToken: BASE_USDC })

      await expect(promise).rejects.toBeInstanceOf(InvalidTokenError)
      await expect(promise).rejects.toMatchObject({ message: `The token '${BASE_USDC}' is not supported by 1Click on chain 'tron'.` })
      expectFetchCalls([TOKENS_URL, fetchInit('GET')])
    })

    test('should throw a ReadOnlyAccountRequiredError if no account is bound, with zero requests', async () => {
      const protocol = createProtocol(undefined)

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expectRefused(promise, ReadOnlyAccountRequiredError, {
        message: 'createShieldDeposit() requires a wallet account to shield into its NEAR Confidential Balance.'
      })
    })

    test('should throw a DisposalError if the account has been disposed, with zero requests', async () => {
      const account = evmOwner()
      account.disposed = true
      const protocol = createProtocol(account)

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expectRefused(promise, DisposalError, { message: 'The account has been disposed. Nothing was quoted.' })
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_AUTHENTICATION_REQUIRED keyless, with zero requests', async () => {
      const protocol = createProtocol(evmOwner(), { baseUrl: undefined })

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expectRefused(promise, ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
        message: "createShieldDeposit() needs a 1Click partner key to shield into a NEAR Confidential Balance: configure 'apiKey', or a 'baseUrl' proxy that adds one. Nothing was sent."
      })
    })

    test("should throw a ConfidentialSwapError CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED with a 'quoteProvider', with zero requests", async () => {
      const protocol = createProtocol(evmOwner(), { quoteProvider: quoteProviderMock })

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expectRefused(promise, ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED',
        message: "createShieldDeposit() cannot shield into a NEAR Confidential Balance with a 'quoteProvider': the session token is never handed to it. Configure 'apiKey' or a 'baseUrl' proxy instead. Nothing was sent."
      })
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_OWNER_UNSUPPORTED for a Bitcoin owner, with zero requests', async () => {
      const protocol = createProtocol(new WalletAccountBtc())

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expectRefused(promise, ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
        message: 'This account has no NEAR Confidential Balance: only EVM, Solana and Tron accounts can own one. Nothing was sent.'
      })
    })

    test('should throw a ConfidentialSwapError CONFIDENTIAL_SESSION_REQUIRED if 1Click requires user authentication', async () => {
      routeFetch(fetchMock, { quote: () => jsonResponse(loadFixture('error-confidential-unauthenticated.json'), 401) })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_REQUIRED',
        message: `1Click requires a NEAR Confidential Balance session for this quote (User authentication is required for confidential intent quotes).${ENSURE_HINT} ${LIVE_OUTCOME}`
      })
    })

    test('should throw a QuoteVerificationError INVALID_DEPOSIT_ADDRESS if the deposit address is not valid on the paying chain', async () => {
      stubQuote(EVM_ADDRESS)
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_DEPOSIT_ADDRESS',
        message: `Unusable 1Click quote: the deposit address '${EVM_ADDRESS}' is not a valid 'tron' address. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent.`
      })
    })

    test('should throw a QuoteExpiredError QUOTE_EXPIRED if the quote is already past its deadline', async () => {
      stubQuote(nextTronDepositAddress(), { quote: { deadline: '2026-12-16T11:59:59.000Z' } })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expect(promise).rejects.toBeInstanceOf(QuoteExpiredError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_EXPIRED',
        message: `The 1Click quote expired at 2026-12-16T11:59:59.000Z. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent; request a new quote.`
      })
    })

    test('should throw a QuoteVerificationError QUOTE_MISMATCH if the quote echoes another recipient type', async () => {
      stubQuote(nextTronDepositAddress(), { quoteRequest: { recipientType: 'DESTINATION_CHAIN' } })
      const protocol = createProtocol(evmOwner())

      const promise = protocol.createShieldDeposit(OPTIONS)

      await expect(promise).rejects.toBeInstanceOf(QuoteVerificationError)
      await expect(promise).rejects.toMatchObject({
        reason: 'QUOTE_MISMATCH',
        message: `Unusable 1Click quote: the quote's recipientType 'DESTINATION_CHAIN' is not the requested 'CONFIDENTIAL_INTENTS'. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent.`
      })
    })

    // The balance confirms a shield independently of the 1Click status; the status needs the
    // owner's session next to the API key (observed live on mainnet, 2026-12-17).
    describe('confirming the shield', () => {
      const MIN_OUT = BigInt(LIVE_QUOTE.quote.minAmountOut)
      const BEFORE = [{ token: TRON_USDT_ASSET, amount: 1_000_000n }]
      const UNCHANGED = { [TRON_USDT_ASSET]: '1000000' }
      const CREDITED = { [TRON_USDT_ASSET]: String(1_000_000n + MIN_OUT) }
      const BALANCES_URL = `${DUMMY_PROXY_URL}/v0/account/balances`
      const STATUS_404 = () => jsonResponse({ message: 'dummy-deposit-address-not-found' }, 404)
      const DEFAULT_SUPPORT_URL = 'https://near.com/support'

      /**
       * The shield deposit createShieldDeposit returns for OPTIONS and a deposit address, built
       * here (as in 'should return the deposit another account pays') so that no wait test feeds
       * the output of createShieldDeposit into waitForConfidentialSettlement.
       */
      function shieldDepositOf (depositAddress) {
        return {
          id: depositAddress,
          depositAddress,
          depositMemo: undefined,
          fromChain: 'tron',
          fromToken: TRON_USDT_ASSET,
          fromTokenAddress: TRON_USDT,
          amountIn: 5_000_000n,
          toToken: TRON_USDT_ASSET,
          toTokenAmount: BigInt(LIVE_QUOTE.quote.amountOut),
          toTokenAmountMin: MIN_OUT,
          recipient: EVM.accountId,
          fees: [{ type: 'protocol', amount: 5_300n, token: TRON_USDT_ASSET, chain: 'tron', included: true, description: '1Click withdrawal fee.' }],
          expiry: 1_797_426_000, // DUMMY_QUOTE_DEADLINE in unix seconds
          correlationId: LIVE_QUOTE.correlationId,
          quoteResponse: quoteResponse(REQUEST, { depositAddress })
        }
      }

      /** A signed-in owner, a shield deposit of 5 USDT on Tron, and the balance reads after it. */
      async function shieldDeposit (...reads) {
        const account = evmOwner()
        await signIn(account)
        routeFetch(fetchMock, { balances: balanceReads(...reads), status: STATUS_404 })
        const protocol = createProtocol(account)
        signMock.mockClear()
        return { protocol, deposit: shieldDepositOf(nextTronDepositAddress()) }
      }

      /** The status option of a shield or spend id this process did not quote. */
      const CONFIDENTIAL = { confidential: true }

      /** The recorded PENDING_DEPOSIT status the router's status answers are built from. */
      const RECORDED_STATUS = loadFixture('status-pending-deposit.json')

      /** The swidge status getSwidgeStatus maps a status answer built from the recorded one to. */
      function mappedStatus (status, rawStatus) {
        return {
          status,
          transactions: [],
          rawStatus,
          updatedAt: RECORDED_STATUS.updatedAt,
          correlationId: RECORDED_STATUS.correlationId,
          swapType: 'EXACT_INPUT',
          minAmountIn: 5_000_000n,
          depositedAmount: undefined,
          refundedAmount: 0n,
          refundReason: undefined
        }
      }

      /**
       * An owner signed in with the API key, a status handler, and the id of a shield (a Tron
       * deposit address). The status tests pass 'confidential: true': no createShieldDeposit runs.
       */
      async function statusShield (status, config = { apiKey: DUMMY_API_KEY }) {
        const account = evmOwner()
        await signIn(account, config)
        routeFetch(fetchMock, { status })
        signMock.mockClear()
        return { protocol: createProtocol(account, config), id: nextTronDepositAddress() }
      }

      /** The summary of a shield wait that timed out after 'reads' reads. */
      function timeoutSummary (id, reads) {
        return `The NEAR Confidential Balance did not show the expected change of the shield '${id}' within the wait (${reads} reads): it may be pending, refunded or failed.`
      }

      /** The support path of a shield wait that timed out after 'reads' reads, reported at 'reportedAt' (ms). */
      function timeoutSupport (id, reads, reportedAt, url = DEFAULT_SUPPORT_URL) {
        return {
          url,
          summary: timeoutSummary(id, reads),
          ids: {
            swidgeId: id,
            depositAddress: id,
            depositMemo: undefined,
            correlationIds: [LIVE_QUOTE.correlationId],
            quoteCorrelationId: LIVE_QUOTE.correlationId,
            ownerId: EVM.accountId,
            intentHashes: [],
            txHashes: [],
            rawStatus: undefined,
            quoteTimestamp: new Date(NOW).toISOString(),
            quoteDeadline: DUMMY_QUOTE_DEADLINE,
            intentDeadline: undefined,
            statusUpdatedAt: undefined,
            reportedAt: new Date(reportedAt).toISOString()
          }
        }
      }

      /** The method and url of each request the fetch mock received, in order. */
      function requestLines () {
        return fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)
      }

      /** Asserts that the wait only read the balance: no quote, intent, deposit report or sign-in. */
      function expectOnlyBalanceReads (count) {
        expect(requestLines()).toEqual(Array(count).fill(`GET ${BALANCES_URL}`))
        expect(signMock).not.toHaveBeenCalled()
        expectNothingSent()
      }

      test('should settle once the balance is credited with at least the quoted min. output', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED, UNCHANGED, CREDITED)

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 0 })

        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: MIN_OUT },
          balances: [{ token: TRON_USDT_ASSET, amount: 1_000_000n + MIN_OUT }],
          reads: 3
        })
        expectOnlyBalanceReads(3)
      })

      test('should not settle on a credit below the quoted min. output, and return TIMEOUT with the last read', async () => {
        const { protocol, deposit } = await shieldDeposit({ [TRON_USDT_ASSET]: String(1_000_000n + MIN_OUT - 1n) })

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, timeoutMs: 0 })

        expect(outcome).toEqual({
          status: 'TIMEOUT',
          support: timeoutSupport(deposit.id, 1, NOW),
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: MIN_OUT - 1n },
          balances: [{ token: TRON_USDT_ASSET, amount: 1_000_000n + MIN_OUT - 1n }],
          reads: 1
        })
        expectOnlyBalanceReads(1)
      })

      test("should point the support path of a TIMEOUT to the configured 'supportUrl'", async () => {
        const SUPPORT_URL = 'https://dummy-help.example/support'
        const account = evmOwner()
        await signIn(account)
        signMock.mockClear()
        routeFetch(fetchMock, { balances: balanceReads(UNCHANGED) })
        const protocol = createProtocol(account, { supportUrl: SUPPORT_URL })
        const deposit = shieldDepositOf(nextTronDepositAddress())

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, timeoutMs: 0 })

        expect(outcome).toEqual({
          status: 'TIMEOUT',
          support: timeoutSupport(deposit.id, 1, NOW, SUPPORT_URL),
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: 0n },
          balances: BEFORE,
          reads: 1
        })
        expect(outcome.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          `Support page: ${SUPPORT_URL}`,
          '',
          timeoutSummary(deposit.id, 1),
          '',
          `Swidge id: ${deposit.id}`,
          `Deposit address: ${deposit.id}`,
          `Quote correlation id: ${LIVE_QUOTE.correlationId}`,
          `Correlation ids: ${LIVE_QUOTE.correlationId}`,
          `NEAR Confidential Balance owner id: ${EVM.accountId}`,
          `Quote issued at: ${new Date(NOW).toISOString()}`,
          `Quote deadline: ${DUMMY_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
        expectOnlyBalanceReads(1)
      })

      test('should time out after timeoutMs with the last read, without resending anything', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED)
        const unchanged = balanceReads(UNCHANGED)
        // The test clock is fixed: each read moves it 10 ms on.
        routeFetch(fetchMock, { balances: () => { jest.setSystemTime(Date.now() + 10); return unchanged() } })

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 1, timeoutMs: 25 })

        expect(outcome).toEqual({
          status: 'TIMEOUT',
          support: timeoutSupport(deposit.id, 3, NOW + 30),
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: 0n },
          balances: BEFORE,
          reads: 3
        })
        expectOnlyBalanceReads(3)
      })

      test('should poll through a transient 1Click failure', async () => {
        // Three answers 503: the client's request and its two GET retries.
        const unavailable = jsonResponse({ message: 'dummy-unavailable' }, 503)
        const { protocol, deposit } = await shieldDeposit(unavailable, unavailable, unavailable, CREDITED)

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 0 })

        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: MIN_OUT },
          balances: [{ token: TRON_USDT_ASSET, amount: 1_000_000n + MIN_OUT }],
          reads: 1
        })
        expectOnlyBalanceReads(4)
      })

      test('should throw the transient failure if no read succeeded before timeoutMs', async () => {
        const { protocol, deposit } = await shieldDeposit(jsonResponse({ message: 'dummy-unavailable' }, 503))

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, timeoutMs: 0 })

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INTERNAL_SERVER_ERROR',
          status: 503,
          message: '1Click API GET /v0/account/balances failed with HTTP 503: dummy-unavailable.'
        })
      })

      test('should renew a refused session once, without a signature, and if 1Click refuses it again stop with CONFIDENTIAL_SESSION_EXPIRED, reauth and the call that resumes', async () => {
        const { protocol, deposit } = await shieldDeposit(jsonResponse({ message: 'dummy-unauthorized' }, 401))
        const options = { before: BEFORE, intervalMs: 0 }

        const promise = protocol.waitForConfidentialSettlement(deposit, options)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          message: `1Click no longer accepts the NEAR Confidential Balance session, even renewed.${ENSURE_HINT} The request was refused.`,
          reauth: { ownerId: EVM.accountId, family: 'evm' },
          progress: undefined,
          resume: { method: 'waitForConfidentialSettlement', args: [deposit, options] }
        })
        expect(requestLines()).toEqual([`GET ${BALANCES_URL}`, `POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
        expect(signMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test('should throw a WaitAbortedError when the signal aborts the wait, without resending anything', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED)
        const controller = new AbortController()

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 60_000, signal: controller.signal })
        await new Promise(resolve => setTimeout(resolve, 10))
        controller.abort('dummy-reason')

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({ cause: 'dummy-reason', message: `Waiting for the NEAR Confidential Balance operation '${deposit.id}' was aborted.` })
        expectOnlyBalanceReads(1)
      })

      test('should end a balance read in flight when the signal aborts, without waiting for its timeout', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED)
        const controller = new AbortController()
        routeFetch(fetchMock, {
          balances: () => {
            setTimeout(() => controller.abort('dummy-reason'), 1)
            return new Promise(() => {})
          }
        })

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, signal: controller.signal })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({ cause: 'dummy-reason', message: `Waiting for the NEAR Confidential Balance operation '${deposit.id}' was aborted.` })
        expectOnlyBalanceReads(1)
      })

      test('should end the retry backoff of a balance read when the signal aborts', async () => {
        const account = evmOwner()
        await signIn(account)
        const deposit = shieldDepositOf(nextTronDepositAddress())
        const slow = createProtocol(account, { retries: 2, retryDelayMs: 5_000 })
        const controller = new AbortController()
        routeFetch(fetchMock, {
          balances: () => {
            setTimeout(() => controller.abort('dummy-reason'), 1)
            return jsonResponse({ message: 'dummy-unavailable' }, 503)
          }
        })
        signMock.mockClear()

        const promise = slow.waitForConfidentialSettlement(deposit, { before: BEFORE, signal: controller.signal })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({ cause: 'dummy-reason', message: `Waiting for the NEAR Confidential Balance operation '${deposit.id}' was aborted.` })
        expectOnlyBalanceReads(1)
      })

      // Session expiry mid-wait: the wait renews the session with its refresh token, never signs.
      test('should renew the session silently when it expires mid-wait, and keep waiting', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED)
        const reads = balanceReads(UNCHANGED, CREDITED)
        // The session lives 3600 s: the first read moves the clock past it.
        routeFetch(fetchMock, { balances: () => { jest.setSystemTime(Date.now() + 3_600_000); return reads() } })

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 0, timeoutMs: 7_200_000 })

        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: MIN_OUT },
          balances: [{ token: TRON_USDT_ASSET, amount: 1_000_000n + MIN_OUT }],
          reads: 2
        })
        expect(requestLines()).toEqual([`GET ${BALANCES_URL}`, `POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
        expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should keep waiting on renewed tokens shorter than the renewal margin (2 minutes), renewing before each read, and never sign', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED)
        const reads = balanceReads(UNCHANGED, UNCHANGED, CREDITED)
        routeFetch(fetchMock, {
          balances: () => { jest.setSystemTime(Date.now() + 3_600_000); return reads() },
          refresh: () => jsonResponse({ accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 120 }, 201)
        })

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 0, timeoutMs: 14_400_000 })

        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: MIN_OUT },
          balances: [{ token: TRON_USDT_ASSET, amount: 1_000_000n + MIN_OUT }],
          reads: 3
        })
        const refresh = `POST ${REFRESH_URL}`
        expect(requestLines()).toEqual([
          `GET ${BALANCES_URL}`, refresh, `GET ${BALANCES_URL}`, refresh, `GET ${BALANCES_URL}`
        ])
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should stop with CONFIDENTIAL_SESSION_EXPIRED, reauth, the progress so far and the call that resumes when the session cannot be renewed mid-wait, without asking for a signature', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED)
        const unchanged = balanceReads(UNCHANGED)
        routeFetch(fetchMock, {
          balances: () => { jest.setSystemTime(Date.now() + 3_600_000); return unchanged() },
          refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401)
        })
        const options = { before: BEFORE, intervalMs: 0, timeoutMs: 7_200_000 }

        const promise = protocol.waitForConfidentialSettlement(deposit, options)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          message: `1Click refused to renew the NEAR Confidential Balance session (HTTP 401).${ENSURE_HINT} Nothing was sent.`,
          reauth: { ownerId: EVM.accountId, family: 'evm' },
          progress: { operation: 'shield', id: deposit.id, reads: 1, balances: BEFORE },
          resume: { method: 'waitForConfidentialSettlement', args: [deposit, options] }
        })
        expect(postedBodies(fetchMock, '/v0/auth/refresh')).toEqual([{ refreshToken: DUMMY_REFRESH_TOKEN }])
        expect(signMock).not.toHaveBeenCalled()
        expectNothingSent()
      })

      test("should sign one session for the whole wait with 'cacheSession' false, never one per poll", async () => {
        const account = evmOwner()
        routeFetch(fetchMock, { balances: balanceReads(UNCHANGED, UNCHANGED, CREDITED) })
        // A fetch of its own: the salt is read, not taken from another test's cache.
        const protocol = createProtocol(account, { fetch: (url, init) => fetchMock(url, init), confidentialBalance: { cacheSession: false } })
        const deposit = shieldDepositOf(nextTronDepositAddress())

        const outcome = await protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 0 })

        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'shield',
          id: deposit.id,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: MIN_OUT },
          balances: [{ token: TRON_USDT_ASSET, amount: 1_000_000n + MIN_OUT }],
          reads: 3
        })
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(SIGN_IN_PAYLOAD)
        expect(randomBytesMock).toHaveBeenCalledTimes(1)
        expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
        expectFetchCalls(
          [NEAR_RPC_URL, saltRpcInit()],
          [AUTH_URL, fetchInit('POST', { body: { signedData: evmSignedData(SIGN_IN_PAYLOAD) } })],
          ...Array(3).fill([BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })])
        )
      })

      test("should throw CONFIDENTIAL_SESSION_EXPIRED with 'cacheSession' false when 1Click refuses the wait's session, and sign no new one", async () => {
        const account = evmOwner()
        routeFetch(fetchMock, { balances: balanceReads(UNCHANGED, jsonResponse({ message: 'dummy-unauthorized' }, 401)) })
        const protocol = createProtocol(account, { fetch: (url, init) => fetchMock(url, init), confidentialBalance: { cacheSession: false } })
        const deposit = shieldDepositOf(nextTronDepositAddress())
        const options = { before: BEFORE, intervalMs: 0 }

        const promise = protocol.waitForConfidentialSettlement(deposit, options)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          message: "1Click no longer accepts the NEAR Confidential Balance session of this read ('cacheSession' false keeps no session to renew).",
          reauth: undefined,
          progress: {
            operation: 'shield',
            id: deposit.id,
            debit: undefined,
            credit: { token: TRON_USDT_ASSET, expected: MIN_OUT, observed: 0n },
            balances: BEFORE,
            reads: 1
          },
          resume: { method: 'waitForConfidentialSettlement', args: [deposit, options] }
        })
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(SIGN_IN_PAYLOAD)
        expectFetchCalls(
          [NEAR_RPC_URL, saltRpcInit()],
          [AUTH_URL, fetchInit('POST', { body: { signedData: evmSignedData(SIGN_IN_PAYLOAD) } })],
          ...Array(2).fill([BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })])
        )
      })

      test("should throw a ProviderError INTENT_SIGN_FAILED with 'cacheSession' false if the wallet fails to sign the wait's session, and read nothing", async () => {
        const account = evmOwner()
        signMock.mockRejectedValue(new Error('The device was unplugged.'))
        // A fetch of its own: the salt is read, not taken from another test's cache.
        const protocol = createProtocol(account, { fetch: (url, init) => fetchMock(url, init), confidentialBalance: { cacheSession: false } })
        const deposit = shieldDepositOf(nextTronDepositAddress())

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 0 })

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INTENT_SIGN_FAILED',
          message: 'The wallet failed to sign the NEAR Confidential Balance payload (The device was unplugged.). Nothing was sent.'
        })
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(SIGN_IN_PAYLOAD)
        expectFetchCalls([NEAR_RPC_URL, saltRpcInit()])
        expectNothingSent()
      })

      test("should throw a ProviderError NONCE_SALT_READ_FAILED with 'cacheSession' false if no NEAR RPC answers the salt, with nothing signed", async () => {
        const account = evmOwner()
        routeFetch(fetchMock, { nearRpc: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
        const protocol = createProtocol(account, { fetch: (url, init) => fetchMock(url, init), confidentialBalance: { cacheSession: false } })
        const deposit = shieldDepositOf(nextTronDepositAddress())

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: 0 })

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NONCE_SALT_READ_FAILED',
          message: 'Could not read the current nonce salt of intents.near from the NEAR RPC ' +
            '(https://rpc.fastnear.com: HTTP 503, then HTTP 503; https://rpc.mainnet.near.org: HTTP 503, then HTTP 503). Nothing was signed. ' +
            "Retry later, set 'confidentialBalance.nearRpcUrl' to another NEAR RPC, or set 'confidentialBalance.nonceSalt'."
        })
        expect(signMock).not.toHaveBeenCalled()
        expectFetchCalls(
          [NEAR_RPC_URL, saltRpcInit()],
          [NEAR_RPC_URL, saltRpcInit()],
          [NEAR_RPC_FALLBACK_URL, saltRpcInit()],
          [NEAR_RPC_FALLBACK_URL, saltRpcInit()]
        )
        expectNothingSent()
      })

      test("should check the account before it signs the wait's session with 'cacheSession' false", async () => {
        const account = evmOwner()
        const protocol = createProtocol(account, { confidentialBalance: { cacheSession: false } })
        const deposit = shieldDepositOf(nextTronDepositAddress())
        account.disposed = true

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE })

        await expect(promise).rejects.toBeInstanceOf(DisposalError)
        await expect(promise).rejects.toMatchObject({ message: 'The account has been disposed; its NEAR Confidential Balance session was dropped. Nothing was sent.' })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should throw a WaitAbortedError before any read if the signal is already aborted', async () => {
        const { protocol, deposit } = await shieldDeposit(UNCHANGED)

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, signal: AbortSignal.abort('dummy-reason') })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({ cause: 'dummy-reason', message: `Waiting for the NEAR Confidential Balance operation '${deposit.id}' was aborted.` })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should throw a ValueError without the read from before the shield, before any request', async () => {
        const { protocol, deposit } = await shieldDeposit(CREDITED)

        const promise = protocol.waitForConfidentialSettlement(deposit)

        await expectRefused(promise, ValueError, {
          message: "waitForConfidentialSettlement() needs the balance from before the shield: read getConfidentialBalances() before swidge() or the payment of the shield deposit, and pass it as 'before'."
        })
      })

      test('should throw a ValueError for a shield into another owner\'s balance, before any request', async () => {
        const { protocol, deposit } = await shieldDeposit(CREDITED)
        const other = { ...deposit, quoteResponse: { ...deposit.quoteResponse, quoteRequest: { ...deposit.quoteResponse.quoteRequest, recipient: TRON.accountId } } }

        const promise = protocol.waitForConfidentialSettlement(other, { before: BEFORE })

        await expectRefused(promise, ValueError, {
          message: `The shield credits the NEAR Confidential Balance of '${TRON.accountId}', not of the bound account '${EVM.accountId}': only its owner can read it.`
        })
      })

      test('should throw a ValueError for a swidge that is not a shield or a spend, before any request', async () => {
        const { protocol, deposit } = await shieldDeposit(CREDITED)
        const publicSwap = { ...deposit, quoteResponse: { ...deposit.quoteResponse, quoteRequest: { ...deposit.quoteResponse.quoteRequest, recipientType: 'DESTINATION_CHAIN' } } }

        const promise = protocol.waitForConfidentialSettlement(publicSwap, { before: BEFORE })

        await expectRefused(promise, ValueError, {
          message: 'The result is not a shield or a spend of a NEAR Confidential Balance: follow it with waitForCompletion().'
        })
      })

      test('should throw a ValueError for an interval that is not a non-negative integer, before any request', async () => {
        const { protocol, deposit } = await shieldDeposit(CREDITED)

        const promise = protocol.waitForConfidentialSettlement(deposit, { before: BEFORE, intervalMs: -1 })

        await expectRefused(promise, ValueError, { message: "The 'intervalMs' option must be a non-negative integer (ms)." })
      })

      test('should throw a ReadOnlyAccountRequiredError without an account, before any request', async () => {
        const { deposit } = await shieldDeposit(CREDITED)

        const promise = createProtocol(undefined).waitForConfidentialSettlement(deposit, { before: BEFORE })

        await expectRefused(promise, ReadOnlyAccountRequiredError, { message: 'waitForConfidentialSettlement() requires a wallet account.' })
      })

      test("should map a 1Click 404 with the owner's session to a ConfidentialStatusUnavailableError that points to the balance", async () => {
        const { protocol, id } = await statusShield(STATUS_404, {})

        const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
        await expect(promise).rejects.toBeInstanceOf(NoSuchElementError)
        await expect(promise).rejects.toMatchObject({
          id,
          sessionSent: true,
          status: 404,
          message: `1Click has no status for the NEAR Confidential Balance operation '${id}' with this owner's session: confirm it with waitForConfidentialSettlement(), which reads the balance.`
        })
        expectFetchCalls([STATUS_URL(id), fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })])
      })

      // The one test of the process's registry: an id createShieldDeposit quoted is known as a
      // shield without 'confidential: true'.
      test('should send the session on the status of a shield this process quoted, without the option', async () => {
        const depositAddress = nextTronDepositAddress()
        const account = evmOwner()
        await signIn(account, { apiKey: DUMMY_API_KEY })
        routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { depositAddress }), status: () => statusResponse('SUCCESS') })
        const protocol = createProtocol(account, { apiKey: DUMMY_API_KEY })
        await protocol.createShieldDeposit(OPTIONS)
        fetchMock.mockClear()

        const status = await protocol.getSwidgeStatus(depositAddress)

        expect(status).toEqual(mappedStatus('completed', 'SUCCESS'))
        expectFetchCalls(
          [STATUS_URL(depositAddress), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })],
          [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })]
        )
      })

      // Observed live (mainnet, 2026-12-17; not in the 1Click OpenAPI): GET /v0/status answers a
      // confidential deposit address only with X-API-Key plus the owner's session as Bearer.
      describe('the 1Click status with the owner session', () => {
        /** Asserts the requests of a status read: the status, with these headers, then the token list (for the chain labels). */
        function expectStatusCall (id, init) {
          expectFetchCalls([STATUS_URL(id), init], [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })])
        }

        test('should send the session as Bearer next to the API key and map SUCCESS to completed', async () => {
          const { protocol, id } = await statusShield(() => statusResponse('SUCCESS'))

          const status = await protocol.getSwidgeStatus(id, CONFIDENTIAL)

          expect(status).toEqual(mappedStatus('completed', 'SUCCESS'))
          expectStatusCall(id, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
        })

        test.each([
          ['PENDING_DEPOSIT', 'pending'],
          ['PROCESSING', 'pending'],
          ['REFUNDED', 'refunded']
        ])('should map %s like a public swap (%s)', async (raw, expected) => {
          const { protocol, id } = await statusShield(() => statusResponse(raw))

          const status = await protocol.getSwidgeStatus(id, CONFIDENTIAL)

          expect(status).toEqual(mappedStatus(expected, raw))
          expectStatusCall(id, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
        })

        test('should map FAILED like a public swap (failed), with the support path', async () => {
          const { protocol, id } = await statusShield(() => statusResponse('FAILED'))

          const status = await protocol.getSwidgeStatus(id, CONFIDENTIAL)

          expect(status).toEqual({
            ...mappedStatus('failed', 'FAILED'),
            support: {
              url: 'https://near.com/support',
              summary: `1Click reports the swidge '${id}' as FAILED.`,
              ids: {
                swidgeId: id,
                depositAddress: id,
                depositMemo: undefined,
                correlationIds: [RECORDED_STATUS.correlationId],
                quoteCorrelationId: undefined,
                ownerId: undefined,
                intentHashes: [],
                txHashes: [],
                rawStatus: 'FAILED',
                quoteTimestamp: RECORDED_STATUS.quoteResponse.timestamp,
                quoteDeadline: DUMMY_QUOTE_DEADLINE,
                intentDeadline: undefined,
                statusUpdatedAt: RECORDED_STATUS.updatedAt,
                reportedAt: new Date(NOW).toISOString()
              }
            }
          })
          expectStatusCall(id, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
        })

        test('should let waitForCompletion poll a shield to completion', async () => {
          const answers = ['PROCESSING', 'SUCCESS']
          const { protocol, id } = await statusShield(() => statusResponse(answers.shift() ?? 'SUCCESS'))
          const seen = []

          const status = await protocol.waitForCompletion(id, { intervalMs: 0, onStatus: (s) => seen.push(s.rawStatus), statusOptions: CONFIDENTIAL })

          expect(status).toEqual(mappedStatus('completed', 'SUCCESS'))
          expect(seen).toEqual(['PROCESSING', 'SUCCESS'])
          const statusCall = [STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })]
          const tokensCall = [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })]
          expectFetchCalls(statusCall, tokensCall, statusCall, tokensCall)
        })

        test('should never send the session on the status of a public swap', async () => {
          const { protocol, id } = await statusShield(() => statusResponse('SUCCESS'))

          const status = await protocol.getSwidgeStatus(id)

          expect(status).toEqual(mappedStatus('completed', 'SUCCESS'))
          expectStatusCall(id, fetchInit('GET', { apiKey: DUMMY_API_KEY }))
        })

        test('should send no session and say to sign the owner in when the account has none (signed out)', async () => {
          const { protocol, id } = await statusShield(STATUS_404)
          protocol.clearConfidentialSession()

          const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

          await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
          await expect(promise).rejects.toMatchObject({
            id,
            sessionSent: false,
            status: 404,
            message: `1Click shows the status of the NEAR Confidential Balance operation '${id}' only with its owner's session, and this account has none for this 'baseUrl' and 'apiKey' that can be had without a signature: call ensureConfidentialSession() (one wallet signature, at a moment the app chooses) and ask again, or confirm it with waitForConfidentialSettlement(), which reads the balance.`,
            reauth: { ownerId: EVM.accountId, family: 'evm' }
          })
          expectFetchCalls([STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY })])
          expect(signMock).not.toHaveBeenCalled()
        })

        test('should stop waitForCompletion with reauth, the last status and the call that resumes once the session is gone, without a signature', async () => {
          const answers = [statusResponse('PROCESSING'), STATUS_404()]
          const { protocol, id } = await statusShield(() => answers.shift())
          // After the first poll, the app signs the account out.
          const options = { intervalMs: 0, onStatus: () => protocol.clearConfidentialSession(), statusOptions: CONFIDENTIAL }

          const promise = protocol.waitForCompletion(id, options)

          await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
          await expect(promise).rejects.toMatchObject({
            message: `1Click shows the status of the NEAR Confidential Balance operation '${id}' only with its owner's session, and this account has none for this 'baseUrl' and 'apiKey' that can be had without a signature: call ensureConfidentialSession() (one wallet signature, at a moment the app chooses) and ask again, or confirm it with waitForConfidentialSettlement(), which reads the balance.`,
            sessionSent: false,
            reauth: { ownerId: EVM.accountId, family: 'evm' },
            progress: mappedStatus('pending', 'PROCESSING'),
            resume: { method: 'waitForCompletion', args: [id, options] }
          })
          expect(signMock).not.toHaveBeenCalled()
          expectFetchCalls(
            [STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })],
            [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
            [STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY })]
          )
        })

        test('should renew the session once after a 401, without a signature, and read the status with the new token', async () => {
          let calls = 0
          const { protocol, id } = await statusShield(() => ++calls === 1 ? jsonResponse({ message: 'dummy-unauthorized' }, 401) : statusResponse('SUCCESS'))

          const status = await protocol.getSwidgeStatus(id, CONFIDENTIAL)

          expect(status).toEqual(mappedStatus('completed', 'SUCCESS'))
          expectFetchCalls(
            [STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })],
            [REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN }, apiKey: DUMMY_API_KEY })],
            [STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: REFRESHED_ACCESS_TOKEN })],
            [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })]
          )
          expect(signMock).not.toHaveBeenCalled()
        })

        test('should send no session from an instance with another API key', async () => {
          const { id } = await statusShield(STATUS_404)
          const other = createProtocol(evmOwner(), { apiKey: OTHER_API_KEY })

          const promise = other.getSwidgeStatus(id, CONFIDENTIAL)

          await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
          await expect(promise).rejects.toMatchObject({
            id,
            sessionSent: false,
            status: 404,
            message: `1Click shows the status of the NEAR Confidential Balance operation '${id}' only with its owner's session, and this account has none for this 'baseUrl' and 'apiKey' that can be had without a signature: call ensureConfidentialSession() (one wallet signature, at a moment the app chooses) and ask again, or confirm it with waitForConfidentialSettlement(), which reads the balance.`,
            reauth: { ownerId: EVM.accountId, family: 'evm' }
          })
          expectFetchCalls([STATUS_URL(id), fetchInit('GET', { apiKey: OTHER_API_KEY })])
        })

        test('should throw ConfidentialStatusUnavailableError with reauth if 1Click refuses the renewed token too, and never put a token in the error', async () => {
          const { protocol, id } = await statusShield(() => jsonResponse({ message: `Invalid token ${REFRESHED_ACCESS_TOKEN}` }, 401))

          const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

          await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
          await expect(promise).rejects.toMatchObject({
            sessionSent: true,
            status: 401,
            reauth: { ownerId: EVM.accountId, family: 'evm' },
            message: `1Click no longer accepts the NEAR Confidential Balance session of this account, and it could not be renewed without a signature: call ensureConfidentialSession() (one wallet signature, at a moment the app chooses) and ask for the status of '${id}' again, or confirm it with waitForConfidentialSettlement(), which reads the balance.`
          })
          const error = await promise.catch((e) => e)
          const serialised = JSON.stringify({ ...error, cause: { ...error.cause } })
          for (const token of [DUMMY_ACCESS_TOKEN, REFRESHED_ACCESS_TOKEN, DUMMY_REFRESH_TOKEN]) expect(serialised).not.toContain(token)
          expectFetchCalls(
            [STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })],
            [REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN }, apiKey: DUMMY_API_KEY })],
            [STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: REFRESHED_ACCESS_TOKEN })]
          )
        })

        test('should have dropped the session after 1Click refused the renewed token of a status read', async () => {
          const { protocol, id } = await statusShield(() => jsonResponse({ message: 'dummy-unauthorized' }, 401))
          await protocol.getSwidgeStatus(id, CONFIDENTIAL).catch(() => {})
          fetchMock.mockClear()

          const promise = protocol.getConfidentialBalances()

          await expectNoSession(promise)
          expect(fetchMock).not.toHaveBeenCalled()
          expect(signMock).not.toHaveBeenCalled()
        })

        test('should map a 403 with the session to a ConfidentialStatusUnavailableError', async () => {
          const { protocol, id } = await statusShield(() => jsonResponse({ message: 'dummy-forbidden' }, 403))

          const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

          await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
          await expect(promise).rejects.toMatchObject({
            id,
            sessionSent: true,
            status: 403,
            message: `1Click has no status for the NEAR Confidential Balance operation '${id}' with this owner's session: confirm it with waitForConfidentialSettlement(), which reads the balance.`
          })
          expectFetchCalls([STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })])
        })

        test('should pass a 1Click 5xx with the session through as a OneClickApiError', async () => {
          const { protocol, id } = await statusShield(() => jsonResponse({ message: 'dummy-server-error' }, 500))

          const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

          await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
          await expect(promise).rejects.not.toBeInstanceOf(ConfidentialStatusUnavailableError)
          await expect(promise).rejects.toMatchObject({ reason: 'INTERNAL_SERVER_ERROR', status: 500, message: '1Click API GET /v0/status failed with HTTP 500: dummy-server-error.' })
          // The first answer and the client's two GET retries.
          expectFetchCalls(...Array(3).fill([STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })]))
        })

        test('should pass a 401 without a session through as a OneClickApiError (a refused API key)', async () => {
          const { protocol, id } = await statusShield(() => jsonResponse({ message: 'dummy-unauthorized' }, 401))
          protocol.clearConfidentialSession()

          const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

          await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
          await expect(promise).rejects.not.toBeInstanceOf(ConfidentialStatusUnavailableError)
          await expect(promise).rejects.toMatchObject({ reason: 'UNAUTHORIZED', status: 401, message: '1Click API GET /v0/status failed with HTTP 401: dummy-unauthorized. Check the API key.' })
          expectFetchCalls([STATUS_URL(id), fetchInit('GET', { apiKey: DUMMY_API_KEY })])
        })
      })

      test('should stop waitForCompletion at the first 404 of a shield, without the not-found grace', async () => {
        const { protocol, id } = await statusShield(STATUS_404, {})

        const promise = protocol.waitForCompletion(id, { intervalMs: 0, notFoundGraceMs: 60_000, statusOptions: CONFIDENTIAL })

        await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
        await expect(promise).rejects.toMatchObject({
          id,
          sessionSent: true,
          status: 404,
          message: `1Click has no status for the NEAR Confidential Balance operation '${id}' with this owner's session: confirm it with waitForConfidentialSettlement(), which reads the balance.`
        })
        expectFetchCalls([STATUS_URL(id), fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })])
      })

      test("should map a 404 to a ConfidentialStatusUnavailableError for an id this process did not quote, with 'confidential: true'", async () => {
        routeFetch(fetchMock, { status: STATUS_404 })
        const protocol = createProtocol(undefined)
        const id = nextTronDepositAddress()

        const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
        await expect(promise).rejects.toMatchObject({
          id,
          sessionSent: false,
          status: 404,
          message: `1Click shows the status of the NEAR Confidential Balance operation '${id}' only with its owner's session, and this account has none for this 'baseUrl' and 'apiKey' that can be had without a signature: confirm it with waitForConfidentialSettlement(), which reads the balance.`
        })
        expectFetchCalls([STATUS_URL(id), fetchInit('GET')])
      })

      test("should not map a 404 to a ConfidentialStatusUnavailableError for an id this process did not quote, without 'confidential: true'", async () => {
        routeFetch(fetchMock, { status: STATUS_404 })
        const protocol = createProtocol(undefined)
        const id = nextTronDepositAddress()

        const promise = protocol.getSwidgeStatus(id)

        await expect(promise).rejects.toBeInstanceOf(NoSuchElementError)
        await expect(promise).rejects.not.toBeInstanceOf(ConfidentialStatusUnavailableError)
        await expect(promise).rejects.toMatchObject({ message: `1Click has no swap for the deposit address '${id}'.` })
        expectFetchCalls([STATUS_URL(id), fetchInit('GET')])
      })
    })
  })
})

