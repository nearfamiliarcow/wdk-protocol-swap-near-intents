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

// NEAR Confidential Balance, slice 3: spend from the balance (withdraw and private swap). 1Click
// is the fetch router of support.js; quotes are synthetic echoes signed with the test key, and
// generate-intent answers with the payload near.com accepts, built from each test's live quote.
// The owners are dummy accounts that sign with throwaway keys made here; every signature is
// checked independently with @noble/curves. No network, nothing is sent anywhere.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { ed25519 } from '@noble/curves/ed25519.js'
import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import * as nobleUtils from '@noble/hashes/utils.js'
import { base58, base58check, hex } from '@scure/base'

import {
  ARB_USDC,
  ARB_USDC_ASSET,
  CONFIDENTIAL_TREASURY,
  DUMMY_API_KEY,
  DUMMY_PROXY_URL,
  DUMMY_RANDOM_BYTES,
  ENSURE_HINT,
  EVM_ADDRESS,
  NEAR_RPC_FALLBACK_URL,
  NEAR_RPC_URL,
  NOW,
  PolicyViolationError,
  REQUEST_DEADLINE,
  TEST_SIGNING_PUBLIC_KEY,
  balanceReads,
  REFRESHED_ACCESS_TOKEN,
  fetchInit,
  DUMMY_SPEND_QUOTE_DEADLINE,
  generateIntentResponse,
  intentNonce,
  jsonResponse,
  loadFixture,
  nextSpendDepositAddress,
  postedBodies,
  quoteRequestBody,
  quoteResponse,
  routeFetch,
  signInPayload,
  spendPayload,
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
  AccountRequiredError,
  ConfidentialStatusUnavailableError,
  ConfidentialSwapError,
  DisposalError,
  InvalidTokenError,
  MaximumFeeExceededError,
  NoSuchElementError,
  OneClickApiError,
  OneClickRequestError,
  ProviderError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationError,
  ReadOnlyAccountRequiredError,
  SwidgeError,
  ValueError
} = await import('../index.js')

const fetchMock = jest.fn()

const getAddressMock = jest.fn()
const getBalanceMock = jest.fn()
const getTokenBalanceMock = jest.fn()
const quoteTransferMock = jest.fn()
const sendTransactionMock = jest.fn()
const transferMock = jest.fn()
const signMock = jest.fn()
const quoteProviderMock = jest.fn()

const WALLET_MOCKS = [getAddressMock, getBalanceMock, getTokenBalanceMock, quoteTransferMock, sendTransactionMock, transferMock, signMock, quoteProviderMock]

// Dummy wallet accounts: the module detects the family from the class name.

class DummyWalletAccountReadOnly {
  constructor () {
    this.disposed = false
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

const utf8 = (text) => new TextEncoder().encode(text)

/** The keccak256 hash of an EIP-191 style message with the 'Ethereum' or 'TRON' prefix. */
function prefixedHash (prefix, text) {
  const message = utf8(text)
  return keccak256(new Uint8Array([...utf8(`\x19${prefix} Signed Message:\n${message.length}`), ...message]))
}

/** Signs like wdk-wallet-evm and wdk-wallet-tron: 0x r s v, with v 27 or 28. */
function signRecoverable (prefix, key, text) {
  const recovered = secp256k1.sign(prefixedHash(prefix, text), key, { prehash: false, format: 'recovered' })
  return `0x${hex.encode(recovered.subarray(1))}${(recovered[0] + 27).toString(16)}`
}

/** Recovers the 0x address of a 'secp256k1:' MultiPayload signature over an EIP-191 style message. */
function recoverSigner (prefix, payload, signature) {
  const bytes = base58.decode(signature.slice('secp256k1:'.length))
  const recovered = new Uint8Array([bytes[64], ...bytes.subarray(0, 64)])
  const publicKey = secp256k1.Point.fromBytes(secp256k1.recoverPublicKey(recovered, prefixedHash(prefix, payload), { prehash: false })).toBytes(false)
  return `0x${hex.encode(keccak256(publicKey.subarray(1)).subarray(12))}`
}

/** Converts a wallet's 0x r s v signature to the 1Click format: base58 of r, s and v - 27. */
function toMultiPayloadSignature (walletSignature) {
  const bytes = hex.decode(walletSignature.slice(2))
  bytes[64] -= 27
  return `secp256k1:${base58.encode(bytes)}`
}

// The throwaway keys of the three owner families, made here.

const EVM_KEY = sha256(utf8('dummy-evm-key'))
const EVM_ID = `0x${hex.encode(keccak256(secp256k1.getPublicKey(EVM_KEY, false).subarray(1)).subarray(12))}`

const SOLANA_SEED = sha256(utf8('dummy-solana-key'))
const SOLANA_PUBLIC_KEY = ed25519.getPublicKey(SOLANA_SEED)

const TRON_KEY = sha256(utf8('dummy-tron-key'))
const TRON_BYTES = new Uint8Array([0x41, ...keccak256(secp256k1.getPublicKey(TRON_KEY, false).subarray(1)).subarray(12)])

const EVM = {
  Account: WalletAccountEvm,
  address: EVM_ID.toUpperCase().replace('0X', '0x'),
  accountId: EVM_ID,
  standard: 'erc191',
  sign: (text) => signRecoverable('Ethereum', EVM_KEY, text),
  signedBy: (payload, signedData) => recoverSigner('Ethereum', payload, signedData.signature)
}

const SOLANA = {
  Account: WalletAccountSolana,
  address: base58.encode(SOLANA_PUBLIC_KEY),
  accountId: hex.encode(SOLANA_PUBLIC_KEY),
  standard: 'raw_ed25519',
  sign: (text) => hex.encode(ed25519.sign(utf8(text), SOLANA_SEED)),
  signedBy: (payload, signedData) => ed25519.verify(base58.decode(signedData.signature.slice('ed25519:'.length)), utf8(payload), base58.decode(signedData.public_key.slice('ed25519:'.length)))
    ? hex.encode(base58.decode(signedData.public_key.slice('ed25519:'.length)))
    : 'dummy-invalid-signature'
}

const TRON = {
  Account: WalletAccountTron,
  address: base58check(sha256).encode(TRON_BYTES),
  accountId: `0x${hex.encode(TRON_BYTES.subarray(1))}`,
  standard: 'tip191',
  sign: (text) => signRecoverable('TRON', TRON_KEY, text),
  signedBy: (payload, signedData) => recoverSigner('TRON', payload, signedData.signature)
}

const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken
const DUMMY_REFRESH_TOKEN = loadFixture('confidential/auth-response.json').refreshToken

/**
 * 1 ms after the access token of the sign-in fixture (3600 s) has less than 10 minutes left, the
 * renewal margin of a spend: NOW + 3600 s - 600 s + 1 ms.
 */
const INSIDE_SPEND_MARGIN = NOW + 3_000_001

/** The expiry of a spend quote requested at INSIDE_SPEND_MARGIN: + 30 minutes + 72 hours, in unix seconds. */
const EXPIRY_INSIDE_SPEND_MARGIN = 1_797_686_400

/** The assets of the NEAR Confidential Balance fixture: 5 USDT on NEAR and 1.25 USDC on Arbitrum. */
const NEAR_USDT_ASSET = 'nep141:usdt.tether-token.near'
const NEAR_USDC_ASSET = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1'

/** A withdraw of 2 USDT from the balance to USDC at another EVM wallet on Arbitrum. */
const WITHDRAW = { fromConfidentialBalance: true, fromToken: NEAR_USDT_ASSET, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 2_000_000n, recipient: EVM_ADDRESS }

/** A private swap of 2 USDT to USDC on NEAR, inside the balance. */
const PRIVATE_SWAP = { fromConfidentialBalance: true, toConfidentialBalance: true, fromToken: NEAR_USDT_ASSET, toToken: NEAR_USDC_ASSET, fromTokenAmount: 2_000_000n }

/** The quote request of WITHDRAW, for the EVM owner. */
function withdrawRequest (overrides = {}) {
  return quoteRequestBody({
    originAsset: NEAR_USDT_ASSET,
    depositType: 'CONFIDENTIAL_INTENTS',
    destinationAsset: ARB_USDC_ASSET,
    amount: '2000000',
    refundTo: EVM.accountId,
    refundType: 'CONFIDENTIAL_INTENTS',
    recipient: EVM_ADDRESS,
    recipientType: 'DESTINATION_CHAIN',
    ...overrides
  })
}

/** The quote request of PRIVATE_SWAP, for the EVM owner. */
function privateSwapRequest (overrides = {}) {
  return withdrawRequest({ destinationAsset: NEAR_USDC_ASSET, recipient: EVM.accountId, recipientType: 'CONFIDENTIAL_INTENTS', ...overrides })
}

const URL_OF = {
  tokens: `${DUMMY_PROXY_URL}/v0/tokens`,
  quote: `${DUMMY_PROXY_URL}/v0/quote`,
  balances: `${DUMMY_PROXY_URL}/v0/account/balances`,
  generate: `${DUMMY_PROXY_URL}/v0/generate-intent`,
  submit: `${DUMMY_PROXY_URL}/v0/submit-intent`,
  refresh: `${DUMMY_PROXY_URL}/v0/auth/refresh`
}

const PROTOCOL_FEE = { type: 'protocol', amount: 5_300n, token: ARB_USDC_ASSET, chain: 'arb', included: true, description: '1Click withdrawal fee.' }

/** The recorded Base USDC to Arbitrum USDC dry quote the router echoes (amounts and withdrawal fee). */
const DRY_QUOTE = loadFixture('quote-dry-base-usdc-arb-usdc.json')

/** REQUEST_DEADLINE in unix seconds. */
const REQUEST_EXPIRY = 1_797_424_200

/** The quote of a dry spend of 2 USDT to USDC on Arbitrum. */
const DRY_WITHDRAW_QUOTE = {
  fromTokenAmount: 2_000_000n,
  toTokenAmount: BigInt(DRY_QUOTE.quote.amountOut),
  toTokenAmountMin: BigInt(DRY_QUOTE.quote.minAmountOut),
  fees: [PROTOCOL_FEE],
  estimatedDuration: 34,
  expiry: REQUEST_EXPIRY,
  minAmountIn: 2_000_000n,
  swapType: 'EXACT_INPUT',
  confidential: true,
  confidentiality: 'basic',
  networkFeeMode: 'sponsored',
  appFeesEchoed: [],
  networkFeeEstimate: { available: false, reason: 'UNSUPPORTED' },
  correlationId: DRY_QUOTE.correlationId
}

/** The live quote the router answered last, and the owner the generated intents are for. */
let liveQuote
let owner

/** Answers quotes with echoes; a live quote gets a fresh NEAR implicit deposit address and is kept. */
function spendQuote (request) {
  const response = quoteResponse(request, { depositAddress: request.dry ? undefined : nextSpendDepositAddress() })
  if (!request.dry) liveQuote = response
  return response
}

/** Routes 1Click with spend defaults: echo quotes, and the expected intent for the live quote. */
function routeSpend (handlers = {}) {
  routeFetch(fetchMock, {
    quote: spendQuote,
    generateIntent: () => generateIntentResponse(spendPayload(liveQuote, owner.accountId), owner.standard),
    ...handlers
  })
}

/**
 * The fetch function of the current test: it forwards to fetchMock. The module caches the
 * intents.near salt per fetch function, so a new one per test keeps each test's salt reads its own.
 */
let testFetch

/**
 * The token list cache is keyed by the fetch function, which every protocol of a test shares: a
 * zero ttl makes each protocol fetch the token list, so that every test sees the same requests.
 */
function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, {
    fetch: testFetch,
    baseUrl: DUMMY_PROXY_URL,
    quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY,
    retryDelayMs: 0,
    tokenCacheTtlMs: 0,
    ...config
  })
}

/** Stubs an owner account whose wallet signs with its throwaway key. */
function ownerAccount (family = EVM, Account = family.Account) {
  owner = family
  getAddressMock.mockResolvedValue(family.address)
  signMock.mockImplementation(async (text) => family.sign(text))
  return new Account()
}

/**
 * Opens a session for the account through a protocol of its own, then forgets those calls. The
 * session is scoped to the base url and API key of `config`.
 */
async function signIn (account, config = {}) {
  await createProtocol(account, config).authenticateConfidentialBalance()
  fetchMock.mockClear()
  signMock.mockClear()
}

/** An owner with a session for the base url and API key of `config`. */
async function signedInOwner (family = EVM, config = {}) {
  const account = ownerAccount(family)
  await signIn(account, config)
  return account
}

function expectFetchCalls (...calls) {
  expect(fetchMock).toHaveBeenCalledTimes(calls.length)
  calls.forEach((call, index) => expect(fetchMock).toHaveBeenNthCalledWith(index + 1, ...call))
}

/** The URLs the fetch mock was called with, in order. */
function fetchedUrls () {
  return fetchMock.mock.calls.map(([url]) => url)
}

/** Asserts that the account's wallet did nothing but give its address (and sign, if 'signed'). */
function expectNoChainActivity () {
  expect(getBalanceMock).not.toHaveBeenCalled()
  expect(getTokenBalanceMock).not.toHaveBeenCalled()
  expect(quoteTransferMock).not.toHaveBeenCalled()
  expect(sendTransactionMock).not.toHaveBeenCalled()
  expect(transferMock).not.toHaveBeenCalled()
}

async function expectRejection (promise, ErrorClass, fields) {
  await expect(promise).rejects.toBeInstanceOf(ErrorClass)
  await expect(promise).rejects.toMatchObject(fields)
}

/**
 * Awaits a rejection, then asserts its class and the fields `fieldsOf()` returns once it settled
 * (the fields may name the live quote of the call).
 */
async function expectSettledRejection (promise, ErrorClass, fieldsOf) {
  const error = await promise.then(() => undefined, caught => caught)
  expect(error).toBeInstanceOf(ErrorClass)
  expect(error).toMatchObject(fieldsOf())
  return error
}

/** Asserts a rejection made before any request: the error class, reason and message, zero requests, nothing signed or sent. */
async function expectRefused (promise, ErrorClass, fields) {
  await expectRejection(promise, ErrorClass, fields)
  expect(fetchMock).not.toHaveBeenCalled()
  expect(signMock).not.toHaveBeenCalled()
  expectNoChainActivity()
}

beforeEach(() => {
  useFixedClock()
  fetchMock.mockReset()
  testFetch = (url, init) => fetchMock(url, init)
  for (const mock of WALLET_MOCKS) mock.mockReset()
  randomBytesMock.mockReset()
  randomBytesMock.mockImplementation((length) => DUMMY_RANDOM_BYTES.slice(0, length))
  liveQuote = undefined
  owner = EVM
  routeSpend()
})

