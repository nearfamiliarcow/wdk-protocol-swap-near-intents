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

// NEAR Confidential Balance session renewal and re-login: the refresh token (POST
// /v0/auth/refresh, no signature), ensureConfidentialSession, and the 'reauth' signal. 1Click is
// the fetch router of support.js, whose sign-in checks like intents.near and whose refresh
// accepts only the refresh token of the sign-in fixture. The clock is fixed. No network.

import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'

import * as nobleUtils from '@noble/hashes/utils.js'

import {
  DEFAULT_BASE_URL,
  DUMMY_EVM_OWNER_ADDRESS,
  DUMMY_RANDOM_BYTES,
  ENSURE_HINT,
  EVM_ADDRESS,
  NEAR_RPC_FALLBACK_URL,
  NEAR_RPC_URL,
  NOW,
  OTHER_PROXY_URL,
  REFRESHED_ACCESS_TOKEN,
  REFRESHED_EXPIRES_IN,
  contractRefresh,
  evmSignedData,
  fetchInit,
  jsonResponse,
  loadFixture,
  postedBodies,
  routeFetch,
  saltRpcInit,
  signAsEvmWallet,
  signInPayload,
  statusResponse,
  useFixedClock
} from './support.js'

// The entropy source of the sign-in nonce: stubbed with fixed bytes, so every signed payload is known.
const randomBytesMock = jest.fn()

jest.unstable_mockModule('@noble/hashes/utils.js', () => ({
  ...nobleUtils,
  randomBytes: randomBytesMock
}))

/** The number of random bytes at the end of a sign-in nonce. */
const NONCE_RANDOM_LENGTH = 7

const {
  default: NearIntentsSwidgeProtocol,
  ConfidentialStatusUnavailableError,
  ConfidentialSwapError,
  DisposalError,
  OneClickApiError,
  ValueError
} = await import('../index.js')

const fetchMock = jest.fn()
const ownerSignMock = jest.fn()
const otherSignMock = jest.fn()

class WalletAccountEvm {
  constructor (address, sign) {
    this.disposed = false
    this._address = address
    this._sign = sign
  }

  async getAddress () { return this._address }
  sign (message) { return this._sign(message) }
}

const DUMMY_AUTH_RESPONSE = loadFixture('confidential/auth-response.json')
const DUMMY_ACCESS_TOKEN = DUMMY_AUTH_RESPONSE.accessToken
const DUMMY_REFRESH_TOKEN = DUMMY_AUTH_RESPONSE.refreshToken

const OWNER_ID = DUMMY_EVM_OWNER_ADDRESS.toLowerCase()

/** The lifetime of the fixture's access token (expiresIn 3600 s), in ms. */
const ACCESS_LIFETIME_MS = DUMMY_AUTH_RESPONSE.expiresIn * 1000

/** The lifetime of the fixture's refresh token (refreshExpiresIn 2592000 s, 30 days), in ms. */
const REFRESH_LIFETIME_MS = DUMMY_AUTH_RESPONSE.refreshExpiresIn * 1000

/** How long before its expiry the module renews an access token: 5 minutes. */
const RENEWAL_MARGIN_MS = 300_000

/** How long before its expiry a token is no longer used: 30 seconds. */
const EXPIRY_MARGIN_MS = 30_000

/** The largest minValidityMs, the spend window: 10 minutes. */
const MAX_MIN_VALIDITY_MS = 600_000

/** The expiry of the fixture's access token, NOW + 3600 s, in unix seconds. */
const EXPIRES_AT = Math.floor(NOW / 1000) + DUMMY_AUTH_RESPONSE.expiresIn

/** Just under 5 minutes before the access token expires: it is renewed. */
const RENEW_AT = NOW + ACCESS_LIFETIME_MS - RENEWAL_MARGIN_MS + 1

/** 30 seconds before the access token expires: it can no longer be used while its renewal fails. */
const EXPIRING_AT = NOW + ACCESS_LIFETIME_MS - EXPIRY_MARGIN_MS

/** The expiry of the fixture's refresh token, in ms. */
const REFRESH_EXPIRES_AT = NOW + REFRESH_LIFETIME_MS

/** The expiry of a session renewed at RENEW_AT with the fake 1Click refresh (900 s), in unix seconds. */
const RENEWED_EXPIRES_AT = Math.floor(RENEW_AT / 1000) + REFRESHED_EXPIRES_IN

const BALANCES_URL = `${DEFAULT_BASE_URL}/v0/account/balances`
const REFRESH_URL = `${DEFAULT_BASE_URL}/v0/auth/refresh`
const AUTH_URL = `${DEFAULT_BASE_URL}/v0/auth/authenticate`

/** The deposit address of a shield or spend whose status is read. */
const DEPOSIT_ADDRESS = 'dummy-deposit-address-0000000000000000000000000000'

const STATUS_URL = `${DEFAULT_BASE_URL}/v0/status?depositAddress=${DEPOSIT_ADDRESS}`

/** The balances of the balance fixture, as getConfidentialBalances returns them. */
const BALANCES = [
  { token: 'nep141:usdt.tether-token.near', amount: 5_000_000n },
  { token: 'nep141:arb-0xaf88d065e77c8cc2239327c5edb3a432268e5831.omft.near', amount: 1_250_000n }
]

/** The error of a renewal that 1Click answers with HTTP 503 'dummy-unavailable'. */
const REFRESH_UNAVAILABLE_MESSAGE = '1Click API POST /v0/auth/refresh failed with HTTP 503: dummy-unavailable.'

/** The error of a session request when the account has no session (any more). */
const SESSION_REQUIRED_MESSAGE = `There is no NEAR Confidential Balance session for this base url and API key.${ENSURE_HINT} Nothing was sent.`

let testFetch

function createProtocol (account, config = {}) {
  return new NearIntentsSwidgeProtocol(account, { fetch: testFetch, retryDelayMs: 0, ...config })
}

