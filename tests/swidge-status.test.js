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

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import NearIntentsSwidgeProtocol, {
  NoSuchElementError,
  OneClickApiError,
  OneClickRequestError,
  ProviderErrorReason,
  TimeoutError,
  ValueError,
  WaitAbortedError
} from '../index.js'

import {
  ARB_USDC_ASSET,
  BASE_USDC_ASSET,
  DUMMY_PROXY_URL,
  DUMMY_QUOTE_DEADLINE,
  NOW,
  TON_ADDRESS,
  fetchInit,
  jsonResponse,
  loadFixture,
  routeFetch,
  statusResponse,
  useFixedClock
} from './support.js'

const fetchMock = jest.fn()
const onStatusMock = jest.fn()

/** The deposit address of the recorded status (tests/fixtures/status-pending-deposit.json). */
const DEPOSIT_ADDRESS = '0xA3A80568DA19B015BAdC94C4Bb2c67e821D7f6d7'

const STATUS_URL = `${DUMMY_PROXY_URL}/v0/status?depositAddress=${DEPOSIT_ADDRESS}`
const TOKENS_URL = `${DUMMY_PROXY_URL}/v0/tokens`

/** The correlation id and update time of the recorded status. */
const DUMMY_CORRELATION_ID = '1d9dba26-c8fc-4a24-97ba-35c336a24a58'
const DUMMY_UPDATED_AT = '2026-12-07T20:47:06.086Z'

/** DUMMY_QUOTE_DEADLINE (2026-12-16T13:00:00Z) in unix seconds. */
const DUMMY_QUOTE_DEADLINE_SECONDS = 1_797_426_000

const INVALID_IDS = [
  ['', 'The swidge id must be a non-empty string (the deposit address returned by swidge).'],
  ['   ', 'The swidge id must be a non-empty string (the deposit address returned by swidge).'],
  ['#dummy-memo', "The swidge id '#dummy-memo' is not valid."],
  [`${DEPOSIT_ADDRESS}#`, `The swidge id '${DEPOSIT_ADDRESS}#' is not valid.`]
]

// The token list cache is keyed by the fetch function, which every test of this file shares:
// 'tokenCacheTtlMs: 0' makes each status request fetch the token list, so no test depends on another.
// A token list fetched after the clock moved forward would stay cached for the later tests (its
// fetch time is after NOW), so the tests that move the clock pass both chain hints instead.
const CHAIN_HINTS = { fromChain: 'base', toChain: 'arb' }

function createProtocol (config = {}) {
  return new NearIntentsSwidgeProtocol(undefined, { fetch: fetchMock, baseUrl: DUMMY_PROXY_URL, retryDelayMs: 0, tokenCacheTtlMs: 0, ...config })
}

/** Returns a status handler for routeFetch that answers with the given steps in order (a step may be a function). */
function inOrder (...steps) {
  let index = 0
  return () => {
    const step = steps[index++]
    return typeof step === 'function' ? step() : step
  }
}

/** The swidge status of the recorded PENDING_DEPOSIT status, with overrides. */
function expectedStatus (overrides = {}) {
  return {
    status: 'pending',
    transactions: [],
    rawStatus: 'PENDING_DEPOSIT',
    updatedAt: DUMMY_UPDATED_AT,
    correlationId: DUMMY_CORRELATION_ID,
    swapType: 'EXACT_INPUT',
    minAmountIn: 5_000_000n,
    depositedAmount: undefined,
    refundedAmount: 0n,
    refundReason: undefined,
    ...overrides
  }
}

/** Asserts that fetch was called exactly with GET requests to the given urls, in order. */
function expectGetCalls (...urls) {
  expect(fetchMock).toHaveBeenCalledTimes(urls.length)
  urls.forEach((url, index) => {
    expect(fetchMock).toHaveBeenNthCalledWith(index + 1, url, fetchInit('GET'))
  })
}

