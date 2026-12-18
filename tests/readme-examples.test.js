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

// R3: every code example in the README runs here. The examples live in examples/; the README
// holds exact copies (checked below). The package name and '@tetherto/wdk-wallet-evm' are
// mapped to tests/readme/ stand-ins (jest moduleNameMapper). The examples use the global fetch:
// it is a jest mock that routes 1Click requests with support.js and the example backend route
// with quoteHandler(). No network.

import { readFileSync, readdirSync } from 'fs'

import { beforeEach, afterEach, describe, expect, jest, test } from '@jest/globals'

import { MaximumFeeExceededError, ProviderError, SwidgeError, SwidgeErrorReason, ValueError } from '@tetherto/wdk-wallet/protocols'

import * as nobleUtils from '@noble/hashes/utils.js'

import {
  DEFAULT_BASE_URL,
  DUMMY_API_KEY,
  DUMMY_CURRENT_SALT,
  DUMMY_EVM_OWNER_ADDRESS,
  DUMMY_RANDOM_BYTES,
  NONCE_RANDOM_LENGTH,
  EVM_ADDRESS,
  NEAR_RPC_URL,
  NOW,
  balanceReads,
  evmSignedData,
  fetchInit,
  generateIntentResponse,
  jsonResponse,
  loadFixture,
  nextDepositAddress,
  nextSpendDepositAddress,
  postedBodies,
  quoteRequestBody,
  quoteResponse,
  routeFetch,
  routeOwnerBalances,
  signAsEvmWallet,
  signAsSolanaWallet,
  signAsTronWallet,
  tronSignedData,
  signInPayload,
  spendPayload,
  statusResponse,
  useFixedClock
} from './support.js'

import {
  WalletAccountEvm,
  created as createdWallets,
  getAddressMock,
  getBalanceMock,
  getNetworkMock,
  getTokenBalanceMock,
  quoteSendTransactionMock,
  quoteTransferMock,
  sendTransactionMock,
  signMock,
  transferMock
} from './readme/wallet-evm.js'

import { SOLANA_ADDRESS, quoteTransferMock as solanaQuoteTransferMock, signMock as solanaSignMock } from './readme/wallet-solana.js'
import { signMock as tronSignMock } from './readme/wallet-tron.js'

// The entropy of the sign-in nonce, like the clock: fixed (in beforeEach), so the signed payloads
// are exact. The module and the examples are imported after this mock.
const randomBytesMock = jest.fn()

jest.unstable_mockModule('@noble/hashes/utils.js', () => ({
  ...nobleUtils,
  randomBytes: randomBytesMock
}))

const { ConfidentialSwapError, OneClickApiError, QuoteExpiredError, QuoteVerificationError } = await import('../index.js')

const { createNearIntents } = await import('../examples/setup.js')
const { firstSwap } = await import('../examples/first-swap.js')
const { backendQuotes, localKey, proxy, quoteHandler } = await import('../examples/auth-modes.js')
const { keyless } = await import('../examples/keyless.js')
const { quotePublicly, quoteWithPrivacyLabel } = await import('../examples/confidential.js')
const { withAppFee } = await import('../examples/app-fees.js')
const { swapAllEth } = await import('../examples/max-send.js')
const { flexSwap } = await import('../examples/flex-input.js')
const { payInUsdt } = await import('../examples/pay-in-usdt.js')
const { track } = await import('../examples/status.js')
const { explain } = await import('../examples/errors.js')
const { reportOnChainHash } = await import('../examples/gasless.js')
const { readConfidentialBalance, showOwner } = await import('../examples/confidential-balance.js')
const { openPrivateBalance, withSignIn } = await import('../examples/keep-signed-in.js')
const { shieldFromTron, shieldUsdt } = await import('../examples/shield.js')
const { withdrawUsdt } = await import('../examples/withdraw.js')
const { swapPrivately } = await import('../examples/private-swap.js')
const { sendPrivately } = await import('../examples/private-send.js')
const { bridgeNow, shieldOnEthereum, withdrawOnArbitrum } = await import('../examples/bridge.js')
const { walletCreated, walletLaunched, walletRestored } = await import('../examples/choose-owner.js')
const { mergeIntoOwner, moveToPrivateFromSolana } = await import('../examples/private-balance.js')

const fetchMock = jest.fn()
const logMock = jest.fn()
const tronTransferMock = jest.fn()

globalThis.fetch = fetchMock

const CONSOLE_LOG = console.log

const SEED = 'cook voyage document eight skate token alien guide drink uncle term abuse'

const ETH_USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7'
const ETH_USDT_ASSET = 'nep141:eth-0xdac17f958d2ee523a2206206994597c13d831ec7.omft.near'
const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'
const ARB_USDT0_ASSET = 'nep141:arb-0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9.omft.near'
const BACKEND_URL = 'https://api.example.com/near-intents/quote'
const PROXY_URL = 'https://near-intents-proxy.example.com'

const TOKENS_URL = `${DEFAULT_BASE_URL}/v0/tokens`
const QUOTE_URL = `${DEFAULT_BASE_URL}/v0/quote`
const SUBMIT_URL = `${DEFAULT_BASE_URL}/v0/deposit/submit`

const EXACT_IN = { fromToken: ETH_USDT, toToken: ARB_USDT0, toChain: 'arbitrum', fromTokenAmount: 5_000_000n }

const DUMMY_TX_HASH = '0x6d2f0a3c9e1b4f7a8d5c2e0b9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d'
const DUMMY_FEE = 2_000_000_000_000n
const DUMMY_BALANCE = 10n ** 21n
const DUMMY_TOKEN_BALANCE = 10n ** 15n

const NETWORK_FEE = { type: 'network', amount: DUMMY_FEE, token: 'nep141:eth.omft.near', chain: 'eth', included: false, description: 'Estimated network fee of the deposit.' }
const WITHDRAW_FEE = { type: 'protocol', amount: 5_300n, token: ARB_USDT0_ASSET, chain: 'arb', included: true, description: '1Click withdrawal fee.' }

const CONFIDENTIAL_401 = loadFixture('error-confidential-unauthenticated.json')

// The NEAR Confidential Balance examples sign in, and the fake 1Click checks the sign-in like
// intents.near: the owner is the throwaway EVM key of support.js, whose wallet really signs.

/** The address of the NEAR Confidential Balance owner of the examples. */
const OWNER = DUMMY_EVM_OWNER_ADDRESS

/** Stubs the wallet as the owner: its address, and signatures made with its throwaway key. */
function mockOwner () {
  getAddressMock.mockResolvedValue(OWNER)
  signMock.mockImplementation(async (text) => signAsEvmWallet(text))
}

/** The sign-in payload the owner signs at NOW (current salt, randomBytes mocked). */
const OWNER_SIGN_IN_PAYLOAD = signInPayload(OWNER.toLowerCase())

/** The owner's signature of a payload, as 1Click wants it: base58 of r, s and v - 27. */
function ownerSignature (payload) {
  return evmSignedData(payload).signature
}

// A fresh deposit address per test: the module refuses a second deposit to an address for the
// whole process.
let DUMMY_DEPOSIT_ADDRESS

const statusUrl = () => `${DEFAULT_BASE_URL}/v0/status?depositAddress=${DUMMY_DEPOSIT_ADDRESS}`

/** The quote request the examples send: USDT on Ethereum to USDT0 on Arbitrum. */
function quoteBody (overrides = {}) {
  return quoteRequestBody({ originAsset: ETH_USDT_ASSET, destinationAsset: ARB_USDT0_ASSET, ...overrides })
}

/**
 * The quote of EXACT_IN: the amounts and the withdrawal fee are those of the recorded dry quote
 * that the stubbed 1Click API answers with; the network fee is the stubbed wallet estimate.
 */
function dryQuote (overrides = {}) {
  return {
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_994_183n,
    toTokenAmountMin: 4_944_241n,
    fees: [NETWORK_FEE, WITHDRAW_FEE],
    estimatedDuration: 34,
    expiry: 1_797_424_200, // REQUEST_DEADLINE, in unix seconds
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: false,
    confidentiality: 'public',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    networkFeeEstimate: { available: true },
    correlationId: 'f428c837-f6de-4712-ae8a-cec721c0f3a2',
    ...overrides
  }
}

/**
 * The result of a swidge whose live quote is answered with DUMMY_QUOTE_DEADLINE and
 * DUMMY_DEPOSIT_ADDRESS. The stubbed live quote is returned as 'quoteResponse', unchanged.
 */
