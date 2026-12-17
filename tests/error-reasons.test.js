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

// Every NearIntentsErrorReason, reached through a public call (docs-vs-code C84). One scenario per
// reason, with a mocked fetch and a dummy wallet account; the last test fails when a reason is
// added to the enum without a scenario here. The other test files cover each reason in depth.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import { secp256k1 } from '@noble/curves/secp256k1.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { keccak_256 as keccak256 } from '@noble/hashes/sha3.js'
import { hex } from '@scure/base'
import { TransferError } from '@tetherto/wdk-wallet'

import NearIntentsSwidgeProtocol, {
  DisposalError,
  NearIntentsErrorReason,
  OneClickApiError,
  ProviderError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  SwidgeError
} from '../index.js'

import {
  ARB_USDC,
  BASE_USDC,
  DUMMY_PROXY_URL,
  EVM_ADDRESS,
  NOW,
  PolicyViolationError,
  TEST_SIGNING_PUBLIC_KEY,
  generateIntentResponse,
  jsonResponse,
  nextDepositAddress,
  nextSpendDepositAddress,
  quoteResponse,
  routeFetch,
  spendPayload,
  useFixedClock
} from './support.js'

const fetchMock = jest.fn()
const getNetworkMock = jest.fn()
const getAddressMock = jest.fn()
const getBalanceMock = jest.fn()
const getTokenBalanceMock = jest.fn()
const quoteTransferMock = jest.fn()
const transferMock = jest.fn()
const signMock = jest.fn()

const WALLET_MOCKS = [getNetworkMock, getAddressMock, getBalanceMock, getTokenBalanceMock, quoteTransferMock, transferMock, signMock]

/** A dummy EVM wallet account on Base: the module detects the family from the class name. */
class WalletAccountEvm {
  constructor () {
    this._provider = { getNetwork: getNetworkMock }
  }

  getAddress () { return getAddressMock() }
  getBalance () { return getBalanceMock() }
  getTokenBalance (token) { return getTokenBalanceMock(token) }
  quoteTransfer (options) { return quoteTransferMock(options) }
  transfer (options) { return transferMock(options) }
  sendTransaction () { throw new Error('dummy: these scenarios send tokens only') }
  sign (message) { return signMock(message) }
}

/** An ERC-4337 account that pays the fee in the source token: its transfer returns a UserOperation hash. */
class WalletAccountEvmErc4337 extends WalletAccountEvm {
  constructor () {
    super()
    this._config = { paymasterToken: { address: BASE_USDC } }
  }

  getUserOperationReceipt () {}
}

const utf8 = (text) => new TextEncoder().encode(text)

/** The throwaway key of the EVM owner, made here, and its owner id. */
const OWNER_KEY = sha256(utf8('dummy-error-reasons-owner-key'))
const OWNER_ID = `0x${hex.encode(keccak256(secp256k1.getPublicKey(OWNER_KEY, false).subarray(1)).subarray(12))}`

/** Signs like wdk-wallet-evm: an EIP-191 message signature, 0x r s v with v 27 or 28. */
function signAsOwner (text) {
  const message = utf8(text)
  const digest = keccak256(new Uint8Array([...utf8(`\x19Ethereum Signed Message:\n${message.length}`), ...message]))
  const recovered = secp256k1.sign(digest, OWNER_KEY, { prehash: false, format: 'recovered' })
  return `0x${hex.encode(recovered.subarray(1))}${(recovered[0] + 27).toString(16)}`
}

const DUMMY_TX_HASH = '0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060'

/** 5 USDC on Base to USDC on Arbitrum, exact-in. */
const EXACT_IN = { fromToken: BASE_USDC, toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

/** A withdraw of 2 USDT from the NEAR Confidential Balance fixture (5 USDT) to USDC on Arbitrum. */
const WITHDRAW = { fromConfidentialBalance: true, fromToken: 'nep141:usdt.tether-token.near', toToken: ARB_USDC, toChain: 'arbitrum', fromTokenAmount: 2_000_000n, recipient: EVM_ADDRESS }

function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, {
    fetch: fetchMock,
    baseUrl: DUMMY_PROXY_URL,
    quoteSigningPublicKey: TEST_SIGNING_PUBLIC_KEY,
    retries: 0,
    retryDelayMs: 0,
    tokenCacheTtlMs: 0,
    ...config
  })
}

/** Answers every live quote with one deposit address and the given quoteResponse options. */
function stubQuote (depositAddress, options = {}) {
  routeFetch(fetchMock, { quote: (request) => quoteResponse(request, { depositAddress: request.dry ? undefined : depositAddress, ...options }) })
}

/** Routes a spend: live quotes get a NEAR deposit address, generate-intent the honest transfer. */
function routeSpend (handlers = {}) {
  let live
  routeFetch(fetchMock, {
    quote: (request) => {
      const response = quoteResponse(request, { depositAddress: request.dry ? undefined : nextSpendDepositAddress() })
      if (!request.dry) live = response
      return response
    },
    generateIntent: () => generateIntentResponse(spendPayload(live, OWNER_ID)),
    ...handlers
  })
}