/** The owner accounts of the current test: their sessions are dropped after it (the store is process-wide). */
const ownerAccounts = []

/** The owner account, whose wallet signs with the throwaway key the fake sign-in checks. */
function ownerAccount () {
  const account = new WalletAccountEvm(DUMMY_EVM_OWNER_ADDRESS, ownerSignMock)
  ownerAccounts.push(account)
  return account
}

/** Another EVM account of the wallet: not the owner, so it must never sign for it. */
function otherAccount () {
  return new WalletAccountEvm(EVM_ADDRESS, otherSignMock)
}

/** The 1Click calls, by method and url: every call but the salt reads of the NEAR RPCs. */
function oneClickCalls () {
  return fetchMock.mock.calls
    .filter(([url]) => url !== NEAR_RPC_URL && url !== NEAR_RPC_FALLBACK_URL)
    .map(([url, init]) => `${init?.method ?? 'GET'} ${url}`)
}

/** The sign-in payload the owner's wallet signs at NOW: salt 252812b3, deadline NOW + 5 min, start NOW, DUMMY_RANDOM_BYTES. */
const PAYLOAD_AT_NOW = signInPayload(OWNER_ID)

/** The sign-in payload the owner's wallet signs at RENEW_AT. */
const PAYLOAD_AT_RENEW = signInPayload(OWNER_ID, { at: RENEW_AT })

/** Signs the owner in, then forgets the requests and the signature. */
async function signedIn (config = {}) {
  const account = ownerAccount()
  await createProtocol(account, config).authenticateConfidentialBalance()
  fetchMock.mockClear()
  ownerSignMock.mockClear()
  randomBytesMock.mockClear()
  return account
}

beforeEach(() => {
  fetchMock.mockReset()
  testFetch = (url, init) => fetchMock(url, init)
  ownerSignMock.mockReset()
  ownerSignMock.mockImplementation(async (text) => signAsEvmWallet(text))
  otherSignMock.mockReset()
  randomBytesMock.mockReset()
  randomBytesMock.mockImplementation((length) => DUMMY_RANDOM_BYTES.slice(0, length))
  routeFetch(fetchMock)
  useFixedClock()
})

afterEach(() => {
  for (const account of ownerAccounts.splice(0)) createProtocol(account).clearConfidentialSession()
  jest.useRealTimers()
})