describe('NearIntentsSwidgeProtocol', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    onStatusMock.mockReset()
    useFixedClock()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  describe('getSwidgeStatus', () => {
    test.each([
      ['PENDING_DEPOSIT', 'pending'],
      ['KNOWN_DEPOSIT_TX', 'pending'],
      ['PROCESSING', 'pending'],
      ['SUCCESS', 'completed'],
      ['REFUNDED', 'refunded'],
      ['DUMMY_NEW_STATUS', 'pending']
    ])('should map the 1Click status %s to %s', async (rawStatus, status) => {
      routeFetch(fetchMock, { status: () => statusResponse(rawStatus) })
      const protocol = createProtocol()

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(result).toEqual(expectedStatus({ status, rawStatus }))
      expect(result.support).toBeUndefined()
      expectGetCalls(STATUS_URL, TOKENS_URL)
    })

    describe('FAILED', () => {
      const DUMMY_SWAP_DETAILS = {
        originChainTxHashes: [{ hash: 'dummy-origin-tx-hash' }, { hash: 42 }],
        destinationChainTxHashes: [{ hash: 'dummy-destination-tx-hash' }],
        intentHashes: ['dummy-intent-hash', 7],
        nearTxHashes: ['dummy-near-tx-hash']
      }

      test("should map FAILED to failed with the support path: the NEAR support page and the swidge's public ids", async () => {
        routeFetch(fetchMock, { status: () => statusResponse('FAILED', { swapDetails: DUMMY_SWAP_DETAILS }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, CHAIN_HINTS)

        expect(result).toEqual(expectedStatus({
          status: 'failed',
          rawStatus: 'FAILED',
          transactions: [
            { hash: 'dummy-origin-tx-hash', chain: 'base', type: 'source' },
            { hash: 'dummy-destination-tx-hash', chain: 'arb', type: 'destination' }
          ],
          support: {
            url: 'https://near.com/support',
            summary: `1Click reports the swidge '${DEPOSIT_ADDRESS}' as FAILED.`,
            ids: {
              swidgeId: DEPOSIT_ADDRESS,
              depositAddress: DEPOSIT_ADDRESS,
              depositMemo: undefined,
              correlationIds: [DUMMY_CORRELATION_ID],
              quoteCorrelationId: undefined,
              ownerId: undefined,
              intentHashes: ['dummy-intent-hash'],
              txHashes: ['dummy-origin-tx-hash', 'dummy-destination-tx-hash', 'dummy-near-tx-hash'],
              rawStatus: 'FAILED',
              quoteTimestamp: '2026-12-07T20:47:05.657Z',
              quoteDeadline: DUMMY_QUOTE_DEADLINE,
              intentDeadline: undefined,
              statusUpdatedAt: DUMMY_UPDATED_AT,
              reportedAt: new Date(NOW).toISOString()
            }
          }
        }))
        expect(result.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://near.com/support',
          '',
          `1Click reports the swidge '${DEPOSIT_ADDRESS}' as FAILED.`,
          '',
          `Swidge id: ${DEPOSIT_ADDRESS}`,
          `Deposit address: ${DEPOSIT_ADDRESS}`,
          `Correlation ids: ${DUMMY_CORRELATION_ID}`,
          'Intent hashes: dummy-intent-hash',
          'Transaction hashes: dummy-origin-tx-hash, dummy-destination-tx-hash, dummy-near-tx-hash',
          'Last 1Click status: FAILED',
          `Status updated at: ${DUMMY_UPDATED_AT}`,
          'Quote issued at: 2026-12-07T20:47:05.657Z',
          `Quote deadline: ${DUMMY_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
        // supportText is not enumerable: spreads and serialisation see only the data.
        expect(Object.keys(result)).not.toContain('supportText')
      })

      test("should point the support path of a failed status to the configured 'supportUrl'", async () => {
        routeFetch(fetchMock, { status: () => statusResponse('FAILED') })
        const protocol = createProtocol({ supportUrl: 'https://dummy-help.example/support' })

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, CHAIN_HINTS)

        expect(result.support.url).toBe('https://dummy-help.example/support')
        expect(result.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://dummy-help.example/support',
          '',
          `1Click reports the swidge '${DEPOSIT_ADDRESS}' as FAILED.`,
          '',
          `Swidge id: ${DEPOSIT_ADDRESS}`,
          `Deposit address: ${DEPOSIT_ADDRESS}`,
          `Correlation ids: ${DUMMY_CORRELATION_ID}`,
          'Last 1Click status: FAILED',
          `Status updated at: ${DUMMY_UPDATED_AT}`,
          'Quote issued at: 2026-12-07T20:47:05.657Z',
          `Quote deadline: ${DUMMY_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
      })

      test('should never put the quote signature into the support ids or the ticket text', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('FAILED') })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, CHAIN_HINTS)
        const signature = loadFixture('status-pending-deposit.json').quoteResponse.signature

        expect(JSON.stringify(result.support)).not.toContain(signature)
        expect(result.supportText()).not.toContain(signature)
      })

      test('should give the memo of an id with a memo, and skip hash lists that are not arrays', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('FAILED', { swapDetails: { originChainTxHashes: 'dummy', intentHashes: null, nearTxHashes: {} } }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(`${DEPOSIT_ADDRESS}#dummy-memo`, CHAIN_HINTS)

        expect(result.support.ids).toEqual({
          swidgeId: `${DEPOSIT_ADDRESS}#dummy-memo`,
          depositAddress: DEPOSIT_ADDRESS,
          depositMemo: 'dummy-memo',
          correlationIds: [DUMMY_CORRELATION_ID],
          quoteCorrelationId: undefined,
          ownerId: undefined,
          intentHashes: [],
          txHashes: [],
          rawStatus: 'FAILED',
          quoteTimestamp: '2026-12-07T20:47:05.657Z',
          quoteDeadline: DUMMY_QUOTE_DEADLINE,
          intentDeadline: undefined,
          statusUpdatedAt: DUMMY_UPDATED_AT,
          reportedAt: new Date(NOW).toISOString()
        })
        expect(result.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://near.com/support',
          '',
          `1Click reports the swidge '${DEPOSIT_ADDRESS}#dummy-memo' as FAILED.`,
          '',
          `Swidge id: ${DEPOSIT_ADDRESS}#dummy-memo`,
          `Deposit address: ${DEPOSIT_ADDRESS}`,
          'Deposit memo: dummy-memo',
          `Correlation ids: ${DUMMY_CORRELATION_ID}`,
          'Last 1Click status: FAILED',
          `Status updated at: ${DUMMY_UPDATED_AT}`,
          'Quote issued at: 2026-12-07T20:47:05.657Z',
          `Quote deadline: ${DUMMY_QUOTE_DEADLINE}`,
          `Reported at: ${new Date(NOW).toISOString()}`
        ].join('\n'))
      })
    })

    test("should map PENDING_DEPOSIT past the quote deadline to a derived 'expired'", async () => {
      routeFetch(fetchMock, { status: () => statusResponse('PENDING_DEPOSIT', { quote: { deadline: '2026-12-16T11:59:59.000Z' } }) })
      const protocol = createProtocol()

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(result).toEqual(expectedStatus({ status: 'expired', derived: true }))
      expectGetCalls(STATUS_URL, TOKENS_URL)
    })

    test('should keep PENDING_DEPOSIT pending at the quote deadline', async () => {
      routeFetch(fetchMock, { status: () => statusResponse('PENDING_DEPOSIT') })
      jest.setSystemTime(Date.parse(DUMMY_QUOTE_DEADLINE))
      const protocol = createProtocol()

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, CHAIN_HINTS)

      expect(result).toEqual(expectedStatus())
      expectGetCalls(STATUS_URL)
    })

    test('should not derive a status for other 1Click statuses past the quote deadline', async () => {
      routeFetch(fetchMock, { status: () => statusResponse('PROCESSING', { quote: { deadline: '2026-12-16T11:59:59.000Z' } }) })
      const protocol = createProtocol()

      const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

      expect(result).toEqual(expectedStatus({ rawStatus: 'PROCESSING' }))
      expectGetCalls(STATUS_URL, TOKENS_URL)
    })

    describe('INCOMPLETE_DEPOSIT', () => {
      test('should require the full amountIn of an EXACT_INPUT swap', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('INCOMPLETE_DEPOSIT', {
            swapDetails: { depositedAmount: '3000000' },
            quote: { amountIn: '5000000', minAmountIn: '4950000' }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          minAmountIn: 4_950_000n,
          depositedAmount: 3_000_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 5_000_000n,
            depositedAmount: 3_000_000n,
            shortfall: 2_000_000n,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test.each([
        ['EXACT_OUTPUT', '4050000', '4010000', 4_010_000n, 10_000n],
        ['FLEX_INPUT', '5000000', '4950000', 4_950_000n, 950_000n]
      ])('should require the minAmountIn of an %s swap', async (swapType, amountIn, minAmountIn, requiredAmount, shortfall) => {
        routeFetch(fetchMock, {
          status: () => statusResponse('INCOMPLETE_DEPOSIT', {
            swapDetails: { depositedAmount: '4000000' },
            quote: { amountIn, minAmountIn },
            quoteRequest: { swapType }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          swapType,
          minAmountIn: BigInt(minAmountIn),
          depositedAmount: 4_000_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount,
            depositedAmount: 4_000_000n,
            shortfall,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should require the amountIn when the quote has no minAmountIn', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('INCOMPLETE_DEPOSIT', {
            swapDetails: { depositedAmount: '4000000' },
            quote: { amountIn: '4050000', minAmountIn: undefined },
            quoteRequest: { swapType: 'EXACT_OUTPUT' }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          swapType: 'EXACT_OUTPUT',
          minAmountIn: undefined,
          depositedAmount: 4_000_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 4_050_000n,
            depositedAmount: 4_000_000n,
            shortfall: 50_000n,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should require zero when the quote has no amountIn', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('INCOMPLETE_DEPOSIT', {
            swapDetails: { depositedAmount: '3000000' },
            quote: { amountIn: undefined }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          depositedAmount: 3_000_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 0n,
            depositedAmount: 3_000_000n,
            shortfall: 0n,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should report the full required amount as shortfall when the deposited amount is missing', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('INCOMPLETE_DEPOSIT') })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 5_000_000n,
            depositedAmount: 0n,
            shortfall: 5_000_000n,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should report no shortfall when the deposited amount covers the required amount', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('INCOMPLETE_DEPOSIT', { swapDetails: { depositedAmount: '5100000' } }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          depositedAmount: 5_100_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 5_000_000n,
            depositedAmount: 5_100_000n,
            shortfall: 0n,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should report the deposit address and memo of an id with a memo', async () => {
        const ID = `${TON_ADDRESS}#1234567`
        routeFetch(fetchMock, { status: () => statusResponse('INCOMPLETE_DEPOSIT', { swapDetails: { depositedAmount: '3000000' } }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(ID)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          depositedAmount: 3_000_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 5_000_000n,
            depositedAmount: 3_000_000n,
            shortfall: 2_000_000n,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: TON_ADDRESS,
            depositMemo: '1234567'
          }
        }))
        expectGetCalls(`${DUMMY_PROXY_URL}/v0/status?depositAddress=${TON_ADDRESS}&depositMemo=1234567`, TOKENS_URL)
      })

      test('should map a status without quote response and swap details', async () => {
        routeFetch(fetchMock, { status: () => ({ status: 'INCOMPLETE_DEPOSIT', updatedAt: DUMMY_UPDATED_AT, correlationId: DUMMY_CORRELATION_ID }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual({
          status: 'action-required',
          transactions: [],
          rawStatus: 'INCOMPLETE_DEPOSIT',
          updatedAt: DUMMY_UPDATED_AT,
          correlationId: DUMMY_CORRELATION_ID,
          swapType: undefined,
          minAmountIn: undefined,
          depositedAmount: undefined,
          refundedAmount: undefined,
          refundReason: undefined,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 0n,
            depositedAmount: 0n,
            shortfall: 0n,
            deadline: undefined,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        })
        expectGetCalls(STATUS_URL)
      })

      test('should map a quote response without quote', async () => {
        routeFetch(fetchMock, {
          status: () => {
            const { quoteResponse: { quoteRequest }, ...rest } = statusResponse('INCOMPLETE_DEPOSIT', { swapDetails: { depositedAmount: '3000000' } })
            return { ...rest, quoteResponse: { quoteRequest } }
          }
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          minAmountIn: undefined,
          depositedAmount: 3_000_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 0n,
            depositedAmount: 3_000_000n,
            shortfall: 0n,
            deadline: undefined,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })
    })

    describe('REFUNDED', () => {
      test('should report the refunded amount and the refund reason of 1Click', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('REFUNDED', { swapDetails: { depositedAmount: '5000000', refundedAmount: '4997600', refundReason: 'PARTIAL_DEPOSIT' } }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'refunded',
          rawStatus: 'REFUNDED',
          depositedAmount: 5_000_000n,
          refundedAmount: 4_997_600n,
          refundReason: 'PARTIAL_DEPOSIT'
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should give the reason of a FLEX_INPUT refund of a deposit below minAmountIn', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('REFUNDED', {
            swapDetails: { depositedAmount: '4000000', refundedAmount: '4000000' },
            quote: { minAmountIn: '4950000' },
            quoteRequest: { swapType: 'FLEX_INPUT' }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'refunded',
          rawStatus: 'REFUNDED',
          swapType: 'FLEX_INPUT',
          minAmountIn: 4_950_000n,
          depositedAmount: 4_000_000n,
          refundedAmount: 4_000_000n,
          refundReason: 'DEPOSIT_BELOW_MIN_AMOUNT_IN'
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should keep the refund reason of 1Click for a FLEX_INPUT deposit below minAmountIn', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('REFUNDED', {
            swapDetails: { depositedAmount: '4000000', refundedAmount: '4000000', refundReason: 'DEADLINE_EXCEEDED' },
            quote: { minAmountIn: '4950000' },
            quoteRequest: { swapType: 'FLEX_INPUT' }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'refunded',
          rawStatus: 'REFUNDED',
          swapType: 'FLEX_INPUT',
          minAmountIn: 4_950_000n,
          depositedAmount: 4_000_000n,
          refundedAmount: 4_000_000n,
          refundReason: 'DEADLINE_EXCEEDED'
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should give no refund reason for a FLEX_INPUT deposit from minAmountIn up', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('REFUNDED', {
            swapDetails: { depositedAmount: '4950000', refundedAmount: '4950000' },
            quote: { minAmountIn: '4950000' },
            quoteRequest: { swapType: 'FLEX_INPUT' }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'refunded',
          rawStatus: 'REFUNDED',
          swapType: 'FLEX_INPUT',
          minAmountIn: 4_950_000n,
          depositedAmount: 4_950_000n,
          refundedAmount: 4_950_000n,
          refundReason: undefined
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })
    })

    describe('transactions', () => {
      const DUMMY_SWAP_DETAILS = {
        originChainTxHashes: [{ hash: 'dummy-origin-tx-hash', explorerUrl: '' }],
        destinationChainTxHashes: [{ hash: 'dummy-destination-tx-hash', explorerUrl: '' }, { explorerUrl: '' }, { hash: 42 }, null]
      }

      test('should label the transactions with the chains of the quoted assets', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('SUCCESS', { swapDetails: DUMMY_SWAP_DETAILS }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'completed',
          rawStatus: 'SUCCESS',
          transactions: [
            { hash: 'dummy-origin-tx-hash', chain: 'base', type: 'source' },
            { hash: 'dummy-destination-tx-hash', chain: 'arb', type: 'destination' }
          ]
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should label the transactions with the chain hints, without fetching the token list', async () => {
        const OPTIONS = { fromChain: 'base', toChain: 'arbitrum' }
        routeFetch(fetchMock, { status: () => statusResponse('SUCCESS', { swapDetails: DUMMY_SWAP_DETAILS }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, OPTIONS)

        expect(result).toEqual(expectedStatus({
          status: 'completed',
          rawStatus: 'SUCCESS',
          transactions: [
            { hash: 'dummy-origin-tx-hash', chain: 'base', type: 'source' },
            { hash: 'dummy-destination-tx-hash', chain: 'arbitrum', type: 'destination' }
          ]
        }))
        expectGetCalls(STATUS_URL)
      })

      test('should label the transactions with a chain hint and the token list', async () => {
        const OPTIONS = { fromChain: 8453 }
        routeFetch(fetchMock, { status: () => statusResponse('SUCCESS', { swapDetails: DUMMY_SWAP_DETAILS }) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, OPTIONS)

        expect(result).toEqual(expectedStatus({
          status: 'completed',
          rawStatus: 'SUCCESS',
          transactions: [
            { hash: 'dummy-origin-tx-hash', chain: 8453, type: 'source' },
            { hash: 'dummy-destination-tx-hash', chain: 'arb', type: 'destination' }
          ]
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should leave the transactions unlabelled for assets the token list does not have', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('SUCCESS', {
            swapDetails: DUMMY_SWAP_DETAILS,
            quoteRequest: { originAsset: 'nep141:dummy-origin.near', destinationAsset: 'nep141:dummy-destination.near' }
          })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'completed',
          rawStatus: 'SUCCESS',
          transactions: [
            { hash: 'dummy-origin-tx-hash', chain: undefined, type: 'source' },
            { hash: 'dummy-destination-tx-hash', chain: undefined, type: 'destination' }
          ]
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should leave the transactions unlabelled and return the status when the token list fails', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('SUCCESS', { swapDetails: DUMMY_SWAP_DETAILS }),
          tokens: () => jsonResponse({ message: 'dummy-internal-error' }, 500)
        })
        const protocol = createProtocol({ retries: 0 })

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({
          status: 'completed',
          rawStatus: 'SUCCESS',
          transactions: [
            { hash: 'dummy-origin-tx-hash', chain: undefined, type: 'source' },
            { hash: 'dummy-destination-tx-hash', chain: undefined, type: 'destination' }
          ]
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should return no transactions for hash lists that are not arrays', async () => {
        routeFetch(fetchMock, {
          status: () => statusResponse('SUCCESS', { swapDetails: { originChainTxHashes: null, destinationChainTxHashes: 'dummy-destination-tx-hash' } })
        })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS', transactions: [] }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })
    })

    describe('ids', () => {
      test('should request the status of a trimmed deposit address', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('PENDING_DEPOSIT') })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(`  ${DEPOSIT_ADDRESS}  `)

        expect(result).toEqual(expectedStatus())
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should request the status of an id with a memo, url-encoded', async () => {
        routeFetch(fetchMock, { status: () => statusResponse('PENDING_DEPOSIT') })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus('UQA+dummy/address=#dummy memo')

        expect(result).toEqual(expectedStatus())
        expectGetCalls(`${DUMMY_PROXY_URL}/v0/status?depositAddress=UQA%2Bdummy%2Faddress%3D&depositMemo=dummy+memo`, TOKENS_URL)
      })

      test.each(INVALID_IDS)('should throw for the invalid id %p', async (id, message) => {
        const protocol = createProtocol()

        const promise = protocol.getSwidgeStatus(id)

        await expect(promise).rejects.toBeInstanceOf(ValueError)
        await expect(promise).rejects.toMatchObject({ message })
        expect(fetchMock).toHaveBeenCalledTimes(0)
      })
    })

    // Fail closed: an answer for another swap is never mapped, so it can never report a swap as final.
    describe('an answer for another swap', () => {
      const OTHER_DEPOSIT_ADDRESS = '0x2B5634C42055806a59e9107ED44D43c426E58258'
      const MEMO_ID = 'UQA+dummy/address=#dummy memo'
      const MEMO_STATUS_URL = `${DUMMY_PROXY_URL}/v0/status?depositAddress=UQA%2Bdummy%2Faddress%3D&depositMemo=dummy+memo`

      /** A SUCCESS answer that names the given deposit address and memo, sent as it is. */
      const answerFor = (depositAddress, depositMemo) => jsonResponse(statusResponse('SUCCESS', { quote: { depositAddress, depositMemo } }))

      test('should throw OneClickApiError INVALID_RESPONSE after the GET retries when every answer names another deposit address', async () => {
        routeFetch(fetchMock, { status: () => answerFor(OTHER_DEPOSIT_ADDRESS) })
        const protocol = createProtocol()

        const error = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS).catch(e => e)

        expect(error).toBeInstanceOf(OneClickApiError)
        expect(error).toMatchObject({
          reason: 'INVALID_RESPONSE',
          method: 'GET',
          path: '/v0/status',
          status: 200,
          message: `1Click API GET /v0/status returned a malformed response: it is for the deposit address '${OTHER_DEPOSIT_ADDRESS}', not '${DEPOSIT_ADDRESS}'.`
        })
        // Three attempts (two retries), and never mapped: no token list read for the chains.
        expectGetCalls(STATUS_URL, STATUS_URL, STATUS_URL)
      })

      test('should map the status once a retry answers for the deposit address asked for', async () => {
        routeFetch(fetchMock, { status: inOrder(answerFor(OTHER_DEPOSIT_ADDRESS), statusResponse('SUCCESS')) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expectGetCalls(STATUS_URL, STATUS_URL, TOKENS_URL)
      })

      test('should accept the same 0x address in another letter case', async () => {
        routeFetch(fetchMock, { status: () => answerFor(DEPOSIT_ADDRESS.toLowerCase()) })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should throw OneClickApiError INVALID_RESPONSE when the answer names another deposit memo than the one sent', async () => {
        routeFetch(fetchMock, { status: () => answerFor('UQA+dummy/address=', 'dummy-other-memo') })
        const protocol = createProtocol()

        const error = await protocol.getSwidgeStatus(MEMO_ID).catch(e => e)

        expect(error).toBeInstanceOf(OneClickApiError)
        expect(error).toMatchObject({
          reason: 'INVALID_RESPONSE',
          message: "1Click API GET /v0/status returned a malformed response: it is for the deposit memo 'dummy-other-memo', not 'dummy memo'."
        })
        expectGetCalls(MEMO_STATUS_URL, MEMO_STATUS_URL, MEMO_STATUS_URL)
      })

      test('should not check the memo of the answer when the id has none', async () => {
        routeFetch(fetchMock, { status: () => answerFor(DEPOSIT_ADDRESS, 'dummy-memo') })
        const protocol = createProtocol()

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should end waitForCompletion with the INVALID_RESPONSE error, never with a final status', async () => {
        routeFetch(fetchMock, { status: () => answerFor(OTHER_DEPOSIT_ADDRESS) })
        const protocol = createProtocol()

        const error = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 0, onStatus: onStatusMock }).catch(e => e)

        expect(error).toBeInstanceOf(OneClickApiError)
        expect(error).toMatchObject({
          reason: 'INVALID_RESPONSE',
          message: `1Click API GET /v0/status returned a malformed response: it is for the deposit address '${OTHER_DEPOSIT_ADDRESS}', not '${DEPOSIT_ADDRESS}'.`
        })
        expect(onStatusMock).not.toHaveBeenCalled()
        expectGetCalls(STATUS_URL, STATUS_URL, STATUS_URL)
      })
    })

    describe('errors', () => {
      test('should throw NoSuchElementError with the 1Click details when 1Click does not know the id', async () => {
        const DUMMY_BODY = { message: 'Deposit address not found', correlationId: 'dummy-correlation-id' }
        routeFetch(fetchMock, { status: () => jsonResponse(DUMMY_BODY, 404) })
        const protocol = createProtocol()

        const error = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS).catch(e => e)

        expect(error).toBeInstanceOf(NoSuchElementError)
        expect(error).toMatchObject({
          message: `1Click has no swap for the deposit address '${DEPOSIT_ADDRESS}'.`,
          method: 'GET',
          path: '/v0/status',
          status: 404,
          correlationId: 'dummy-correlation-id',
          body: JSON.stringify(DUMMY_BODY),
          apiMessage: 'Deposit address not found'
        })
        expect(error.cause).toBeInstanceOf(OneClickApiError)
        expect(error.cause).toMatchObject({
          reason: 'NOT_FOUND',
          message: '1Click API GET /v0/status failed with HTTP 404: Deposit address not found (correlationId: dummy-correlation-id).'
        })
        expectGetCalls(STATUS_URL)
      })

      test('should throw the 1Click API error of other failures, without retrying a 401', async () => {
        routeFetch(fetchMock, { status: () => jsonResponse({ message: 'dummy-invalid-api-key' }, 401) })
        const protocol = createProtocol()

        const promise = protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: ProviderErrorReason.UNAUTHORIZED,
          message: '1Click API GET /v0/status failed with HTTP 401: dummy-invalid-api-key. Check the API key.',
          status: 401
        })
        expectGetCalls(STATUS_URL)
      })

      test('should throw the 1Click API error of a 5xx once the retries are spent', async () => {
        routeFetch(fetchMock, { status: () => jsonResponse({}, 502) })
        const protocol = createProtocol({ retries: 2 })

        const promise = protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: ProviderErrorReason.INTERNAL_SERVER_ERROR,
          message: '1Click API GET /v0/status failed with HTTP 502.',
          status: 502
        })
        expectGetCalls(STATUS_URL, STATUS_URL, STATUS_URL)
      })

      test('should retry a 5xx and return the status', async () => {
        routeFetch(fetchMock, { status: inOrder(() => jsonResponse({}, 502), statusResponse('SUCCESS')) })
        const protocol = createProtocol({ retries: 2 })

        const result = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expectGetCalls(STATUS_URL, STATUS_URL, TOKENS_URL)
      })

      test.each([
        ['without status', { correlationId: 'dummy-correlation-id' }, 'dummy-correlation-id'],
        ['with a status that is not a string', { status: 42 }, undefined],
        ['null', null, undefined]
      ])('should throw OneClickApiError for a response %s', async (_, body, correlationId) => {
        routeFetch(fetchMock, { status: () => jsonResponse(body) })
        const protocol = createProtocol()

        const promise = protocol.getSwidgeStatus(DEPOSIT_ADDRESS)

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INVALID_RESPONSE',
          message: '1Click API GET /v0/status returned a malformed response: missing status.',
          method: 'GET',
          path: '/v0/status',
          correlationId
        })
        expectGetCalls(STATUS_URL)
      })
    })
  })

  describe('waitForCompletion', () => {
    test('should poll until a final status and pass every status to onStatus', async () => {
      routeFetch(fetchMock, { status: inOrder(statusResponse('PENDING_DEPOSIT'), statusResponse('PROCESSING'), statusResponse('SUCCESS')) })
      const protocol = createProtocol()

      const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, onStatus: onStatusMock })

      expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
      expect(onStatusMock).toHaveBeenCalledTimes(3)
      expect(onStatusMock).toHaveBeenNthCalledWith(1, expectedStatus())
      expect(onStatusMock).toHaveBeenNthCalledWith(2, expectedStatus({ rawStatus: 'PROCESSING' }))
      expect(onStatusMock).toHaveBeenNthCalledWith(3, expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
      expectGetCalls(STATUS_URL, TOKENS_URL, STATUS_URL, TOKENS_URL, STATUS_URL, TOKENS_URL)
    })

    test('should return a final status with the default options', async () => {
      routeFetch(fetchMock, { status: () => statusResponse('SUCCESS') })
      const protocol = createProtocol()

      const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS)

      expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
      expectGetCalls(STATUS_URL, TOKENS_URL)
    })

    test('should return on the final status REFUNDED with the refunded amount and reason', async () => {
      routeFetch(fetchMock, { status: () => statusResponse('REFUNDED', { swapDetails: { refundedAmount: '4997600', refundReason: 'DUMMY_REFUND_REASON' } }) })
      const protocol = createProtocol()

      const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })

      expect(result).toEqual(expectedStatus({ status: 'refunded', rawStatus: 'REFUNDED', refundedAmount: 4_997_600n, refundReason: 'DUMMY_REFUND_REASON' }))
      expectGetCalls(STATUS_URL, TOKENS_URL)
    })

    test('should return on the final status FAILED, with the support path', async () => {
      routeFetch(fetchMock, { status: () => statusResponse('FAILED') })
      const protocol = createProtocol()

      const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })

      expect(result).toEqual(expectedStatus({
        status: 'failed',
        rawStatus: 'FAILED',
        support: {
          url: 'https://near.com/support',
          summary: `1Click reports the swidge '${DEPOSIT_ADDRESS}' as FAILED.`,
          ids: {
            swidgeId: DEPOSIT_ADDRESS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined,
            correlationIds: [DUMMY_CORRELATION_ID],
            quoteCorrelationId: undefined,
            ownerId: undefined,
            intentHashes: [],
            txHashes: [],
            rawStatus: 'FAILED',
            quoteTimestamp: '2026-12-07T20:47:05.657Z',
            quoteDeadline: DUMMY_QUOTE_DEADLINE,
            intentDeadline: undefined,
            statusUpdatedAt: DUMMY_UPDATED_AT,
            reportedAt: new Date(NOW).toISOString()
          }
        }
      }))
      expect(result.supportText()).toBe([
        'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
        'Support page: https://near.com/support',
        '',
        `1Click reports the swidge '${DEPOSIT_ADDRESS}' as FAILED.`,
        '',
        `Swidge id: ${DEPOSIT_ADDRESS}`,
        `Deposit address: ${DEPOSIT_ADDRESS}`,
        `Correlation ids: ${DUMMY_CORRELATION_ID}`,
        'Last 1Click status: FAILED',
        `Status updated at: ${DUMMY_UPDATED_AT}`,
        'Quote issued at: 2026-12-07T20:47:05.657Z',
        `Quote deadline: ${DUMMY_QUOTE_DEADLINE}`,
        `Reported at: ${new Date(NOW).toISOString()}`
      ].join('\n'))
      expectGetCalls(STATUS_URL, TOKENS_URL)
    })

    // A live underpaid shield goes INCOMPLETE_DEPOSIT, then REFUNDED: report both clearly.
    test('should report INCOMPLETE_DEPOSIT, then REFUNDED with the refund, when the wait goes on past action-required', async () => {
      routeFetch(fetchMock, {
        status: inOrder(
          () => statusResponse('INCOMPLETE_DEPOSIT', { swapDetails: { depositedAmount: '3000000' } }),
          () => statusResponse('REFUNDED', { swapDetails: { depositedAmount: '3000000', refundedAmount: '2997600', refundReason: 'PARTIAL_DEPOSIT' } })
        )
      })
      const protocol = createProtocol()

      const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, returnOnActionRequired: false, onStatus: onStatusMock, statusOptions: CHAIN_HINTS })

      const REFUNDED = expectedStatus({ status: 'refunded', rawStatus: 'REFUNDED', depositedAmount: 3_000_000n, refundedAmount: 2_997_600n, refundReason: 'PARTIAL_DEPOSIT' })
      expect(onStatusMock).toHaveBeenCalledTimes(2)
      expect(onStatusMock).toHaveBeenNthCalledWith(1, expectedStatus({
        status: 'action-required',
        rawStatus: 'INCOMPLETE_DEPOSIT',
        depositedAmount: 3_000_000n,
        actionRequired: {
          reason: 'INCOMPLETE_DEPOSIT',
          requiredAmount: 5_000_000n,
          depositedAmount: 3_000_000n,
          shortfall: 2_000_000n,
          deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
          depositAddress: DEPOSIT_ADDRESS,
          depositMemo: undefined
        }
      }))
      expect(onStatusMock).toHaveBeenNthCalledWith(2, REFUNDED)
      expect(result).toEqual(REFUNDED)
      expectGetCalls(STATUS_URL, STATUS_URL)
    })

    test("should return 'expired' once the quote deadline has passed", async () => {
      routeFetch(fetchMock, {
        status: inOrder(statusResponse('PENDING_DEPOSIT'), () => {
          jest.setSystemTime(Date.parse(DUMMY_QUOTE_DEADLINE) + 1)
          return statusResponse('PENDING_DEPOSIT')
        })
      })
      const protocol = createProtocol()

      const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, statusOptions: CHAIN_HINTS })

      expect(result).toEqual(expectedStatus({ status: 'expired', derived: true }))
      expectGetCalls(STATUS_URL, STATUS_URL)
    })

    describe('action-required', () => {
      const DUMMY_INCOMPLETE = () => statusResponse('INCOMPLETE_DEPOSIT', { swapDetails: { depositedAmount: '3000000' } })

      test("should return on 'action-required' by default", async () => {
        routeFetch(fetchMock, { status: inOrder(DUMMY_INCOMPLETE) })
        const protocol = createProtocol()

        const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })

        expect(result).toEqual(expectedStatus({
          status: 'action-required',
          rawStatus: 'INCOMPLETE_DEPOSIT',
          depositedAmount: 3_000_000n,
          actionRequired: {
            reason: 'INCOMPLETE_DEPOSIT',
            requiredAmount: 5_000_000n,
            depositedAmount: 3_000_000n,
            shortfall: 2_000_000n,
            deadline: DUMMY_QUOTE_DEADLINE_SECONDS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined
          }
        }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test("should keep polling on 'action-required' when returnOnActionRequired is false", async () => {
        routeFetch(fetchMock, { status: inOrder(DUMMY_INCOMPLETE, statusResponse('SUCCESS')) })
        const protocol = createProtocol()

        const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, returnOnActionRequired: false })

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expectGetCalls(STATUS_URL, TOKENS_URL, STATUS_URL, TOKENS_URL)
      })
    })

    test('should pass the status options to every status request', async () => {
      const STATUS_OPTIONS = { fromChain: 'base', toChain: 'arbitrum' }
      const DUMMY_SWAP_DETAILS = { originChainTxHashes: [{ hash: 'dummy-origin-tx-hash' }] }
      routeFetch(fetchMock, {
        status: inOrder(statusResponse('PROCESSING', { swapDetails: DUMMY_SWAP_DETAILS }), statusResponse('SUCCESS', { swapDetails: DUMMY_SWAP_DETAILS }))
      })
      const protocol = createProtocol()

      const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, statusOptions: STATUS_OPTIONS })

      expect(result).toEqual(expectedStatus({
        status: 'completed',
        rawStatus: 'SUCCESS',
        transactions: [{ hash: 'dummy-origin-tx-hash', chain: 'base', type: 'source' }]
      }))
      expectGetCalls(STATUS_URL, STATUS_URL)
    })

    describe('unknown ids', () => {
      const DUMMY_NOT_FOUND = () => jsonResponse({ message: 'Deposit address not found' }, 404)

      test('should count a 404 as pending during the grace period', async () => {
        routeFetch(fetchMock, { status: inOrder(DUMMY_NOT_FOUND, statusResponse('SUCCESS')) })
        const protocol = createProtocol()

        const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, onStatus: onStatusMock })

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expect(onStatusMock).toHaveBeenCalledTimes(1)
        expect(onStatusMock).toHaveBeenCalledWith(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expectGetCalls(STATUS_URL, STATUS_URL, TOKENS_URL)
      })

      test('should throw NoSuchElementError for a 404 after the grace period', async () => {
        routeFetch(fetchMock, {
          status: inOrder(DUMMY_NOT_FOUND, () => {
            jest.setSystemTime(NOW + 10)
            return DUMMY_NOT_FOUND()
          })
        })
        const protocol = createProtocol()

        const error = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, notFoundGraceMs: 10 }).catch(e => e)

        expect(error).toBeInstanceOf(NoSuchElementError)
        expect(error).toMatchObject({
          message: `1Click has no swap for the deposit address '${DEPOSIT_ADDRESS}'.`,
          status: 404,
          apiMessage: 'Deposit address not found'
        })
        expectGetCalls(STATUS_URL, STATUS_URL)
      })
    })

    describe('API failures', () => {
      test.each([
        ['a network error', {}, () => { throw new TypeError('dummy-fetch-failed') }],
        ['a request timeout', { timeoutMs: 10 }, () => new Promise(() => {})],
        ['HTTP 429', {}, () => jsonResponse({ message: 'dummy-rate-limited' }, 429)],
        ['HTTP 503', {}, () => jsonResponse({ message: 'dummy-unavailable' }, 503)]
      ])('should keep polling through %s', async (_, config, failure) => {
        routeFetch(fetchMock, { status: inOrder(failure, statusResponse('SUCCESS')) })
        const protocol = createProtocol({ retries: 0, ...config })

        const result = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })

        expect(result).toEqual(expectedStatus({ status: 'completed', rawStatus: 'SUCCESS' }))
        expectGetCalls(STATUS_URL, STATUS_URL, TOKENS_URL)
      })

      test('should throw a non-transient API error', async () => {
        routeFetch(fetchMock, { status: () => jsonResponse({ message: 'dummy-invalid-api-key' }, 401) })
        const protocol = createProtocol({ retries: 0 })

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: ProviderErrorReason.UNAUTHORIZED,
          message: '1Click API GET /v0/status failed with HTTP 401: dummy-invalid-api-key. Check the API key.'
        })
        expectGetCalls(STATUS_URL)
      })

      test('should throw a malformed status response', async () => {
        routeFetch(fetchMock, { status: () => ({ correlationId: 'dummy-correlation-id' }) })
        const protocol = createProtocol()

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1 })

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({
          reason: 'INVALID_RESPONSE',
          message: '1Click API GET /v0/status returned a malformed response: missing status.'
        })
        expectGetCalls(STATUS_URL)
      })
    })

    describe('timeout', () => {
      test('should throw TimeoutError with the last status', async () => {
        routeFetch(fetchMock, {
          status: inOrder(statusResponse('PROCESSING'), () => {
            jest.setSystemTime(NOW + 20)
            return statusResponse('PROCESSING')
          })
        })
        const protocol = createProtocol()

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, timeoutMs: 20, statusOptions: CHAIN_HINTS })

        const error = await promise.catch(e => e)
        expect(error).toBeInstanceOf(TimeoutError)
        expect(error.message).toBe(`The swidge '${DEPOSIT_ADDRESS}' did not complete within 20 ms (last status: pending). Check again with getSwidgeStatus('${DEPOSIT_ADDRESS}') or waitForCompletion('${DEPOSIT_ADDRESS}'); if it is still unresolved, open a ticket at https://near.com/support with the text of error.supportText().`)
        expect(error.support).toEqual({
          url: 'https://near.com/support',
          summary: `The swidge '${DEPOSIT_ADDRESS}' did not complete within 20 ms (last status: pending).`,
          ids: {
            swidgeId: DEPOSIT_ADDRESS,
            depositAddress: DEPOSIT_ADDRESS,
            depositMemo: undefined,
            correlationIds: [DUMMY_CORRELATION_ID],
            quoteCorrelationId: undefined,
            ownerId: undefined,
            intentHashes: [],
            txHashes: [],
            rawStatus: 'PROCESSING',
            quoteTimestamp: undefined,
            quoteDeadline: undefined,
            intentDeadline: undefined,
            statusUpdatedAt: DUMMY_UPDATED_AT,
            reportedAt: new Date(NOW + 20).toISOString()
          }
        })
        expect(error.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://near.com/support',
          '',
          `The swidge '${DEPOSIT_ADDRESS}' did not complete within 20 ms (last status: pending).`,
          '',
          `Swidge id: ${DEPOSIT_ADDRESS}`,
          `Deposit address: ${DEPOSIT_ADDRESS}`,
          `Correlation ids: ${DUMMY_CORRELATION_ID}`,
          'Last 1Click status: PROCESSING',
          `Status updated at: ${DUMMY_UPDATED_AT}`,
          `Reported at: ${new Date(NOW + 20).toISOString()}`
        ].join('\n'))
        expectGetCalls(STATUS_URL, STATUS_URL)
      })

      test("should name the configured 'supportUrl' in the TimeoutError's message, support and ticket", async () => {
        routeFetch(fetchMock, {
          status: () => {
            jest.setSystemTime(NOW + 20)
            return statusResponse('PROCESSING')
          }
        })
        const protocol = createProtocol({ supportUrl: 'https://dummy-help.example/support' })

        const error = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, timeoutMs: 20, statusOptions: CHAIN_HINTS }).catch(e => e)

        expect(error).toBeInstanceOf(TimeoutError)
        expect(error.message).toBe(`The swidge '${DEPOSIT_ADDRESS}' did not complete within 20 ms (last status: pending). Check again with getSwidgeStatus('${DEPOSIT_ADDRESS}') or waitForCompletion('${DEPOSIT_ADDRESS}'); if it is still unresolved, open a ticket at https://dummy-help.example/support with the text of error.supportText().`)
        expect(error.support.url).toBe('https://dummy-help.example/support')
        expect(error.supportText()).toBe([
          'NEAR Intents support request (from @defuse-protocol/wdk-protocol-swidge-near-intents)',
          'Support page: https://dummy-help.example/support',
          '',
          `The swidge '${DEPOSIT_ADDRESS}' did not complete within 20 ms (last status: pending).`,
          '',
          `Swidge id: ${DEPOSIT_ADDRESS}`,
          `Deposit address: ${DEPOSIT_ADDRESS}`,
          `Correlation ids: ${DUMMY_CORRELATION_ID}`,
          'Last 1Click status: PROCESSING',
          `Status updated at: ${DUMMY_UPDATED_AT}`,
          `Reported at: ${new Date(NOW + 20).toISOString()}`
        ].join('\n'))
      })

      test('should throw TimeoutError without a last status when the last poll failed', async () => {
        routeFetch(fetchMock, {
          status: inOrder(statusResponse('PROCESSING'), () => {
            jest.setSystemTime(NOW + 20)
            throw new TypeError('dummy-fetch-failed')
          })
        })
        const protocol = createProtocol({ retries: 0 })

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, timeoutMs: 20 })

        await expect(promise).rejects.toBeInstanceOf(TimeoutError)
        await expect(promise).rejects.toMatchObject({
          message: `The swidge '${DEPOSIT_ADDRESS}' did not complete within 20 ms. Check again with getSwidgeStatus('${DEPOSIT_ADDRESS}') or waitForCompletion('${DEPOSIT_ADDRESS}'); if it is still unresolved, open a ticket at https://near.com/support with the text of error.supportText().`,
          support: { summary: `The swidge '${DEPOSIT_ADDRESS}' did not complete within 20 ms.` }
        })
        expectGetCalls(STATUS_URL, TOKENS_URL, STATUS_URL)
      })

      test('should give the support ids of an id never seen, with no status', async () => {
        routeFetch(fetchMock, { status: () => jsonResponse({ message: 'Deposit address not found' }, 404) })
        const protocol = createProtocol()

        const error = await protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, timeoutMs: 0 }).catch(e => e)

        expect(error).toBeInstanceOf(TimeoutError)
        expect(error.message).toBe(`The swidge '${DEPOSIT_ADDRESS}' did not complete within 0 ms. Check again with getSwidgeStatus('${DEPOSIT_ADDRESS}') or waitForCompletion('${DEPOSIT_ADDRESS}'); if it is still unresolved, open a ticket at https://near.com/support with the text of error.supportText().`)
        expect(error.support.ids).toEqual({
          swidgeId: DEPOSIT_ADDRESS,
          depositAddress: DEPOSIT_ADDRESS,
          depositMemo: undefined,
          correlationIds: [],
          quoteCorrelationId: undefined,
          ownerId: undefined,
          intentHashes: [],
          txHashes: [],
          rawStatus: undefined,
          quoteTimestamp: undefined,
          quoteDeadline: undefined,
          intentDeadline: undefined,
          statusUpdatedAt: undefined,
          reportedAt: new Date(NOW).toISOString()
        })
      })
    })

    describe('abort', () => {
      const REASON = new Error('dummy-user-left')

      test('should throw WaitAbortedError without polling when the signal is already aborted', async () => {
        const controller = new AbortController()
        controller.abort(REASON)
        const protocol = createProtocol()

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, signal: controller.signal })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({
          message: `Waiting for the swidge '${DEPOSIT_ADDRESS}' was aborted.`,
          cause: REASON
        })
        expect(fetchMock).toHaveBeenCalledTimes(0)
      })

      test('should throw WaitAbortedError when the signal aborts during a sleep', async () => {
        const controller = new AbortController()
        onStatusMock.mockImplementation(() => { setTimeout(() => controller.abort(REASON), 1) })
        routeFetch(fetchMock, { status: () => statusResponse('PROCESSING') })
        const protocol = createProtocol()

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 60_000, signal: controller.signal, onStatus: onStatusMock })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({
          message: `Waiting for the swidge '${DEPOSIT_ADDRESS}' was aborted.`,
          cause: REASON
        })
        expect(onStatusMock).toHaveBeenCalledTimes(1)
        expect(onStatusMock).toHaveBeenCalledWith(expectedStatus({ rawStatus: 'PROCESSING' }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })

      test('should end a status request in flight when the signal aborts, without waiting for its timeout', async () => {
        const controller = new AbortController()
        routeFetch(fetchMock, {
          status: () => {
            setTimeout(() => controller.abort(REASON), 1)
            return new Promise(() => {})
          }
        })
        const protocol = createProtocol({ timeoutMs: 60_000 })

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, signal: controller.signal })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({
          message: `Waiting for the swidge '${DEPOSIT_ADDRESS}' was aborted.`,
          cause: REASON
        })
        expectGetCalls(STATUS_URL)
      })

      test('should end the retry backoff of a status request when the signal aborts, without retrying', async () => {
        const controller = new AbortController()
        routeFetch(fetchMock, {
          status: () => {
            setTimeout(() => controller.abort(REASON), 1)
            return jsonResponse({ message: 'dummy-rate-limited' }, 429, { 'retry-after': '5' })
          }
        })
        const protocol = createProtocol({ retries: 2, retryDelayMs: 5_000 })

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, signal: controller.signal })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({
          message: `Waiting for the swidge '${DEPOSIT_ADDRESS}' was aborted.`,
          cause: REASON
        })
        expectGetCalls(STATUS_URL)
      })

      test('should throw WaitAbortedError when the signal aborts before a sleep', async () => {
        const controller = new AbortController()
        onStatusMock.mockImplementation(() => controller.abort(REASON))
        routeFetch(fetchMock, { status: () => statusResponse('PROCESSING') })
        const protocol = createProtocol()

        const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 60_000, signal: controller.signal, onStatus: onStatusMock })

        await expect(promise).rejects.toBeInstanceOf(WaitAbortedError)
        await expect(promise).rejects.toMatchObject({
          message: `Waiting for the swidge '${DEPOSIT_ADDRESS}' was aborted.`,
          cause: REASON
        })
        expect(onStatusMock).toHaveBeenCalledTimes(1)
        expect(onStatusMock).toHaveBeenCalledWith(expectedStatus({ rawStatus: 'PROCESSING' }))
        expectGetCalls(STATUS_URL, TOKENS_URL)
      })
    })

    test('should throw the error of onStatus', async () => {
      const DUMMY_ERROR = new Error('dummy-listener-error')
      onStatusMock.mockImplementation(() => { throw DUMMY_ERROR })
      routeFetch(fetchMock, { status: () => statusResponse('PROCESSING') })
      const protocol = createProtocol()

      const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { intervalMs: 1, onStatus: onStatusMock })

      await expect(promise).rejects.toBe(DUMMY_ERROR)
      expect(onStatusMock).toHaveBeenCalledTimes(1)
      expect(onStatusMock).toHaveBeenCalledWith(expectedStatus({ rawStatus: 'PROCESSING' }))
      expectGetCalls(STATUS_URL, TOKENS_URL)
    })

    test.each([
      ['intervalMs', -1],
      ['intervalMs', 1.5],
      ['timeoutMs', -1],
      ['timeoutMs', 1.5],
      ['notFoundGraceMs', -1],
      ['notFoundGraceMs', 1.5]
    ])("should throw for the option '%s' set to %p", async (name, value) => {
      const protocol = createProtocol()

      const promise = protocol.waitForCompletion(DEPOSIT_ADDRESS, { [name]: value })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: `The '${name}' option must be a non-negative integer (ms).` })
      expect(fetchMock).toHaveBeenCalledTimes(0)
    })

    test.each(INVALID_IDS)('should throw for the invalid id %p', async (id, message) => {
      const protocol = createProtocol()

      const promise = protocol.waitForCompletion(id, { intervalMs: 1 })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message })
      expect(fetchMock).toHaveBeenCalledTimes(0)
    })
  })

  describe('reportDepositTransaction', () => {
    const SUBMIT_URL = `${DUMMY_PROXY_URL}/v0/deposit/submit`
    const TX_HASH = '0x5c504ed432cb51138bcf09aa5e8a410dd4a1e204ef84bfed1be16dfba1b22060'

    test('should report the transaction hash of a deposit', async () => {
      routeFetch(fetchMock)
      const protocol = createProtocol()

      const result = await protocol.reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      expect(result).toBeUndefined()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: { txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS } }))
    })

    test('should report the trimmed transaction hash with the memo of the id', async () => {
      routeFetch(fetchMock)
      const protocol = createProtocol()

      const result = await protocol.reportDepositTransaction(`${TON_ADDRESS}#1234567`, `  ${TX_HASH}  `)

      expect(result).toBeUndefined()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: { txHash: TX_HASH, depositAddress: TON_ADDRESS, memo: '1234567' } }))
    })

    test.each(['', '   '])('should throw for the transaction hash %p', async (txHash) => {
      const protocol = createProtocol()

      const promise = protocol.reportDepositTransaction(DEPOSIT_ADDRESS, txHash)

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: 'The transaction hash must not be empty.' })
      expect(fetchMock).toHaveBeenCalledTimes(0)
    })

    test.each(INVALID_IDS)('should throw for the invalid id %p', async (id, message) => {
      const protocol = createProtocol()

      const promise = protocol.reportDepositTransaction(id, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message })
      expect(fetchMock).toHaveBeenCalledTimes(0)
    })

    test('should throw OneClickRequestError when 1Click rejects the report', async () => {
      const DUMMY_BODY = { message: 'dummy-deposit-not-found', correlationId: 'dummy-correlation-id' }
      routeFetch(fetchMock, { submit: () => jsonResponse(DUMMY_BODY, 400) })
      const protocol = createProtocol()

      const promise = protocol.reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(OneClickRequestError)
      await expect(promise).rejects.toMatchObject({
        message: '1Click API rejected POST /v0/deposit/submit (HTTP 400): dummy-deposit-not-found (correlationId: dummy-correlation-id)',
        method: 'POST',
        path: '/v0/deposit/submit',
        status: 400,
        correlationId: 'dummy-correlation-id',
        body: JSON.stringify(DUMMY_BODY),
        apiMessage: 'dummy-deposit-not-found'
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: { txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS } }))
    })

    test('should throw OneClickApiError for a 5xx, without retrying the report', async () => {
      routeFetch(fetchMock, { submit: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
      const protocol = createProtocol({ retries: 2 })

      const promise = protocol.reportDepositTransaction(DEPOSIT_ADDRESS, TX_HASH)

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: ProviderErrorReason.INTERNAL_SERVER_ERROR,
        message: '1Click API POST /v0/deposit/submit failed with HTTP 503: dummy-unavailable.',
        status: 503
      })
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(SUBMIT_URL, fetchInit('POST', { body: { txHash: TX_HASH, depositAddress: DEPOSIT_ADDRESS } }))
    })
  })
})