/** An EVM owner account with a NEAR Confidential Balance session for the default config. */
async function signedInOwner () {
  const account = new WalletAccountEvm()
  await createProtocol(account).authenticateConfidentialBalance()
  return account
}

async function expectReason (promise, ErrorClass, reason) {
  const error = await promise.then(() => undefined, (caught) => caught)
  expect(error).toBeInstanceOf(ErrorClass)
  expect(error.reason).toBe(reason)
  return error
}

/** One scenario per reason: the public call that reaches it. */
const SCENARIOS = {
  CHAIN_ID_READ_FAILED: async () => {
    getNetworkMock.mockRejectedValue(new Error('dummy-rpc-down'))
    routeFetch(fetchMock)
    await expectReason(createProtocol(new WalletAccountEvm()).quoteSwidge(EXACT_IN), ProviderError, 'CHAIN_ID_READ_FAILED')
  },

  BALANCE_READ_FAILED: async () => {
    getTokenBalanceMock.mockRejectedValue(new Error('dummy-socket-hang-up'))
    stubQuote(nextDepositAddress())
    await expectReason(createProtocol(new WalletAccountEvm()).swidge(EXACT_IN), ProviderError, 'BALANCE_READ_FAILED')
    expect(transferMock).not.toHaveBeenCalled()
  },

  NETWORK_FEE_ESTIMATE_FAILED: async () => {
    quoteTransferMock.mockRejectedValue(new Error('dummy-rpc-down'))
    routeFetch(fetchMock)
    await expectReason(createProtocol(new WalletAccountEvm()).quoteSwidge(EXACT_IN), ProviderError, 'NETWORK_FEE_ESTIMATE_FAILED')
  },

  DEPOSIT_SEND_FAILED: async () => {
    const depositAddress = nextDepositAddress()
    transferMock.mockRejectedValue(new TransferError('dummy-transfer-failed', { reason: 'DUMMY_REASON' }))
    stubQuote(depositAddress)
    const error = await expectReason(createProtocol(new WalletAccountEvm()).swidge(EXACT_IN), SwidgeError, 'DEPOSIT_SEND_FAILED')
    expect(error).toMatchObject({ id: depositAddress, depositAddress })
  },

  DEPOSIT_OUTCOME_UNKNOWN: async () => {
    const depositAddress = nextDepositAddress()
    transferMock.mockRejectedValue(new Error('dummy-timeout'))
    stubQuote(depositAddress)
    const error = await expectReason(createProtocol(new WalletAccountEvm()).swidge(EXACT_IN), ProviderError, 'DEPOSIT_OUTCOME_UNKNOWN')
    expect(error).toMatchObject({ id: depositAddress, depositAddress })
  },

  MISSING_TX_HASH: async () => {
    transferMock.mockResolvedValue({ fee: 1_000n })
    stubQuote(nextDepositAddress())
    const result = await createProtocol(new WalletAccountEvm()).swidge(EXACT_IN)
    expect(result.depositSubmitError).toBeInstanceOf(ProviderError)
    expect(result.depositSubmitError.reason).toBe('MISSING_TX_HASH')
  },

  NOT_A_CHAIN_TX_HASH: async () => {
    getTokenBalanceMock.mockResolvedValue(5_030_000n)
    quoteTransferMock.mockResolvedValue({ fee: 30_000n })
    transferMock.mockResolvedValue({ hash: '0x' + 'ab'.repeat(32), fee: 30_000n })
    stubQuote(nextDepositAddress())
    const result = await createProtocol(new WalletAccountEvmErc4337()).swidge(EXACT_IN)
    expect(result.depositSubmitError).toBeInstanceOf(ProviderError)
    expect(result.depositSubmitError.reason).toBe('NOT_A_CHAIN_TX_HASH')
  },

  QUOTE_PROVIDER_ERROR: async () => {
    routeFetch(fetchMock)
    const protocol = createProtocol(new WalletAccountEvm(), { quoteProvider: async () => { throw new Error('dummy-backend-down') } })
    await expectReason(protocol.quoteSwidge(EXACT_IN), ProviderError, 'QUOTE_PROVIDER_ERROR')
  },

  UNSUPPORTED_CHAIN: async () => {
    routeFetch(fetchMock)
    await expectReason(createProtocol().getSupportedTokens({ fromChain: 'dummy-unknown-chain' }), ProviderError, 'UNSUPPORTED_CHAIN')
  },

  UNSUPPORTED_TOKEN: async () => {
    routeFetch(fetchMock)
    await expectReason(createProtocol().getSupportedTokens({ fromChain: 'base', fromToken: '0x0000000000000000000000000000000000000001' }), ProviderError, 'UNSUPPORTED_TOKEN')
  },

  POLICY_VIOLATION: async () => {
    quoteTransferMock.mockRejectedValue(new PolicyViolationError('dummy-denied'))
    routeFetch(fetchMock)
    await expectReason(createProtocol(new WalletAccountEvm()).quoteSwidge(EXACT_IN), SwidgeError, 'POLICY_VIOLATION')
  },

  ACCOUNT_DISPOSED: async () => {
    quoteTransferMock.mockRejectedValue(new DisposalError('dummy-disposed'))
    routeFetch(fetchMock)
    await expectReason(createProtocol(new WalletAccountEvm()).quoteSwidge(EXACT_IN), SwidgeError, 'ACCOUNT_DISPOSED')
  },

  QUOTE_ALREADY_USED: async () => {
    const depositAddress = nextDepositAddress()
    stubQuote(depositAddress)
    const protocol = createProtocol(new WalletAccountEvm())
    await protocol.swidge(EXACT_IN)
    await expectReason(protocol.swidge(EXACT_IN), QuoteAlreadyUsedError, 'QUOTE_ALREADY_USED')
    expect(transferMock).toHaveBeenCalledTimes(1)
  },

  QUOTE_EXPIRED: async () => {
    stubQuote(nextDepositAddress(), { quote: { deadline: new Date(NOW - 1_000).toISOString() } })
    await expectReason(createProtocol(new WalletAccountEvm()).swidge(EXACT_IN), QuoteExpiredError, 'QUOTE_EXPIRED')
    expect(transferMock).not.toHaveBeenCalled()
  },

  QUOTE_STALE: async () => {
    stubQuote(nextDepositAddress(), { timestamp: new Date(NOW - 120_001).toISOString() })
    await expectReason(createProtocol(new WalletAccountEvm()).swidge(EXACT_IN), QuoteExpiredError, 'QUOTE_STALE')
    expect(transferMock).not.toHaveBeenCalled()
  },

  NOT_FOUND: async () => {
    routeFetch(fetchMock, { tokens: () => jsonResponse({ message: 'dummy-not-found' }, 404) })
    await expectReason(createProtocol().getSupportedChains(), OneClickApiError, 'NOT_FOUND')
  },

  RATE_LIMITED: async () => {
    routeFetch(fetchMock, { tokens: () => jsonResponse({ message: 'dummy-slow-down' }, 429) })
    await expectReason(createProtocol().getSupportedChains(), OneClickApiError, 'RATE_LIMITED')
  },

  INVALID_RESPONSE: async () => {
    routeFetch(fetchMock, { tokens: () => jsonResponse('dummy-not-json') })
    await expectReason(createProtocol().getSupportedChains(), OneClickApiError, 'INVALID_RESPONSE')
  },

  INTENT_SIGN_FAILED: async () => {
    signMock.mockRejectedValue(new Error('dummy-user-rejected'))
    routeFetch(fetchMock)
    await expectReason(createProtocol(new WalletAccountEvm()).authenticateConfidentialBalance(), ProviderError, 'INTENT_SIGN_FAILED')
    expect(fetchMock).not.toHaveBeenCalled()
  },

  INTENT_OUTCOME_UNKNOWN: async () => {
    routeSpend({ submitIntent: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
    const account = await signedInOwner()
    const error = await expectReason(createProtocol(account).swidge(WITHDRAW), ProviderError, 'INTENT_OUTCOME_UNKNOWN')
    expect(error.id).toEqual(expect.any(String))
    expect(error.depositAddress).toBe(error.id)
  },

  SPEND_IN_PROGRESS: async () => {
    routeSpend()
    const account = await signedInOwner()
    const protocol = createProtocol(account)
    const outcomes = await Promise.allSettled([protocol.swidge(WITHDRAW), protocol.swidge(WITHDRAW)])
    expect(outcomes[0].status).toBe('fulfilled')
    expect(outcomes[1].status).toBe('rejected')
    expect(outcomes[1].reason).toBeInstanceOf(SwidgeError)
    expect(outcomes[1].reason.reason).toBe('SPEND_IN_PROGRESS')
  }
}

describe('NearIntentsErrorReason', () => {
  beforeEach(() => {
    useFixedClock()
    fetchMock.mockReset()
    for (const mock of WALLET_MOCKS) mock.mockReset()
    getNetworkMock.mockResolvedValue({ chainId: 8453n })
    getAddressMock.mockResolvedValue(OWNER_ID)
    getBalanceMock.mockResolvedValue(10n ** 18n)
    getTokenBalanceMock.mockResolvedValue(100_000_000n)
    quoteTransferMock.mockResolvedValue({ fee: 2_000_000_000_000n })
    transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: 1_900_000_000_000n })
    signMock.mockImplementation(async (text) => signAsOwner(text))
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test.each(Object.keys(SCENARIOS))('should reach %s through a public call', async (reason) => {
    await SCENARIOS[reason]()
  })

  test('should have a scenario for every reason of the enum', () => {
    expect(Object.keys(SCENARIOS).sort()).toEqual(Object.values(NearIntentsErrorReason).sort())
  })
})