describe('NearIntentsSwidgeProtocol', () => {
  describe('the sign-in response', () => {
    const MALFORMED_SIGN_IN_ANSWERS = [
      ['no refresh token', { ...DUMMY_AUTH_RESPONSE, refreshToken: undefined }],
      ['an empty refresh token', { ...DUMMY_AUTH_RESPONSE, refreshToken: '' }],
      ['no refresh lifetime', { ...DUMMY_AUTH_RESPONSE, refreshExpiresIn: undefined }],
      ['a refresh lifetime under 1 minute', { ...DUMMY_AUTH_RESPONSE, refreshExpiresIn: 59 }],
      ['a refresh lifetime as a string', { ...DUMMY_AUTH_RESPONSE, refreshExpiresIn: '2592000' }],
      ['an infinite refresh lifetime (1e400)', `{"accessToken":"${DUMMY_ACCESS_TOKEN}","expiresIn":3600,"refreshToken":"${DUMMY_REFRESH_TOKEN}","refreshExpiresIn":1e400}`]
    ]

    /** A sign-in handler for routeFetch that answers with a body: an object, or a raw JSON text. */
    function answerSignIn (body) {
      return () => typeof body === 'string' ? new Response(body, { status: 200 }) : body
    }

    test.each(MALFORMED_SIGN_IN_ANSWERS)('should fail closed with %s (OneClickApiError INVALID_RESPONSE, no token in the error)', async (_, body) => {
      routeFetch(fetchMock, { auth: answerSignIn(body) })
      const protocol = createProtocol(ownerAccount())

      const error = await protocol.authenticateConfidentialBalance().catch(caught => caught)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API POST /v0/auth/authenticate returned a malformed response: expected a refresh token and a finite refreshExpiresIn of at least 60 seconds.',
        body: undefined
      })
      expect(JSON.stringify(error)).not.toContain(DUMMY_ACCESS_TOKEN)
      expect(fetchMock.mock.calls).toEqual([
        [NEAR_RPC_URL, saltRpcInit()],
        [AUTH_URL, fetchInit('POST', { body: { signedData: evmSignedData(PAYLOAD_AT_NOW) } })]
      ])
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(PAYLOAD_AT_NOW)
    })

    test.each(MALFORMED_SIGN_IN_ANSWERS)('should keep no session after a sign-in answered with %s', async (_, body) => {
      routeFetch(fetchMock, { auth: answerSignIn(body) })
      const protocol = createProtocol(ownerAccount())
      await protocol.authenticateConfidentialBalance().catch(() => {})
      fetchMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED', message: SESSION_REQUIRED_MESSAGE })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test.each([
      ['HTTP 200', 200],
      ['HTTP 201 (as 1Click answers on mainnet)', 201]
    ])('should open a session on a sign-in answered with %s', async (_, status) => {
      routeFetch(fetchMock, { auth: () => jsonResponse(DUMMY_AUTH_RESPONSE, status) })
      const protocol = createProtocol(ownerAccount())

      const session = await protocol.authenticateConfidentialBalance()

      expect(session).toEqual({ accountId: OWNER_ID, standard: 'erc191', expiresAt: EXPIRES_AT })
      expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(PAYLOAD_AT_NOW)
    })

    test.each([
      ['HTTP 200', 200],
      ['HTTP 201 (as 1Click answers on mainnet)', 201]
    ])('should read the balance with the session of a sign-in answered with %s', async (_, status) => {
      routeFetch(fetchMock, { auth: () => jsonResponse(DUMMY_AUTH_RESPONSE, status) })
      const protocol = createProtocol(ownerAccount())
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(fetchMock).toHaveBeenCalledWith(BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
    })

    test('should keep the refresh token for at most 30 days, whatever lifetime 1Click gives it', async () => {
      routeFetch(fetchMock, { auth: () => ({ ...DUMMY_AUTH_RESPONSE, refreshExpiresIn: 10 * DUMMY_AUTH_RESPONSE.refreshExpiresIn }) })
      const protocol = createProtocol(ownerAccount())
      await protocol.authenticateConfidentialBalance()
      fetchMock.mockClear()
      jest.setSystemTime(REFRESH_EXPIRES_AT - EXPIRY_MARGIN_MS)

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: `The NEAR Confidential Balance session has expired and its refresh token too.${ENSURE_HINT} Nothing was sent.`,
        reauth: { ownerId: OWNER_ID, family: 'evm' }
      })
      expect(fetchMock).not.toHaveBeenCalled()
    })
  })

  describe('silent renewal', () => {
    test('should renew the access token 5 minutes before it expires, without a signature, and use the new one', async () => {
      const account = await signedIn()
      const protocol = createProtocol(account)
      jest.setSystemTime(RENEW_AT)

      const first = await protocol.getConfidentialBalances()
      const second = await protocol.getConfidentialBalances()

      expect(first).toEqual(BALANCES)
      expect(second).toEqual(BALANCES)
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`, `GET ${BALANCES_URL}`])
      expect(fetchMock).toHaveBeenCalledWith(REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
      expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test.each([
      ['HTTP 200', 200],
      ['HTTP 201 (as 1Click answers on mainnet)', 201]
    ])('should use the token of a renewal answered with %s', async (_, status) => {
      const account = await signedIn()
      routeFetch(fetchMock, { refresh: () => jsonResponse({ accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: REFRESHED_EXPIRES_IN }, status) })
      jest.setSystemTime(RENEW_AT)

      const session = await createProtocol(account).ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: RENEWED_EXPIRES_AT, obtained: 'refreshed' })
      expect(fetchMock).toHaveBeenCalledWith(REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    describe('with concurrent callers (one refresh in flight per session)', () => {
      /** Holds every renewal until the returned release is called. */
      function gatedRefresh () {
        let release
        const gate = new Promise(resolve => { release = resolve })
        routeFetch(fetchMock, { refresh: async (body) => { await gate; return contractRefresh(body) } })
        return release
      }

      test('should share one renewal among concurrent ensureConfidentialSession calls', async () => {
        const account = await signedIn()
        const release = gatedRefresh()
        jest.setSystemTime(RENEW_AT)

        const sessions = Promise.all([createProtocol(account), createProtocol(account), createProtocol(account)].map(protocol => protocol.ensureConfidentialSession()))
        await new Promise(resolve => setTimeout(resolve, 5))
        release()

        const SESSION = { accountId: OWNER_ID, expiresAt: RENEWED_EXPIRES_AT, obtained: 'refreshed' }
        await expect(sessions).resolves.toEqual([SESSION, SESSION, SESSION])
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
        expect(fetchMock).toHaveBeenCalledWith(REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should share one renewal among concurrent balance reads', async () => {
        const account = await signedIn()
        const release = gatedRefresh()
        jest.setSystemTime(RENEW_AT)

        const reads = Promise.all([createProtocol(account), createProtocol(account), createProtocol(account)].map(protocol => protocol.getConfidentialBalances()))
        await new Promise(resolve => setTimeout(resolve, 5))
        release()

        await expect(reads).resolves.toEqual([BALANCES, BALANCES, BALANCES])
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`, `GET ${BALANCES_URL}`, `GET ${BALANCES_URL}`])
        expect(fetchMock).toHaveBeenCalledWith(REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
        expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
        expect(ownerSignMock).not.toHaveBeenCalled()
      })
    })

    test('should retry a renewal once on a 5xx, never more, and use the token it gets', async () => {
      const account = await signedIn()
      let refreshes = 0
      routeFetch(fetchMock, { refresh: () => ++refreshes === 1 ? jsonResponse({ message: 'dummy-unavailable' }, 503) : { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 } })
      jest.setSystemTime(RENEW_AT)

      const balances = await createProtocol(account).getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
      expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
    })

    test('should retry a renewal once on a network error', async () => {
      const account = await signedIn()
      let refreshes = 0
      routeFetch(fetchMock, { refresh: () => { if (++refreshes === 1) throw new TypeError('fetch failed'); return { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 } } })
      jest.setSystemTime(RENEW_AT)

      const balances = await createProtocol(account).getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
      expect(fetchMock).toHaveBeenNthCalledWith(1, REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
      expect(fetchMock).toHaveBeenNthCalledWith(2, REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
      expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
    })

    test('should keep using a token still valid for more than 30 seconds when its renewal keeps failing (5xx), and keep the session', async () => {
      const account = await signedIn()
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
      jest.setSystemTime(RENEW_AT)

      const balances = await createProtocol(account).getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
      expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
    })

    describe('when the renewal fails transiently and the token expires within 30 seconds', () => {
      /** Arranges a session whose renewal fails with HTTP 503, 30 seconds before its token expires. */
      async function expiringSession () {
        const account = await signedIn()
        routeFetch(fetchMock, { refresh: () => jsonResponse({ message: `dummy-unavailable ${DUMMY_REFRESH_TOKEN}` }, 503) })
        jest.setSystemTime(EXPIRING_AT)
        return createProtocol(account)
      }

      test('should throw the 1Click error, with no token in it, and never sign', async () => {
        const protocol = await expiringSession()

        const error = await protocol.getConfidentialBalances().catch(caught => caught)

        expect(error).toBeInstanceOf(OneClickApiError)
        expect(error).toMatchObject({
          reason: 'INTERNAL_SERVER_ERROR',
          message: '1Click API POST /v0/auth/refresh failed with HTTP 503: dummy-unavailable [redacted].',
          status: 503,
          body: '{"message":"dummy-unavailable [redacted]"}'
        })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`])
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should keep the session: the next read renews it', async () => {
        const protocol = await expiringSession()
        await protocol.getConfidentialBalances().catch(() => {})
        routeFetch(fetchMock)
        fetchMock.mockClear()

        const balances = await protocol.getConfidentialBalances()

        expect(balances).toEqual(BALANCES)
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
        expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
        expect(ownerSignMock).not.toHaveBeenCalled()
      })
    })

    test.each([
      ['HTTP 429', 429],
      ['HTTP 408', 408],
      ['HTTP 400', 400],
      ['HTTP 403', 403]
    ])('should never retry a renewal refused with %s, and end the session with reauth', async (_, status) => {
      const account = await signedIn()
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-refused' }, status) })
      jest.setSystemTime(RENEW_AT)
      const protocol = createProtocol(account)

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: `1Click refused to renew the NEAR Confidential Balance session (HTTP ${status}).${ENSURE_HINT} Nothing was sent.`,
        reauth: { ownerId: OWNER_ID, family: 'evm' }
      })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test.each([
      ['HTTP 429', 429],
      ['HTTP 408', 408],
      ['HTTP 400', 400],
      ['HTTP 403', 403],
      ['HTTP 401 (the refresh token is refused)', 401]
    ])('should have no session after a renewal refused with %s', async (_, status) => {
      const account = await signedIn()
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-refused' }, status) })
      jest.setSystemTime(RENEW_AT)
      const protocol = createProtocol(account)
      await protocol.getConfidentialBalances().catch(() => {})
      fetchMock.mockClear()

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED', message: SESSION_REQUIRED_MESSAGE })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should end the session when 1Click refuses the refresh token (HTTP 401), with reauth, and never put a token in the error', async () => {
      const account = await signedIn()
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: `Invalid or expired refresh token ${DUMMY_REFRESH_TOKEN}` }, 401) })
      jest.setSystemTime(RENEW_AT)
      const protocol = createProtocol(account)

      const error = await protocol.getConfidentialBalances().catch(caught => caught)

      expect(error).toBeInstanceOf(ConfidentialSwapError)
      expect(error).toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: `1Click refused to renew the NEAR Confidential Balance session (HTTP 401).${ENSURE_HINT} Nothing was sent.`,
        reauth: { ownerId: OWNER_ID, family: 'evm' },
        status: 401
      })
      const serialised = JSON.stringify({ ...error, message: error.message, cause: { ...error.cause, message: error.cause.message } })
      for (const token of [DUMMY_ACCESS_TOKEN, DUMMY_REFRESH_TOKEN]) expect(serialised).not.toContain(token)
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
    })

    test.each([
      ['no access token', { expiresIn: 3600 }],
      ['no lifetime', { accessToken: REFRESHED_ACCESS_TOKEN }],
      ['a lifetime over 24 hours', { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 86_401 }]
    ])('should fail closed on a renewal answer with %s: the new token is not used', async (_, body) => {
      const account = await signedIn()
      routeFetch(fetchMock, { refresh: () => body })
      jest.setSystemTime(EXPIRING_AT)

      const promise = createProtocol(account).getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API POST /v0/auth/refresh returned a malformed response: expected an access token and an expiresIn from 60 to 86400 seconds.',
        body: undefined
      })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
    })

    describe('when a renewal after a status 401 fails transiently', () => {
      /** Arranges a session whose status read gets HTTP 401 and whose renewal gets HTTP 503. */
      async function refusedStatusSession () {
        const account = await signedIn()
        routeFetch(fetchMock, {
          status: () => jsonResponse({ message: 'dummy-unauthorized' }, 401),
          refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503)
        })
        return createProtocol(account)
      }

      test('should throw the 1Click error of the renewal', async () => {
        const protocol = await refusedStatusSession()

        const promise = protocol.getSwidgeStatus(DEPOSIT_ADDRESS, { confidential: true })

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({ reason: 'INTERNAL_SERVER_ERROR', message: REFRESH_UNAVAILABLE_MESSAGE, path: '/v0/auth/refresh' })
        expect(oneClickCalls()).toEqual([`GET ${STATUS_URL}`, `POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`])
        expect(fetchMock).toHaveBeenNthCalledWith(1, STATUS_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
        expect(fetchMock).toHaveBeenNthCalledWith(2, REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
        expect(fetchMock).toHaveBeenNthCalledWith(3, REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should keep the session', async () => {
        const protocol = await refusedStatusSession()
        await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, { confidential: true }).catch(() => {})
        routeFetch(fetchMock)
        fetchMock.mockClear()

        const session = await protocol.ensureConfidentialSession()

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'cached' })
        expect(fetchMock).not.toHaveBeenCalled()
        expect(ownerSignMock).not.toHaveBeenCalled()
      })
    })

    test('should throw the 1Click error of a renewal that fails transiently before a status read whose token expires within 30 seconds', async () => {
      const account = await signedIn()
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
      jest.setSystemTime(EXPIRING_AT)

      const promise = createProtocol(account).getSwidgeStatus(DEPOSIT_ADDRESS, { confidential: true })

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({ reason: 'INTERNAL_SERVER_ERROR', message: REFRESH_UNAVAILABLE_MESSAGE, path: '/v0/auth/refresh' })
      // Retried once, and no status request.
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`])
    })

    describe('when the session is dropped while its renewal is in flight', () => {
      /** Arranges a protocol whose session is cleared during its renewal. */
      async function droppedInFlight () {
        const account = await signedIn()
        const protocol = createProtocol(account)
        routeFetch(fetchMock, { refresh: () => { protocol.clearConfidentialSession(); return { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 } } })
        jest.setSystemTime(RENEW_AT)
        return protocol
      }

      test('should not renew the session', async () => {
        const protocol = await droppedInFlight()

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({
          reason: 'CONFIDENTIAL_SESSION_REQUIRED',
          message: `The NEAR Confidential Balance session was dropped while it was renewed.${ENSURE_HINT} Nothing was sent.`,
          reauth: { ownerId: OWNER_ID, family: 'evm' }
        })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
      })

      test('should have no session afterwards', async () => {
        const protocol = await droppedInFlight()
        await protocol.getConfidentialBalances().catch(() => {})
        fetchMock.mockClear()

        const promise = protocol.getConfidentialBalances()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED', message: SESSION_REQUIRED_MESSAGE })
        expect(fetchMock).not.toHaveBeenCalled()
      })
    })

    test('should keep a session a new sign-in stored while the renewal was in flight', async () => {
      const account = await signedIn()
      const protocol = createProtocol(account)
      routeFetch(fetchMock, {
        refresh: async () => {
          routeFetch(fetchMock, { auth: () => ({ ...DUMMY_AUTH_RESPONSE, accessToken: 'dummy-new-sign-in-token' }) })
          await protocol.authenticateConfidentialBalance()
          return { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 }
        }
      })
      jest.setSystemTime(RENEW_AT)

      const balances = await protocol.getConfidentialBalances()

      expect(balances).toEqual(BALANCES)
      expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: 'dummy-new-sign-in-token' }))
    })

    test('should not renew after clearConfidentialSession: the refresh token is gone with the session', async () => {
      const account = await signedIn()
      const protocol = createProtocol(account)
      protocol.clearConfidentialSession()
      jest.setSystemTime(RENEW_AT)

      const promise = protocol.getConfidentialBalances()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED', message: SESSION_REQUIRED_MESSAGE })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test("should keep no refresh token with 'cacheSession' false: every read signs its own session and nothing is ever renewed", async () => {
      const protocol = createProtocol(ownerAccount(), { confidentialBalance: { cacheSession: false } })

      const first = await protocol.getConfidentialBalances()
      jest.setSystemTime(RENEW_AT)
      const second = await protocol.getConfidentialBalances()

      expect(first).toEqual(BALANCES)
      expect(second).toEqual(BALANCES)
      expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`, `GET ${BALANCES_URL}`, `POST ${AUTH_URL}`, `GET ${BALANCES_URL}`])
      expect(randomBytesMock).toHaveBeenCalledTimes(2)
      expect(randomBytesMock).toHaveBeenNthCalledWith(1, NONCE_RANDOM_LENGTH)
      expect(randomBytesMock).toHaveBeenNthCalledWith(2, NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(2)
      expect(ownerSignMock).toHaveBeenNthCalledWith(1, PAYLOAD_AT_NOW)
      expect(ownerSignMock).toHaveBeenNthCalledWith(2, PAYLOAD_AT_RENEW)
    })

    test('should keep the access and refresh tokens out of the protocol and the renewed session', async () => {
      const account = await signedIn()
      const protocol = createProtocol(account)
      jest.setSystemTime(RENEW_AT)

      const ensured = await protocol.ensureConfidentialSession()

      expect(ensured).toEqual({ accountId: OWNER_ID, expiresAt: RENEWED_EXPIRES_AT, obtained: 'refreshed' })
      expect(Object.keys(ensured)).toEqual(['accountId', 'expiresAt', 'obtained'])
      expect(JSON.stringify(protocol)).toBe(JSON.stringify({
        _account: { disposed: false, _address: DUMMY_EVM_OWNER_ADDRESS },
        _config: { retryDelayMs: 0 },
        _client: { baseUrl: DEFAULT_BASE_URL, timeoutMs: 15000, retries: 2, retryDelayMs: 0 },
        _referral: 'tether-wdk',
        _authenticated: false,
        _feeCaps: {},
        _quoteSigningPublicKey: 'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc',
        _sourceChainCache: {},
        _supportUrl: 'https://near.com/support'
      }))
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
    })

    test('should keep the access and refresh tokens out of the error of a renewed session 1Click refuses', async () => {
      const account = await signedIn()
      const protocol = createProtocol(account)
      jest.setSystemTime(RENEW_AT)
      await protocol.ensureConfidentialSession()
      routeFetch(fetchMock, { balances: () => jsonResponse({ message: 'dummy-unauthorized' }, 401), refresh: () => jsonResponse({ message: 'dummy-refused' }, 401) })
      fetchMock.mockClear()

      const error = await protocol.getConfidentialBalances().catch(caught => caught)

      expect(error).toBeInstanceOf(ConfidentialSwapError)
      expect(error).toMatchObject({
        reason: 'CONFIDENTIAL_SESSION_EXPIRED',
        message: `1Click refused to renew the NEAR Confidential Balance session (HTTP 401).${ENSURE_HINT} Nothing was sent.`,
        reauth: { ownerId: OWNER_ID, family: 'evm' },
        status: 401
      })
      const serialised = JSON.stringify({ error, message: error.message, cause: { ...error.cause, message: error.cause.message } })
      for (const token of [DUMMY_ACCESS_TOKEN, REFRESHED_ACCESS_TOKEN, DUMMY_REFRESH_TOKEN]) expect(serialised).not.toContain(token)
      expect(oneClickCalls()).toEqual([`GET ${BALANCES_URL}`, `POST ${REFRESH_URL}`])
      expect(fetchMock).toHaveBeenNthCalledWith(1, BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
    })
  })

  describe('ensureConfidentialSession', () => {
    /** Just under 10 minutes (the largest minValidityMs) before the access token expires: it is renewed for a spend. */
    const SPEND_RENEW_AT = NOW + ACCESS_LIFETIME_MS - MAX_MIN_VALIDITY_MS + 1

    test('should return the session as stored, with no request, while it stays valid for minValidityMs', async () => {
      const protocol = createProtocol(await signedIn())

      const session = await protocol.ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'cached' })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should renew the session, without a signature, when it does not stay valid for minValidityMs', async () => {
      const protocol = createProtocol(await signedIn())
      jest.setSystemTime(SPEND_RENEW_AT)

      const session = await protocol.ensureConfidentialSession({ minValidityMs: MAX_MIN_VALIDITY_MS })

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(SPEND_RENEW_AT / 1000) + REFRESHED_EXPIRES_IN, obtained: 'refreshed' })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should use a renewed token shorter than minValidityMs as it is, report its real expiry, and never sign', async () => {
      const SHORT_EXPIRES_IN = 300
      const protocol = createProtocol(await signedIn())
      routeFetch(fetchMock, { refresh: () => jsonResponse({ accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: SHORT_EXPIRES_IN }, 201) })
      jest.setSystemTime(SPEND_RENEW_AT)

      const first = await protocol.ensureConfidentialSession({ minValidityMs: MAX_MIN_VALIDITY_MS })
      const second = await protocol.ensureConfidentialSession({ minValidityMs: MAX_MIN_VALIDITY_MS })

      const expiresAt = Math.floor(SPEND_RENEW_AT / 1000) + SHORT_EXPIRES_IN
      expect(first).toEqual({ accountId: OWNER_ID, expiresAt, obtained: 'refreshed' })
      expect(second).toEqual({ accountId: OWNER_ID, expiresAt, obtained: 'refreshed' })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`])
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    describe('with the token lifetimes measured on mainnet (2026-12-18: access 900 s, refresh 604800 s)', () => {
      const DUMMY_LIVE_AUTH = { ...DUMMY_AUTH_RESPONSE, expiresIn: 900, refreshExpiresIn: 604_800 }

      /** The live access token lifetime (15 minutes), in ms. */
      const LIVE_ACCESS_LIFETIME_MS = DUMMY_LIVE_AUTH.expiresIn * 1000

      /** The live refresh token lifetime (7 days), in ms. */
      const LIVE_REFRESH_LIFETIME_MS = DUMMY_LIVE_AUTH.refreshExpiresIn * 1000

      /** The moment the live refresh token can no longer be used: 30 seconds before it expires. */
      const LIVE_REFRESH_END_AT = NOW + LIVE_REFRESH_LIFETIME_MS - EXPIRY_MARGIN_MS

      /** Signs the owner in with the live lifetimes (HTTP 201), then forgets the requests and the signature. */
      async function liveSignedIn () {
        routeFetch(fetchMock, { auth: () => jsonResponse(DUMMY_LIVE_AUTH, 201) })
        const protocol = createProtocol(await signedIn())
        routeFetch(fetchMock)
        return protocol
      }

      test('should keep a fresh 15-minute token for the largest minValidityMs (10 minutes), with no request', async () => {
        const protocol = await liveSignedIn()

        const session = await protocol.ensureConfidentialSession({ minValidityMs: MAX_MIN_VALIDITY_MS })

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(NOW / 1000) + DUMMY_LIVE_AUTH.expiresIn, obtained: 'cached' })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test('should renew a 15-minute token with under 10 minutes left, without a signature', async () => {
        const protocol = await liveSignedIn()
        const at = NOW + LIVE_ACCESS_LIFETIME_MS - MAX_MIN_VALIDITY_MS + 1
        jest.setSystemTime(at)

        const session = await protocol.ensureConfidentialSession({ minValidityMs: MAX_MIN_VALIDITY_MS })

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(at / 1000) + REFRESHED_EXPIRES_IN, obtained: 'refreshed' })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should still renew without a signature just before the 7-day refresh token expires', async () => {
        const protocol = await liveSignedIn()
        const at = LIVE_REFRESH_END_AT - 1
        jest.setSystemTime(at)

        const session = await protocol.ensureConfidentialSession()

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(at / 1000) + REFRESHED_EXPIRES_IN, obtained: 'refreshed' })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should sign in once, with no refresh request, when the 7-day refresh token expires', async () => {
        const protocol = await liveSignedIn()
        jest.setSystemTime(LIVE_REFRESH_END_AT)

        const session = await protocol.ensureConfidentialSession()

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(LIVE_REFRESH_END_AT / 1000) + DUMMY_AUTH_RESPONSE.expiresIn, obtained: 'signed' })
        expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
        expect(randomBytesMock).toHaveBeenCalledTimes(1)
        expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
        expect(ownerSignMock).toHaveBeenCalledTimes(1)
        expect(ownerSignMock).toHaveBeenCalledWith(signInPayload(OWNER_ID, { at: LIVE_REFRESH_END_AT }))
      })
    })

    test('should sign in once (one wallet signature) when there is no session', async () => {
      const protocol = createProtocol(ownerAccount())

      const session = await protocol.ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'signed' })
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(PAYLOAD_AT_NOW)
      expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
    })

    test('should throw a OneClickApiError INVALID_RESPONSE when the sign-in answer has no refresh token, after one signature', async () => {
      routeFetch(fetchMock, { auth: () => ({ ...DUMMY_AUTH_RESPONSE, refreshToken: undefined }) })
      const protocol = createProtocol(ownerAccount())

      const error = await protocol.ensureConfidentialSession().catch(caught => caught)

      expect(error).toBeInstanceOf(OneClickApiError)
      expect(error).toMatchObject({
        reason: 'INVALID_RESPONSE',
        message: '1Click API POST /v0/auth/authenticate returned a malformed response: expected a refresh token and a finite refreshExpiresIn of at least 60 seconds.',
        body: undefined
      })
      expect(JSON.stringify(error)).not.toContain(DUMMY_ACCESS_TOKEN)
      expect(fetchMock.mock.calls).toEqual([
        [NEAR_RPC_URL, saltRpcInit()],
        [AUTH_URL, fetchInit('POST', { body: { signedData: evmSignedData(PAYLOAD_AT_NOW) } })]
      ])
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(PAYLOAD_AT_NOW)
    })

    test('should throw the OneClickApiError of a sign-in 1Click fails with a 5xx, after one signature, and never retry it', async () => {
      routeFetch(fetchMock, { auth: () => jsonResponse({ message: 'dummy-unavailable' }, 500) })
      const protocol = createProtocol(ownerAccount())

      const promise = protocol.ensureConfidentialSession()

      await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
      await expect(promise).rejects.toMatchObject({
        reason: 'INTERNAL_SERVER_ERROR',
        message: '1Click API POST /v0/auth/authenticate failed with HTTP 500: dummy-unavailable.',
        status: 500
      })
      expect(fetchMock.mock.calls).toEqual([
        [NEAR_RPC_URL, saltRpcInit()],
        [AUTH_URL, fetchInit('POST', { body: { signedData: evmSignedData(PAYLOAD_AT_NOW) } })]
      ])
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(PAYLOAD_AT_NOW)
    })

    test('should return the session it signed, with no request and no signature, on the next call', async () => {
      const protocol = createProtocol(ownerAccount())
      await protocol.ensureConfidentialSession()
      fetchMock.mockClear()
      ownerSignMock.mockClear()

      const session = await protocol.ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'cached' })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should sign in once when 1Click refuses to renew the session', async () => {
      const protocol = createProtocol(await signedIn())
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401) })
      jest.setSystemTime(RENEW_AT)

      const session = await protocol.ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(RENEW_AT / 1000) + DUMMY_AUTH_RESPONSE.expiresIn, obtained: 'signed' })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${AUTH_URL}`])
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(PAYLOAD_AT_RENEW)
    })

    test('should sign in once when the refresh token has expired, without a refresh request', async () => {
      const protocol = createProtocol(await signedIn())
      jest.setSystemTime(REFRESH_EXPIRES_AT)

      const session = await protocol.ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(REFRESH_EXPIRES_AT / 1000) + DUMMY_AUTH_RESPONSE.expiresIn, obtained: 'signed' })
      expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(signInPayload(OWNER_ID, { at: REFRESH_EXPIRES_AT }))
    })

    test('should ask the wallet for one signature for concurrent callers', async () => {
      const account = ownerAccount()

      const sessions = await Promise.all([createProtocol(account), createProtocol(account), createProtocol(account)].map(protocol => protocol.ensureConfidentialSession()))

      const SESSION = { accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'signed' }
      expect(sessions).toEqual([SESSION, SESSION, SESSION])
      expect(randomBytesMock).toHaveBeenCalledTimes(1)
      expect(randomBytesMock).toHaveBeenCalledWith(NONCE_RANDOM_LENGTH)
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
      expect(ownerSignMock).toHaveBeenCalledWith(PAYLOAD_AT_NOW)
      expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
    })

    describe('when a renewal fails transiently', () => {
      /** Arranges a session due for renewal whose renewal gets HTTP 503. */
      async function failingRenewal () {
        const protocol = createProtocol(await signedIn())
        routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
        jest.setSystemTime(RENEW_AT)
        return protocol
      }

      test('should not sign: throw the 1Click error', async () => {
        const protocol = await failingRenewal()

        const promise = protocol.ensureConfidentialSession()

        await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
        await expect(promise).rejects.toMatchObject({ reason: 'INTERNAL_SERVER_ERROR', message: REFRESH_UNAVAILABLE_MESSAGE, status: 503 })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`])
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should keep the session: the next call renews it', async () => {
        const protocol = await failingRenewal()
        await protocol.ensureConfidentialSession().catch(() => {})
        routeFetch(fetchMock)
        fetchMock.mockClear()

        const session = await protocol.ensureConfidentialSession()

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: RENEWED_EXPIRES_AT, obtained: 'refreshed' })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
        expect(ownerSignMock).not.toHaveBeenCalled()
      })
    })

    test.each([
      ['a negative minValidityMs', -1],
      ['a minValidityMs over 10 minutes (the spend window)', MAX_MIN_VALIDITY_MS + 1],
      ['a fractional minValidityMs', 1.5]
    ])('should throw a ValueError for %s, with zero requests', async (_, minValidityMs) => {
      const protocol = createProtocol(ownerAccount())

      const promise = protocol.ensureConfidentialSession({ minValidityMs })

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: "The 'minValidityMs' option must be an integer from 0 to 600000 (ms)." })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test("should throw a ValueError with 'cacheSession' false, with zero requests", async () => {
      const protocol = createProtocol(ownerAccount(), { confidentialBalance: { cacheSession: false } })

      const promise = protocol.ensureConfidentialSession()

      await expect(promise).rejects.toBeInstanceOf(ValueError)
      await expect(promise).rejects.toMatchObject({ message: "ensureConfidentialSession() needs 'confidentialBalance.cacheSession' true: with false, no session is kept, and every balance read signs its own." })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should throw a DisposalError for a disposed account, with nothing signed', async () => {
      const account = await signedIn()
      account.disposed = true

      const promise = createProtocol(account).ensureConfidentialSession()

      await expect(promise).rejects.toBeInstanceOf(DisposalError)
      await expect(promise).rejects.toMatchObject({ message: 'The account has been disposed; its NEAR Confidential Balance session was dropped. Nothing was signed.' })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    describe('on an instance bound to another account than the owner', () => {
      /** The configured owner of the wallet: EVM account 0. */
      const OWNER_REF = { accountId: OWNER_ID, family: 'evm', index: 0, blockchain: 'ethereum' }

      const CONFIG = { confidentialBalance: { owner: OWNER_REF } }

      /** The error of a sign-in asked on this instance. */
      const NOT_OWNER_MESSAGE = `This private balance is owned by EVM account 0 on 'ethereum' (${OWNER_ID}): use the protocol of that account to sign in, spend, swap, withdraw or send privately. Nothing was sent.`

      /** The account that must sign in: the owner, EVM account 0. */
      const OWNER_REAUTH = { ownerId: OWNER_ID, family: 'evm', accountIndex: 0 }

      test("should use the owner's session, with no request, and never sign", async () => {
        await signedIn()

        const session = await createProtocol(otherAccount(), CONFIG).ensureConfidentialSession()

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'cached' })
        expect(fetchMock).not.toHaveBeenCalled()
        expect(otherSignMock).not.toHaveBeenCalled()
      })

      test("should renew the owner's session, without a signature", async () => {
        await signedIn()
        jest.setSystemTime(RENEW_AT)

        const session = await createProtocol(otherAccount(), CONFIG).ensureConfidentialSession()

        expect(session).toEqual({ accountId: OWNER_ID, expiresAt: RENEWED_EXPIRES_AT, obtained: 'refreshed' })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
        expect(fetchMock).toHaveBeenCalledWith(REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
        expect(otherSignMock).not.toHaveBeenCalled()
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test("should let the owner's instances use the session it renewed", async () => {
        const owner = await signedIn()
        jest.setSystemTime(RENEW_AT)
        await createProtocol(otherAccount(), CONFIG).ensureConfidentialSession()
        fetchMock.mockClear()

        const balances = await createProtocol(owner).getConfidentialBalances()

        expect(balances).toEqual(BALANCES)
        expect(oneClickCalls()).toEqual([`GET ${BALANCES_URL}`])
        expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
        expect(otherSignMock).not.toHaveBeenCalled()
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should throw CONFIDENTIAL_NOT_OWNER naming the owner account, with reauth, when the owner has no session, and never sign', async () => {
        const promise = createProtocol(otherAccount(), CONFIG).ensureConfidentialSession()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE, reauth: OWNER_REAUTH })
        expect(fetchMock).not.toHaveBeenCalled()
        expect(otherSignMock).not.toHaveBeenCalled()
      })

      test("should throw CONFIDENTIAL_NOT_OWNER when 1Click refuses to renew the owner's session, and never sign", async () => {
        await signedIn()
        routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401) })
        jest.setSystemTime(RENEW_AT)

        const promise = createProtocol(otherAccount(), CONFIG).ensureConfidentialSession()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE, reauth: OWNER_REAUTH })
        expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
        expect(otherSignMock).not.toHaveBeenCalled()
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test("should never use the owner's session of another base url", async () => {
        await signedIn({ baseUrl: OTHER_PROXY_URL })

        const promise = createProtocol(otherAccount(), CONFIG).ensureConfidentialSession()

        await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
        await expect(promise).rejects.toMatchObject({ reason: 'CONFIDENTIAL_NOT_OWNER', message: NOT_OWNER_MESSAGE, reauth: OWNER_REAUTH })
        expect(fetchMock).not.toHaveBeenCalled()
      })

      test("should renew the owner's session for a status read after a 401, and never sign", async () => {
        await signedIn()
        let calls = 0
        routeFetch(fetchMock, { status: () => ++calls === 1 ? jsonResponse({ message: 'dummy-unauthorized' }, 401) : statusResponse('SUCCESS') })
        const protocol = createProtocol(otherAccount(), CONFIG)

        const status = await protocol.getSwidgeStatus(DEPOSIT_ADDRESS, { confidential: true })

        expect(status).toEqual({
          status: 'completed',
          transactions: [],
          rawStatus: 'SUCCESS',
          updatedAt: '2026-12-07T20:47:06.086Z',
          correlationId: '1d9dba26-c8fc-4a24-97ba-35c336a24a58',
          swapType: 'EXACT_INPUT',
          minAmountIn: 5_000_000n,
          depositedAmount: undefined,
          refundedAmount: 0n,
          refundReason: undefined
        })
        expect(postedBodies(fetchMock, '/v0/auth/refresh')).toEqual([{ refreshToken: DUMMY_REFRESH_TOKEN }])
        expect(otherSignMock).not.toHaveBeenCalled()
        expect(ownerSignMock).not.toHaveBeenCalled()
      })

      test('should throw a ConfidentialStatusUnavailableError with reauth when the owner session cannot be renewed for a status read', async () => {
        await signedIn()
        routeFetch(fetchMock, {
          status: () => jsonResponse({ message: 'dummy-unauthorized' }, 401),
          refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401)
        })
        const protocol = createProtocol(otherAccount(), CONFIG)

        const promise = protocol.getSwidgeStatus(DEPOSIT_ADDRESS, { confidential: true })

        await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
        await expect(promise).rejects.toMatchObject({
          message: `1Click no longer accepts the NEAR Confidential Balance session of the owner of this private balance, EVM account 0 on 'ethereum' (${OWNER_ID}), and it could not be renewed without a signature: call ensureConfidentialSession() on the protocol of that account (one wallet signature, at a moment the app chooses) and ask for the status of '${DEPOSIT_ADDRESS}' again, or confirm it with waitForConfidentialSettlement(), which reads the balance.`,
          sessionSent: true,
          status: 401,
          reauth: OWNER_REAUTH
        })
        expect(oneClickCalls()).toEqual([`GET ${STATUS_URL}`, `POST ${REFRESH_URL}`])
        expect(fetchMock).toHaveBeenNthCalledWith(1, STATUS_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
        expect(fetchMock).toHaveBeenNthCalledWith(2, REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
        expect(otherSignMock).not.toHaveBeenCalled()
        expect(ownerSignMock).not.toHaveBeenCalled()
      })
    })
  })
})