function liveResult (request, overrides = {}, quote = {}) {
  const DUMMY_QUOTE_RESPONSE = quoteResponse(request, { depositAddress: DUMMY_DEPOSIT_ADDRESS, quote })
  return {
    id: DUMMY_DEPOSIT_ADDRESS,
    hash: DUMMY_TX_HASH,
    hashType: 'transaction',
    fromTokenAmount: 5_000_000n,
    toTokenAmount: 4_994_183n,
    toTokenAmountMin: 4_944_241n,
    fees: [{ ...NETWORK_FEE, description: 'Network fee of the deposit.' }, WITHDRAW_FEE],
    estimatedDuration: 34,
    expiry: 1_797_426_000, // DUMMY_QUOTE_DEADLINE, in unix seconds
    minAmountIn: 5_000_000n,
    swapType: 'EXACT_INPUT',
    confidential: false,
    confidentiality: 'public',
    networkFeeMode: 'native',
    appFeesEchoed: [],
    correlationId: 'f3e6595b-af7d-47a5-978c-1d64a2064fa2',
    depositAddress: DUMMY_DEPOSIT_ADDRESS,
    depositMemo: undefined,
    depositSubmitted: true,
    depositSubmitError: undefined,
    initialFromTokenAmount: undefined,
    requoted: false,
    quoteResponse: DUMMY_QUOTE_RESPONSE,
    quoteSignature: DUMMY_QUOTE_RESPONSE.signature,
    transactions: [{ type: 'source', chain: 'eth', hash: DUMMY_TX_HASH }],
    ...overrides
  }
}

/**
 * Asserts the calls of every wallet account mock: the given ones exactly, no call to the others.
 */
function expectAccountCalls (expected) {
  expect({
    getNetwork: getNetworkMock.mock.calls,
    getAddress: getAddressMock.mock.calls,
    getBalance: getBalanceMock.mock.calls,
    getTokenBalance: getTokenBalanceMock.mock.calls,
    quoteSendTransaction: quoteSendTransactionMock.mock.calls,
    quoteTransfer: quoteTransferMock.mock.calls,
    sendTransaction: sendTransactionMock.mock.calls,
    transfer: transferMock.mock.calls
  }).toEqual({
    getNetwork: [],
    getAddress: [],
    getBalance: [],
    getTokenBalance: [],
    quoteSendTransaction: [],
    quoteTransfer: [],
    sendTransaction: [],
    transfer: [],
    ...expected
  })
}

/**
 * Stubs the global fetch: the example backend route answers with quoteHandler(); every other url
 * is the 1Click router of support.js. Live quotes get DUMMY_DEPOSIT_ADDRESS.
 */
function mockNetwork (handlers = {}) {
  routeFetch(fetchMock, {
    quote: (request) => quoteResponse(request, { depositAddress: request.dry ? undefined : DUMMY_DEPOSIT_ADDRESS }),
    ...handlers
  })
  const oneClick = fetchMock.getMockImplementation()

  fetchMock.mockImplementation(async (url, init) => {
    if (url === BACKEND_URL) {
      const { status, body } = await quoteHandler(JSON.parse(init.body))
      return jsonResponse(body, status)
    }
    return oneClick(url, init)
  })
}

/** A status response for the swap of EXACT_IN. */
function swapStatus (status, swapDetails = {}, quote = {}) {
  return statusResponse(status, {
    swapDetails,
    quote,
    quoteRequest: { originAsset: ETH_USDT_ASSET, destinationAsset: ARB_USDT0_ASSET }
  })
}