afterEach(() => {
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  describe('quoteSwidge with fromConfidentialBalance', () => {
    test('should quote a withdraw from the balance, with the session as Bearer and no network fee', async () => {
      const protocol = createProtocol(await signedInOwner())

      const quote = await protocol.quoteSwidge(WITHDRAW)

      expectFetchCalls([URL_OF.tokens, fetchInit('GET')], [URL_OF.quote, fetchInit('POST', { body: withdrawRequest(), bearer: DUMMY_ACCESS_TOKEN })])
      expect(quote).toEqual(DRY_WITHDRAW_QUOTE)
      expect(signMock).not.toHaveBeenCalled()
      expectNoChainActivity()
    })

    test('should quote a withdraw without a session, as a preview without Bearer', async () => {
      const protocol = createProtocol(ownerAccount())

      const quote = await protocol.quoteSwidge(WITHDRAW)

      expectFetchCalls([URL_OF.tokens, fetchInit('GET')], [URL_OF.quote, fetchInit('POST', { body: withdrawRequest() })])
      expect(quote).toEqual(DRY_WITHDRAW_QUOTE)
    })

    test('should quote with a read-only account', async () => {
      const protocol = createProtocol(ownerAccount(EVM, WalletAccountReadOnlyEvm))

      const quote = await protocol.quoteSwidge(WITHDRAW)

      expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest()])
      expect(quote).toEqual(DRY_WITHDRAW_QUOTE)
    })

    test('should quote a private swap into the own balance, with the owner id as recipient', async () => {
      const protocol = createProtocol(await signedInOwner())

      const quote = await protocol.quoteSwidge(PRIVATE_SWAP)

      expectFetchCalls([URL_OF.tokens, fetchInit('GET')], [URL_OF.quote, fetchInit('POST', { body: privateSwapRequest(), bearer: DUMMY_ACCESS_TOKEN })])
      expect(quote).toEqual({ ...DRY_WITHDRAW_QUOTE, fees: [{ ...PROTOCOL_FEE, token: NEAR_USDC_ASSET, chain: 'near' }] })
    })

    test("should resolve the private swap's 'toToken' on 'toChain' when it is set", async () => {
      const protocol = createProtocol(await signedInOwner())

      await protocol.quoteSwidge({ ...PRIVATE_SWAP, toToken: ARB_USDC, toChain: 'arbitrum', recipient: EVM.address })

      expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSwapRequest({ destinationAsset: ARB_USDC_ASSET })])
    })

    test.each([
      ['a Solana owner (hex of the public key)', SOLANA],
      ['a Tron owner (0x and the 20 address bytes)', TRON]
    ])('should refund into the balance of %s', async (_, family) => {
      const protocol = createProtocol(ownerAccount(family))

      await protocol.quoteSwidge(WITHDRAW)

      expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest({ refundTo: family.accountId })])
    })

    test('should send the configured app fees and quote waiting time with a spend', async () => {
      const APP_FEES = [{ recipient: 'dummy-fees.near', fee: 10 }]
      const protocol = createProtocol(ownerAccount(), { appFees: APP_FEES, quoteWaitingTimeMs: 2_000 })

      const quote = await protocol.quoteSwidge(WITHDRAW)

      expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest({ appFees: APP_FEES, quoteWaitingTimeMs: 2_000 })])
      expect(quote.appFeesEchoed).toEqual(APP_FEES)
      expect(quote.fees).toEqual([PROTOCOL_FEE, { type: 'affiliate', amount: 2_000n, token: NEAR_USDT_ASSET, chain: 'near', included: true, description: 'App fee of 10 bps for dummy-fees.near.' }])
    })

    test.each([
      ['depositType', { depositType: 'ORIGIN_CHAIN' }, "the quote's depositType 'ORIGIN_CHAIN' is not the requested 'CONFIDENTIAL_INTENTS'"],
      ['refundType', { refundType: 'ORIGIN_CHAIN' }, "the quote's refundType 'ORIGIN_CHAIN' is not the requested 'CONFIDENTIAL_INTENTS'"],
      ['refundTo', { refundTo: EVM_ADDRESS }, `the quote's refundTo '${EVM_ADDRESS}' is not the requested '${EVM_ID}'`],
      ['recipientType', { recipientType: 'CONFIDENTIAL_INTENTS' }, "the quote's recipientType 'CONFIDENTIAL_INTENTS' is not the requested 'DESTINATION_CHAIN'"]
    ])('should refuse a quote whose echoed %s differs (QUOTE_MISMATCH)', async (_, quoteRequest, problem) => {
      routeSpend({ quote: (request) => quoteResponse(request, { quoteRequest }) })
      const protocol = createProtocol(ownerAccount())

      await expectRejection(protocol.quoteSwidge(WITHDRAW), QuoteVerificationError, {
        reason: 'QUOTE_MISMATCH',
        message: `Unusable 1Click quote: ${problem}. (correlationId: ${DRY_QUOTE.correlationId}) Nothing was sent.`
      })
    })

    test("should throw a ConfidentialSwapError 'CONFIDENTIAL_SESSION_REQUIRED' if 1Click demands user authentication", async () => {
      routeSpend({ quote: () => jsonResponse({ message: 'User authentication is required for confidential intent quotes' }, 401) })
      const protocol = createProtocol(ownerAccount())

      await expectRejection(protocol.quoteSwidge(WITHDRAW), ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_SESSION_REQUIRED',
        status: 401,
        message: `1Click requires a NEAR Confidential Balance session for this quote (User authentication is required for confidential intent quotes).${ENSURE_HINT} Nothing was sent.`
      })
    })

    test("should throw a SwidgeError 'COULD_NOT_MET_THRESHOLD' if the quoted min. output is below 'minAmountOut'", async () => {
      const protocol = createProtocol(ownerAccount())

      await expectRejection(protocol.quoteSwidge({ ...WITHDRAW, minAmountOut: 5_000_000n }), SwidgeError, {
        reason: 'COULD_NOT_MET_THRESHOLD',
        message: "The quoted minimum output 4944241 is below the 'minAmountOut' option 5000000."
      })
    })

    test('should throw a ReadOnlyAccountRequiredError without an account, before any request', async () => {
      const protocol = createProtocol(undefined)

      await expectRefused(protocol.quoteSwidge(WITHDRAW), ReadOnlyAccountRequiredError, {
        message: 'quoteSwidge() requires a wallet account to spend from its NEAR Confidential Balance.'
      })
    })

    test("should throw a ConfidentialSwapError 'CONFIDENTIAL_OWNER_UNSUPPORTED' for a Bitcoin account, before any request", async () => {
      getAddressMock.mockResolvedValue('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')
      const protocol = createProtocol(new WalletAccountBtc())

      await expectRefused(protocol.quoteSwidge(WITHDRAW), ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
        message: 'This account has no NEAR Confidential Balance: only EVM, Solana and Tron accounts can own one. Nothing was sent.'
      })
    })

    test("should throw a ConfidentialSwapError 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED' with a quote provider, before any request", async () => {
      const protocol = createProtocol(ownerAccount(), { baseUrl: undefined, quoteProvider: quoteProviderMock })

      await expectRefused(protocol.quoteSwidge(WITHDRAW), ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED',
        message: "quoteSwidge() cannot spend from a NEAR Confidential Balance with a 'quoteProvider': the session token is never handed to it. Configure 'apiKey' or a 'baseUrl' proxy instead. Nothing was sent."
      })
      expect(quoteProviderMock).not.toHaveBeenCalled()
    })

    test("should throw a ConfidentialSwapError 'CONFIDENTIAL_AUTHENTICATION_REQUIRED' keyless, before any request", async () => {
      const protocol = createProtocol(ownerAccount(), { baseUrl: undefined })

      await expectRefused(protocol.quoteSwidge(WITHDRAW), ConfidentialSwapError, {
        reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
        message: "quoteSwidge() needs a 1Click partner key to spend from a NEAR Confidential Balance: configure 'apiKey', or a 'baseUrl' proxy that adds one. Nothing was sent."
      })
    })

    test.each([
      ["'toTokenAmount' with the swap type EXACT_INPUT", { fromTokenAmount: undefined, toTokenAmount: 2_000_000n, swapType: 'EXACT_INPUT' }, "The swap type 'EXACT_INPUT' does not match the amount option: use 'fromTokenAmount'."],
      ["'fromTokenAmount' with the swap type EXACT_OUTPUT", { swapType: 'EXACT_OUTPUT' }, "The swap type 'EXACT_OUTPUT' does not match the amount option: use 'toTokenAmount'."],
      ["a 'toTokenAmount' of zero", { fromTokenAmount: undefined, toTokenAmount: 0n }, "The 'toTokenAmount' option must be greater than zero."],
      ["'fromTokenAmount' with 'toTokenAmount'", { toTokenAmount: 2_000_000n }, "A spend from a NEAR Confidential Balance takes one amount option: 'fromTokenAmount', 'toTokenAmount' or 'useMaxAmount'."],
      ["'useMaxAmount' (the quote reads no balance)", { fromTokenAmount: undefined, useMaxAmount: true }, "quoteSwidge() cannot quote 'useMaxAmount' for a spend from a NEAR Confidential Balance: the max. is the balance, which a quote does not read. Quote the amount getConfidentialBalances() returns instead."],
      ['the FLEX_INPUT swap type', { swapType: 'FLEX_INPUT' }, "A spend from a NEAR Confidential Balance supports the swap types 'EXACT_INPUT' and 'EXACT_OUTPUT', not 'FLEX_INPUT': the signed transfer must be the exact quoted input."],
      ["'confidential: false'", { confidential: false }, "A spend from a NEAR Confidential Balance is always confidential: remove 'confidential: false'."],
      ["'fromChain'", { fromChain: 'arbitrum' }, "A spend from a NEAR Confidential Balance has the balance as its source and refunds into it: remove 'fromChain' and 'refundAddress'."],
      ["'refundAddress'", { refundAddress: EVM_ADDRESS }, "A spend from a NEAR Confidential Balance has the balance as its source and refunds into it: remove 'fromChain' and 'refundAddress'."],
      ["a withdraw without 'toChain'", { toChain: undefined }, "A withdraw from a NEAR Confidential Balance needs 'toChain' and 'recipient': the chain and the address that receive the output."],
      ["a withdraw without 'recipient'", { recipient: undefined }, "A withdraw from a NEAR Confidential Balance needs 'toChain' and 'recipient': the chain and the address that receive the output."],
      ["a blank 'recipient'", { recipient: ' ' }, "The 'recipient' option must not be empty."],
      ["a 'fromTokenAmount' of zero", { fromTokenAmount: 0n }, "The 'fromTokenAmount' option must be greater than zero."],
      ["a 'minAmountOut' of zero", { minAmountOut: 0n }, "The 'minAmountOut' option must be greater than zero."],
      ['a slippage of 1 (100%)', { slippage: 1 }, "The 'slippage' option must be a decimal between 0 and 1 (e.g. 0.01 for 1%)."]
    ])('should throw a ValueError for %s, before any request', async (_, overrides, message) => {
      const protocol = createProtocol(ownerAccount())

      await expectRefused(protocol.quoteSwidge({ ...WITHDRAW, ...overrides }), ValueError, { message })
    })

    test.each([
      ["a 'fromToken' that is a contract address", { ...WITHDRAW, fromToken: ARB_USDC },"The 'fromToken' option of a spend from a NEAR Confidential Balance must be a 1Click asset id as getConfidentialBalances() returns it, e.g. 'nep141:usdt.tether-token.near'."],
      ["a malformed 'fromToken' asset id", { ...WITHDRAW, fromToken: 'nep141:' },"The 'fromToken' option of a spend from a NEAR Confidential Balance must be a 1Click asset id as getConfidentialBalances() returns it, e.g. 'nep141:usdt.tether-token.near'."],
      ["a private swap 'toToken' that is a contract address, without 'toChain'", { ...PRIVATE_SWAP, toToken: ARB_USDC }, "The 'toToken' option of a spend from a NEAR Confidential Balance must be a 1Click asset id as getConfidentialBalances() returns it, e.g. 'nep141:usdt.tether-token.near', or set 'toChain'."],
      ['a withdraw recipient that is not an address on the destination chain', { ...WITHDRAW, recipient: 'dummy-not-an-address' }, "The recipient 'dummy-not-an-address' is not a valid address on 'arb'."],
      ["a spend into another owner's balance in another token", { ...PRIVATE_SWAP, recipient: EVM_ADDRESS }, "A private send to another NEAR Confidential Balance moves one token as is: set 'toToken' to the 'fromToken' asset. Swapping into another owner's balance is not supported."],
      ['a private swap into the same asset', { ...PRIVATE_SWAP, toToken: NEAR_USDT_ASSET }, 'A private swap needs another token: the source and destination are the same asset in the same NEAR Confidential Balance.'],
      ["a 'toChain' 1Click does not list", { ...WITHDRAW, toChain: 'dummy-chain' }, "The 'toChain' option 'dummy-chain' is not a chain supported by 1Click."]
    ])('should throw a ValueError for %s, before the quote', async (_, options, message) => {
      const protocol = createProtocol(ownerAccount())

      await expectRejection(protocol.quoteSwidge(options), ValueError, { message })
      expect(fetchedUrls()).toEqual([URL_OF.tokens])
    })

    test("should throw an InvalidTokenError for a 'toToken' that is not on 'toChain', before the quote", async () => {
      const protocol = createProtocol(ownerAccount())

      await expectRejection(protocol.quoteSwidge({ ...WITHDRAW, toToken: NEAR_USDT_ASSET }), InvalidTokenError, {
        message: "The 1Click asset 'nep141:usdt.tether-token.near' is on chain 'near', not 'arb'."
      })
      expect(fetchedUrls()).toEqual([URL_OF.tokens])
    })

    test('should throw an InvalidTokenError for an asset 1Click does not list, before the quote', async () => {
      const protocol = createProtocol(ownerAccount())

      await expectRejection(protocol.quoteSwidge({ ...WITHDRAW, fromToken: 'nep141:dummy-unlisted.near' }), InvalidTokenError, {
        message: "1Click lists no asset 'nep141:dummy-unlisted.near'."
      })
      expect(fetchedUrls()).toEqual([URL_OF.tokens])
    })
  })

  describe('swidge with fromConfidentialBalance', () => {
    /** The recorded Base USDC to Arbitrum USDC live quote the router echoes (amounts and withdrawal fee). */
    const LIVE_QUOTE = loadFixture('quote-live-base-usdc-arb-usdc.json')

    const DUMMY_SUBMITTED_INTENT = loadFixture('confidential/submit-intent.json')
    const DUMMY_GENERATE_CORRELATION_ID = 'dummy-generate-correlation-id'

    /** DUMMY_SPEND_QUOTE_DEADLINE (the requested deadline plus 72 hours) in unix seconds. */
    const QUOTE_EXPIRY = 1_797_683_400

    /** The result of a spend of 2 USDT whose live quote is `quote`. */
    function spendResult (quote, overrides = {}) {
      return {
        id: quote.quote.depositAddress,
        hash: undefined,
        hashType: 'intent',
        fees: [PROTOCOL_FEE],
        transactions: [],
        fromTokenAmount: 2_000_000n,
        toTokenAmount: BigInt(LIVE_QUOTE.quote.amountOut),
        toTokenAmountMin: BigInt(LIVE_QUOTE.quote.minAmountOut),
        depositAddress: quote.quote.depositAddress,
        depositMemo: undefined,
        swapType: 'EXACT_INPUT',
        minAmountIn: 2_000_000n,
        confidential: true,
        confidentiality: 'basic',
        networkFeeMode: 'sponsored',
        appFeesEchoed: [],
        depositSubmitted: true,
        depositSubmitError: undefined,
        correlationId: DUMMY_SUBMITTED_INTENT.correlationId,
        quoteSignature: quote.signature,
        quoteResponse: quote,
        expiry: QUOTE_EXPIRY,
        estimatedDuration: 34,
        requoted: false,
        initialFromTokenAmount: undefined,
        intentHash: DUMMY_SUBMITTED_INTENT.intentHash,
        confidentialBalanceBefore: snapshotOf(quote, loadFixture('confidential/balances.json').balances),
        ...overrides
      }
    }

    /** The result's snapshot of the read before the quote: the origin and destination tokens. */
    function snapshotOf (quote, balances) {
      const { originAsset, destinationAsset } = quote.quoteRequest
      return [...new Set([originAsset, destinationAsset])].map(token => ({
        token,
        amount: BigInt(balances.find(entry => entry.tokenId === token)?.available ?? 0)
      }))
    }

    /** The generate-intent request for the live quote and the owner. */
    function generateRequest (family = EVM) {
      return { type: 'swap_transfer', standard: family.standard, signerId: family.accountId, depositAddress: liveQuote.quote.depositAddress }
    }

    /** The payload string generate-intent returned. */
    function generatedPayload () {
      return JSON.stringify(spendPayload(liveQuote, owner.accountId))
    }

    // Mainnet T4 (2026-12-17) shape, the fake's default: requested deadline NOW + 30 minutes;
    // quote, intent and nonce deadline NOW + 72 hours 30 minutes. The 10-minute cap refused it.
    test('should withdraw: read the balance, quote, then generate, verify, sign and submit the intent once each', async () => {
      const protocol = createProtocol(await signedInOwner())

      const result = await protocol.swidge(WITHDRAW)

      const payload = generatedPayload()
      expect(signMock).toHaveBeenCalledTimes(1)
      expect(signMock).toHaveBeenCalledWith(payload)
      const signature = toMultiPayloadSignature(await signMock.mock.results[0].value)
      expectFetchCalls(
        [URL_OF.tokens, fetchInit('GET')],
        [URL_OF.balances, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })],
        [URL_OF.quote, fetchInit('POST', { body: withdrawRequest({ dry: false }), bearer: DUMMY_ACCESS_TOKEN })],
        [URL_OF.generate, fetchInit('POST', { body: generateRequest() })],
        [URL_OF.submit, fetchInit('POST', { body: { type: 'swap_transfer', signedData: { standard: 'erc191', payload, signature } } })]
      )
      expect(recoverSigner('Ethereum', payload, signature)).toBe(EVM.accountId)
      expect(result).toEqual(spendResult(liveQuote))
      expectNoChainActivity()
    })

    test('should swap privately inside the balance', async () => {
      const protocol = createProtocol(await signedInOwner())

      const result = await protocol.swidge(PRIVATE_SWAP)

      expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSwapRequest({ dry: false })])
      expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{
        type: 'swap_transfer',
        signedData: { standard: 'erc191', payload: generatedPayload(), signature: toMultiPayloadSignature(await signMock.mock.results[0].value) }
      }])
      expect(result).toEqual(spendResult(liveQuote, { fees: [{ ...PROTOCOL_FEE, token: NEAR_USDC_ASSET, chain: 'near' }] }))
    })

    test.each([
      ['an EVM owner (erc191)', EVM],
      ['a Solana owner (raw_ed25519, with its public key)', SOLANA],
      ['a Tron owner (tip191)', TRON]
    ])('should generate the intent for and sign it with %s', async (_, family) => {
      const protocol = createProtocol(await signedInOwner(family))

      await protocol.swidge(WITHDRAW)

      expect(postedBodies(fetchMock, '/v0/generate-intent')).toEqual([generateRequest(family)])
      const [{ signedData }] = postedBodies(fetchMock, '/v0/submit-intent')
      expect(signedData.payload).toBe(generatedPayload())
      expect(signedData.standard).toBe(family.standard)
      expect(family.signedBy(signedData.payload, signedData)).toBe(family.accountId)
    })

    test('should send the Solana public key with a raw_ed25519 intent', async () => {
      const protocol = createProtocol(await signedInOwner(SOLANA))

      await protocol.swidge(WITHDRAW)

      const [{ signedData }] = postedBodies(fetchMock, '/v0/submit-intent')
      expect(signedData).toEqual({
        standard: 'raw_ed25519',
        payload: generatedPayload(),
        public_key: `ed25519:${SOLANA.address}`,
        signature: `ed25519:${base58.encode(hex.decode(await signMock.mock.results[0].value))}`
      })
    })

    // Red-team F3: the session is opened with the same API key (before s5 it was opened without one).
    test("should send 'X-API-Key' and no Bearer on generate-intent and submit-intent", async () => {
      const protocol = createProtocol(await signedInOwner(EVM, { apiKey: DUMMY_API_KEY }), { apiKey: DUMMY_API_KEY })

      await protocol.swidge(WITHDRAW)

      expect(fetchMock.mock.calls.map(([url, init]) => [url, init.headers])).toEqual([
        [URL_OF.tokens, { Accept: 'application/json', 'X-API-Key': DUMMY_API_KEY }],
        [URL_OF.balances, { Accept: 'application/json', 'X-API-Key': DUMMY_API_KEY, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` }],
        [URL_OF.quote, { Accept: 'application/json', 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` }],
        [URL_OF.generate, { Accept: 'application/json', 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY }],
        [URL_OF.submit, { Accept: 'application/json', 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY }]
      ])
    })

    test.each([
      ["'intents.near' as the verifying contract", { verifying_contract: 'intents.near' }, {}],
      ["'intents.far' as the verifying contract", { verifying_contract: 'intents.far' }, {}],
      ['a deadline one second from now', { deadline: '2026-12-16T12:00:01.000Z' }, {}],
      ["a deadline exactly 'maxIntentLifetimeMs' from now", { deadline: '2026-12-16T12:01:00.000Z' }, { maxIntentLifetimeMs: 60_000 }],
      // Red-team F9: only an empty memo passes now (before s5 'dummy-memo' did).
      ['a transfer with an empty memo', { memo: '' }, {}]
    ])('should sign an intent with %s', async (_, overrides, confidentialBalance) => {
      const intentOf = (quote) => {
        const { memo, ...fields } = overrides
        const payload = spendPayload(quote, EVM.accountId, fields)
        if (memo !== undefined) payload.intents[0].memo = memo
        return payload
      }
      routeSpend({ generateIntent: () => generateIntentResponse(intentOf(liveQuote)) })
      const protocol = createProtocol(await signedInOwner(), { confidentialBalance })

      const result = await protocol.swidge(WITHDRAW)

      const payload = JSON.stringify(intentOf(liveQuote))
      expect(signMock).toHaveBeenCalledWith(payload)
      expect(postedBodies(fetchMock, '/v0/submit-intent')[0].signedData.payload).toBe(payload)
      expect(result.intentHash).toBe(DUMMY_SUBMITTED_INTENT.intentHash)
    })

    test('should sign the exact payload string, with its spacing and key order unchanged', async () => {
      const spaced = (quote) => {
        const transfer = `{ "tokens": { "imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDT_ASSET}": "2000000" }, "receiver_id": "${quote.quote.depositAddress}", "intent": "transfer" }`
        return `{ "verifying_contract": "intents.far", "signer_id": "${EVM.accountId}", "nonce": "${intentNonce(DUMMY_SPEND_QUOTE_DEADLINE)}", "intents": [ ${transfer} ], "deadline": "${DUMMY_SPEND_QUOTE_DEADLINE}" }`
      }
      routeSpend({ generateIntent: () => generateIntentResponse(spaced(liveQuote)) })
      const protocol = createProtocol(await signedInOwner())

      await protocol.swidge(WITHDRAW)

      expect(signMock).toHaveBeenCalledWith(spaced(liveQuote))
      expect(postedBodies(fetchMock, '/v0/submit-intent')[0].signedData.payload).toBe(spaced(liveQuote))
    })

    test('should fall back to the correlation ids of the generation and the quote if 1Click returns none', async () => {
      routeSpend({
        generateIntent: () => ({ intent: { standard: 'erc191', payload: generatedPayload() } }),
        submitIntent: () => ({ intentHash: DUMMY_SUBMITTED_INTENT.intentHash })
      })
      const protocol = createProtocol(await signedInOwner())

      const result = await protocol.swidge(WITHDRAW)

      expect(result.correlationId).toBe(LIVE_QUOTE.correlationId)
    })

    test('should use the correlation id of the generation if the submission returns none', async () => {
      routeSpend({ submitIntent: () => ({ intentHash: DUMMY_SUBMITTED_INTENT.intentHash }) })
      const protocol = createProtocol(await signedInOwner())

      const result = await protocol.swidge(WITHDRAW)

      expect(result.correlationId).toBe(DUMMY_GENERATE_CORRELATION_ID)
    })

    test("should spend with a 'maxNetworkFeeBps' of 0: a spend has no network fee", async () => {
      const protocol = createProtocol(await signedInOwner())

      const result = await protocol.swidge(WITHDRAW, { maxNetworkFeeBps: 0 })

      expect(result).toEqual(spendResult(liveQuote))
    })

    test('should report the status of a spend by its id, the NEAR deposit address', async () => {
      const ID = 'd'.repeat(64)
      routeSpend({ status: () => statusResponse('PROCESSING') })
      const protocol = createProtocol(ownerAccount())

      const status = await protocol.getSwidgeStatus(ID)

      expect(fetchMock).toHaveBeenNthCalledWith(1, `${DUMMY_PROXY_URL}/v0/status?depositAddress=${ID}`, fetchInit('GET'))
      expect(status.status).toBe('pending')
      expect(status.rawStatus).toBe('PROCESSING')
    })

    test('should keep the access token and the signature out of the serialised protocol after a spend', async () => {
      const protocol = createProtocol(await signedInOwner())

      await protocol.swidge(WITHDRAW)

      expect(JSON.stringify(protocol)).toBe('{"_account":{"disposed":false},' +
        `"_config":{"baseUrl":"${DUMMY_PROXY_URL}","quoteSigningPublicKey":"${TEST_SIGNING_PUBLIC_KEY}","retryDelayMs":0,"tokenCacheTtlMs":0},` +
        `"_client":{"baseUrl":"${DUMMY_PROXY_URL}","timeoutMs":15000,"retries":2,"retryDelayMs":0},` +
        '"_referral":"tether-wdk","_authenticated":true,"_feeCaps":{},' +
        `"_quoteSigningPublicKey":"${TEST_SIGNING_PUBLIC_KEY}","_sourceChainCache":{},"_supportUrl":"https://near.com/support"}`)
    })

    describe('the payload verifier', () => {
      const OTHER_ID = '0x1111111111111111111111111111111111111111'

      // From the probes of the red-team review (shielding-redteam.md, F1 and F10).
      /**
       * The hostile payload templates, by name. Each one but 'honest' and
       * 'same-key-in-two-objects' reads with JSON.parse as the honest transfer.
       */
      const HOSTILE_PAYLOADS = loadFixture('confidential/hostile-payloads.json')

      /** Fills a template of hostile-payloads.json with the honest values of a live quote for the EVM owner. */
      function hostilePayload (name, quote) {
        const honest = spendPayload(quote, EVM.accountId)
        const [[token, amount]] = Object.entries(honest.intents[0].tokens)
        const values = { deadline: honest.deadline, nonce: honest.nonce, signer: honest.signer_id, deposit: quote.quote.depositAddress, token, amount }
        return HOSTILE_PAYLOADS[name].replace(/<(\w+)>/g, (_, field) => values[field])
      }

      /** Builds the expected transfer, changed by `edit(payload, quote)`. */
      const changed = (edit) => (quote) => {
        const payload = spendPayload(quote, EVM.accountId)
        return edit(payload, quote) ?? payload
      }

      const TOKEN = `imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDT_ASSET}`

      /** NOW and DUMMY_SPEND_QUOTE_DEADLINE in ns since epoch. */
      const NOW_NS = BigInt(NOW) * 1_000_000n
      const DEADLINE_NS = BigInt(Date.parse(DUMMY_SPEND_QUOTE_DEADLINE)) * 1_000_000n

      /** The nonce of the expected transfer with its deadline field (bytes 9 to 16, u64 little endian) set to `deadlineNs`. */
      function nonceWithDeadline (deadlineNs) {
        const bytes = Buffer.from(intentNonce(DUMMY_SPEND_QUOTE_DEADLINE), 'base64')
        bytes.writeBigUInt64LE(deadlineNs, 9)
        return bytes.toString('base64')
      }

      test.each([
        ['not valid JSON', () => '{"intents":', () => 'the payload is not valid JSON'],
        ['a JSON array, not an object', () => '[]', () => 'the payload is not a JSON object'],
        ['an unexpected payload field', changed(payload => { payload.referral = 'dummy' }), () => 'the payload fields are (deadline, intents, nonce, referral, signer_id, verifying_contract), not (deadline, intents, nonce, signer_id, verifying_contract)'],
        ['a missing payload field', changed(payload => { delete payload.nonce }), () => 'the payload fields are (deadline, intents, signer_id, verifying_contract), not (deadline, intents, nonce, signer_id, verifying_contract)'],
        ['another signer', changed(payload => { payload.signer_id = OTHER_ID }), () => `the signer '${OTHER_ID}' is not this account's owner id '${EVM.accountId}'`],
        ['another verifying contract', changed(payload => { payload.verifying_contract = 'dummy-evil.near' }), () => "the verifying contract 'dummy-evil.near' is not 'intents.near' or 'intents.far'"],
        ['a deadline that is not a date', changed(payload => { payload.deadline = 'dummy-not-a-date' }), () => 'the deadline is not a valid date'],
        ['a deadline as a number', changed(payload => { payload.deadline = 1_797_426_000_000 }), () => 'the deadline is not a valid date'],
        ['a deadline in the past', changed(payload => { payload.deadline = '2026-12-16T11:59:59.000Z' }), () => 'the deadline 2026-12-16T11:59:59.000Z has passed'],
        ['a deadline of now', changed(payload => { payload.deadline = '2026-12-16T12:00:00.000Z' }), () => 'the deadline 2026-12-16T12:00:00.000Z has passed'],
        ['a deadline after the quote deadline', changed(payload => { payload.deadline = '2026-12-19T12:30:00.001Z' }), () => `the deadline 2026-12-19T12:30:00.001Z is after the quote deadline ${DUMMY_SPEND_QUOTE_DEADLINE}`],
        ['a nonce of 31 bytes', changed(payload => { payload.nonce = Buffer.alloc(31, 1).toString('base64') }), () => 'the nonce is not 32 bytes as base64'],
        ['a nonce that is not base64', changed(payload => { payload.nonce = '!dummy-not-base64!' }), () => 'the nonce is not 32 bytes as base64'],
        ['a nonce that is not a string', changed(payload => { payload.nonce = 7 }), () => 'the nonce is not 32 bytes as base64'],
        ['two intents', changed(payload => { payload.intents.push(payload.intents[0]) }), () => 'the payload must hold exactly one intent, not 2'],
        ['no intent', changed(payload => { payload.intents = [] }), () => 'the payload must hold exactly one intent, not 0'],
        ['intents that are not a list', changed(payload => { payload.intents = payload.intents[0] }), () => 'the payload must hold exactly one intent, not none'],
        ['an intent that is not an object', changed(payload => { payload.intents = ['transfer'] }), () => 'the intent is not an object'],
        ['an intent other than a transfer', changed(payload => { payload.intents[0].intent = 'token_diff' }), () => "the intent is 'token_diff', not 'transfer'"],
        ['an unexpected transfer field', changed(payload => { payload.intents[0].msg = 'dummy-call' }), () => 'the transfer has unexpected fields (msg)'],
        ['a memo that is not a string', changed(payload => { payload.intents[0].memo = 7 }), () => 'the transfer memo is not a string'],
        ['a free-text memo', changed(payload => { payload.intents[0].memo = 'anything at all' }), () => "the transfer has the memo 'anything at all': a spend carries no memo"],
        ['a memo of one space', changed(payload => { payload.intents[0].memo = ' ' }), () => "the transfer has the memo ' ': a spend carries no memo"],
        ['an all-zero nonce', changed(payload => { payload.nonce = Buffer.alloc(32).toString('base64') }), () => 'the nonce is not a versioned intents nonce (magic 5628f6c6, version 0)'],
        ['a nonce of the bytes 0 to 31', changed(payload => { payload.nonce = Buffer.from(Array.from({ length: 32 }, (_, index) => index)).toString('base64') }), () => 'the nonce is not a versioned intents nonce (magic 5628f6c6, version 0)'],
        ['a nonce with the magic and version 1', changed(payload => { const bytes = Buffer.from(payload.nonce, 'base64'); bytes[4] = 1; payload.nonce = bytes.toString('base64') }), () => 'the nonce is not a versioned intents nonce (magic 5628f6c6, version 0)'],
        ['a nonce with the last magic byte changed', changed(payload => { const bytes = Buffer.from(payload.nonce, 'base64'); bytes[3] = 0xc7; payload.nonce = bytes.toString('base64') }), () => 'the nonce is not a versioned intents nonce (magic 5628f6c6, version 0)'],
        // Red-team F8: the deadline in the nonce must not be after the payload deadline.
        ['a nonce deadline 1 ms after the payload deadline', changed(payload => { payload.nonce = intentNonce('2026-12-19T12:30:00.001Z') }), () => `the nonce deadline 2026-12-19T12:30:00.001Z is after the payload deadline ${DUMMY_SPEND_QUOTE_DEADLINE}`],
        ['a nonce deadline 1 ns after the payload deadline', changed(payload => { payload.nonce = nonceWithDeadline(DEADLINE_NS + 1n) }), () => `the nonce deadline 2026-12-19T12:30:00.000000001Z is after the payload deadline ${DUMMY_SPEND_QUOTE_DEADLINE}`],
        ['the largest nonce deadline', changed(payload => { payload.nonce = nonceWithDeadline(2n ** 64n - 1n) }), () => `the nonce deadline 2554-07-21T23:34:33.709551615Z is after the payload deadline ${DUMMY_SPEND_QUOTE_DEADLINE}`],
        ['a nonce deadline 1 ns after a payload deadline with a fraction of 9 digits', changed(payload => { payload.deadline = '2026-12-16T12:05:00.123456789Z'; payload.nonce = nonceWithDeadline(NOW_NS + 300_123_456_790n) }), () => 'the nonce deadline 2026-12-16T12:05:00.123456790Z is after the payload deadline 2026-12-16T12:05:00.123456789Z'],
        ['another receiver', changed(payload => { payload.intents[0].receiver_id = 'dummy-other.near' }), (quote) => `the receiver 'dummy-other.near' is not the quote's deposit address '${quote.quote.depositAddress}'`],
        ['a second token', changed(payload => { payload.intents[0].tokens[`imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDC_ASSET}`] = '1' }), () => `the transfer must move exactly one token, '${TOKEN}'`],
        ['no token', changed(payload => { payload.intents[0].tokens = {} }), () => `the transfer must move exactly one token, '${TOKEN}'`],
        ['tokens that are a list', changed(payload => { payload.intents[0].tokens = [[TOKEN, '2000000']] }), () => `the transfer must move exactly one token, '${TOKEN}'`],
        ['the public token instead of the imt token', changed(payload => { payload.intents[0].tokens = { [NEAR_USDT_ASSET]: '2000000' } }), () => `the transfer must move exactly one token, '${TOKEN}'`],
        ['another treasury', changed(payload => { payload.intents[0].tokens = { [`imt:${'0'.repeat(64)}:${NEAR_USDT_ASSET}`]: '2000000' } }), () => `the transfer must move exactly one token, '${TOKEN}'`],
        ['another asset', changed(payload => { payload.intents[0].tokens = { [`imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDC_ASSET}`]: '2000000' } }), () => `the transfer must move exactly one token, '${TOKEN}'`],
        ['another amount', changed(payload => { payload.intents[0].tokens[TOKEN] = '2000001' }), () => "the transfer amount '2000001' is not the quoted input '2000000'"],
        ['the amount as a number', changed(payload => { payload.intents[0].tokens[TOKEN] = 2000000 }), () => "the transfer amount '2000000' is not the quoted input '2000000'"]
      ])('should refuse a payload with %s, and sign nothing', async (_, build, problem) => {
        routeSpend({ generateIntent: () => generateIntentResponse(build(liveQuote)) })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          correlationId: DUMMY_GENERATE_CORRELATION_ID,
          message: `The intent 1Click generated for this spend is not the expected transfer: ${problem(liveQuote)} (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        }))
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test.each([
        ['intents.near', 'intents.far'],
        ['intents.far', 'intents.near']
      ])("should refuse a payload for another contract once 'verifyingContracts' pins '%s', and sign nothing", async (pinned, other) => {
        routeSpend({ generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId, { verifying_contract: other })) })
        const protocol = createProtocol(await signedInOwner(), { confidentialBalance: { verifyingContracts: [pinned] } })

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the verifying contract '${other}' is not '${pinned}' (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test.each(['intents.near', 'intents.far'])("should sign a payload for '%s' once 'verifyingContracts' pins it", async (pinned) => {
        routeSpend({ generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId, { verifying_contract: pinned })) })
        const protocol = createProtocol(await signedInOwner(), { confidentialBalance: { verifyingContracts: [pinned] } })

        const result = await protocol.swidge(WITHDRAW)

        expect(result).toEqual(spendResult(liveQuote))
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(JSON.stringify(spendPayload(liveQuote, EVM.accountId, { verifying_contract: pinned })))
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
      })

      test("should refuse a deadline beyond a configured 'maxIntentLifetimeMs', and sign nothing", async () => {
        routeSpend({ generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId, { deadline: '2026-12-16T12:01:00.001Z' })) })
        const protocol = createProtocol(await signedInOwner(), { confidentialBalance: { maxIntentLifetimeMs: 60_000 } })

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the deadline 2026-12-16T12:01:00.001Z is more than 60000 ms from now (the 'confidentialBalance.maxIntentLifetimeMs' cap) (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test("should refuse an intent dated at the quote deadline with a 'maxIntentLifetimeMs' of 600000, and sign nothing", async () => {
        const protocol = createProtocol(await signedInOwner(), { confidentialBalance: { maxIntentLifetimeMs: 600_000 } })

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the deadline ${DUMMY_SPEND_QUOTE_DEADLINE} is more than 600000 ms from now (the 'confidentialBalance.maxIntentLifetimeMs' cap) (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      /** A quote deadline 100 hours from now: later than the 96-hour default cap. */
      const DUMMY_LONG_QUOTE_DEADLINE = '2026-12-20T16:00:00.000Z'

      /** Routes live quotes with DUMMY_LONG_QUOTE_DEADLINE, and the expected transfer with `deadline`. */
      function routeLongQuote (deadline) {
        routeSpend({
          quote: (request) => (liveQuote = quoteResponse(request, { depositAddress: nextSpendDepositAddress(), quote: { deadline: DUMMY_LONG_QUOTE_DEADLINE } })),
          generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId, { deadline }))
        })
      }

      /** DUMMY_LONG_QUOTE_DEADLINE in unix seconds. */
      const LONG_QUOTE_EXPIRY = 1_797_782_400

      test.each([
        ['exactly 96 hours from now (the default cap)', '2026-12-20T12:00:00.000Z', {}],
        ['exactly 96 hours from now, with a fraction of 9 digits', '2026-12-20T12:00:00.000000000Z', {}],
        ["exactly 96 hours from now, with the largest 'maxIntentLifetimeMs' (345600000)", '2026-12-20T12:00:00.000Z', { maxIntentLifetimeMs: 345_600_000 }]
      ])('should sign an intent with a deadline %s, before a later quote deadline', async (_, deadline, confidentialBalance) => {
        routeLongQuote(deadline)
        const protocol = createProtocol(await signedInOwner(), { confidentialBalance })

        const result = await protocol.swidge(WITHDRAW)

        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(JSON.stringify(spendPayload(liveQuote, EVM.accountId, { deadline })))
        expect(result).toEqual(spendResult(liveQuote, { expiry: LONG_QUOTE_EXPIRY }))
      })

      test.each([
        ['1 ms', '2026-12-20T12:00:00.001Z'],
        // A fraction finer than a millisecond reads as the next millisecond.
        ['1 ns', '2026-12-20T12:00:00.000000001Z']
      ])('should refuse a deadline %s more than 96 hours from now, before a later quote deadline, and sign nothing', async (_, deadline) => {
        routeLongQuote(deadline)
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the deadline ${deadline} is more than 345600000 ms from now (the 'confidentialBalance.maxIntentLifetimeMs' cap) (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      // Not after, rather than equal: an earlier nonce deadline from 1Click does not break spends.
      test.each([
        ['1 ns before the payload deadline', () => DEADLINE_NS - 1n, DUMMY_SPEND_QUOTE_DEADLINE],
        ['1 hour before the payload deadline', () => DEADLINE_NS - 3_600_000_000_000n, DUMMY_SPEND_QUOTE_DEADLINE],
        ['equal to a payload deadline with a fraction of 9 digits', () => NOW_NS + 300_123_456_789n, '2026-12-16T12:05:00.123456789Z']
      ])('should sign an intent with a nonce deadline %s', async (_, deadlineNs, deadline) => {
        const intentOf = (quote) => spendPayload(quote, EVM.accountId, { deadline, nonce: nonceWithDeadline(deadlineNs()) })
        routeSpend({ generateIntent: () => generateIntentResponse(intentOf(liveQuote)) })
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge(WITHDRAW)

        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(JSON.stringify(intentOf(liveQuote)))
        expect(result).toEqual(spendResult(liveQuote))
      })

      // Red-team F1: the payloads of hostile-payloads.json repeat a key; the last copy of each is
      // honest, so JSON.parse alone reads the expected transfer.
      test('should sign the honest payload of the hostile payload fixtures', async () => {
        routeSpend({ generateIntent: () => generateIntentResponse(hostilePayload('honest', liveQuote)) })
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge(WITHDRAW)

        expect(result).toEqual(spendResult(liveQuote))
        expect(signMock).toHaveBeenCalledWith(hostilePayload('honest', liveQuote))
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
      })

      test.each([
        ['intents', 'duplicate-intents', 'intents'],
        ['intent', 'duplicate-intent', 'intent'],
        ['receiver_id', 'duplicate-receiver_id', 'receiver_id'],
        ['receiver_id (with an escaped quote in the first copy)', 'duplicate-nested-escaped', 'receiver_id'],
        ['signer_id', 'duplicate-signer_id', 'signer_id'],
        ['tokens', 'duplicate-tokens', 'tokens'],
        ['the token key of the amount', 'duplicate-amount', TOKEN]
      ])('should refuse a payload that repeats %s, although JSON.parse reads the honest transfer, and sign nothing', async (_, name, key) => {
        routeSpend({ generateIntent: () => generateIntentResponse(hostilePayload(name, liveQuote)) })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the payload repeats the key '${key}' in one object (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        }))
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      // Red-team F10: the bytes around the object and '\u' escapes, which JSON.parse reads as the
      // honest transfer.
      test.each([
        ['whitespace after the closing brace', 'trailing-whitespace', 'the payload has bytes before its opening brace or after its closing brace'],
        ['whitespace before the opening brace', 'leading-whitespace', 'the payload has bytes before its opening brace or after its closing brace'],
        ["a '\\u' escape in a value", 'unicode-escaped-value', "the payload writes a character as a '\\u' escape"],
        ["a '\\u' escape in a key", 'unicode-escaped-key', "the payload writes a character as a '\\u' escape"]
      ])('should refuse a payload with %s, although JSON.parse reads the honest transfer, and sign nothing', async (_, name, problem) => {
        routeSpend({ generateIntent: () => generateIntentResponse(hostilePayload(name, liveQuote)) })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: ${problem} (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        }))
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      // Red-team F7: only the strict RFC 3339 UTC form; Date.parse accepts all of these.
      test.each([
        ['an RFC 1123 date', 'Wed, 16 Dec 2026 12:05:00 GMT'],
        ['a date without a zone', '2026-12-16T12:05:00.000'],
        ['a zero offset instead of Z', '2026-12-16T12:05:00.000+00:00'],
        ['another offset', '2026-12-16T13:05:00.000+01:00'],
        ['a lowercase z', '2026-12-16T12:05:00.000z'],
        ['a space instead of T', '2026-12-16 12:05:00.000Z'],
        ['hour 24', '2026-12-16T24:00:00Z'],
        ['a second of 60', '2026-12-16T12:04:60Z'],
        ['a day that does not exist', '2026-11-31T12:05:00Z'],
        ['a fraction of 10 digits', '2026-12-16T12:05:00.0000000000Z'],
        ['an empty fraction', '2026-12-16T12:05:00.Z'],
        ['a date only', '2026-12-17']
      ])('should refuse a deadline written as %s, and sign nothing', async (_, deadline) => {
        routeSpend({ generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId, { deadline })) })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the deadline is not a valid date (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test.each([
        ['without a fraction', '2026-12-16T12:05:00Z'],
        ['with a fraction of 1 digit', '2026-12-16T12:05:00.5Z'],
        ['with a fraction of 9 digits', '2026-12-16T12:05:00.123456789Z']
      ])('should sign an intent with a strict RFC 3339 UTC deadline %s', async (_, deadline) => {
        routeSpend({ generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId, { deadline })) })
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge(WITHDRAW)

        expect(result).toEqual(spendResult(liveQuote))
        expect(signMock).toHaveBeenCalledWith(JSON.stringify(spendPayload(liveQuote, EVM.accountId, { deadline })))
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
      })

      test('should not count one key in two different objects as repeated', async () => {
        routeSpend({ generateIntent: () => generateIntentResponse(hostilePayload('same-key-in-two-objects', liveQuote)) })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the payload fields are (deadline, extra, intents, nonce, signer_id, verifying_contract), not (deadline, intents, nonce, signer_id, verifying_contract) (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        }))
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test('should refuse an intent for another signing standard, and sign nothing', async () => {
        routeSpend({ generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId), 'nep413') })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the signing standard is 'nep413', not 'erc191' (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should refuse without a correlation id if 1Click returned none', async () => {
        routeSpend({ generateIntent: () => ({ intent: { standard: 'erc191', payload: '[]' } }) })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          correlationId: undefined,
          message: 'The intent 1Click generated for this spend is not the expected transfer: the payload is not a JSON object. Nothing was signed. The quote is marked used: request a new quote.'
        })
      })

      test('should keep the deposit address of a refused intent marked used', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextSpendDepositAddress()
        routeSpend({
          quote: (request) => (liveQuote = quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS })),
          generateIntent: () => generateIntentResponse('[]')
        })
        const protocol = createProtocol(await signedInOwner())
        await expect(protocol.swidge(WITHDRAW)).rejects.toBeInstanceOf(ConfidentialSwapError)

        await expectRejection(protocol.swidge(WITHDRAW), QuoteAlreadyUsedError, {
          reason: 'QUOTE_ALREADY_USED',
          message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
        })
        expect(postedBodies(fetchMock, '/v0/generate-intent')).toEqual([{ type: 'swap_transfer', standard: 'erc191', signerId: EVM.accountId, depositAddress: DUMMY_DEPOSIT_ADDRESS }])
        expect(signMock).not.toHaveBeenCalled()
      })
    })

    describe('the balance check', () => {
      test("should throw a SwidgeError 'INSUFFICIENT_TOKEN_BALANCE' before the live quote if the balance is short", async () => {
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge({ ...WITHDRAW, fromTokenAmount: 5_000_001n }), SwidgeError, {
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: "The NEAR Confidential Balance holds 5000000 of 'nep141:usdt.tether-token.near' (USDT), less than the 5000001 to spend. Nothing was quoted or signed."
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances])
        expect(signMock).not.toHaveBeenCalled()
      })

      test("should throw a SwidgeError 'INSUFFICIENT_TOKEN_BALANCE' for a token the balance does not hold", async () => {
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge({ ...PRIVATE_SWAP, fromToken: NEAR_USDC_ASSET, toToken: NEAR_USDT_ASSET }), SwidgeError, {
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: `The NEAR Confidential Balance holds 0 of '${NEAR_USDC_ASSET}' (USDC), less than the 2000000 to spend. Nothing was quoted or signed.`
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances])
      })

      test('should spend exactly the whole balance of a token', async () => {
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge({ ...WITHDRAW, fromTokenAmount: 5_000_000n })

        expect(result).toEqual(spendResult(liveQuote, { fromTokenAmount: 5_000_000n, minAmountIn: 5_000_000n }))
      })

      test("should throw a ConfidentialSwapError 'CONFIDENTIAL_SESSION_REQUIRED' without a session, before the balance read", async () => {
        const protocol = createProtocol(ownerAccount())

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_SESSION_REQUIRED',
          message: `There is no NEAR Confidential Balance session for this base url and API key.${ENSURE_HINT} Nothing was sent.`,
          reauth: { ownerId: EVM.accountId, family: 'evm' }
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens])
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should renew a session that does not cover the whole spend (10 minutes) before the balance read, without a signature', async () => {
        // A fetch of its own: the token list it caches at the later time stays out of the other tests.
        const protocol = createProtocol(await signedInOwner(), { fetch: (url, init) => fetchMock(url, init) })
        signMock.mockClear()
        jest.setSystemTime(INSIDE_SPEND_MARGIN)

        const result = await protocol.swidge(WITHDRAW)

        expect(result).toEqual(spendResult(liveQuote, { expiry: EXPIRY_INSIDE_SPEND_MARGIN }))
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.refresh, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
        expect(fetchMock).toHaveBeenNthCalledWith(3, URL_OF.balances, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
        // The one signature is the spend's.
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(JSON.stringify(spendPayload(liveQuote, EVM.accountId)))
      })

      describe('with the token lifetimes measured on mainnet (2026-12-18: access 900 s, refresh 604800 s)', () => {
        const DUMMY_LIVE_AUTH = { ...loadFixture('confidential/auth-response.json'), expiresIn: 900, refreshExpiresIn: 604_800 }

        test('should spend with a fresh 15-minute token, with no renewal', async () => {
          routeSpend({ auth: () => jsonResponse(DUMMY_LIVE_AUTH, 201) })
          const protocol = createProtocol(await signedInOwner(), { fetch: (url, init) => fetchMock(url, init) })

          const result = await protocol.swidge(WITHDRAW)

          expect(result).toEqual(spendResult(liveQuote))
          expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
          expect(signMock).toHaveBeenCalledTimes(1)
          expect(signMock).toHaveBeenCalledWith(JSON.stringify(spendPayload(liveQuote, EVM.accountId)))
        })

        test('should renew a 15-minute token with under 10 minutes left before the balance read, and spend without a sign-in', async () => {
          routeSpend({ auth: () => jsonResponse(DUMMY_LIVE_AUTH, 201) })
          const protocol = createProtocol(await signedInOwner(), { fetch: (url, init) => fetchMock(url, init) })
          jest.setSystemTime(NOW + 300_001)

          const result = await protocol.swidge(WITHDRAW)

          // The expiry of a quote requested at NOW + 300_001 ms: + 30 minutes + 72 hours, in unix seconds.
          expect(result).toEqual(spendResult(liveQuote, { expiry: 1_797_683_700 }))
          expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.refresh, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
          expect(fetchMock).toHaveBeenNthCalledWith(3, URL_OF.balances, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
          expect(signMock).toHaveBeenCalledTimes(1)
          expect(signMock).toHaveBeenCalledWith(JSON.stringify(spendPayload(liveQuote, EVM.accountId)))
        })
      })

      test('should use renewed tokens shorter than the spend window as they are, renewing before the balance read, the live quote and generate-intent, and never sign in', async () => {
        routeSpend({ refresh: () => jsonResponse({ accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 120 }, 201) })
        const protocol = createProtocol(await signedInOwner(), { fetch: (url, init) => fetchMock(url, init) })
        jest.setSystemTime(INSIDE_SPEND_MARGIN)

        const result = await protocol.swidge(WITHDRAW)

        expect(result).toEqual(spendResult(liveQuote, { expiry: EXPIRY_INSIDE_SPEND_MARGIN }))
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.refresh, URL_OF.balances, URL_OF.refresh, URL_OF.quote, URL_OF.refresh, URL_OF.generate, URL_OF.submit])
        // The one signature is the spend's: a short server lifetime never asks for a sign-in.
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(JSON.stringify(spendPayload(liveQuote, EVM.accountId)))
      })

      test("should throw a ConfidentialSwapError 'CONFIDENTIAL_SESSION_EXPIRED' with reauth before the balance read if the session cannot be renewed, with nothing quoted or signed", async () => {
        routeSpend({ refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401) })
        const protocol = createProtocol(await signedInOwner(), { fetch: (url, init) => fetchMock(url, init) })
        signMock.mockClear()
        jest.setSystemTime(NOW + 3_600_000 - 29_000)

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          message: `1Click refused to renew the NEAR Confidential Balance session (HTTP 401).${ENSURE_HINT} Nothing was sent.`,
          reauth: { ownerId: EVM.accountId, family: 'evm' }
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.refresh])
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should stop before generate-intent, with nothing signed, if the session no longer covers the spend and cannot be renewed', async () => {
        const start = NOW + 3_000_000
        routeSpend({
          // The live quote takes long enough for the session to near its expiry.
          quote: (request) => { jest.setSystemTime(start + 400_000); return spendQuote(request) },
          refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401)
        })
        const protocol = createProtocol(await signedInOwner(), { fetch: (url, init) => fetchMock(url, init) })
        signMock.mockClear()
        jest.setSystemTime(start)

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          message: `1Click refused to renew the NEAR Confidential Balance session (HTTP 401).${ENSURE_HINT} Nothing was signed; the live quote is not used (get a new one after the sign-in).`,
          reauth: { ownerId: EVM.accountId, family: 'evm' }
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.refresh])
        expect(signMock).not.toHaveBeenCalled()
      })

      test("should renew the session once if 1Click refuses it on the balance read, and throw 'CONFIDENTIAL_SESSION_EXPIRED' with reauth if it refuses the renewed one too, with nothing quoted or signed", async () => {
        routeSpend({ balances: () => jsonResponse({ message: 'dummy-unauthorized' }, 401) })
        const protocol = createProtocol(await signedInOwner())
        signMock.mockClear()

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          status: 401,
          message: `1Click no longer accepts the NEAR Confidential Balance session, even renewed.${ENSURE_HINT} The request was refused.`,
          reauth: { ownerId: EVM.accountId, family: 'evm' }
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.refresh, URL_OF.balances])
        expect(signMock).not.toHaveBeenCalled()
      })

      test("should throw a ConfidentialSwapError 'CONFIDENTIAL_AUTH_REJECTED' if 1Click refuses the sign-in of the balance read, with 'cacheSession' false", async () => {
        routeSpend({ auth: () => jsonResponse({ message: 'signature verification failed' }, 401) })
        const protocol = createProtocol(ownerAccount(), { confidentialBalance: { cacheSession: false } })

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_AUTH_REJECTED',
          message: '1Click refused the signed NEAR Confidential Balance authentication (signature verification failed). No session was opened.' +
            " The nonce salt may be stale (a wrong 'confidentialBalance.nonceSalt', or intents.near rotated its salt: sign in again to read it anew), or intents.near does not know the signer's public key or has locked the account."
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, NEAR_RPC_URL, `${DUMMY_PROXY_URL}/v0/auth/authenticate`])
      })

      test("should throw a ProviderError 'NONCE_SALT_READ_FAILED' if the salt of intents.near cannot be read for the sign-in, with 'cacheSession' false, and sign and quote nothing", async () => {
        routeSpend({ nearRpc: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
        const protocol = createProtocol(ownerAccount(), { confidentialBalance: { cacheSession: false } })

        await expectRejection(protocol.swidge(WITHDRAW), ProviderError, {
          reason: 'NONCE_SALT_READ_FAILED',
          message: 'Could not read the current nonce salt of intents.near from the NEAR RPC ' +
            '(https://rpc.fastnear.com: HTTP 503, then HTTP 503; https://rpc.mainnet.near.org: HTTP 503, then HTTP 503). Nothing was signed. ' +
            "Retry later, set 'confidentialBalance.nearRpcUrl' to another NEAR RPC, or set 'confidentialBalance.nonceSalt'."
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, NEAR_RPC_URL, NEAR_RPC_URL, NEAR_RPC_FALLBACK_URL, NEAR_RPC_FALLBACK_URL])
        expect(signMock).not.toHaveBeenCalled()
        expectNoChainActivity()
      })

      test("should sign in for the balance read and quote with that token, with 'cacheSession' false", async () => {
        const account = ownerAccount()
        const protocol = createProtocol(account, { confidentialBalance: { cacheSession: false } })

        const result = await protocol.swidge(WITHDRAW)

        expect(fetchedUrls()).toEqual([URL_OF.tokens, NEAR_RPC_URL, `${DUMMY_PROXY_URL}/v0/auth/authenticate`, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
        expect(fetchMock).toHaveBeenNthCalledWith(5, URL_OF.quote, fetchInit('POST', { body: withdrawRequest({ dry: false }), bearer: DUMMY_ACCESS_TOKEN }))
        expect(signMock.mock.calls).toEqual([[signInPayload(EVM.accountId)], [generatedPayload()]])
        expect(randomBytesMock).toHaveBeenCalledTimes(1)
        expect(randomBytesMock).toHaveBeenCalledWith(7) // the random bytes of the sign-in nonce
        expect(result).toEqual(spendResult(liveQuote))
      })
    })

    describe('the live quote checks', () => {
      test("should throw a QuoteVerificationError 'INVALID_DEPOSIT_ADDRESS' for a deposit address that is not a NEAR account", async () => {
        routeSpend({ quote: (request) => quoteResponse(request, { depositAddress: 'Dummy-Not-A-Near-Account!' }) })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), QuoteVerificationError, {
          reason: 'INVALID_DEPOSIT_ADDRESS',
          message: `Unusable 1Click quote: the deposit address 'Dummy-Not-A-Near-Account!' is not a valid 'near' address. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent.`
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
      })

      test("should throw a QuoteVerificationError 'INVALID_RESPONSE' for a quote with a deposit memo", async () => {
        routeSpend({ quote: (request) => quoteResponse(request, { depositAddress: nextSpendDepositAddress(), quote: { depositMemo: 'dummy-memo' } }) })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), QuoteVerificationError, {
          reason: 'INVALID_RESPONSE',
          message: `Unusable 1Click quote: the spend quote has a deposit memo, which the signed transfer cannot carry. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent.`
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
      })

      test("should throw a QuoteExpiredError 'QUOTE_EXPIRED' for a live quote past its deadline", async () => {
        routeSpend({ quote: (request) => quoteResponse(request, { depositAddress: nextSpendDepositAddress(), quote: { deadline: '2026-12-16T11:00:00.000Z' } }) })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), QuoteExpiredError, {
          reason: 'QUOTE_EXPIRED',
          message: `The 1Click quote expired at 2026-12-16T11:00:00.000Z. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent; request a new quote.`
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
      })

      // Mainnet T4: the intent deadline is about 72 hours out, so 'maxQuoteAgeMs', not the intent
      // deadline, keeps the quoted price fresh. A caller may set it shorter than the default.
      test.each([
        ['the default', {}, 121_000, "121 s old, more than 'maxQuoteAgeMs' (120000 ms)"],
        ['a shorter', { maxQuoteAgeMs: 30_000 }, 31_000, "31 s old, more than 'maxQuoteAgeMs' (30000 ms)"]
      ])("should throw a QuoteExpiredError 'QUOTE_STALE' if the quote grew older than %s 'maxQuoteAgeMs' while the intent was generated, and sign nothing", async (_, config, ageMs, age) => {
        routeSpend({
          generateIntent: () => {
            jest.setSystemTime(NOW + ageMs)
            return generateIntentResponse(spendPayload(liveQuote, EVM.accountId))
          }
        })
        const protocol = createProtocol(await signedInOwner(), config)

        await expectRejection(protocol.swidge(WITHDRAW), QuoteExpiredError, {
          reason: 'QUOTE_STALE',
          message: `The 1Click quote is ${age}. (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent; request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test("should throw a QuoteExpiredError 'QUOTE_STALE' before the intent for a spend quote signed more than 'maxQuoteAgeMs' ago", async () => {
        routeSpend({ quote: (request) => (liveQuote = quoteResponse(request, { depositAddress: nextSpendDepositAddress(), timestamp: new Date(NOW - 121_000).toISOString() })) })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), QuoteExpiredError, {
          reason: 'QUOTE_STALE',
          message: `The 1Click quote is 121 s old, more than 'maxQuoteAgeMs' (120000 ms). (correlationId: ${LIVE_QUOTE.correlationId}) Nothing was sent; request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
      })

      test('should throw a QuoteAlreadyUsedError for a deposit address this process already used, before the intent', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextSpendDepositAddress()
        routeSpend({ quote: (request) => (liveQuote = quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS })) })
        const protocol = createProtocol(await signedInOwner())
        await protocol.swidge(WITHDRAW)
        fetchMock.mockClear()
        signMock.mockClear()

        await expectRejection(protocol.swidge(WITHDRAW), QuoteAlreadyUsedError, {
          reason: 'QUOTE_ALREADY_USED',
          message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
        expect(signMock).not.toHaveBeenCalled()
      })

      test("should throw a SwidgeError 'COULD_NOT_MET_THRESHOLD' before the intent if the quoted min. output is below 'minAmountOut'", async () => {
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge({ ...WITHDRAW, minAmountOut: 5_000_000n }), SwidgeError, {
          reason: 'COULD_NOT_MET_THRESHOLD',
          message: "The quoted minimum output 4944241 is below the 'minAmountOut' option 5000000."
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
      })

      test("should throw a MaximumFeeExceededError before the intent if the protocol fee exceeds 'maxProtocolFeeBps'", async () => {
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW, { maxProtocolFeeBps: 1 }), MaximumFeeExceededError, {
          message: "The protocol fee (26.51 bps of the input) exceeds 'maxProtocolFeeBps' (1 bps). Nothing was sent."
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
      })

      test("should never ask the live quote again if 1Click refuses its token: renew the session for the next attempt (no signature) and throw 'CONFIDENTIAL_SESSION_EXPIRED' with reauth", async () => {
        routeSpend({ quote: () => jsonResponse({ message: 'User authentication is required for confidential intent quotes' }, 401) })
        const account = await signedInOwner()
        const protocol = createProtocol(account)
        signMock.mockClear()

        await expectRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_SESSION_EXPIRED',
          message: `1Click did not accept the NEAR Confidential Balance session for this quote (User authentication is required for confidential intent quotes).${ENSURE_HINT} Nothing was signed or sent, and the live quote was not asked again (each one opens a deposit address).`,
          reauth: { ownerId: EVM.accountId, family: 'evm' }
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.refresh])
        expect(fetchMock).toHaveBeenLastCalledWith(URL_OF.refresh, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should read the balance with the session renewed after a refused live quote, without a signature', async () => {
        routeSpend({ quote: () => jsonResponse({ message: 'User authentication is required for confidential intent quotes' }, 401) })
        const protocol = createProtocol(await signedInOwner())
        // The refused live quote renews the session for the next attempt.
        await protocol.swidge(WITHDRAW).catch(() => {})
        fetchMock.mockClear()
        signMock.mockClear()
        routeSpend()

        const balances = await protocol.getConfidentialBalances()

        expect(balances).toEqual([
          { token: NEAR_USDT_ASSET, amount: 5_000_000n },
          { token: ARB_USDC_ASSET, amount: 1_250_000n }
        ])
        expectFetchCalls([URL_OF.balances, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN })])
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should not retry the live quote on a server error', async () => {
        routeSpend({ quote: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
        const protocol = createProtocol(await signedInOwner(), { retries: 3 })

        await expectRejection(protocol.swidge(WITHDRAW), OneClickApiError, {
          reason: 'INTERNAL_SERVER_ERROR',
          message: '1Click API POST /v0/quote failed with HTTP 500: dummy-internal-error.'
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
      })
    })

    describe('the intent generation', () => {
      test('should not retry generate-intent on a server error, and sign nothing', async () => {
        routeSpend({ generateIntent: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
        const protocol = createProtocol(await signedInOwner(), { retries: 3 })

        await expectRejection(protocol.swidge(WITHDRAW), OneClickApiError, {
          reason: 'INTERNAL_SERVER_ERROR',
          message: '1Click API POST /v0/generate-intent failed with HTTP 500: dummy-internal-error.'
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should throw a OneClickRequestError if 1Click rejects the generation', async () => {
        routeSpend({ generateIntent: () => jsonResponse({ message: 'dummy-quote-not-found' }, 400) })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), OneClickRequestError, {
          status: 400,
          message: '1Click API rejected POST /v0/generate-intent (HTTP 400): dummy-quote-not-found'
        })
        expect(signMock).not.toHaveBeenCalled()
      })

      test.each([
        ['no intent', { correlationId: DUMMY_GENERATE_CORRELATION_ID }],
        ['a payload that is not a string', { intent: { standard: 'erc191', payload: { intents: [] } } }]
      ])("should throw a OneClickApiError 'INVALID_RESPONSE' for a generation with %s", async (_, body) => {
        routeSpend({ generateIntent: () => body })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(WITHDRAW), OneClickApiError, {
          reason: 'INVALID_RESPONSE',
          message: '1Click API POST /v0/generate-intent returned a malformed response: expected an intent with a string standard and payload.'
        })
        expect(signMock).not.toHaveBeenCalled()
      })
    })

    describe('the signature', () => {
      test("should throw a SwidgeError 'POLICY_VIOLATION' if a wallet policy denies it, and submit nothing", async () => {
        const protocol = createProtocol(await signedInOwner())
        signMock.mockRejectedValue(new PolicyViolationError('dummy-policy-denied'))

        await expectRejection(protocol.swidge(WITHDRAW), SwidgeError, {
          reason: 'POLICY_VIOLATION',
          message: 'A wallet policy denied the request to sign the NEAR Confidential Balance payload (dummy-policy-denied). Nothing was sent.'
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test("should throw a ProviderError 'INTENT_SIGN_FAILED' if the wallet fails to sign, and submit nothing", async () => {
        const protocol = createProtocol(await signedInOwner())
        signMock.mockRejectedValue(new Error('dummy-sign-failure'))

        await expectRejection(protocol.swidge(WITHDRAW), ProviderError, {
          reason: 'INTENT_SIGN_FAILED',
          message: 'The wallet failed to sign the NEAR Confidential Balance payload (dummy-sign-failure). Nothing was sent.'
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test("should throw a ProviderError 'INTENT_SIGN_FAILED' for a signature in an unexpected format, and submit nothing", async () => {
        const protocol = createProtocol(await signedInOwner())
        signMock.mockResolvedValue(`0x${'11'.repeat(64)}`)

        await expectRejection(protocol.swidge(WITHDRAW), ProviderError, {
          reason: 'INTENT_SIGN_FAILED',
          message: 'The wallet returned a signature in an unexpected format (expected 65 bytes as hex). Nothing was sent.'
        })
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([])
      })

      test('should throw a DisposalError if the account is disposed while the intent is generated, and sign nothing', async () => {
        const account = await signedInOwner()
        routeSpend({
          generateIntent: () => {
            account.disposed = true
            return generateIntentResponse(spendPayload(liveQuote, EVM.accountId))
          }
        })
        const protocol = createProtocol(account)

        await expectRejection(protocol.swidge(WITHDRAW), DisposalError, { message: 'The account has been disposed. Nothing was signed.' })
        expect(signMock).not.toHaveBeenCalled()
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([])
      })
    })

    describe('the submission', () => {
      /**
       * The details every error after the signature of a withdraw carries: the spend's id, deposit
       * address and intent deadline, and the balance read before its live quote (for
       * waitForConfidentialSettlement(error)).
       */
      const details = () => ({
        id: liveQuote.quote.depositAddress,
        depositAddress: liveQuote.quote.depositAddress,
        intentDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
        confidentialBalanceBefore: [{ token: NEAR_USDT_ASSET, amount: 5_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }]
      })

      /** The message of INTENT_OUTCOME_UNKNOWN; `cause` is the message of the original. */
      const unknownMessage = (cause, intentDeadline = DUMMY_SPEND_QUOTE_DEADLINE) => {
        const id = liveQuote.quote.depositAddress
        return `The submission of the signed intent of the NEAR Confidential Balance spend '${id}' failed (${cause}): 1Click may have executed it, or may still execute it until its deadline ${intentDeadline}. Do not request a new quote before the outcome is known: a second spend can execute next to the first. The quote is marked used. Check again with waitForConfidentialSettlement(error) or getSwidgeStatus('${id}') (with the owner signed in); if it is still unresolved, open a ticket at https://near.com/support with the text of error.supportText().`
      }

      /** The message of CONFIDENTIAL_SUBMIT_REJECTED; `refusal` is the HTTP status, the 1Click message and the correlation id. */
      const rejectedMessage = (refusal) => `1Click rejected the signed intent (${refusal}): it was not executed and will not execute, and nothing was spent. It is safe to get a new quote; this one is marked used.`

      // Decision of 2026-12-18 (mainnet T7: HTTP 400 'Signed intent simulation failed', nothing
      // moved, status PENDING_DEPOSIT): 1Click rejects before publishing with 400, 401 or 422.
      /** The message of CONFIDENTIAL_SUBMIT_REJECTED for an authentication refusal (HTTP 401). */
      const authRejectedMessage = (refusal) => `1Click refused the authentication of the submission (${refusal}): the API key or session was not accepted, so 1Click did not accept the signed intent. It was not executed and will not execute, and nothing was spent. Fix the API key or session (for a proxy 'baseUrl', the proxy's credentials) before a new quote; this one is marked used.`

      /** The one submit-intent body of the EVM owner's spend of the live quote: the generated payload and its signature. */
      const submittedBodies = () => {
        const payload = JSON.stringify(spendPayload(liveQuote, EVM.accountId))
        return [{ type: 'swap_transfer', signedData: { standard: 'erc191', payload, signature: toMultiPayloadSignature(EVM.sign(payload)) } }]
      }

      test.each([
        ['Signed intent simulation failed', 400],
        ['signature verification failed', 400],
        ['invalid nonce', 400],
        ['upstream error: signature verification failed after partial execution', 400],
        ['timestamp validation failed', 422]
      ])("should throw a ConfidentialSwapError 'CONFIDENTIAL_SUBMIT_REJECTED' with outcome 'rejected' and rejectedBy 'intent' for '%s' (HTTP %i)", async (apiMessage, status) => {
        routeSpend({ submitIntent: () => jsonResponse({ message: apiMessage, correlationId: 'dummy-rejected-correlation-id' }, status) })
        const protocol = createProtocol(await signedInOwner())

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_SUBMIT_REJECTED',
          outcome: 'rejected',
          rejectedBy: 'intent',
          status,
          apiMessage,
          correlationId: 'dummy-rejected-correlation-id',
          path: '/v0/submit-intent',
          quoteResponse: liveQuote,
          ...details(),
          message: rejectedMessage(`HTTP ${status}: ${apiMessage}, correlationId: dummy-rejected-correlation-id`)
        }))
        expect(error.cause).toBeInstanceOf(OneClickRequestError)
        expect(error.cause.reason).toBeUndefined()
        // A rejection is certain: no support path.
        expect(error.support).toBeUndefined()
        expect(error.supportText).toBeUndefined()
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual(submittedBodies())
      })

      // An authentication refusal stays a rejection (1Click did not accept the intent), but says
      // the credentials were refused, so the app fixes them instead of re-quoting blindly.
      test.each([
        ['Signature verification failed'],
        ['dummy-invalid-api-key']
      ])("should throw a ConfidentialSwapError 'CONFIDENTIAL_SUBMIT_REJECTED' with rejectedBy 'auth' for an HTTP 401 '%s'", async (apiMessage) => {
        routeSpend({ submitIntent: () => jsonResponse({ message: apiMessage, correlationId: 'dummy-rejected-correlation-id' }, 401) })
        const protocol = createProtocol(await signedInOwner())

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_SUBMIT_REJECTED',
          outcome: 'rejected',
          rejectedBy: 'auth',
          status: 401,
          apiMessage,
          correlationId: 'dummy-rejected-correlation-id',
          path: '/v0/submit-intent',
          quoteResponse: liveQuote,
          ...details(),
          message: authRejectedMessage(`HTTP 401: ${apiMessage}, correlationId: dummy-rejected-correlation-id`)
        }))
        expect(error.cause).toBeInstanceOf(OneClickApiError)
        expect(error.cause.reason).toBe('UNAUTHORIZED')
        expect(error.support).toBeUndefined()
        expect(error.supportText).toBeUndefined()
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual(submittedBodies())
      })

      test('should name neither a message nor a correlation id in an authentication refusal without them', async () => {
        routeSpend({ submitIntent: () => jsonResponse({}, 401) })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_SUBMIT_REJECTED',
          rejectedBy: 'auth',
          correlationId: undefined,
          apiMessage: undefined,
          message: authRejectedMessage('HTTP 401')
        }))
      })

      test('should name neither a message nor a correlation id in a rejection without them', async () => {
        routeSpend({ submitIntent: () => jsonResponse({}, 400) })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_SUBMIT_REJECTED',
          outcome: 'rejected',
          rejectedBy: 'intent',
          correlationId: undefined,
          apiMessage: undefined,
          ...details(),
          message: rejectedMessage('HTTP 400')
        }))
      })

      test('should redact the signature from a rejection that echoes it', async () => {
        routeSpend({ submitIntent: (body) => jsonResponse({ message: 'signature verification failed', signature: body.signedData.signature }, 400) })
        const protocol = createProtocol(await signedInOwner())

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ConfidentialSwapError, () => ({ reason: 'CONFIDENTIAL_SUBMIT_REJECTED' }))

        expect(error.body).toBe('{"message":"signature verification failed","signature":"[redacted]"}')
        expect(error.cause.body).toBe('{"message":"signature verification failed","signature":"[redacted]"}')
        expect(error.message).toBe(rejectedMessage('HTTP 400: signature verification failed'))
      })

      test("should throw a ProviderError 'INTENT_OUTCOME_UNKNOWN' with the id and the original as cause on a timeout, without a retry", async () => {
        routeSpend({ submitIntent: () => new Promise(() => {}) })
        const protocol = createProtocol(await signedInOwner(), { timeoutMs: 20 })

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ProviderError, () => ({
          reason: 'INTENT_OUTCOME_UNKNOWN',
          outcome: 'unknown',
          ...details(),
          correlationId: DUMMY_GENERATE_CORRELATION_ID,
          message: unknownMessage('1Click API POST /v0/submit-intent timed out after 20 ms.')
        }))

        expect(error.cause).toBeInstanceOf(OneClickApiError)
        expect(error.cause).toMatchObject({ reason: 'REQUEST_TIMEOUT', path: '/v0/submit-intent' })
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual(submittedBodies())
      })

      test("should name the configured 'supportUrl' in an INTENT_OUTCOME_UNKNOWN message, support and ticket", async () => {
        routeSpend({ submitIntent: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
        const protocol = createProtocol(await signedInOwner(), { supportUrl: 'https://dummy-help.example/support' })

        const SUPPORT_URL = 'https://dummy-help.example/support'
        const CAUSE = '1Click API POST /v0/submit-intent failed with HTTP 500: dummy-internal-error.'

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ProviderError, () => ({
          reason: 'INTENT_OUTCOME_UNKNOWN',
          message: unknownMessage(CAUSE).replace('https://near.com/support', SUPPORT_URL)
        }))

        const id = liveQuote.quote.depositAddress
        const summary = `The submission of the signed intent of the NEAR Confidential Balance spend '${id}' failed (${CAUSE}): 1Click may have executed it, or may still execute it until its deadline ${DUMMY_SPEND_QUOTE_DEADLINE}.`
        expect(error.support).toEqual({
          url: SUPPORT_URL,
          summary,
          ids: {
            swidgeId: id,
            depositAddress: id,
            depositMemo: undefined,
            correlationIds: [liveQuote.correlationId, DUMMY_GENERATE_CORRELATION_ID],
            quoteCorrelationId: liveQuote.correlationId,
            ownerId: EVM.accountId,
            intentHashes: [],
            txHashes: [],
            rawStatus: undefined,
            quoteTimestamp: liveQuote.timestamp,
            quoteDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
            intentDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
            statusUpdatedAt: undefined,
            reportedAt: new Date(NOW).toISOString()
          }
        })
        expect(error.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          `Support page: ${SUPPORT_URL}`,
          '',
          summary,
          '',
          `Swidge id: ${id}`,
          `Deposit address: ${id}`,
          `Quote correlation id: ${liveQuote.correlationId}`,
          `Correlation ids: ${liveQuote.correlationId}, ${DUMMY_GENERATE_CORRELATION_ID}`,
          `NEAR Confidential Balance owner id: ${EVM.accountId}`,
          `Quote issued at: ${liveQuote.timestamp}`,
          `Quote deadline: ${DUMMY_SPEND_QUOTE_DEADLINE}`,
          `Intent deadline: ${DUMMY_SPEND_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
      })

      // Never a rejection on 5xx: the server may have published the intent before it failed.
      test.each([
        ['a server error', () => jsonResponse({ message: 'dummy-internal-error' }, 500), '1Click API POST /v0/submit-intent failed with HTTP 500: dummy-internal-error.', 'INTERNAL_SERVER_ERROR'],
        ['a server error that says the simulation failed', () => jsonResponse({ message: 'Signed intent simulation failed' }, 500), '1Click API POST /v0/submit-intent failed with HTTP 500: Signed intent simulation failed.', 'INTERNAL_SERVER_ERROR'],
        ['a bad gateway', () => jsonResponse({ message: 'dummy-bad-gateway' }, 502), '1Click API POST /v0/submit-intent failed with HTTP 502: dummy-bad-gateway.', 'INTERNAL_SERVER_ERROR'],
        ['a documented message with HTTP 403', () => jsonResponse({ message: 'invalid nonce' }, 403), '1Click API POST /v0/submit-intent failed with HTTP 403: invalid nonce.', 'FORBIDDEN'],
        ['a documented message with HTTP 404', () => jsonResponse({ message: 'signature verification failed' }, 404), '1Click API POST /v0/submit-intent failed with HTTP 404: signature verification failed.', 'NOT_FOUND'],
        ['HTTP 429', () => jsonResponse({ message: 'dummy-rate-limited' }, 429), '1Click API POST /v0/submit-intent failed with HTTP 429: dummy-rate-limited.', 'RATE_LIMITED'],
        ['an answer without an intent hash', () => ({ correlationId: 'dummy-submit-correlation-id' }), '1Click API POST /v0/submit-intent returned a malformed response: expected an intent hash.', 'INVALID_RESPONSE'],
        ['an answer that is not JSON', () => jsonResponse('dummy-not-json'), '1Click API POST /v0/submit-intent returned a malformed response: the body is not valid JSON.', 'INVALID_RESPONSE']
      ])("should throw a ProviderError 'INTENT_OUTCOME_UNKNOWN' with outcome 'unknown' for %s, without a retry", async (_, handler, cause, causeReason) => {
        routeSpend({ submitIntent: handler })
        const protocol = createProtocol(await signedInOwner(), { retries: 3 })

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ProviderError, () => ({
          reason: 'INTENT_OUTCOME_UNKNOWN', outcome: 'unknown', ...details(), message: unknownMessage(cause)
        }))
        expect(error).not.toBeInstanceOf(ConfidentialSwapError)
        expect(error.cause.message).toBe(cause)
        expect(error.cause.reason).toBe(causeReason)
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual(submittedBodies())
      })

      test("should give an 'INTENT_OUTCOME_UNKNOWN' error the support path: the NEAR support page and what support needs, never a signature or token", async () => {
        routeSpend({ submitIntent: () => jsonResponse({ message: 'dummy-internal-error', correlationId: 'dummy-failed-correlation-id' }, 503) })
        const protocol = createProtocol(await signedInOwner())

        const CAUSE = '1Click API POST /v0/submit-intent failed with HTTP 503: dummy-internal-error (correlationId: dummy-failed-correlation-id).'

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ProviderError, () => ({ reason: 'INTENT_OUTCOME_UNKNOWN', message: unknownMessage(CAUSE) }))

        const id = liveQuote.quote.depositAddress
        const summary = `The submission of the signed intent of the NEAR Confidential Balance spend '${id}' failed (${CAUSE}): 1Click may have executed it, or may still execute it until its deadline ${DUMMY_SPEND_QUOTE_DEADLINE}.`
        expect(error.support).toEqual({
          url: 'https://near.com/support',
          summary,
          ids: {
            swidgeId: id,
            depositAddress: id,
            depositMemo: undefined,
            correlationIds: [liveQuote.correlationId, DUMMY_GENERATE_CORRELATION_ID, 'dummy-failed-correlation-id'],
            quoteCorrelationId: liveQuote.correlationId,
            ownerId: EVM.accountId,
            intentHashes: [],
            txHashes: [],
            rawStatus: undefined,
            quoteTimestamp: liveQuote.timestamp,
            quoteDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
            intentDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
            statusUpdatedAt: undefined,
            reportedAt: new Date(NOW).toISOString()
          }
        })
        const ticket = error.supportText()
        expect(ticket).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://near.com/support',
          '',
          summary,
          '',
          `Swidge id: ${id}`,
          `Deposit address: ${id}`,
          `Quote correlation id: ${liveQuote.correlationId}`,
          `Correlation ids: ${liveQuote.correlationId}, ${DUMMY_GENERATE_CORRELATION_ID}, dummy-failed-correlation-id`,
          `NEAR Confidential Balance owner id: ${EVM.accountId}`,
          `Quote issued at: ${liveQuote.timestamp}`,
          `Quote deadline: ${DUMMY_SPEND_QUOTE_DEADLINE}`,
          `Intent deadline: ${DUMMY_SPEND_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
        const signature = postedBodies(fetchMock, '/v0/submit-intent')[0].signedData.signature
        for (const secret of [signature, liveQuote.signature, DUMMY_ACCESS_TOKEN, DUMMY_API_KEY]) {
          expect(ticket).not.toContain(secret)
          expect(JSON.stringify(error.support)).not.toContain(secret)
        }
        expect(Object.keys(error)).not.toContain('supportText')
      })

      test("should keep the correlation id of a failed submission on an 'INTENT_OUTCOME_UNKNOWN' error", async () => {
        routeSpend({ submitIntent: () => jsonResponse({ message: 'dummy-internal-error', correlationId: 'dummy-failed-correlation-id' }, 503) })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ProviderError, () => ({
          reason: 'INTENT_OUTCOME_UNKNOWN',
          correlationId: 'dummy-failed-correlation-id',
          message: unknownMessage('1Click API POST /v0/submit-intent failed with HTTP 503: dummy-internal-error (correlationId: dummy-failed-correlation-id).')
        }))
      })

      // Mainnet T4: the signed intent can run until its deadline, about 72 hours: say when.
      test.each([
        ['CONFIDENTIAL_SUBMIT_REJECTED', () => jsonResponse({ message: 'invalid nonce' }, 400), ConfidentialSwapError, () => rejectedMessage('HTTP 400: invalid nonce')],
        ['INTENT_OUTCOME_UNKNOWN', () => jsonResponse({ message: 'dummy-internal-error' }, 500), ProviderError, (deadline) => unknownMessage('1Click API POST /v0/submit-intent failed with HTTP 500: dummy-internal-error.', deadline)]
      ])("should carry the payload deadline as 'intentDeadline' on a '%s' error, as the payload writes it", async (reason, handler, ErrorClass, messageOf) => {
        const DUMMY_INTENT_DEADLINE = '2026-12-16T12:05:00.123456789Z'
        routeSpend({
          generateIntent: () => generateIntentResponse(spendPayload(liveQuote, EVM.accountId, { deadline: DUMMY_INTENT_DEADLINE })),
          submitIntent: handler
        })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(WITHDRAW), ErrorClass, () => ({
          reason, ...details(), intentDeadline: DUMMY_INTENT_DEADLINE, message: messageOf(DUMMY_INTENT_DEADLINE)
        }))
      })

      test("should throw a ProviderError 'INTENT_OUTCOME_UNKNOWN' on a network error, with the signature scrubbed from the cause", async () => {
        routeSpend({ submitIntent: (body) => { throw new TypeError(`dummy-socket-closed ${body.signedData.signature}`) } })
        const protocol = createProtocol(await signedInOwner())

        const error = await expectSettledRejection(protocol.swidge(WITHDRAW), ProviderError, () => ({
          reason: 'INTENT_OUTCOME_UNKNOWN', ...details(), message: unknownMessage('1Click API POST /v0/submit-intent could not be reached.')
        }))

        expect(error.cause.cause.message).toBe('dummy-socket-closed [redacted]')
      })

      test('should keep the deposit address marked used after an unknown outcome', async () => {
        const DUMMY_DEPOSIT_ADDRESS = nextSpendDepositAddress()
        routeSpend({
          quote: (request) => (liveQuote = quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS })),
          submitIntent: () => jsonResponse({ message: 'dummy-internal-error' }, 500)
        })
        const protocol = createProtocol(await signedInOwner())
        await expect(protocol.swidge(WITHDRAW)).rejects.toBeInstanceOf(ProviderError)

        await expectRejection(protocol.swidge(WITHDRAW), QuoteAlreadyUsedError, {
          reason: 'QUOTE_ALREADY_USED',
          message: `A deposit was already sent to the 1Click deposit address '${DUMMY_DEPOSIT_ADDRESS}': one quote, one send. Nothing was sent; request a new quote.`
        })
        const payload = JSON.stringify(spendPayload(liveQuote, EVM.accountId))
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{ type: 'swap_transfer', signedData: { standard: 'erc191', payload, signature: toMultiPayloadSignature(EVM.sign(payload)) } }])
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(payload)
      })
    })

    // Red-team F12: one spend per owner at a time.
    describe('concurrent spends', () => {
      /** The gate a held spend waits at, and that spend: both released after each test. */
      let openGate
      let heldSpend

      afterEach(async () => {
        openGate?.()
        await heldSpend?.catch(() => {})
        openGate = undefined
        heldSpend = undefined
      })

      /** Routes generate-intent through a gate that the test (or the clean-up) opens. */
      function gatedSpend () {
        const gate = new Promise(resolve => { openGate = resolve })
        routeSpend({ generateIntent: async () => { await gate; return generateIntentResponse(spendPayload(liveQuote, owner.accountId), owner.standard) } })
        return openGate
      }

      /** Waits until the fetch mock has been called `count` times. */
      async function untilFetched (count) {
        while (fetchMock.mock.calls.length < count) await new Promise(resolve => setImmediate(resolve))
      }

      const SPEND_IN_PROGRESS_MESSAGE = (id) => `Another spend from the NEAR Confidential Balance of '${id}' is in progress in this process: wait for it to settle, then read the balance again. Nothing was quoted or signed.`

      test("should throw a SwidgeError 'SPEND_IN_PROGRESS' for a second spend of the same owner, with zero requests", async () => {
        gatedSpend()
        const account = await signedInOwner()
        heldSpend = createProtocol(account).swidge(WITHDRAW)
        await untilFetched(4) // tokens, balances, quote, generate-intent
        fetchMock.mockClear()

        const second = createProtocol(account).swidge(PRIVATE_SWAP)

        await expectRejection(second, SwidgeError, { reason: 'SPEND_IN_PROGRESS', message: SPEND_IN_PROGRESS_MESSAGE(EVM.accountId) })
        expect(fetchMock).not.toHaveBeenCalled()
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should lock by owner id: a spend through another account object of the same owner is refused', async () => {
        gatedSpend()
        heldSpend = createProtocol(await signedInOwner()).swidge(WITHDRAW)
        await untilFetched(4)
        const otherAccount = await signedInOwner()

        const second = createProtocol(otherAccount).swidge(WITHDRAW)

        await expectRejection(second, SwidgeError, { reason: 'SPEND_IN_PROGRESS', message: SPEND_IN_PROGRESS_MESSAGE(EVM.accountId) })
        expect(fetchMock).not.toHaveBeenCalled()
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should let the first spend finish after a second one of the same owner was refused', async () => {
        const open = gatedSpend()
        const account = await signedInOwner()
        const first = createProtocol(account).swidge(WITHDRAW)
        await untilFetched(4)
        await createProtocol(account).swidge(PRIVATE_SWAP).catch(() => {})

        open()
        const result = await first

        expect(result).toEqual(spendResult(liveQuote))
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(generatedPayload())
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
      })

      test('should release the lock after a spend that succeeded, so the next one runs', async () => {
        const account = await signedInOwner()
        await createProtocol(account).swidge(WITHDRAW)
        const firstQuote = liveQuote

        const result = await createProtocol(account).swidge(WITHDRAW)

        expect(result).toEqual(spendResult(liveQuote))
        expect(signMock).toHaveBeenCalledTimes(2)
        expect(signMock).toHaveBeenNthCalledWith(1, JSON.stringify(spendPayload(firstQuote, EVM.accountId)))
        expect(signMock).toHaveBeenNthCalledWith(2, generatedPayload())
        const SPEND_URLS = [URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit]
        expect(fetchedUrls()).toEqual([...SPEND_URLS, ...SPEND_URLS])
      })

      test('should release the lock after a spend that failed, so the next one runs', async () => {
        routeSpend({ generateIntent: () => generateIntentResponse('[]') })
        const account = await signedInOwner()
        await createProtocol(account).swidge(WITHDRAW).catch(() => {}) // refused intent: tested in the payload verifier
        routeSpend()

        const result = await createProtocol(account).swidge(WITHDRAW)

        expect(result).toEqual(spendResult(liveQuote))
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(generatedPayload())
        expect(fetchedUrls()).toEqual([
          URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate,
          URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit
        ])
      })

      test('should let a spend of another owner run while one is in progress', async () => {
        let open
        const gate = new Promise(resolve => { open = resolve })
        const quoteOf = {}
        routeSpend({
          // Both spends are live at the same time: each intent is built from its owner's quote.
          quote: (request) => (quoteOf[request.refundTo] = spendQuote(request)),
          generateIntent: async (body) => {
            if (body.signerId === SOLANA.accountId) await gate
            return generateIntentResponse(spendPayload(quoteOf[body.signerId], body.signerId), body.standard)
          }
        })
        const first = createProtocol(await signedInOwner(SOLANA)).swidge(WITHDRAW)
        await untilFetched(4)
        const evmAccount = await signedInOwner(EVM)
        signMock.mockImplementation(async (text) => (JSON.parse(text).signer_id === SOLANA.accountId ? SOLANA : EVM).sign(text))

        const second = await createProtocol(evmAccount).swidge(WITHDRAW)
        open()
        const firstResult = await first

        expect(second).toEqual(spendResult(quoteOf[EVM.accountId]))
        expect(firstResult).toEqual(spendResult(quoteOf[SOLANA.accountId]))
        expect(signMock).toHaveBeenCalledTimes(2)
        expect(signMock).toHaveBeenNthCalledWith(1, JSON.stringify(spendPayload(quoteOf[EVM.accountId], EVM.accountId)))
        expect(signMock).toHaveBeenNthCalledWith(2, JSON.stringify(spendPayload(quoteOf[SOLANA.accountId], SOLANA.accountId)))
        // After the EVM sign-in: the whole EVM spend, then the Solana spend's submission.
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit, URL_OF.submit])
      })
    })

    describe('refusals before any request', () => {
      test('should throw an AccountRequiredError without an account', async () => {
        const protocol = createProtocol(undefined)

        await expectRefused(protocol.swidge(WITHDRAW), AccountRequiredError, {
          message: 'swidge() with fromConfidentialBalance requires a wallet account that can sign (not read-only).'
        })
      })

      test('should throw an AccountRequiredError with a read-only account', async () => {
        const protocol = createProtocol(ownerAccount(EVM, WalletAccountReadOnlyEvm))

        await expectRefused(protocol.swidge(WITHDRAW), AccountRequiredError, {
          message: 'swidge() with fromConfidentialBalance requires a wallet account that can sign (not read-only).'
        })
      })

      test('should throw a DisposalError for a disposed account', async () => {
        const account = await signedInOwner()
        account.disposed = true
        const protocol = createProtocol(account)

        await expectRefused(protocol.swidge(WITHDRAW), DisposalError, { message: 'The account has been disposed. Nothing was signed.' })
      })

      test("should throw a ValueError for a negative 'maxProtocolFeeBps'", async () => {
        const protocol = createProtocol(await signedInOwner())

        await expectRefused(protocol.swidge(WITHDRAW, { maxProtocolFeeBps: -1 }), ValueError, {
          message: "The 'maxProtocolFeeBps' option must be a non-negative number of basis points."
        })
      })

      test("should throw a ConfidentialSwapError 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED' with a quote provider", async () => {
        const protocol = createProtocol(await signedInOwner(), { baseUrl: undefined, quoteProvider: quoteProviderMock })

        await expectRefused(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED',
          message: "swidge() cannot spend from a NEAR Confidential Balance with a 'quoteProvider': the session token is never handed to it. Configure 'apiKey' or a 'baseUrl' proxy instead. Nothing was sent."
        })
      })

      test("should throw a ConfidentialSwapError 'CONFIDENTIAL_OWNER_UNSUPPORTED' for a Bitcoin account", async () => {
        getAddressMock.mockResolvedValue('bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq')
        const protocol = createProtocol(new WalletAccountBtc())

        await expectRefused(protocol.swidge(WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_OWNER_UNSUPPORTED',
          message: 'This account has no NEAR Confidential Balance: only EVM, Solana and Tron accounts can own one. Nothing was sent.'
        })
      })

      test('should throw a ValueError for the FLEX_INPUT swap type', async () => {
        const protocol = createProtocol(await signedInOwner())

        await expectRefused(protocol.swidge({ ...WITHDRAW, swapType: 'FLEX_INPUT' }), ValueError, {
          message: "A spend from a NEAR Confidential Balance supports the swap types 'EXACT_INPUT' and 'EXACT_OUTPUT', not 'FLEX_INPUT': the signed transfer must be the exact quoted input."
        })
      })

      test.each([
        ["'toTokenAmount' with the swap type EXACT_INPUT", { fromTokenAmount: undefined, toTokenAmount: 2_000_000n, swapType: 'EXACT_INPUT' }, "The swap type 'EXACT_INPUT' does not match the amount option: use 'fromTokenAmount'."],
        ["'fromTokenAmount' with the swap type EXACT_OUTPUT", { swapType: 'EXACT_OUTPUT' }, "The swap type 'EXACT_OUTPUT' does not match the amount option: use 'toTokenAmount'."],
        ["'useMaxAmount' with 'toTokenAmount'", { fromTokenAmount: undefined, toTokenAmount: 2_000_000n, useMaxAmount: true }, "A spend from a NEAR Confidential Balance takes one amount option: 'fromTokenAmount', 'toTokenAmount' or 'useMaxAmount'."],
        ["'fromTokenAmount' with 'toTokenAmount'", { toTokenAmount: 2_000_000n }, "A spend from a NEAR Confidential Balance takes one amount option: 'fromTokenAmount', 'toTokenAmount' or 'useMaxAmount'."],
        ["'fromTokenAmount' with 'useMaxAmount'", { useMaxAmount: true }, "A spend from a NEAR Confidential Balance takes one amount option: 'fromTokenAmount', 'toTokenAmount' or 'useMaxAmount'."]
      ])('should throw a ValueError for %s', async (_, overrides, message) => {
        const protocol = createProtocol(await signedInOwner())

        await expectRefused(protocol.swidge({ ...WITHDRAW, ...overrides }), ValueError, { message })
      })

      test.each([
        ['a self send of the same asset (a no-op)', { ...PRIVATE_SWAP, toToken: NEAR_USDT_ASSET, recipient: EVM_ID }, 'A private swap needs another token: the source and destination are the same asset in the same NEAR Confidential Balance.'],
        ["a spend into another owner's balance in another token", { ...PRIVATE_SWAP, recipient: EVM_ADDRESS }, "A private send to another NEAR Confidential Balance moves one token as is: set 'toToken' to the 'fromToken' asset. Swapping into another owner's balance is not supported."]
      ])('should throw a ValueError for %s, before the balance read', async (_, options, message) => {
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(options), ValueError, { message })
        expect(fetchedUrls()).toEqual([URL_OF.tokens])
        expect(signMock).not.toHaveBeenCalled()
      })
    })

    describe('exact-out, max. and min. output (slice 4)', () => {
      /** A withdraw of exactly 4.9 USDC on Arbitrum, paid from the USDT in the balance. */
      const EXACT_OUT_WITHDRAW = { ...WITHDRAW, fromTokenAmount: undefined, toTokenAmount: 4_900_000n }

      /** The quoted input of the recorded quotes, which the router keeps for exact-out requests. */
      const QUOTED_INPUT = LIVE_QUOTE.quote.amountIn

      /** A balance read with the given USDT amount only. */
      function usdtBalance (available) {
        return () => ({ balances: [{ tokenId: NEAR_USDT_ASSET, available, source: 'private' }] })
      }

      test('should quote an exact-out withdraw: swap type EXACT_OUTPUT, the output as amount', async () => {
        const protocol = createProtocol(await signedInOwner())

        const quote = await protocol.quoteSwidge(EXACT_OUT_WITHDRAW)

        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest({ swapType: 'EXACT_OUTPUT', amount: '4900000' })])
        expect(quote).toEqual({ ...DRY_WITHDRAW_QUOTE, fromTokenAmount: 5_000_000n, minAmountIn: 5_000_000n, swapType: 'EXACT_OUTPUT' })
        expect(signMock).not.toHaveBeenCalled()
      })

      test("should accept the explicit swap type EXACT_OUTPUT with 'toTokenAmount'", async () => {
        const protocol = createProtocol(ownerAccount())

        await protocol.quoteSwidge({ ...EXACT_OUT_WITHDRAW, swapType: 'EXACT_OUTPUT' })

        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest({ swapType: 'EXACT_OUTPUT', amount: '4900000' })])
      })

      test('should withdraw exact-out: sign a transfer of the quoted input to the deposit address', async () => {
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge(EXACT_OUT_WITHDRAW)

        const payload = generatedPayload()
        expect(JSON.parse(payload).intents[0]).toEqual({
          intent: 'transfer',
          receiver_id: liveQuote.quote.depositAddress,
          tokens: { [`imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDT_ASSET}`]: QUOTED_INPUT }
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest({ dry: false, swapType: 'EXACT_OUTPUT', amount: '4900000' })])
        expect(signMock).toHaveBeenCalledWith(payload)
        expect(recoverSigner('Ethereum', payload, postedBodies(fetchMock, '/v0/submit-intent')[0].signedData.signature)).toBe(EVM.accountId)
        expect(result).toEqual(spendResult(liveQuote, { swapType: 'EXACT_OUTPUT', fromTokenAmount: BigInt(QUOTED_INPUT), minAmountIn: BigInt(QUOTED_INPUT) }))
      })

      test('should refuse an exact-out intent that transfers the requested output instead of the quoted input (CONFIDENTIAL_INTENT_REJECTED), signing nothing', async () => {
        routeSpend({
          generateIntent: () => generateIntentResponse(spendPayload(liveQuote, owner.accountId, {
            intents: [{ intent: 'transfer', receiver_id: liveQuote.quote.depositAddress, tokens: { [`imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDT_ASSET}`]: '4900000' } }]
          }), owner.standard)
        })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(EXACT_OUT_WITHDRAW), ConfidentialSwapError, {
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the transfer amount '4900000' is not the quoted input '${QUOTED_INPUT}' (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate])
      })

      test("should throw a SwidgeError 'INSUFFICIENT_TOKEN_BALANCE' after the live quote if the balance is below the quoted input of an exact-out spend", async () => {
        routeSpend({ balances: usdtBalance('4999999') })
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge(EXACT_OUT_WITHDRAW), SwidgeError, {
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: `The NEAR Confidential Balance holds 4999999 of '${NEAR_USDT_ASSET}' (USDT), less than the quoted input ${QUOTED_INPUT} of this exact-out spend. Nothing was signed.`
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
        expect(signMock).not.toHaveBeenCalled()
      })

      test.each([
        ['an exact-out spend', { toTokenAmount: 1_000_000n }],
        ['a max. spend', { useMaxAmount: true }]
      ])("should throw a SwidgeError 'INSUFFICIENT_TOKEN_BALANCE' before the live quote for %s of a token the balance does not hold", async (_, amount) => {
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge({ ...PRIVATE_SWAP, fromToken: NEAR_USDC_ASSET, toToken: NEAR_USDT_ASSET, fromTokenAmount: undefined, ...amount }), SwidgeError, {
          reason: 'INSUFFICIENT_TOKEN_BALANCE',
          message: `The NEAR Confidential Balance holds none of '${NEAR_USDC_ASSET}' (USDC). Nothing was quoted or signed.`
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances])
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should spend the whole balance of the token with useMaxAmount, read fresh before the live quote', async () => {
        routeSpend({ balances: usdtBalance('3250000') })
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge({ ...WITHDRAW, fromTokenAmount: undefined, useMaxAmount: true })

        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest({ dry: false, amount: '3250000' })])
        expect(JSON.parse(generatedPayload()).intents[0].tokens).toEqual({ [`imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDT_ASSET}`]: '3250000' })
        expect(result).toEqual(spendResult(liveQuote, {
          fromTokenAmount: 3_250_000n,
          minAmountIn: 3_250_000n,
          confidentialBalanceBefore: snapshotOf(liveQuote, usdtBalance('3250000')().balances)
        }))
      })

      test("should throw a SwidgeError 'COULD_NOT_MET_THRESHOLD' for a private swap whose quoted min. output is below 'minAmountOut'", async () => {
        const protocol = createProtocol(ownerAccount())

        await expectRejection(protocol.quoteSwidge({ ...PRIVATE_SWAP, minAmountOut: 5_000_000n }), SwidgeError, {
          reason: 'COULD_NOT_MET_THRESHOLD',
          message: "The quoted minimum output 4944241 is below the 'minAmountOut' option 5000000."
        })
      })

      test("should stop a private swap before the intent if the live quote's min. output is below 'minAmountOut'", async () => {
        const protocol = createProtocol(await signedInOwner())

        await expectRejection(protocol.swidge({ ...PRIVATE_SWAP, minAmountOut: 5_000_000n }), SwidgeError, {
          reason: 'COULD_NOT_MET_THRESHOLD',
          message: "The quoted minimum output 4944241 is below the 'minAmountOut' option 5000000."
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote])
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should pass a min. output guard the quote meets, for a withdraw', async () => {
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge({ ...WITHDRAW, minAmountOut: 4_944_241n })

        expect(result).toEqual(spendResult(liveQuote))
      })
    })

    describe('the public NEAR Intents balance (not supported)', () => {
      const MESSAGE = "'toIntentsBalance' is not supported: this module does not move funds into a public NEAR Intents balance (1Click recipient type INTENTS). The NEAR Intents Agent API refuses moves from a confidential balance back to the public balance, and 1Click has not confirmed that the route stays. Withdraw to an address with 'toChain' and 'recipient' instead. Nothing was sent."

      /** A plain Arbitrum USDC to ETH swap, not a spend. */
      const PLAIN_SWAP = { fromToken: ARB_USDC, toToken: 'native', toChain: 'arbitrum', fromTokenAmount: 1_000_000n, toIntentsBalance: true }

      test.each([
        ['quoteSwidge of a spend', (protocol) => protocol.quoteSwidge({ ...WITHDRAW, toChain: undefined, recipient: undefined, toIntentsBalance: true })],
        ['swidge of a spend', (protocol) => protocol.swidge({ ...WITHDRAW, toChain: undefined, recipient: undefined, toIntentsBalance: true })],
        ['quoteSwidge of a plain swap', (protocol) => protocol.quoteSwidge(PLAIN_SWAP)],
        ['swidge of a plain swap', (protocol) => protocol.swidge(PLAIN_SWAP)]
      ])("should throw a ValueError for 'toIntentsBalance' on %s, before any request", async (_, call) => {
        const protocol = createProtocol(await signedInOwner())

        await expectRefused(call(protocol), ValueError, { message: MESSAGE })
      })

      test("should ignore 'toIntentsBalance: false'", async () => {
        const protocol = createProtocol(await signedInOwner())

        await protocol.quoteSwidge({ ...WITHDRAW, toIntentsBalance: false })

        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([withdrawRequest()])
      })
    })

    describe('private send to another owner (slice 5)', () => {
      /** A private send of 2 USDT from the EVM owner's balance to the Solana owner's. */
      const PRIVATE_SEND = { fromConfidentialBalance: true, toConfidentialBalance: true, fromToken: NEAR_USDT_ASSET, toToken: NEAR_USDT_ASSET, fromTokenAmount: 2_000_000n, recipient: SOLANA.accountId }

      /** The quote request of a private send of USDT from `from` to the owner id `to`. */
      function privateSendRequest (to, from = EVM, overrides = {}) {
        return privateSwapRequest({ destinationAsset: NEAR_USDT_ASSET, recipient: to, refundTo: from.accountId, ...overrides })
      }

      /** An EVM owner id (the first test vector of EIP-55) in lower case. */
      const LOWERCASE_OWNER_ID = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'

      /** The EIP-55 form of LOWERCASE_OWNER_ID with its last letter in the wrong case. */
      const BAD_CHECKSUM_OWNER_ID = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAeD'

      /** The EIP-55 forms of the EVM and Tron owner ids. */
      const EVM_CHECKSUMMED_ID = '0x724ade1293E8D4EA213920C2983B59B78bab8Fad'
      const TRON_CHECKSUMMED_ID = '0xf59F421e6bC5eDC82A4D5E12eFAbA3Ab92c3b326'

      /** TRON.address with its last character changed: its base58check checksum no longer matches. */
      const BAD_CHECKSUM_TRON_ADDRESS = `${TRON.address.slice(0, -1)}${TRON.address.endsWith('1') ? '2' : '1'}`

      /** The Tron address of the 20 zero address bytes (the Tron zero address). */
      const TRON_ZERO_ADDRESS = base58check(sha256).encode(new Uint8Array([0x41, ...new Uint8Array(20)]))

      const NOT_AN_OWNER_ID = [
        ['a Tron address with a wrong base58check checksum', BAD_CHECKSUM_TRON_ADDRESS],
        ['a Solana base58 address', SOLANA.address],
        ['a 0x id with a wrong EIP-55 checksum', BAD_CHECKSUM_OWNER_ID],
        ['a Solana owner id in upper case', SOLANA.accountId.toUpperCase()],
        ['a NEAR account name', 'dummy-alice.near'],
        ['a 0x id of 39 hex characters', LOWERCASE_OWNER_ID.slice(0, -1)]
      ]

      /** The error of a recipient that is not an owner id. */
      function notAnOwnerId (recipient) {
        return `The recipient '${recipient}' is not a NEAR Confidential Balance owner id. Use the id the recipient's getConfidentialAccountId() returns: '0x' and 40 hex characters for an EVM or Tron owner, 64 lowercase hex characters for a Solana owner. A Tron owner may also give its 'T...' address. A Solana base58 address is not an owner id.`
      }

      // A Tron 'T...' address carries its own base58check checksum: it is read as the Tron
      // owner's 0x id and needs no EIP-55 form and no 'allowUnchecksummedRecipient'.
      test("should quote a private send to a Tron owner's 'T...' address as its 0x owner id, without 'allowUnchecksummedRecipient'", async () => {
        const protocol = createProtocol(ownerAccount())

        const quote = await protocol.quoteSwidge({ ...PRIVATE_SEND, recipient: TRON.address })

        expect(quote).toEqual({ ...DRY_WITHDRAW_QUOTE, fees: [NEAR_USDT_FEE] })
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(TRON.accountId)])
        expect(signMock).not.toHaveBeenCalled()
      })

      test("should send privately to a Tron owner's 'T...' address: the quote goes to its 0x owner id, the signed intent to the deposit address", async () => {
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge({ ...PRIVATE_SEND, recipient: TRON.address, allowUnchecksummedRecipient: false })

        expect(result).toEqual(spendResult(liveQuote, { fees: [NEAR_USDT_FEE] }))
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(TRON.accountId, EVM, { dry: false })])
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(generatedPayload())
        const [{ signedData }] = postedBodies(fetchMock, '/v0/submit-intent')
        expect(recoverSigner('Ethereum', signedData.payload, signedData.signature)).toBe(EVM.accountId)
      })

      test("should read a Tron owner's own 'T...' address as its own owner id: the same asset is a no-op, before the quote", async () => {
        const protocol = createProtocol(ownerAccount(TRON))

        await expectRejection(protocol.quoteSwidge({ ...PRIVATE_SEND, recipient: TRON.address }), ValueError, {
          message: 'A private swap needs another token: the source and destination are the same asset in the same NEAR Confidential Balance.'
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens])
      })

      const NEAR_USDT_FEE = { ...PROTOCOL_FEE, token: NEAR_USDT_ASSET, chain: 'near' }

      test("should quote a private send into another owner's balance: same asset, CONFIDENTIAL_INTENTS to CONFIDENTIAL_INTENTS", async () => {
        const protocol = createProtocol(await signedInOwner())

        const quote = await protocol.quoteSwidge(PRIVATE_SEND)

        expectFetchCalls([URL_OF.tokens, fetchInit('GET')], [URL_OF.quote, fetchInit('POST', { body: privateSendRequest(SOLANA.accountId), bearer: DUMMY_ACCESS_TOKEN })])
        expect(quote).toEqual({ ...DRY_WITHDRAW_QUOTE, fees: [NEAR_USDT_FEE] })
        expect(signMock).not.toHaveBeenCalled()
        expectNoChainActivity()
      })

      test('should send privately: one live quote, then the verified intent signed with account.sign and submitted once', async () => {
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge(PRIVATE_SEND)

        const payload = generatedPayload()
        expect(fetchedUrls()).toEqual([URL_OF.tokens, URL_OF.balances, URL_OF.quote, URL_OF.generate, URL_OF.submit])
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(SOLANA.accountId, EVM, { dry: false })])
        expect(JSON.parse(payload).intents[0].receiver_id).toBe(liveQuote.quote.depositAddress)
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(payload)
        const [{ signedData }] = postedBodies(fetchMock, '/v0/submit-intent')
        expect(recoverSigner('Ethereum', payload, signedData.signature)).toBe(EVM.accountId)
        expect(result).toEqual(spendResult(liveQuote, { fees: [NEAR_USDT_FEE] }))
        expectNoChainActivity()
      })

      // Red-team F2: a 0x owner id must carry its EIP-55 checksum, so these sends pass the
      // checksummed form of the recipient's id (before s5 they passed it in lowercase).
      test.each([
        ['a Solana owner to an EVM owner id', SOLANA, EVM, EVM_CHECKSUMMED_ID],
        ['a Tron owner to a Solana owner id', TRON, SOLANA, SOLANA.accountId],
        ['an EVM owner to a Tron owner id', EVM, TRON, TRON_CHECKSUMMED_ID]
      ])('should send privately from %s', async (_, from, to, recipient) => {
        const protocol = createProtocol(await signedInOwner(from))

        await protocol.swidge({ ...PRIVATE_SEND, recipient })

        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(to.accountId, from, { dry: false })])
        const [{ signedData }] = postedBodies(fetchMock, '/v0/submit-intent')
        expect(signedData.standard).toBe(from.standard)
        expect(from.signedBy(signedData.payload, signedData)).toBe(from.accountId)
      })

      test('should accept an EIP-55 checksummed 0x owner id and send it in lowercase', async () => {
        const CHECKSUMMED_OWNER_ID = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' // the first test vector of EIP-55
        const protocol = createProtocol(ownerAccount())

        await protocol.quoteSwidge({ ...PRIVATE_SEND, recipient: CHECKSUMMED_OWNER_ID })

        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(LOWERCASE_OWNER_ID)])
      })

      // Red-team F2: owner ids nobody can sign for, refused before any request.
      const BURN_OWNER_IDS = [
        ['the zero address', '0x0000000000000000000000000000000000000000'],
        ['the burn address 0x...dEaD', '0x000000000000000000000000000000000000dEaD'],
        ['the burn address 0x...dead in lowercase', '0x000000000000000000000000000000000000dead'],
        ['a precompile', '0x0000000000000000000000000000000000000001'],
        ["'0xdead' followed by zeros", '0xdead000000000000000000000000000000000000'],
        ['one hex digit repeated', '0xffffffffffffffffffffffffffffffffffffffff'],
        ['the all-zero Solana key', '0'.repeat(64)],
        ['a Solana key of one hex digit repeated', 'f'.repeat(64)],
        ['the Tron zero address', TRON_ZERO_ADDRESS]
      ]

      /** The error of an owner id nobody can sign for. */
      function burnOwnerId (recipient) {
        return `The recipient '${recipient}' is an owner id nobody can sign for (the zero address or key, a burn address such as 0x...dEaD, a precompile, or one digit repeated): funds sent there are lost for good. Nothing was sent.`
      }

      test.each(BURN_OWNER_IDS)('should throw a ValueError on quoteSwidge for a private send to %s, before any request', async (_, recipient) => {
        const protocol = createProtocol(ownerAccount())

        await expectRefused(protocol.quoteSwidge({ ...PRIVATE_SEND, recipient }), ValueError, { message: burnOwnerId(recipient) })
      })

      test.each(BURN_OWNER_IDS)('should throw a ValueError on swidge for a private send to %s, even with allowUnchecksummedRecipient, before any request', async (_, recipient) => {
        const protocol = createProtocol(await signedInOwner())

        await expectRefused(protocol.swidge({ ...PRIVATE_SEND, recipient, allowUnchecksummedRecipient: true }), ValueError, { message: burnOwnerId(recipient) })
      })

      // Red-team F2: a 0x owner id in one letter case has no checksum: a typo cannot be detected.
      const UNCHECKSUMMED_OWNER_IDS = [
        ['an EVM owner id in lowercase', LOWERCASE_OWNER_ID],
        ['an EVM owner id in uppercase', `0x${LOWERCASE_OWNER_ID.slice(2).toUpperCase()}`],
        ['a Tron owner id in lowercase', TRON.accountId],
        ['a 0x owner id with no letters', '0x1234567890123456789012345678901234567890']
      ]

      /** The error of a 0x owner id without an EIP-55 checksum. */
      function unchecksummed (recipient) {
        return `The recipient '${recipient}' is a 0x owner id without an EIP-55 checksum (in one letter case, or with no letters): a typo in it cannot be detected, and funds sent to a wrong owner id are lost for good. Pass the id with its EIP-55 checksum (mixed case), or set 'allowUnchecksummedRecipient: true' once the recipient has confirmed the id. The module cannot tell whether anyone controls an owner id, or whether it is a contract. Nothing was sent.`
      }

      test.each(UNCHECKSUMMED_OWNER_IDS)('should throw a ValueError on quoteSwidge for a private send to %s, before any request', async (_, recipient) => {
        const protocol = createProtocol(ownerAccount())

        await expectRefused(protocol.quoteSwidge({ ...PRIVATE_SEND, recipient }), ValueError, { message: unchecksummed(recipient) })
      })

      test.each(UNCHECKSUMMED_OWNER_IDS)('should throw a ValueError on swidge for a private send to %s, before any request', async (_, recipient) => {
        const protocol = createProtocol(await signedInOwner())

        await expectRefused(protocol.swidge({ ...PRIVATE_SEND, recipient, allowUnchecksummedRecipient: false }), ValueError, { message: unchecksummed(recipient) })
      })

      test.each(UNCHECKSUMMED_OWNER_IDS)("should send privately to %s with 'allowUnchecksummedRecipient: true'", async (_, recipient) => {
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge({ ...PRIVATE_SEND, recipient, allowUnchecksummedRecipient: true })

        expect(result).toEqual(spendResult(liveQuote, { fees: [NEAR_USDT_FEE] }))
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(recipient.toLowerCase(), EVM, { dry: false })])
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(generatedPayload())
      })

      test.each(UNCHECKSUMMED_OWNER_IDS)("should quote a private send to %s with 'allowUnchecksummedRecipient: true'", async (_, recipient) => {
        const protocol = createProtocol(ownerAccount())

        const quote = await protocol.quoteSwidge({ ...PRIVATE_SEND, recipient, allowUnchecksummedRecipient: true })

        expect(quote).toEqual({ ...DRY_WITHDRAW_QUOTE, fees: [NEAR_USDT_FEE] })
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(recipient.toLowerCase())])
      })

      test("should accept the owner's own 0x id in lowercase for a private swap, without 'allowUnchecksummedRecipient'", async () => {
        const protocol = createProtocol(ownerAccount())

        const quote = await protocol.quoteSwidge({ ...PRIVATE_SWAP, recipient: EVM.accountId })

        expect(quote).toEqual({ ...DRY_WITHDRAW_QUOTE, fees: [{ ...PROTOCOL_FEE, token: NEAR_USDC_ASSET, chain: 'near' }] })
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSwapRequest()])
      })

      test("should refuse a private send whose intent pays the recipient's owner id instead of the deposit address (CONFIDENTIAL_INTENT_REJECTED)", async () => {
        routeSpend({
          generateIntent: () => generateIntentResponse(spendPayload(liveQuote, owner.accountId, {
            intents: [{ intent: 'transfer', receiver_id: SOLANA.accountId, tokens: { [`imt:${CONFIDENTIAL_TREASURY}:${NEAR_USDT_ASSET}`]: '2000000' } }]
          }), owner.standard)
        })
        const protocol = createProtocol(await signedInOwner())

        await expectSettledRejection(protocol.swidge(PRIVATE_SEND), ConfidentialSwapError, () => ({
          reason: 'CONFIDENTIAL_INTENT_REJECTED',
          message: `The intent 1Click generated for this spend is not the expected transfer: the receiver '${SOLANA.accountId}' is not the quote's deposit address '${liveQuote.quote.depositAddress}' (correlationId: ${DUMMY_GENERATE_CORRELATION_ID}). Nothing was signed. The quote is marked used: request a new quote.`
        }))
        expect(signMock).not.toHaveBeenCalled()
      })

      test('should refuse a self send of the same asset (a no-op), before the quote', async () => {
        const protocol = createProtocol(ownerAccount())

        await expectRejection(protocol.quoteSwidge({ ...PRIVATE_SEND, recipient: EVM.address }), ValueError, {
          message: 'A private swap needs another token: the source and destination are the same asset in the same NEAR Confidential Balance.'
        })
        expect(fetchedUrls()).toEqual([URL_OF.tokens])
      })

      test.each(NOT_AN_OWNER_ID)('should throw a ValueError on quoteSwidge for a recipient that is not an owner id (%s), before any request', async (_, recipient) => {
        const protocol = createProtocol(ownerAccount())

        await expectRefused(protocol.quoteSwidge({ ...PRIVATE_SEND, recipient }), ValueError, { message: notAnOwnerId(recipient) })
      })

      test.each(NOT_AN_OWNER_ID)('should throw a ValueError on swidge for a recipient that is not an owner id (%s), before any request', async (_, recipient) => {
        const protocol = createProtocol(await signedInOwner())

        await expectRefused(protocol.swidge({ ...PRIVATE_SEND, recipient }), ValueError, { message: notAnOwnerId(recipient) })
      })

      test('should send privately with exact-out', async () => {
        const protocol = createProtocol(await signedInOwner())

        const result = await protocol.swidge({ ...PRIVATE_SEND, fromTokenAmount: undefined, toTokenAmount: 1_900_000n })

        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([privateSendRequest(SOLANA.accountId, EVM, { dry: false, swapType: 'EXACT_OUTPUT', amount: '1900000' })])
        expect(result).toEqual(spendResult(liveQuote, { fees: [NEAR_USDT_FEE], swapType: 'EXACT_OUTPUT', fromTokenAmount: 5_000_000n, minAmountIn: 5_000_000n }))
      })
    })
  })

  // The balance confirms a spend independently of the 1Click status (which needs the owner's
  // session, observed live on mainnet 2026-12-17; here the status router answers 404).
  describe('waitForConfidentialSettlement of a spend', () => {
    /** The balance fixture, as the spend reads it before its live quote. */
    const FIXTURE = { [NEAR_USDT_ASSET]: '5000000', [ARB_USDC_ASSET]: '1250000' }

    /** The recorded live quote the router answers from. */
    const LIVE = loadFixture('quote-live-base-usdc-arb-usdc.json')

    /** The balance a withdraw reads before its live quote (FIXTURE), by token. */
    const BEFORE_WITHDRAW = [{ token: NEAR_USDT_ASSET, amount: 5_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }]

    /** The balance a private swap of USDT to USDC reads before its live quote. */
    const BEFORE_SWAP = [{ token: NEAR_USDT_ASSET, amount: 5_000_000n }, { token: NEAR_USDC_ASSET, amount: 0n }]

    /** The status option of a spend id this process did not make. */
    const CONFIDENTIAL = { confidential: true }

    /** A signed-in EVM owner's protocol whose balance reads answer `reads`, and whose status answers 404. */
    async function waitingOwner (...reads) {
      routeSpend({ balances: balanceReads(...reads), status: () => jsonResponse({ message: 'dummy-deposit-address-not-found' }, 404) })
      return createProtocol(await signedInOwner())
    }

    /**
     * The result swidge returns for a spend whose live quote answers `request`, built here with
     * the fields waitForConfidentialSettlement reads (the id, the verified quote, the balance
     * before, and the ids of the support path), so that no swidge call feeds the wait.
     */
    function spendTargetOf (request, before) {
      const depositAddress = nextSpendDepositAddress()
      return {
        id: depositAddress,
        depositAddress,
        hashType: 'intent',
        correlationId: 'dummy-submit-correlation-id',
        intentHash: 'dummy-intent-hash',
        quoteResponse: quoteResponse(request, { depositAddress }),
        confidentialBalanceBefore: before
      }
    }

    /** Asserts that the wait only read the balance: no quote, intent or sign-in, nothing signed. */
    function expectOnlyBalanceReads (count) {
      expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)).toEqual(Array(count).fill(`GET ${URL_OF.balances}`))
      expect(signMock).not.toHaveBeenCalled()
      expectNoChainActivity()
    }

    test('should settle a private swap once the source is debited by the input and the destination credited by the min. output', async () => {
      const minOut = BigInt(loadFixture('quote-live-base-usdc-arb-usdc.json').quote.minAmountOut)
      const debitedOnly = { ...FIXTURE, [NEAR_USDT_ASSET]: '3000000' }
      const settled = { ...debitedOnly, [NEAR_USDC_ASSET]: String(minOut) }
      const protocol = await waitingOwner(FIXTURE, debitedOnly, settled)
      const result = spendTargetOf(privateSwapRequest({ dry: false }), BEFORE_SWAP)

      const outcome = await protocol.waitForConfidentialSettlement(result, { intervalMs: 0 })

      expect(outcome).toEqual({
        status: 'SETTLED',
        operation: 'private-swap',
        id: result.id,
        debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
        credit: { token: NEAR_USDC_ASSET, expected: minOut, observed: minOut },
        balances: [
          { token: NEAR_USDT_ASSET, amount: 3_000_000n },
          { token: ARB_USDC_ASSET, amount: 1_250_000n },
          { token: NEAR_USDC_ASSET, amount: minOut }
        ],
        reads: 3
      })
      expectOnlyBalanceReads(3)
    })

    // Mainnet T7 (2026-12-17): a failed submission threw, and the caller had no result to wait on.
    describe('of a failed submission', () => {

      /** The correlation id of the recorded live quote the router answers from. */
      const LIVE_CORRELATION_ID = LIVE.correlationId

      /**
       * The error swidge throws when the submission of a spend's signed intent fails, built here
       * with the public fields waitForConfidentialSettlement reads (no swidge call feeds the wait):
       * a ConfidentialSwapError CONFIDENTIAL_SUBMIT_REJECTED, or a ProviderError
       * INTENT_OUTCOME_UNKNOWN, for a live quote of `request` and its own deposit address.
       */
      function submissionError (outcome, { request = withdrawRequest({ dry: false }), correlationId, before = BEFORE_WITHDRAW } = {}) {
        const depositAddress = nextSpendDepositAddress()
        const error = outcome === 'rejected'
          ? new ConfidentialSwapError('dummy-rejected-submission', { reason: 'CONFIDENTIAL_SUBMIT_REJECTED' })
          : new ProviderError('dummy-unknown-submission', { reason: 'INTENT_OUTCOME_UNKNOWN' })
        return Object.assign(error, {
          outcome,
          id: depositAddress,
          depositAddress,
          intentDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
          correlationId,
          quoteResponse: quoteResponse(request, { depositAddress }),
          confidentialBalanceBefore: before
        })
      }

      /** The support path of a withdraw wait: the summary, and the ids of `error` with these correlation ids. */
      function withdrawSupport (summary, id, correlationIds) {
        return {
          url: 'https://near.com/support',
          summary,
          ids: {
            swidgeId: id,
            depositAddress: id,
            depositMemo: undefined,
            correlationIds,
            quoteCorrelationId: LIVE_CORRELATION_ID,
            ownerId: EVM.accountId,
            intentHashes: [],
            txHashes: [],
            rawStatus: undefined,
            quoteTimestamp: new Date(NOW).toISOString(),
            quoteDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
            intentDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
            statusUpdatedAt: undefined,
            reportedAt: new Date(NOW).toISOString()
          }
        }
      }

      /** The summary of a withdraw wait that timed out after one read. */
      const timeoutSummary = (id) => `The NEAR Confidential Balance did not show the expected change of the withdraw '${id}' within the wait (1 reads): it may be pending, refunded or failed.`

      // Mainnet T7: HTTP 400 'Signed intent simulation failed', nothing moved.
      test("should return 'NOT_EXECUTED' at once for a rejected spend whose balance is unchanged: one read, no waiting", async () => {
        const protocol = await waitingOwner(FIXTURE)
        const error = submissionError('rejected')

        const outcome = await protocol.waitForConfidentialSettlement(error, { intervalMs: 60_000 })

        expect(outcome).toEqual({
          status: 'NOT_EXECUTED',
          operation: 'withdraw',
          id: error.id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 0n },
          credit: undefined,
          balances: BEFORE_WITHDRAW,
          reads: 1
        })
        expect(outcome.support).toBeUndefined()
        expectOnlyBalanceReads(1)
      })

      test("should check both tokens of a rejected private swap: 'NOT_EXECUTED' only when neither moved", async () => {
        const minOut = BigInt(loadFixture('quote-live-base-usdc-arb-usdc.json').quote.minAmountOut)
        const protocol = await waitingOwner(FIXTURE)
        const error = submissionError('rejected', { request: privateSwapRequest({ dry: false }), before: BEFORE_SWAP })

        const outcome = await protocol.waitForConfidentialSettlement(error)

        expect(outcome).toEqual({
          status: 'NOT_EXECUTED',
          operation: 'private-swap',
          id: error.id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 0n },
          credit: { token: NEAR_USDC_ASSET, expected: minOut, observed: 0n },
          balances: BEFORE_WITHDRAW,
          reads: 1
        })
        expectOnlyBalanceReads(1)
      })

      test("should flag a rejected spend whose balance changed anyway, return it as settled with the support path, and never call it 'NOT_EXECUTED'", async () => {
        const protocol = await waitingOwner({ ...FIXTURE, [NEAR_USDT_ASSET]: '3000000' })
        const error = submissionError('rejected', { correlationId: 'dummy-rejected-correlation-id' })

        const outcome = await protocol.waitForConfidentialSettlement(error)

        const summary = `1Click rejected the signed intent of the withdraw '${error.id}', yet the NEAR Confidential Balance changed as if it settled.`
        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'withdraw',
          id: error.id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 1,
          unexpectedAfterRejection: true,
          support: withdrawSupport(summary, error.id, [LIVE_CORRELATION_ID, 'dummy-rejected-correlation-id'])
        })
        expect(outcome.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://near.com/support',
          '',
          summary,
          '',
          `Swidge id: ${error.id}`,
          `Deposit address: ${error.id}`,
          `Quote correlation id: ${LIVE_CORRELATION_ID}`,
          `Correlation ids: ${LIVE_CORRELATION_ID}, dummy-rejected-correlation-id`,
          `NEAR Confidential Balance owner id: ${EVM.accountId}`,
          `Quote issued at: ${new Date(NOW).toISOString()}`,
          `Quote deadline: ${DUMMY_SPEND_QUOTE_DEADLINE}`,
          `Intent deadline: ${DUMMY_SPEND_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
        expectOnlyBalanceReads(1)
      })

      test('should flag a rejected spend whose balance moved only in part, and wait as usual until the timeout', async () => {
        const protocol = await waitingOwner({ ...FIXTURE, [NEAR_USDT_ASSET]: '4000000' })
        const error = submissionError('rejected')

        const outcome = await protocol.waitForConfidentialSettlement(error, { intervalMs: 0, timeoutMs: 0 })

        expect(outcome).toEqual({
          status: 'TIMEOUT',
          operation: 'withdraw',
          id: error.id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 1_000_000n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 4_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 1,
          unexpectedAfterRejection: true,
          support: withdrawSupport(timeoutSummary(error.id), error.id, [LIVE_CORRELATION_ID])
        })
        expectOnlyBalanceReads(1)
      })

      test('should get past a transient failure of the read of a rejected spend, then return NOT_EXECUTED', async () => {
        const protocol = await waitingOwner(jsonResponse({ message: 'dummy-unavailable' }, 503), FIXTURE)
        const error = submissionError('rejected')

        const outcome = await protocol.waitForConfidentialSettlement(error, { intervalMs: 0 })

        expect(outcome).toEqual({
          status: 'NOT_EXECUTED',
          operation: 'withdraw',
          id: error.id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 0n },
          credit: undefined,
          balances: BEFORE_WITHDRAW,
          reads: 1
        })
        expectOnlyBalanceReads(2)
      })

      test('should wait as usual on the error of an unknown outcome, and give the support path on TIMEOUT', async () => {
        const protocol = await waitingOwner(FIXTURE)
        const error = submissionError('unknown', { correlationId: 'dummy-failed-correlation-id' })

        const outcome = await protocol.waitForConfidentialSettlement(error, { timeoutMs: 0 })

        expect(outcome).toEqual({
          status: 'TIMEOUT',
          operation: 'withdraw',
          id: error.id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 0n },
          credit: undefined,
          balances: BEFORE_WITHDRAW,
          reads: 1,
          support: withdrawSupport(timeoutSummary(error.id), error.id, [LIVE_CORRELATION_ID, 'dummy-failed-correlation-id'])
        })
        expectOnlyBalanceReads(1)
      })

      test('should settle the error of a spend whose submission failed with HTTP 500 once the balance shows the debit', async () => {
        const protocol = await waitingOwner(FIXTURE, { ...FIXTURE, [NEAR_USDT_ASSET]: '3000000' })
        const error = submissionError('unknown')

        const outcome = await protocol.waitForConfidentialSettlement(error, { intervalMs: 0 })

        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'withdraw',
          id: error.id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 2
        })
        expectOnlyBalanceReads(2)
      })
    })

    /** The support path of a wait on a target of spendTargetOf that timed out after one read. */
    function timeoutSupport (operation, id) {
      return {
        url: 'https://near.com/support',
        summary: `The NEAR Confidential Balance did not show the expected change of the ${operation} '${id}' within the wait (1 reads): it may be pending, refunded or failed.`,
        ids: {
          swidgeId: id,
          depositAddress: id,
          depositMemo: undefined,
          correlationIds: [LIVE.correlationId, 'dummy-submit-correlation-id'],
          quoteCorrelationId: LIVE.correlationId,
          ownerId: EVM.accountId,
          intentHashes: ['dummy-intent-hash'],
          txHashes: [],
          rawStatus: undefined,
          quoteTimestamp: new Date(NOW).toISOString(),
          quoteDeadline: DUMMY_SPEND_QUOTE_DEADLINE,
          intentDeadline: undefined,
          statusUpdatedAt: undefined,
          reportedAt: new Date(NOW).toISOString()
        }
      }
    }

    /** The swidge status getSwidgeStatus maps a status answer built from the recorded one to. */
    function mappedStatus (status, rawStatus) {
      const recorded = loadFixture('status-pending-deposit.json')
      return {
        status,
        transactions: [],
        rawStatus,
        updatedAt: recorded.updatedAt,
        correlationId: recorded.correlationId,
        swapType: 'EXACT_INPUT',
        minAmountIn: 5_000_000n,
        depositedAmount: undefined,
        refundedAmount: 0n,
        refundReason: undefined
      }
    }

    test('should return TIMEOUT with the last read for a private swap debited but not credited, without resending anything', async () => {
      const minOut = BigInt(LIVE.quote.minAmountOut)
      const protocol = await waitingOwner({ ...FIXTURE, [NEAR_USDT_ASSET]: '3000000' })
      const result = spendTargetOf(privateSwapRequest({ dry: false }), BEFORE_SWAP)

      const outcome = await protocol.waitForConfidentialSettlement(result, { timeoutMs: 0 })

      expect(outcome).toEqual({
        status: 'TIMEOUT',
        operation: 'private-swap',
        id: result.id,
        debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
        credit: { token: NEAR_USDC_ASSET, expected: minOut, observed: 0n },
        balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
        reads: 1,
        support: timeoutSupport('private-swap', result.id)
      })
      expectOnlyBalanceReads(1)
    })

    test('should settle a withdraw on the debit of the source alone', async () => {
      const protocol = await waitingOwner({ ...FIXTURE, [NEAR_USDT_ASSET]: '3000000' })
      const result = spendTargetOf(withdrawRequest({ dry: false }), BEFORE_WITHDRAW)

      const outcome = await protocol.waitForConfidentialSettlement(result, { intervalMs: 0 })

      expect(outcome).toEqual({
        status: 'SETTLED',
        operation: 'withdraw',
        id: result.id,
        debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
        credit: undefined,
        balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
        reads: 1
      })
      expectOnlyBalanceReads(1)
    })

    test('should settle an exact-out withdraw on any debit: the unused part of the quoted input may come back', async () => {
      const protocol = await waitingOwner({ ...FIXTURE, [NEAR_USDT_ASSET]: '4000000' })
      const result = spendTargetOf(withdrawRequest({ dry: false, swapType: 'EXACT_OUTPUT', amount: '1900000' }), BEFORE_WITHDRAW)

      const outcome = await protocol.waitForConfidentialSettlement(result, { intervalMs: 0 })

      expect(outcome).toEqual({
        status: 'SETTLED',
        operation: 'withdraw',
        id: result.id,
        debit: { token: NEAR_USDT_ASSET, expected: BigInt(LIVE.quote.amountIn), observed: 1_000_000n },
        credit: undefined,
        balances: [{ token: NEAR_USDT_ASSET, amount: 4_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
        reads: 1
      })
      expectOnlyBalanceReads(1)
    })

    test('should settle a private send to another owner on the debit alone', async () => {
      const protocol = await waitingOwner({ ...FIXTURE, [NEAR_USDT_ASSET]: '3000000' })
      const request = privateSwapRequest({ dry: false, destinationAsset: NEAR_USDT_ASSET, recipient: SOLANA.accountId })
      const result = spendTargetOf(request, [{ token: NEAR_USDT_ASSET, amount: 5_000_000n }])

      const outcome = await protocol.waitForConfidentialSettlement(result, { intervalMs: 0 })

      expect(outcome).toEqual({
        status: 'SETTLED',
        operation: 'private-send',
        id: result.id,
        debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
        credit: undefined,
        balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
        reads: 1
      })
      expectOnlyBalanceReads(1)
    })

    test("should compare with 'before' when it is set, instead of the result's snapshot", async () => {
      const protocol = await waitingOwner({ ...FIXTURE, [NEAR_USDT_ASSET]: '3000000' })
      const result = spendTargetOf(withdrawRequest({ dry: false }), BEFORE_WITHDRAW)

      const outcome = await protocol.waitForConfidentialSettlement(result, { before: [{ token: NEAR_USDT_ASSET, amount: 4_000_000n }], timeoutMs: 0 })

      expect(outcome).toEqual({
        status: 'TIMEOUT',
        operation: 'withdraw',
        id: result.id,
        debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 1_000_000n },
        credit: undefined,
        balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
        reads: 1,
        support: timeoutSupport('withdraw', result.id)
      })
      expectOnlyBalanceReads(1)
    })

    test("should throw a ValueError for a spend from another owner's balance, before any request", async () => {
      const protocol = await waitingOwner(FIXTURE)
      const other = spendTargetOf(withdrawRequest({ dry: false, refundTo: SOLANA.accountId }), BEFORE_WITHDRAW)

      await expectRefused(protocol.waitForConfidentialSettlement(other), ValueError, {
        message: `The spend comes from the NEAR Confidential Balance of '${SOLANA.accountId}', not of the bound account '${EVM.accountId}': only its owner can read it.`
      })
    })

    test('should map the 1Click 404 on the status of the spend to a ConfidentialStatusUnavailableError, a NoSuchElementError', async () => {
      const protocol = await waitingOwner(FIXTURE)
      const id = nextSpendDepositAddress()

      const promise = protocol.getSwidgeStatus(id, CONFIDENTIAL)

      await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
      await expect(promise).rejects.toBeInstanceOf(NoSuchElementError)
      await expect(promise).rejects.toMatchObject({
        id,
        status: 404,
        sessionSent: true,
        message: `1Click has no status for the NEAR Confidential Balance operation '${id}' with this owner's session: confirm it with waitForConfidentialSettlement(), which reads the balance.`
      })
      expectFetchCalls([`${DUMMY_PROXY_URL}/v0/status?depositAddress=${id}`, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })])
    })

    // Observed live (mainnet, 2026-12-17; not in the 1Click OpenAPI): with the owner's session,
    // settled spends answer SUCCESS, and T7 (refused by submit-intent with HTTP 400) PENDING_DEPOSIT.
    test("should send the owner's session on the status of a spend and map SUCCESS to completed", async () => {
      const protocol = await waitingOwner(FIXTURE)
      routeSpend({ status: () => statusResponse('SUCCESS') })
      const id = nextSpendDepositAddress()

      const status = await protocol.getSwidgeStatus(id, CONFIDENTIAL)

      expect(status).toEqual(mappedStatus('completed', 'SUCCESS'))
      expectFetchCalls(
        [`${DUMMY_PROXY_URL}/v0/status?depositAddress=${id}`, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })],
        [URL_OF.tokens, fetchInit('GET')]
      )
    })

    test('should report PENDING_DEPOSIT as pending for a spend whose signed intent 1Click rejected (T7)', async () => {
      const protocol = await waitingOwner(FIXTURE)
      routeSpend({ status: () => statusResponse('PENDING_DEPOSIT') })
      const id = nextSpendDepositAddress()

      const status = await protocol.getSwidgeStatus(id, CONFIDENTIAL)

      expect(status).toEqual(mappedStatus('pending', 'PENDING_DEPOSIT'))
      expect(fetchMock).toHaveBeenCalledWith(`${DUMMY_PROXY_URL}/v0/status?depositAddress=${id}`, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
    })

    // The one test of the process's registry for spends: an id swidge spent is known as a spend
    // without 'confidential: true'.
    test("should send the owner's session on the status of a spend this process made, without the option", async () => {
      const DEPOSIT_ADDRESS = nextSpendDepositAddress()
      routeSpend({
        quote: (request) => {
          const response = quoteResponse(request, { depositAddress: request.dry ? undefined : DEPOSIT_ADDRESS })
          if (!request.dry) liveQuote = response
          return response
        },
        status: () => statusResponse('SUCCESS')
      })
      const protocol = createProtocol(await signedInOwner())
      await protocol.swidge(WITHDRAW)
      fetchMock.mockClear()

      const status = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(status).toEqual(mappedStatus('completed', 'SUCCESS'))
      expectFetchCalls(
        [`${DUMMY_PROXY_URL}/v0/status?depositAddress=${DEPOSIT_ADDRESS}`, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })],
        [URL_OF.tokens, fetchInit('GET')]
      )
    })
  })
})