describe('@defuse-protocol/wdk-protocol-swidge-near-intents', () => {
  describe('README examples (R3)', () => {
    beforeEach(() => {
      DUMMY_DEPOSIT_ADDRESS = nextDepositAddress()
      fetchMock.mockReset()
      logMock.mockReset()
      for (const mock of [getNetworkMock, getAddressMock, getBalanceMock, getTokenBalanceMock, quoteSendTransactionMock, quoteTransferMock, sendTransactionMock, transferMock, signMock, tronTransferMock]) {
        mock.mockReset()
      }
      randomBytesMock.mockReset()
      randomBytesMock.mockImplementation((length) => DUMMY_RANDOM_BYTES.slice(0, length))
      console.log = logMock
      useFixedClock()
      delete process.env.APP_NAME
      delete process.env.NEAR_INTENTS_API_KEY
      createdWallets.length = 0
    })

    afterEach(() => {
      console.log = CONSOLE_LOG
      jest.useRealTimers()
    })

    describe('quick start', () => {
      // The quick start example runs quoteSwidge, swidge and waitForCompletion in one function,
      // so the test asserts the effects of the three calls together.
      test('should register with WDK and run a keyed swap to completion', async () => {
        const DUMMY_PAYOUT_HASH = '0x9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d6d2f0a3c9e1b4f7a8d5c2e0b'
        mockNetwork({
          status: () => swapStatus('SUCCESS', {
            originChainTxHashes: [{ hash: DUMMY_TX_HASH, explorerUrl: '' }],
            destinationChainTxHashes: [{ hash: DUMMY_PAYOUT_HASH, explorerUrl: '' }]
          })
        })
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
        transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_FEE })
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

        const nearIntents = await createNearIntents(SEED)
        const status = await firstSwap(nearIntents)

        // quoteSwidge
        expect(logMock).toHaveBeenNthCalledWith(1, 'Minimum received:', 4_944_241n, 'Fees:', [NETWORK_FEE, WITHDRAW_FEE])
        // swidge
        expect(logMock).toHaveBeenNthCalledWith(2, 'Deposit tx:', DUMMY_TX_HASH, 'Swap id:', DUMMY_DEPOSIT_ADDRESS)
        // waitForCompletion
        expect(logMock).toHaveBeenNthCalledWith(3, 'Status:', 'completed')
        expect(logMock).toHaveBeenCalledTimes(3)
        expect(status).toEqual({
          status: 'completed',
          rawStatus: 'SUCCESS',
          updatedAt: '2026-12-07T20:47:06.086Z',
          correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
          swapType: 'EXACT_INPUT',
          minAmountIn: 5_000_000n,
          depositedAmount: undefined,
          refundedAmount: 0n,
          refundReason: undefined,
          transactions: [
            { type: 'source', chain: 'eth', hash: DUMMY_TX_HASH },
            { type: 'destination', chain: 'arb', hash: DUMMY_PAYOUT_HASH }
          ]
        })
        expect(createdWallets.map(({ config }) => config)).toEqual([{ provider: 'https://ethereum-rpc.publicnode.com' }])
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[], []],
          getBalance: [[]],
          getTokenBalance: [[ETH_USDT], [ETH_USDT]],
          quoteTransfer: [
            [{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }],
            [{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]
          ],
          transfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
          [QUOTE_URL, fetchInit('POST', { body: quoteBody(), apiKey: DUMMY_API_KEY })],
          [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
          [QUOTE_URL, fetchInit('POST', { body: quoteBody({ dry: false }), apiKey: DUMMY_API_KEY })],
          [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS }, apiKey: DUMMY_API_KEY })],
          [statusUrl(), fetchInit('GET', { apiKey: DUMMY_API_KEY })],
          [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })]
        ])
      })

      test('should set the referral from APP_NAME', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
        process.env.APP_NAME = 'My Wallet'

        const nearIntents = await createNearIntents(SEED)
        const quote = await nearIntents.quoteSwidge(EXACT_IN)

        expect(quote).toEqual(dryQuote())
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET')],
          [QUOTE_URL, fetchInit('POST', { body: quoteBody({ referral: 'my-wallet-tether-wdk', confidentiality: 'public' }) })]
        ])
      })

      test('should fall back to keyless public quotes without NEAR_INTENTS_API_KEY', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })

        const nearIntents = await createNearIntents(SEED)
        const quote = await nearIntents.quoteSwidge(EXACT_IN)

        expect(quote).toEqual(dryQuote())
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET')],
          [QUOTE_URL, fetchInit('POST', { body: quoteBody({ confidentiality: 'public' }) })]
        ])
      })
    })

    describe('auth modes', () => {
      test('should quote publicly without a key header (keyless)', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })

        const quote = await keyless(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

        expect(quote).toEqual(dryQuote())
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET')],
          [QUOTE_URL, fetchInit('POST', { body: quoteBody({ confidentiality: 'public' }) })]
        ])
      })

      test('should send X-API-Key on every request and quote confidentially (local key)', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

        const quote = await localKey(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

        expect(quote).toEqual(dryQuote({ confidential: true, confidentiality: 'basic' }))
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
          [QUOTE_URL, fetchInit('POST', { body: quoteBody(), apiKey: DUMMY_API_KEY })]
        ])
      })

      test('should send every request to the proxy without a key (proxy)', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })

        const quote = await proxy(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

        expect(quote).toEqual(dryQuote({ confidential: true, confidentiality: 'basic' }))
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [`${PROXY_URL}/v0/tokens`, fetchInit('GET')],
          [`${PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteBody() })]
        ])
      })

      test('should get the quote from the backend, which adds the key, then deposit (backend quotes)', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
        transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_FEE })
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

        const result = await backendQuotes(new WalletAccountEvm()).swidge(EXACT_IN)

        expect(result).toEqual(liveResult(quoteBody({ dry: false }), { confidential: true, confidentiality: 'basic' }))
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          getBalance: [[]],
          getTokenBalance: [[ETH_USDT], [ETH_USDT]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]],
          transfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET')],
          [BACKEND_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(quoteBody({ dry: false })) }],
          [QUOTE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY }, body: JSON.stringify(quoteBody({ dry: false })) }],
          [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } })]
        ])
      })

      test('should turn a 401 of the backend into a ConfidentialSwapError (backend quotes)', async () => {
        mockNetwork({ quote: () => jsonResponse(CONFIDENTIAL_401, 401) })
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

        const promise = backendQuotes(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED',
          message: "1Click requires partner authentication for confidential swaps (User authentication is required for confidential intent quotes). Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent."
        })
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET')],
          [BACKEND_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(quoteBody()) }],
          [QUOTE_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY }, body: JSON.stringify(quoteBody()) }]
        ])
      })
    })

    describe('confidentiality', () => {
      test('should label a confidential quote', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY

        const quote = await quoteWithPrivacyLabel(localKey(new WalletAccountEvm()), EXACT_IN)

        expect(quote).toEqual(dryQuote({ confidential: true, confidentiality: 'basic' }))
        expect(logMock.mock.calls).toEqual([['Confidential swap']])
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
          [QUOTE_URL, fetchInit('POST', { body: quoteBody(), apiKey: DUMMY_API_KEY })]
        ])
      })

      test('should report and rethrow a refused confidential quote without retrying publicly', async () => {
        const MESSAGE = "1Click requires partner authentication for confidential swaps (User authentication is required for confidential intent quotes). Configure a partner API key ('apiKey'), or a proxy ('baseUrl') or 'quoteProvider' that adds one; or set 'confidential: false' to swap publicly. Nothing was sent."
        mockNetwork({ quote: () => jsonResponse(CONFIDENTIAL_401, 401) })
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)

        const promise = quoteWithPrivacyLabel(proxy(new WalletAccountEvm()), EXACT_IN)

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED', message: MESSAGE })
        expect(logMock.mock.calls).toEqual([['Confidential swaps are not available:', MESSAGE]])
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [`${PROXY_URL}/v0/tokens`, fetchInit('GET')],
          [`${PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteBody() })]
        ])
      })

      test('should quote publicly for one call', async () => {
        mockNetwork()
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        getAddressMock.mockResolvedValue(EVM_ADDRESS)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })

        const quote = await quotePublicly(proxy(new WalletAccountEvm()), EXACT_IN)

        expect(quote).toEqual(dryQuote())
        expectAccountCalls({
          getNetwork: [[]],
          getAddress: [[]],
          quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
        })
        expect(fetchMock.mock.calls).toEqual([
          [`${PROXY_URL}/v0/tokens`, fetchInit('GET')],
          [`${PROXY_URL}/v0/quote`, fetchInit('POST', { body: quoteBody({ confidentiality: 'public' }) })]
        ])
      })
    })

    test('should send the referral and the app fee (attribution and app fees)', async () => {
      mockNetwork()
      getNetworkMock.mockResolvedValue({ chainId: 1n })
      getAddressMock.mockResolvedValue(EVM_ADDRESS)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
      process.env.APP_NAME = 'acme'

      const quote = await withAppFee(new WalletAccountEvm()).quoteSwidge(EXACT_IN)

      expect(quote).toEqual(dryQuote({
        confidential: true,
        confidentiality: 'basic',
        fees: [
          NETWORK_FEE,
          WITHDRAW_FEE,
          { type: 'affiliate', amount: 15_000n, token: ETH_USDT_ASSET, chain: 'eth', included: true, description: 'App fee of 30 bps for your-fee-account.near.' }
        ],
        appFeesEchoed: [{ recipient: 'your-fee-account.near', fee: 30 }]
      }))
      expectAccountCalls({
        getNetwork: [[]],
        getAddress: [[]],
        quoteTransfer: [[{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }]]
      })
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET', { apiKey: DUMMY_API_KEY })],
        [QUOTE_URL, fetchInit('POST', {
          body: quoteBody({ referral: 'acme-tether-wdk', appFees: [{ recipient: 'your-fee-account.near', fee: 30 }] }),
          apiKey: DUMMY_API_KEY
        })]
      ])
    })

    test('should swap the whole ETH balance minus 1.5 times the gas estimate (max send)', async () => {
      const DUMMY_ETH_BALANCE = 10n ** 18n
      const DUMMY_GAS_FEE = 10n ** 12n
      const AMOUNT = DUMMY_ETH_BALANCE - 15n * 10n ** 11n
      const LIVE_BODY = quoteBody({ dry: false, originAsset: 'nep141:eth.omft.near', amount: AMOUNT.toString(), confidentiality: 'public' })
      mockNetwork()
      getNetworkMock.mockResolvedValue({ chainId: 1n })
      getAddressMock.mockResolvedValue(EVM_ADDRESS)
      getBalanceMock.mockResolvedValue(DUMMY_ETH_BALANCE)
      quoteSendTransactionMock.mockResolvedValue({ fee: DUMMY_GAS_FEE })
      sendTransactionMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_GAS_FEE })

      const result = await swapAllEth(keyless(new WalletAccountEvm()))

      expect(result).toEqual(liveResult(LIVE_BODY, {
        fromTokenAmount: AMOUNT,
        minAmountIn: AMOUNT,
        fees: [{ ...NETWORK_FEE, amount: DUMMY_GAS_FEE, description: 'Network fee of the deposit.' }, WITHDRAW_FEE]
      }))
      expect(logMock.mock.calls).toEqual([['Spendable ETH after the gas reserve:', AMOUNT]])
      expectAccountCalls({
        getNetwork: [[]],
        getAddress: [[], [], []],
        getBalance: [[], [], [], []],
        quoteSendTransaction: [
          [{ to: EVM_ADDRESS, value: DUMMY_ETH_BALANCE }],
          [{ to: EVM_ADDRESS, value: DUMMY_ETH_BALANCE }],
          [{ to: DUMMY_DEPOSIT_ADDRESS, value: AMOUNT }]
        ],
        sendTransaction: [[{ to: DUMMY_DEPOSIT_ADDRESS, value: AMOUNT }]]
      })
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [TOKENS_URL, fetchInit('GET')],
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: LIVE_BODY })],
        [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } })]
      ])
    })

    test('should show minAmountIn and send amountIn (FLEX_INPUT)', async () => {
      const FLEX_BODY = quoteBody({ dry: false, swapType: 'FLEX_INPUT', amount: '100000000', confidentiality: 'public' })
      const DUMMY_USDT_BALANCE = 10n ** 9n
      mockNetwork({
        quote: (request) => quoteResponse(request, { depositAddress: request.dry ? undefined : DUMMY_DEPOSIT_ADDRESS, quote: { minAmountIn: '99000000' } })
      })
      getNetworkMock.mockResolvedValue({ chainId: 1n })
      getAddressMock.mockResolvedValue(EVM_ADDRESS)
      getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
      getTokenBalanceMock.mockResolvedValue(DUMMY_USDT_BALANCE)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_FEE })

      const result = await flexSwap(keyless(new WalletAccountEvm()))

      expect(result).toEqual(liveResult(FLEX_BODY, { fromTokenAmount: 100_000_000n, minAmountIn: 99_000_000n, swapType: 'FLEX_INPUT' }, { minAmountIn: '99000000' }))
      expect(logMock.mock.calls).toEqual([['Any total deposit from', 99_000_000n, 'is swapped']])
      expectAccountCalls({
        getNetwork: [[]],
        getAddress: [[], []],
        getBalance: [[]],
        getTokenBalance: [[ETH_USDT], [ETH_USDT]],
        quoteTransfer: [
          [{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 100_000_000n }],
          [{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 100_000_000n }]
        ],
        transfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 100_000_000n }]]
      })
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: { ...FLEX_BODY, dry: true } })],
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: FLEX_BODY })],
        [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } })]
      ])
    })

    test('should pay the merchant an exact output (pay in USDT)', async () => {
      const MERCHANT = '0x1111111111111111111111111111111111111111'
      const EXACT_OUT_BODY = quoteBody({ dry: false, swapType: 'EXACT_OUTPUT', amount: '4000000', recipient: MERCHANT, confidentiality: 'public' })
      mockNetwork()
      getNetworkMock.mockResolvedValue({ chainId: 1n })
      getAddressMock.mockResolvedValue(EVM_ADDRESS)
      getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
      getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
      quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
      transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_FEE })

      const result = await payInUsdt(keyless(new WalletAccountEvm()), { merchant: MERCHANT, price: 4_000_000n })

      // The stubbed quote asks for the recorded 5 USDT input and quotes the recorded output.
      expect(result).toEqual(liveResult(EXACT_OUT_BODY, { swapType: 'EXACT_OUTPUT' }))
      expect(logMock.mock.calls).toEqual([['The user pays', 5_000_000n, 'USDT (base units)']])
      expectAccountCalls({
        getNetwork: [[]],
        getAddress: [[], []],
        getBalance: [[]],
        getTokenBalance: [[ETH_USDT], [ETH_USDT]],
        quoteTransfer: [
          [{ token: ETH_USDT, recipient: EVM_ADDRESS, amount: 5_000_000n }],
          [{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]
        ],
        transfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]]
      })
      expect(fetchMock.mock.calls).toEqual([
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: { ...EXACT_OUT_BODY, dry: true } })],
        [TOKENS_URL, fetchInit('GET')],
        [QUOTE_URL, fetchInit('POST', { body: EXACT_OUT_BODY })],
        [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } })]
      ])
    })

    describe('status', () => {
      test('should report the shortfall of an incomplete deposit', async () => {
        mockNetwork({ status: () => swapStatus('INCOMPLETE_DEPOSIT', { depositedAmount: '3000000' }, { amountIn: '5000000', minAmountIn: '5000000' }) })

        const status = await track(keyless(new WalletAccountEvm()), DUMMY_DEPOSIT_ADDRESS)

        expect(status).toEqual({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          updatedAt: '2026-12-07T20:47:06.086Z',
          correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
          swapType: 'EXACT_INPUT',
          minAmountIn: 5_000_000n,
          depositedAmount: 3_000_000n,
          refundedAmount: 0n,
          refundReason: undefined,
          transactions: [],
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 5_000_000n,
            depositedAmount: 3_000_000n,
            shortfall: 2_000_000n,
            deadline: 1_797_426_000, // DUMMY_QUOTE_DEADLINE, in unix seconds
            depositAddress: DUMMY_DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        })
        expect(logMock.mock.calls).toEqual([
          ['Status:', 'action-required'],
          [`Send 2000000 more to ${DUMMY_DEPOSIT_ADDRESS} before 2026-12-16T13:00:00.000Z, or the deposit is refunded.`]
        ])
        expectAccountCalls({})
        expect(fetchMock.mock.calls).toEqual([
          [statusUrl(), fetchInit('GET')],
          [TOKENS_URL, fetchInit('GET')]
        ])
      })

      test('should return a final status', async () => {
        mockNetwork({ status: () => swapStatus('REFUNDED', { refundedAmount: '5000000' }) })

        const status = await track(keyless(new WalletAccountEvm()), DUMMY_DEPOSIT_ADDRESS)

        expect(status).toEqual({
          status: 'refunded',
          rawStatus: 'REFUNDED',
          updatedAt: '2026-12-07T20:47:06.086Z',
          correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
          swapType: 'EXACT_INPUT',
          minAmountIn: 5_000_000n,
          depositedAmount: undefined,
          refundedAmount: 5_000_000n,
          refundReason: undefined,
          transactions: []
        })
        expect(logMock.mock.calls).toEqual([['Status:', 'refunded']])
        expectAccountCalls({})
        expect(fetchMock.mock.calls).toEqual([
          [statusUrl(), fetchInit('GET')],
          [TOKENS_URL, fetchInit('GET')]
        ])
      })
    })

    describe('errors', () => {
      test.each([
        ['QuoteExpiredError', new QuoteExpiredError('dummy-expired', { reason: 'QUOTE_EXPIRED' }), 'The quote expired. Get a new quote.'],
        ['QuoteVerificationError', new QuoteVerificationError('dummy-mismatch', { reason: 'QUOTE_MISMATCH' }), 'The quote failed the safety checks. Nothing was sent.'],
        ['ConfidentialSwapError', new ConfidentialSwapError('dummy-confidential', { reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED' }), 'Confidential swaps need a partner key. Nothing was sent.'],
        ['MaximumFeeExceededError', new MaximumFeeExceededError('dummy-fee', {}), 'Fees are above your limit. Nothing was sent.'],
        ['INSUFFICIENT_TOKEN_BALANCE', new SwidgeError('dummy-balance', { reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE }), 'Not enough tokens.'],
        ['INSUFFICIENT_BALANCE', new SwidgeError('dummy-balance', { reason: SwidgeErrorReason.INSUFFICIENT_BALANCE }), 'Not enough funds for the amount and the network fee.'],
        ['COULD_NOT_MET_THRESHOLD', new SwidgeError('dummy-threshold', { reason: SwidgeErrorReason.COULD_NOT_MET_THRESHOLD }), 'The quote is below your minimum output.'],
        ['ValueError', new ValueError('dummy-bad-recipient'), 'Check the swap details: dummy-bad-recipient'],
        ['ProviderError', Object.assign(new ProviderError('dummy-down', { reason: 'NETWORK_ERROR' }), { correlationId: 'dummy-correlation-id' }), 'NEAR Intents did not answer. Try again later (id: dummy-correlation-id).']
      ])('should explain a %s', (_, error, message) => {
        expect(explain(error)).toBe(message)
      })

      test('should rethrow other errors', () => {
        const ERROR = Object.assign(new Error('dummy-denied'), { name: 'PolicyViolationError' })

        let thrown
        try {
          explain(ERROR)
        } catch (error) {
          thrown = error
        }

        expect(thrown).toBe(ERROR)
      })
    })

    describe('gasless', () => {
      test('should not report the hash of a transaction', async () => {
        mockNetwork()

        await reportOnChainHash(keyless(new WalletAccountEvm()), { id: DUMMY_DEPOSIT_ADDRESS, hashType: 'transaction', hash: DUMMY_TX_HASH }, DUMMY_TX_HASH)

        expectAccountCalls({})
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should report the on-chain hash of a user operation', async () => {
        const DUMMY_USER_OPERATION_HASH = '0x1b4f7a8d5c2e0b9f4a1d3c7e6b5a4f3d2c1b0a9e8d7c6b5a4f3e2d6d2f0a3c9e'
        mockNetwork()

        await reportOnChainHash(keyless(new WalletAccountEvm()), { id: DUMMY_DEPOSIT_ADDRESS, hashType: 'user-operation', hash: DUMMY_USER_OPERATION_HASH }, DUMMY_TX_HASH)

        expectAccountCalls({})
        expect(fetchMock.mock.calls).toEqual([
          [SUBMIT_URL, fetchInit('POST', { body: { txHash: DUMMY_TX_HASH, depositAddress: DUMMY_DEPOSIT_ADDRESS } })]
        ])
      })
    })

    describe('NEAR Confidential Balance', () => {
      const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken

      test('should show the owner id without any request', async () => {
        mockNetwork()
        getAddressMock.mockResolvedValue(EVM_ADDRESS)

        await showOwner(keyless(new WalletAccountEvm()))

        expect(logMock).toHaveBeenCalledWith('NEAR Confidential Balance owner:', EVM_ADDRESS.toLowerCase())
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should sign in once, then read the balance', async () => {
        mockNetwork()
        mockOwner()
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
        const nearIntents = await createNearIntents(SEED)

        const first = await readConfidentialBalance(nearIntents)
        const second = await readConfidentialBalance(nearIntents)

        const BALANCES = [
          { token: 'nep141:usdt.tether-token.near', amount: 5_000_000n },
          { token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', amount: 1_250_000n }
        ]
        expect(first).toEqual(BALANCES)
        expect(second).toEqual(BALANCES)
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(OWNER_SIGN_IN_PAYLOAD)
        expect(randomBytesMock).toHaveBeenCalledTimes(1)
        expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
        expect(postedBodies(fetchMock, '/v0/auth/authenticate')).toEqual([{ signedData: evmSignedData(OWNER_SIGN_IN_PAYLOAD) }])
        expect(fetchMock.mock.calls.map(([url, init]) => [url, init.headers])).toEqual([
          [NEAR_RPC_URL, { Accept: 'application/json', 'Content-Type': 'application/json' }],
          [`${DEFAULT_BASE_URL}/v0/auth/authenticate`, { Accept: 'application/json', 'Content-Type': 'application/json', 'X-API-Key': DUMMY_API_KEY }],
          [`${DEFAULT_BASE_URL}/v0/account/balances`, { Accept: 'application/json', 'X-API-Key': DUMMY_API_KEY, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` }],
          [`${DEFAULT_BASE_URL}/v0/account/balances`, { Accept: 'application/json', 'X-API-Key': DUMMY_API_KEY, Authorization: `Bearer ${DUMMY_ACCESS_TOKEN}` }]
        ])
      })

      test('should not sign again with a valid session, and pass a read error through', async () => {
        mockNetwork({ balances: () => jsonResponse({ message: 'dummy-unavailable' }, 404) })
        mockOwner()
        const nearIntents = keyless(new WalletAccountEvm())
        await nearIntents.authenticateConfidentialBalance()

        const promise = readConfidentialBalance(nearIntents)

        await expect(promise).rejects.toBeInstanceOf(ProviderError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NOT_FOUND',
          message: '1Click API GET /v0/account/balances failed with HTTP 404: dummy-unavailable.'
        })
        expect(signMock).toHaveBeenCalledTimes(1)
      })
    })

    describe('keeping the user signed in', () => {
      const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken
      const DUMMY_REFRESH_TOKEN = loadFixture('confidential/auth-response.json').refreshToken

      /**
       * 1 ms after the access token of the sign-in fixture (3600 s) has less than 10 minutes left:
       * NOW + 3600 s - 600 s + 1 ms.
       */
      const INSIDE_RENEWAL_MARGIN = NOW + 3_000_001

      const BALANCES = [
        { token: 'nep141:usdt.tether-token.near', amount: 5_000_000n },
        { token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', amount: 1_250_000n }
      ]

      test('should sign in once when the screen first opens, then reuse and silently renew the session', async () => {
        mockNetwork()
        mockOwner()
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
        const nearIntents = await createNearIntents(SEED)

        await expect(openPrivateBalance(nearIntents)).resolves.toEqual(BALANCES)
        await expect(openPrivateBalance(nearIntents)).resolves.toEqual(BALANCES)
        // Less than 10 minutes of the access token left: renewed with the refresh token.
        jest.setSystemTime(INSIDE_RENEWAL_MARGIN)
        await expect(openPrivateBalance(nearIntents)).resolves.toEqual(BALANCES)

        expect(logMock.mock.calls).toEqual([
          ['NEAR Confidential Balance session:', 'signed'],
          ['NEAR Confidential Balance session:', 'cached'],
          ['NEAR Confidential Balance session:', 'refreshed']
        ])
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(OWNER_SIGN_IN_PAYLOAD)
        expect(postedBodies(fetchMock, '/v0/auth/refresh')).toEqual([{ refreshToken: DUMMY_REFRESH_TOKEN }])
      })

      test('should sign in on the reauth account and try once more when a call needs a new sign-in', async () => {
        mockNetwork()
        mockOwner()
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
        const nearIntents = await createNearIntents(SEED)

        const balances = await withSignIn(nearIntents, () => nearIntents.getConfidentialBalances())

        expect(balances).toEqual(BALANCES)
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(OWNER_SIGN_IN_PAYLOAD)
        expect(fetchMock.mock.calls.filter(([url]) => url.endsWith('/v0/account/balances'))).toEqual([
          [`${DEFAULT_BASE_URL}/v0/account/balances`, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN })]
        ])
      })

      test('should pass through an error that a sign-in does not fix, without signing', async () => {
        mockNetwork({ balances: () => jsonResponse({ message: 'dummy-unavailable' }, 404) })
        mockOwner()
        const nearIntents = keyless(new WalletAccountEvm())
        await nearIntents.authenticateConfidentialBalance()
        signMock.mockClear()
        fetchMock.mockClear()

        const promise = withSignIn(nearIntents, () => nearIntents.getConfidentialBalances())

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'NOT_FOUND',
          message: '1Click API GET /v0/account/balances failed with HTTP 404: dummy-unavailable.'
        })
        expect(signMock).not.toHaveBeenCalled()
        expect(fetchMock.mock.calls).toEqual([[`${DEFAULT_BASE_URL}/v0/account/balances`, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN })]])
      })
    })

    describe('choosing the owner', () => {
      const OWNER_REF = { accountId: OWNER.toLowerCase(), family: 'evm', index: 0, blockchain: 'ethereum' }
      const OWNER_RECORD = { version: 1, family: 'evm', index: 0, accountId: OWNER_REF.accountId }
      const SOLANA_ID = 'b89974dde84f7be5b7866e9194918464fea5465ed0cb47f76bf4d9dc5c58f76a'
      const TRON_ID = '0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326'
      const SOL_USDT_ASSET = 'nep141:sol-c800a4bd850783ccb82c2b2c7e84175443606352.omft.near'
      const NEAR_USDT_ASSET = 'nep141:usdt.tether-token.near'

      /** The sign-ins discovery and the examples sent, by signer id, in order. */
      function signIns () {
        return postedBodies(fetchMock, '/v0/auth/authenticate').map(({ signedData }) => JSON.parse(signedData.payload).signer_id)
      }

      beforeEach(() => {
        solanaQuoteTransferMock.mockReset()
        solanaSignMock.mockReset()
        tronSignMock.mockReset()
        // Every account of the wallet really signs with its throwaway key.
        mockOwner()
        solanaSignMock.mockImplementation(async (text) => signAsSolanaWallet(text))
        tronSignMock.mockImplementation(async (text) => signAsTronWallet(text))
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
      })

      test('should choose the app\'s owner for a wallet just created: no discovery, nothing signed or sent', async () => {
        const { wdk, owner, ownerRecord } = await walletCreated(SEED)

        expect(owner).toEqual(OWNER_REF)
        expect(ownerRecord).toEqual(OWNER_RECORD)
        expect(fetchMock).not.toHaveBeenCalled()
        expect(signMock).not.toHaveBeenCalled()
        expect(solanaSignMock).not.toHaveBeenCalled()
        expect(tronSignMock).not.toHaveBeenCalled()
        for (const chain of ['ethereum', 'solana', 'tron']) {
          expect(await (await wdk.getAccount(chain, 0)).getSwidgeProtocol('near-intents').getConfidentialAccountId()).toBe(OWNER_REF.accountId)
        }
      })

      test('should discover on a restore, lock to the funded owner and return the record to store', async () => {
        routeOwnerBalances(fetchMock, { [OWNER_REF.accountId]: { [NEAR_USDT_ASSET]: '5000000' } })

        const { wdk, owner, ownerRecord, otherBalances } = await walletRestored(SEED)

        expect(owner).toEqual(OWNER_REF)
        expect(ownerRecord).toEqual(OWNER_RECORD)
        expect(otherBalances).toEqual([])
        expect(signIns()).toEqual([OWNER_REF.accountId, SOLANA_ID, TRON_ID]) // one message signature per candidate, no gas
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([])
        for (const chain of ['ethereum', 'solana', 'tron']) {
          expect(await (await wdk.getAccount(chain, 0)).getSwidgeProtocol('near-intents').getConfidentialAccountId()).toBe(OWNER_REF.accountId)
        }
      })

      test('should let funds win over the app\'s owner choice on a restore', async () => {
        routeOwnerBalances(fetchMock, { [SOLANA_ID]: { [NEAR_USDT_ASSET]: '5000000' } })

        const { owner, ownerRecord, otherBalances } = await walletRestored(SEED)

        expect(owner).toEqual({ accountId: SOLANA_ID, family: 'solana', index: 0, blockchain: 'solana' })
        expect(ownerRecord).toEqual({ version: 1, family: 'solana', index: 0, accountId: SOLANA_ID })
        expect(otherBalances).toEqual([])
      })

      test('should apply the app\'s owner choice on a restore that finds no funds', async () => {
        routeOwnerBalances(fetchMock, {})

        const { owner, otherBalances } = await walletRestored(SEED)

        expect(owner).toEqual(OWNER_REF)
        expect(otherBalances).toEqual([])
        expect(signIns()).toEqual([OWNER_REF.accountId, SOLANA_ID, TRON_ID])
      })

      test('should keep the stored record on every later launch: checked against the wallet, nothing signed or sent', async () => {
        const stored = JSON.parse(JSON.stringify(OWNER_RECORD))

        const { owner } = await walletLaunched(SEED, stored)

        expect(owner).toEqual(OWNER_REF)
        expect(fetchMock).not.toHaveBeenCalled()
        expect(signMock).not.toHaveBeenCalled()
        expect(solanaSignMock).not.toHaveBeenCalled()
      })

      test('should find a second funded balance and merge it into the owner with a private send', async () => {
        let liveQuote
        routeOwnerBalances(fetchMock, {
          [OWNER_REF.accountId]: { [NEAR_USDT_ASSET]: '5000000' },
          [TRON_ID]: { [NEAR_USDT_ASSET]: '2000000' }
        }, {
          quote: (request) => {
            liveQuote = quoteResponse(request, { depositAddress: request.dry ? undefined : nextSpendDepositAddress() })
            return liveQuote
          },
          generateIntent: () => generateIntentResponse(spendPayload(liveQuote, TRON_ID), 'tip191')
        })
        const { wdk, owner, otherBalances } = await walletRestored(SEED)
        expect(otherBalances).toEqual([{ accountId: TRON_ID, family: 'tron', index: 0, blockchain: 'tron', balances: [{ token: NEAR_USDT_ASSET, amount: 2_000_000n }] }])
        tronSignMock.mockClear()
        getAddressMock.mockResolvedValue('0x724ade1293E8D4EA213920C2983B59B78bab8Fad') // EIP-55, as wdk-wallet-evm returns it

        const sends = await mergeIntoOwner(wdk, owner, otherBalances[0])

        const payload = JSON.stringify(spendPayload(liveQuote, TRON_ID))
        const DUMMY_SUBMITTED_INTENT = loadFixture('confidential/submit-intent.json')
        expect(sends).toEqual([{
          id: liveQuote.quote.depositAddress,
          hash: undefined,
          hashType: 'intent',
          fees: [{ type: 'protocol', amount: 5_300n, token: NEAR_USDT_ASSET, chain: 'near', included: true, description: '1Click withdrawal fee.' }],
          transactions: [],
          fromTokenAmount: 2_000_000n,
          toTokenAmount: 4_994_183n,
          toTokenAmountMin: 4_944_241n,
          depositAddress: liveQuote.quote.depositAddress,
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
          quoteSignature: liveQuote.signature,
          quoteResponse: liveQuote,
          expiry: 1_797_683_400, // the spend quote deadline, 2026-12-19T12:30:00Z, in unix seconds
          estimatedDuration: 34,
          requoted: false,
          initialFromTokenAmount: undefined,
          intentHash: DUMMY_SUBMITTED_INTENT.intentHash,
          confidentialBalanceBefore: [{ token: NEAR_USDT_ASSET, amount: 2_000_000n }]
        }])
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([quoteBody({
          dry: false,
          originAsset: NEAR_USDT_ASSET,
          destinationAsset: NEAR_USDT_ASSET,
          amount: '2000000',
          depositType: 'CONFIDENTIAL_INTENTS',
          refundTo: TRON_ID,
          refundType: 'CONFIDENTIAL_INTENTS',
          recipient: OWNER_REF.accountId,
          recipientType: 'CONFIDENTIAL_INTENTS'
        })])
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{ type: 'swap_transfer', signedData: tronSignedData(payload) }])
        expect(tronSignMock).toHaveBeenCalledTimes(1) // the intent only: the discovery sign-in is reused
        expect(tronSignMock).toHaveBeenCalledWith(payload)
      })

      test('should sign in with the owner and quote a move to private from Solana into the owner balance', async () => {
        routeOwnerBalances(fetchMock, { [OWNER_REF.accountId]: { [NEAR_USDT_ASSET]: '5000000' } })
        solanaQuoteTransferMock.mockResolvedValue({ fee: 5_000n })
        const { wdk, owner } = await walletRestored(SEED)
        signMock.mockClear()
        solanaSignMock.mockClear()

        const { privateAddress, balances, toTokenAmountMin } = await moveToPrivateFromSolana(wdk, owner, 5_000_000n)

        expect(privateAddress).toBe(OWNER_REF.accountId)
        expect(balances).toEqual([{ token: NEAR_USDT_ASSET, amount: 5_000_000n }])
        expect(toTokenAmountMin).toBe(4_944_241n) // the recorded dry quote
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(signMock).toHaveBeenCalledWith(OWNER_SIGN_IN_PAYLOAD)
        expect(solanaSignMock).not.toHaveBeenCalled()
        expect(fetchMock).toHaveBeenCalledWith(`${DEFAULT_BASE_URL}/v0/account/balances`, fetchInit('GET', { apiKey: DUMMY_API_KEY, bearer: `dummy-session-${OWNER_REF.accountId}` }))
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([quoteBody({
          dry: true,
          originAsset: SOL_USDT_ASSET,
          destinationAsset: SOL_USDT_ASSET,
          refundTo: SOLANA_ADDRESS,
          recipient: OWNER_REF.accountId,
          recipientType: 'CONFIDENTIAL_INTENTS'
        })])
      })
    })

    describe('shield', () => {
      const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken
      const FIXTURE_READ = { 'nep141:usdt.tether-token.near': '5000000', 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near': '1250000' }
      const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
      const TRON_USDT_ASSET = 'nep141:tron-d28a265909efecdcee7c5028585214ea0b96f015.omft.near'
      const TRON_PAYER = 'TXYZopYRdj2D9XRtbG411XZZ3kM5VkAeBf'

      /** A Tron account of the host app that pays the shield deposit. */
      class DummyTronAccount {
        async getAddress () { return TRON_PAYER }
        transfer (options) { return tronTransferMock(options) }
      }

      test("should sign in, shield USDT from the account's chain and confirm it by the balance", async () => {
        mockNetwork({ status: () => swapStatus('SUCCESS'), balances: balanceReads(FIXTURE_READ, { ...FIXTURE_READ, [ETH_USDT_ASSET]: '5000000' }) })
        getNetworkMock.mockResolvedValue({ chainId: 1n })
        mockOwner()
        getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
        getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
        quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
        transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_FEE })
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
        const nearIntents = await createNearIntents(SEED)

        const shielded = await shieldUsdt(nearIntents, 5_000_000n)

        expect(shielded).toEqual({
          status: 'SETTLED',
          balances: [
            { token: 'nep141:usdt.tether-token.near', amount: 5_000_000n },
            { token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', amount: 1_250_000n },
            { token: ETH_USDT_ASSET, amount: 5_000_000n }
          ]
        })
        // The example confirms the shield by the balance: it never asks for the status.
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
          NEAR_RPC_URL,
          `${DEFAULT_BASE_URL}/v0/auth/authenticate`,
          `${DEFAULT_BASE_URL}/v0/account/balances`,
          TOKENS_URL,
          QUOTE_URL,
          SUBMIT_URL,
          `${DEFAULT_BASE_URL}/v0/account/balances`
        ])
        const request = quoteBody({
          dry: false,
          destinationAsset: ETH_USDT_ASSET,
          refundTo: OWNER,
          recipient: OWNER.toLowerCase(),
          recipientType: 'CONFIDENTIAL_INTENTS'
        })
        expect(fetchMock).toHaveBeenCalledWith(QUOTE_URL, fetchInit('POST', { body: request, apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
        expect(transferMock).toHaveBeenCalledTimes(1)
        expect(transferMock).toHaveBeenCalledWith({ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n })
      })

      test('should let a Tron account of the app pay the shield deposit', async () => {
        const DUMMY_TRON_DEPOSIT_ADDRESS = 'TKHuVq1oKVruCGLvqVexFs6dawKv6fQgFs'
        mockNetwork({
          quote: (request) => quoteResponse(request, { depositAddress: DUMMY_TRON_DEPOSIT_ADDRESS }),
          balances: balanceReads(FIXTURE_READ, { ...FIXTURE_READ, [TRON_USDT_ASSET]: '5000000' })
        })
        mockOwner()
        tronTransferMock.mockResolvedValue({ hash: 'dummy-tron-tx-hash', fee: 1_000_000n })
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
        const nearIntents = await createNearIntents(SEED)

        const settlement = await shieldFromTron(nearIntents, new DummyTronAccount(), 5_000_000n)

        expect(settlement).toEqual({
          status: 'SETTLED',
          operation: 'shield',
          id: DUMMY_TRON_DEPOSIT_ADDRESS,
          debit: undefined,
          credit: { token: TRON_USDT_ASSET, expected: 4_944_241n, observed: 5_000_000n },
          balances: [
            { token: 'nep141:usdt.tether-token.near', amount: 5_000_000n },
            { token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', amount: 1_250_000n },
            { token: TRON_USDT_ASSET, amount: 5_000_000n }
          ],
          reads: 1
        })
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([quoteBody({
          dry: false,
          originAsset: TRON_USDT_ASSET,
          destinationAsset: TRON_USDT_ASSET,
          refundTo: TRON_PAYER,
          recipient: OWNER.toLowerCase(),
          recipientType: 'CONFIDENTIAL_INTENTS'
        })])
        expect(tronTransferMock).toHaveBeenCalledTimes(1)
        expect(tronTransferMock).toHaveBeenCalledWith({ token: TRON_USDT, recipient: DUMMY_TRON_DEPOSIT_ADDRESS, amount: 5_000_000n })
        // The owner account signs in to read its balance; it sends nothing.
        expect(signMock).toHaveBeenCalledTimes(1)
        expect(transferMock).not.toHaveBeenCalled()
        expect(sendTransactionMock).not.toHaveBeenCalled()
      })
    })

    describe('spend', () => {
      const DUMMY_ACCESS_TOKEN = loadFixture('confidential/auth-response.json').accessToken
      const OWNER_ID = OWNER.toLowerCase()
      const RECIPIENT = '0x1111111111111111111111111111111111111111'
      const NEAR_USDT_ASSET = 'nep141:usdt.tether-token.near'
      const NEAR_USDC_ASSET = 'nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1'
      const ARB_USDC_ASSET = 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near'
      /** The balance fixture, read by the spend before its live quote. */
      const FIXTURE_READ = { [NEAR_USDT_ASSET]: '5000000', [ARB_USDC_ASSET]: '1250000' }
      /** The read after 2 USDT left the balance. */
      const DEBITED_READ = { ...FIXTURE_READ, [NEAR_USDT_ASSET]: '3000000' }

      /** The live quote the fake 1Click answered last: the generated intent is built from it. */
      let liveQuote

      /** The spend quote request of the examples, for the owner. */
      function spendBody (overrides = {}) {
        return quoteBody({
          originAsset: NEAR_USDT_ASSET,
          depositType: 'CONFIDENTIAL_INTENTS',
          amount: '2000000',
          refundTo: OWNER_ID,
          refundType: 'CONFIDENTIAL_INTENTS',
          ...overrides
        })
      }

      /** Routes 1Click for a spend: live quotes get a NEAR deposit address, and the intent is the expected transfer. */
      function mockSpend (handlers = {}) {
        mockNetwork({
          quote: (request) => {
            const response = quoteResponse(request, { depositAddress: request.dry ? undefined : nextSpendDepositAddress() })
            if (!request.dry) liveQuote = response
            return response
          },
          generateIntent: () => generateIntentResponse(spendPayload(liveQuote, OWNER_ID)),
          status: () => swapStatus('SUCCESS'),
          balances: balanceReads(FIXTURE_READ, DEBITED_READ),
          ...handlers
        })
        mockOwner()
        process.env.NEAR_INTENTS_API_KEY = DUMMY_API_KEY
      }

      test('should preview, then withdraw USDT to another wallet with one signed intent', async () => {
        mockSpend()
        const nearIntents = await createNearIntents(SEED)

        const settlement = await withdrawUsdt(nearIntents, RECIPIENT, 2_000_000n)

        expect(settlement).toEqual({
          status: 'SETTLED',
          operation: 'withdraw',
          id: liveQuote.quote.depositAddress,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 1
        })
        // The example confirms the withdraw by the balance: it never asks for the status.
        expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
          NEAR_RPC_URL,
          `${DEFAULT_BASE_URL}/v0/auth/authenticate`,
          TOKENS_URL,
          QUOTE_URL,
          TOKENS_URL,
          `${DEFAULT_BASE_URL}/v0/account/balances`,
          QUOTE_URL,
          `${DEFAULT_BASE_URL}/v0/generate-intent`,
          `${DEFAULT_BASE_URL}/v0/submit-intent`,
          `${DEFAULT_BASE_URL}/v0/account/balances`
        ])
        expect(logMock).toHaveBeenCalledWith('The recipient gets at least', 4_944_241n)
        const withdraw = { destinationAsset: ARB_USDT0_ASSET, recipient: RECIPIENT }
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([spendBody(withdraw), spendBody({ ...withdraw, dry: false })])
        expect(fetchMock).toHaveBeenCalledWith(QUOTE_URL, fetchInit('POST', { body: spendBody({ ...withdraw, dry: false }), apiKey: DUMMY_API_KEY, bearer: DUMMY_ACCESS_TOKEN }))
        const payload = JSON.stringify(spendPayload(liveQuote, OWNER_ID))
        expect(postedBodies(fetchMock, '/v0/generate-intent')).toEqual([{ type: 'swap_transfer', standard: 'erc191', signerId: OWNER_ID, depositAddress: liveQuote.quote.depositAddress }])
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{ type: 'swap_transfer', signedData: { standard: 'erc191', payload, signature: ownerSignature(payload) } }])
        expect(signMock).toHaveBeenCalledTimes(2) // the sign-in, then the intent
        expect(signMock).toHaveBeenLastCalledWith(payload)
        // No transaction from the account: only its address was read (sign-in, preview, spend, confirmation).
        expectAccountCalls({ getAddress: [[], [], [], []] })
      })

      test("should confirm from the balance when the submission's outcome is unknown, and sign nothing more", async () => {
        mockSpend({ submitIntent: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
        const nearIntents = await createNearIntents(SEED)

        const outcome = await withdrawUsdt(nearIntents, RECIPIENT, 2_000_000n)

        expect(outcome).toEqual({
          status: 'SETTLED',
          operation: 'withdraw',
          id: liveQuote.quote.depositAddress,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 1
        })
        // After the failed submission: one balance read, no status request and no second intent.
        expect(fetchMock.mock.calls.slice(-2).map(([url]) => url)).toEqual([`${DEFAULT_BASE_URL}/v0/submit-intent`, `${DEFAULT_BASE_URL}/v0/account/balances`])
        const payload = JSON.stringify(spendPayload(liveQuote, OWNER_ID))
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{ type: 'swap_transfer', signedData: { standard: 'erc191', payload, signature: ownerSignature(payload) } }])
        expect(signMock).toHaveBeenCalledTimes(2) // the sign-in, then the intent
        expect(signMock).toHaveBeenLastCalledWith(payload)
      })

      test('should hand over the support ticket when the outcome is still unknown after the wait', async () => {
        // The fixed clock moves 10 minutes on with every read, so the 600000 ms wait ends after one read.
        const unchanged = balanceReads(FIXTURE_READ)
        mockSpend({ submitIntent: () => jsonResponse({ message: 'dummy-internal-error' }, 500), balances: () => { jest.setSystemTime(Date.now() + 600_000); return unchanged() } })
        const nearIntents = await createNearIntents(SEED)

        const outcome = await withdrawUsdt(nearIntents, RECIPIENT, 2_000_000n)

        const id = liveQuote.quote.depositAddress
        const deadline = liveQuote.quote.deadline
        // The spend's balance read moved the clock once (the error), the wait's read once more (the outcome).
        const errorReportedAt = new Date(NOW + 600_000).toISOString()
        const errorSummary = `The submission of the signed intent of the NEAR Confidential Balance spend '${id}' failed (1Click API POST /v0/submit-intent failed with HTTP 500: dummy-internal-error.): 1Click may have executed it, or may still execute it until its deadline ${deadline}.`
        const correlationIds = [liveQuote.correlationId, 'dummy-generate-correlation-id']
        expect(outcome).toEqual({
          status: 'TIMEOUT',
          operation: 'withdraw',
          id,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 0n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 5_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 1,
          support: {
            url: 'https://near.com/support',
            summary: `The NEAR Confidential Balance did not show the expected change of the withdraw '${id}' within the wait (1 reads): it may be pending, refunded or failed.`,
            ids: {
              swidgeId: id,
              depositAddress: id,
              depositMemo: undefined,
              correlationIds,
              quoteCorrelationId: liveQuote.correlationId,
              ownerId: OWNER_ID,
              intentHashes: [],
              txHashes: [],
              rawStatus: undefined,
              quoteTimestamp: liveQuote.timestamp,
              quoteDeadline: deadline,
              intentDeadline: deadline,
              statusUpdatedAt: undefined,
              reportedAt: new Date(NOW + 1_200_000).toISOString()
            }
          },
          ticket: {
            url: 'https://near.com/support',
            text: [
              'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
              'Support page: https://near.com/support',
              '',
              errorSummary,
              '',
              `Swidge id: ${id}`,
              `Deposit address: ${id}`,
              `Quote correlation id: ${liveQuote.correlationId}`,
              `Correlation ids: ${correlationIds.join(', ')}`,
              `NEAR Confidential Balance owner id: ${OWNER_ID}`,
              `Quote issued at: ${liveQuote.timestamp}`,
              `Quote deadline: ${deadline}`,
              `Intent deadline: ${deadline}`,
              `Reported at: ${errorReportedAt}`
            ].join('\n')
          }
        })
      })

      test("should report a spend 1Click rejected as 'NOT_EXECUTED' after one balance read", async () => {
        mockSpend({ submitIntent: () => jsonResponse({ message: 'Signed intent simulation failed' }, 400), balances: balanceReads(FIXTURE_READ) })
        const nearIntents = await createNearIntents(SEED)

        const outcome = await withdrawUsdt(nearIntents, RECIPIENT, 2_000_000n)

        expect(outcome).toEqual({
          status: 'NOT_EXECUTED',
          operation: 'withdraw',
          id: liveQuote.quote.depositAddress,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 0n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 5_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 1
        })
        const payload = JSON.stringify(spendPayload(liveQuote, OWNER_ID))
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{ type: 'swap_transfer', signedData: { standard: 'erc191', payload, signature: ownerSignature(payload) } }])
      })

      test('should rethrow any other error of the withdraw', async () => {
        mockSpend({ generateIntent: () => jsonResponse({ message: 'dummy-internal-error' }, 500) })
        const nearIntents = await createNearIntents(SEED)

        const promise = withdrawUsdt(nearIntents, RECIPIENT, 2_000_000n)

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INTERNAL_SERVER_ERROR',
          message: '1Click API POST /v0/generate-intent failed with HTTP 500: dummy-internal-error.'
        })
      })

      test('should swap USDT to USDC inside the balance and confirm it by the balance', async () => {
        mockSpend({ balances: balanceReads(FIXTURE_READ, { ...DEBITED_READ, [NEAR_USDC_ASSET]: '5000000' }) })
        const nearIntents = await createNearIntents(SEED)

        const settlement = await swapPrivately(nearIntents, 2_000_000n)

        expect(settlement).toEqual({
          status: 'SETTLED',
          operation: 'private-swap',
          id: liveQuote.quote.depositAddress,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
          credit: { token: NEAR_USDC_ASSET, expected: 4_944_241n, observed: 5_000_000n },
          balances: [
            { token: NEAR_USDT_ASSET, amount: 3_000_000n },
            { token: ARB_USDC_ASSET, amount: 1_250_000n },
            { token: NEAR_USDC_ASSET, amount: 5_000_000n }
          ],
          reads: 1
        })
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([spendBody({ dry: false, destinationAsset: NEAR_USDC_ASSET, recipient: OWNER_ID, recipientType: 'CONFIDENTIAL_INTENTS' })])
        const payload = JSON.stringify(spendPayload(liveQuote, OWNER_ID))
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{
          type: 'swap_transfer',
          signedData: { standard: 'erc191', payload, signature: ownerSignature(payload) }
        }])
        expectAccountCalls({ getAddress: [[], [], []] }) // sign-in, spend, confirmation; no transaction
      })

      test("should send USDT privately into another owner's balance", async () => {
        const SOLANA_OWNER_ID = 'ab'.repeat(32) // another owner's id, as their getConfidentialAccountId() returns it
        mockSpend()
        const nearIntents = await createNearIntents(SEED)

        const settlement = await sendPrivately(nearIntents, SOLANA_OWNER_ID, 2_000_000n)

        expect(settlement).toEqual({
          status: 'SETTLED',
          operation: 'private-send',
          id: liveQuote.quote.depositAddress,
          debit: { token: NEAR_USDT_ASSET, expected: 2_000_000n, observed: 2_000_000n },
          credit: undefined,
          balances: [{ token: NEAR_USDT_ASSET, amount: 3_000_000n }, { token: ARB_USDC_ASSET, amount: 1_250_000n }],
          reads: 1
        })
        expect(postedBodies(fetchMock, '/v0/quote')).toEqual([spendBody({ dry: false, destinationAsset: NEAR_USDT_ASSET, recipient: SOLANA_OWNER_ID, recipientType: 'CONFIDENTIAL_INTENTS' })])
        const payload = JSON.stringify(spendPayload(liveQuote, OWNER_ID))
        expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{
          type: 'swap_transfer',
          signedData: { standard: 'erc191', payload, signature: ownerSignature(payload) }
        }])
        expectAccountCalls({ getAddress: [[], [], []] }) // sign-in, spend, confirmation; no transaction
      })

      describe('bridge style', () => {
        /** Routes 1Click for both options: chain deposits get an Ethereum address, balance spends a NEAR one. */
        function mockBridge (handlers = {}) {
          mockSpend({
            quote: (request) => {
              const fromBalance = request.depositType === 'CONFIDENTIAL_INTENTS'
              const response = quoteResponse(request, { depositAddress: request.dry ? undefined : fromBalance ? nextSpendDepositAddress() : DUMMY_DEPOSIT_ADDRESS })
              if (fromBalance) liveQuote = response
              return response
            },
            ...handlers
          })
          getNetworkMock.mockResolvedValue({ chainId: 1n })
          getTokenBalanceMock.mockResolvedValue(DUMMY_TOKEN_BALANCE)
          getBalanceMock.mockResolvedValue(DUMMY_BALANCE)
          quoteTransferMock.mockResolvedValue({ fee: DUMMY_FEE })
          transferMock.mockResolvedValue({ hash: DUMMY_TX_HASH, fee: DUMMY_FEE })
        }

        test('should move USDT from Ethereum to Arbitrum with one confidential swap (option A)', async () => {
          mockBridge()
          const nearIntents = await createNearIntents(SEED)

          const status = await bridgeNow(nearIntents, RECIPIENT, 5_000_000n)

          const RECORDED_STATUS = loadFixture('status-pending-deposit.json')
          expect(status).toEqual({
            status: 'completed',
            transactions: [],
            rawStatus: 'SUCCESS',
            updatedAt: RECORDED_STATUS.updatedAt,
            correlationId: RECORDED_STATUS.correlationId,
            swapType: 'EXACT_INPUT',
            minAmountIn: 5_000_000n,
            depositedAmount: undefined,
            refundedAmount: 0n,
            refundReason: undefined
          })
          expect(postedBodies(fetchMock, '/v0/quote')).toEqual([quoteBody({ dry: false, refundTo: OWNER, recipient: RECIPIENT, confidentiality: 'basic' })])
          expectAccountCalls({
            getNetwork: [[]],
            getAddress: [[]],
            getBalance: [[]],
            getTokenBalance: [[ETH_USDT], [ETH_USDT]],
            quoteTransfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]],
            transfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]]
          })
          expect(signMock).not.toHaveBeenCalled() // no sign-in, no intent
        })

        test('should shield USDT on Ethereum into the balance (option B, step 1)', async () => {
          mockBridge({ balances: balanceReads(FIXTURE_READ, { ...FIXTURE_READ, [ETH_USDT_ASSET]: '5000000' }) })
          const nearIntents = await createNearIntents(SEED)

          const settlement = await shieldOnEthereum(nearIntents, 5_000_000n)

          expect(settlement).toEqual({
            status: 'SETTLED',
            operation: 'shield',
            id: DUMMY_DEPOSIT_ADDRESS,
            debit: undefined,
            credit: { token: ETH_USDT_ASSET, expected: 4_944_241n, observed: 5_000_000n },
            balances: [
              { token: NEAR_USDT_ASSET, amount: 5_000_000n },
              { token: ARB_USDC_ASSET, amount: 1_250_000n },
              { token: ETH_USDT_ASSET, amount: 5_000_000n }
            ],
            reads: 1
          })
          expect(postedBodies(fetchMock, '/v0/quote')).toEqual([quoteBody({ dry: false, destinationAsset: ETH_USDT_ASSET, refundTo: OWNER, recipient: OWNER_ID, recipientType: 'CONFIDENTIAL_INTENTS' })])
          // One chain transaction, the deposit. Addresses: sign-in, shield owner, quote, confirmation.
          expectAccountCalls({
            getNetwork: [[]],
            getAddress: [[], [], [], []],
            getBalance: [[]],
            getTokenBalance: [[ETH_USDT], [ETH_USDT]],
            quoteTransfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]],
            transfer: [[{ token: ETH_USDT, recipient: DUMMY_DEPOSIT_ADDRESS, amount: 5_000_000n }]]
          })
          expect(signMock).toHaveBeenCalledTimes(1) // the sign-in only
        })

        test('should withdraw the shielded USDT later to Arbitrum (option B, step 2)', async () => {
          mockBridge({ balances: balanceReads({ [ETH_USDT_ASSET]: '5000000' }, { [ETH_USDT_ASSET]: '2000000' }) })
          const nearIntents = await createNearIntents(SEED)

          const settlement = await withdrawOnArbitrum(nearIntents, RECIPIENT, 3_000_000n)

          expect(settlement).toEqual({
            status: 'SETTLED',
            operation: 'withdraw',
            id: liveQuote.quote.depositAddress,
            debit: { token: ETH_USDT_ASSET, expected: 3_000_000n, observed: 3_000_000n },
            credit: undefined,
            balances: [{ token: ETH_USDT_ASSET, amount: 2_000_000n }],
            reads: 1
          })
          expect(postedBodies(fetchMock, '/v0/quote')).toEqual([spendBody({ dry: false, originAsset: ETH_USDT_ASSET, destinationAsset: ARB_USDT0_ASSET, amount: '3000000', recipient: RECIPIENT })])
          const payload = JSON.stringify(spendPayload(liveQuote, OWNER_ID))
          expect(postedBodies(fetchMock, '/v0/submit-intent')).toEqual([{ type: 'swap_transfer', signedData: { standard: 'erc191', payload, signature: ownerSignature(payload) } }])
          expect(signMock).toHaveBeenCalledTimes(2) // the sign-in, then the intent
          expect(signMock).toHaveBeenLastCalledWith(payload)
          expectAccountCalls({ getAddress: [[], [], []] }) // sign-in, spend owner, confirmation; no transaction
        })
      })
    })
  })

  describe('README text (R3)', () => {
    const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
    const examplesDir = new URL('../examples/', import.meta.url)

    /** The example file without its license header. */
    function body (file) {
      const text = readFileSync(new URL(file, examplesDir), 'utf8')
      return text.slice(text.indexOf('\n\n') + 2).trim()
    }

    const blocks = [...readme.matchAll(/<!-- example: examples\/([\w-]+\.js) -->\n```js\n([\s\S]*?)```/g)]

    test('should hold an exact copy of an example file in every README code block', () => {
      expect(blocks.map(([, file, code]) => ({ file, code: code.trim() }))).toEqual(blocks.map(([, file]) => ({ file, code: body(file) })))
    })

    test('should only have tested examples as JavaScript blocks', () => {
      expect((readme.match(/```(js|javascript)\n/g) ?? []).length).toBe(blocks.length)
    })

    test('should show every example file in the README', () => {
      const files = readdirSync(examplesDir).filter(file => file.endsWith('.js'))
      expect(blocks.map(([, file]) => file).sort()).toEqual(files.sort())
    })

    test('should have no em dashes (plain style)', () => {
      const EM_DASH = String.fromCharCode(0x2014)

      expect([...readme].filter(character => character === EM_DASH)).toEqual([])
    })
  })
})
