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

import {
  DEFAULT_BASE_URL,
  DUMMY_EVM_OWNER_ADDRESS,
  EVM_ADDRESS,
  NEAR_RPC_FALLBACK_URL,
  NEAR_RPC_URL,
  NOW,
  OTHER_PROXY_URL,
  REFRESHED_ACCESS_TOKEN,
  REFRESHED_EXPIRES_IN,
  contractRefresh,
  fetchInit,
  jsonResponse,
  loadFixture,
  postedBodies,
  routeFetch,
  signAsEvmWallet,
  statusResponse,
  useFixedClock
} from './support.js'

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

const AUTH_RESPONSE = loadFixture('confidential/auth-response.json')
const DUMMY_ACCESS_TOKEN = AUTH_RESPONSE.accessToken
const DUMMY_REFRESH_TOKEN = AUTH_RESPONSE.refreshToken

const OWNER_ID = DUMMY_EVM_OWNER_ADDRESS.toLowerCase()

/** The configured owner of the wallet: EVM account 0. */
const OWNER_REF = { accountId: OWNER_ID, family: 'evm', index: 0, blockchain: 'ethereum' }

/** The access token of the fixture lives 3600 s: NOW + 3600 s, in unix seconds. */
const EXPIRES_AT = Math.floor(NOW / 1000) + 3600

/** Just under 5 minutes before the access token expires: it is renewed. */
const RENEW_AT = NOW + 3_300_001

/** The refresh token of the fixture lives 2592000 s (30 days). */
const REFRESH_EXPIRES_AT = NOW + 2_592_000_000

const BALANCES_URL = `${DEFAULT_BASE_URL}/v0/account/balances`
const REFRESH_URL = `${DEFAULT_BASE_URL}/v0/auth/refresh`
const AUTH_URL = `${DEFAULT_BASE_URL}/v0/auth/authenticate`

const ENSURE_HINT = ' Call ensureConfidentialSession() on the protocol of this account (one wallet signature, at a moment the app chooses) and try again.'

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

/** Signs the owner in, then forgets the requests and the signature. */
async function signedIn (config = {}) {
  const account = ownerAccount()
  await createProtocol(account, config).authenticateConfidentialBalance()
  fetchMock.mockClear()
  ownerSignMock.mockClear()
  return account
}

beforeEach(() => {
  fetchMock.mockReset()
  testFetch = (url, init) => fetchMock(url, init)
  ownerSignMock.mockReset()
  ownerSignMock.mockImplementation(async (text) => signAsEvmWallet(text))
  otherSignMock.mockReset()
  routeFetch(fetchMock)
  useFixedClock()
})

afterEach(() => {
  for (const account of ownerAccounts.splice(0)) createProtocol(account).clearConfidentialSession()
  jest.useRealTimers()
})

describe('the sign-in response', () => {
  test.each([
    ['no refresh token', { ...AUTH_RESPONSE, refreshToken: undefined }],
    ['an empty refresh token', { ...AUTH_RESPONSE, refreshToken: '' }],
    ['no refresh lifetime', { ...AUTH_RESPONSE, refreshExpiresIn: undefined }],
    ['a refresh lifetime under 1 minute', { ...AUTH_RESPONSE, refreshExpiresIn: 59 }],
    ['a refresh lifetime as a string', { ...AUTH_RESPONSE, refreshExpiresIn: '2592000' }],
    ['an infinite refresh lifetime (1e400)', `{"accessToken":"${DUMMY_ACCESS_TOKEN}","expiresIn":3600,"refreshToken":"${DUMMY_REFRESH_TOKEN}","refreshExpiresIn":1e400}`]
  ])('should fail closed with %s (OneClickApiError INVALID_RESPONSE, no session, no token in the error)', async (_, body) => {
    routeFetch(fetchMock, { auth: () => typeof body === 'string' ? new Response(body, { status: 200 }) : body })
    const protocol = createProtocol(ownerAccount())

    const error = await protocol.authenticateConfidentialBalance().catch(caught => caught)

    expect(error).toBeInstanceOf(OneClickApiError)
    expect(error).toMatchObject({
      reason: 'INVALID_RESPONSE',
      message: '1Click API POST /v0/auth/authenticate returned a malformed response: expected a refresh token and a finite refreshExpiresIn of at least 60 seconds.',
      body: undefined
    })
    expect(JSON.stringify(error)).not.toContain(DUMMY_ACCESS_TOKEN)
    await expect(protocol.getConfidentialBalances()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
  })

  test.each([
    ['HTTP 200', 200],
    ['HTTP 201 (as 1Click answers on mainnet)', 201]
  ])('should keep the session of a sign-in answered with %s', async (_, status) => {
    routeFetch(fetchMock, { auth: () => jsonResponse(AUTH_RESPONSE, status) })
    const protocol = createProtocol(ownerAccount())

    const session = await protocol.authenticateConfidentialBalance()

    expect(session).toEqual({ accountId: OWNER_ID, standard: 'erc191', expiresAt: EXPIRES_AT })
    fetchMock.mockClear()
    await protocol.getConfidentialBalances()
    expect(fetchMock).toHaveBeenCalledWith(BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
  })

  test('should keep the refresh token for at most 30 days, whatever lifetime 1Click gives it', async () => {
    routeFetch(fetchMock, { auth: () => ({ ...AUTH_RESPONSE, refreshExpiresIn: 10 * 2_592_000 }) })
    const protocol = createProtocol(ownerAccount())
    await protocol.authenticateConfidentialBalance()
    fetchMock.mockClear()
    jest.setSystemTime(REFRESH_EXPIRES_AT - 30_000)

    await expect(protocol.getConfidentialBalances()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_EXPIRED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('silent renewal', () => {
  test('should renew the access token 5 minutes before it expires, without a signature, and use the new one', async () => {
    const account = await signedIn()
    const protocol = createProtocol(account)
    jest.setSystemTime(RENEW_AT)

    await protocol.getConfidentialBalances()
    await protocol.getConfidentialBalances()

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
    routeFetch(fetchMock, { refresh: () => jsonResponse({ accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 900 }, status) })
    jest.setSystemTime(RENEW_AT)

    const session = await createProtocol(account).ensureConfidentialSession()

    expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(RENEW_AT / 1000) + 900, obtained: 'refreshed' })
    expect(fetchMock).toHaveBeenCalledWith(REFRESH_URL, fetchInit('POST', { body: { refreshToken: DUMMY_REFRESH_TOKEN } }))
    expect(ownerSignMock).not.toHaveBeenCalled()
  })

  test('should share one renewal among concurrent callers (one refresh in flight per session)', async () => {
    const account = await signedIn()
    let release
    const gate = new Promise(resolve => { release = resolve })
    routeFetch(fetchMock, { refresh: async (body) => { await gate; return contractRefresh(body) } })
    jest.setSystemTime(RENEW_AT)

    const reads = [createProtocol(account), createProtocol(account), createProtocol(account)].map(protocol => protocol.getConfidentialBalances())
    const ensured = createProtocol(account).ensureConfidentialSession()
    await new Promise(resolve => setTimeout(resolve, 5))
    release()

    await Promise.all(reads)
    await expect(ensured).resolves.toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(RENEW_AT / 1000) + REFRESHED_EXPIRES_IN, obtained: 'refreshed' })
    expect(postedBodies(fetchMock, '/v0/auth/refresh')).toEqual([{ refreshToken: DUMMY_REFRESH_TOKEN }])
    expect(ownerSignMock).not.toHaveBeenCalled()
  })

  test('should retry a renewal once on a 5xx, never more, and use the token it gets', async () => {
    const account = await signedIn()
    let refreshes = 0
    routeFetch(fetchMock, { refresh: () => ++refreshes === 1 ? jsonResponse({ message: 'dummy-unavailable' }, 503) : { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 } })
    jest.setSystemTime(RENEW_AT)

    await createProtocol(account).getConfidentialBalances()

    expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
    expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
  })

  test('should retry a renewal once on a network error', async () => {
    const account = await signedIn()
    let refreshes = 0
    routeFetch(fetchMock, { refresh: () => { if (++refreshes === 1) throw new TypeError('fetch failed'); return { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 } } })
    jest.setSystemTime(RENEW_AT)

    await createProtocol(account).getConfidentialBalances()

    expect(refreshes).toBe(2)
  })

  test('should keep using a token still valid for more than 30 seconds when its renewal keeps failing (5xx), and keep the session', async () => {
    const account = await signedIn()
    routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
    jest.setSystemTime(RENEW_AT)

    await createProtocol(account).getConfidentialBalances()

    expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
    expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: DUMMY_ACCESS_TOKEN }))
  })

  test('should throw the 1Click error, and keep the session, when the renewal fails transiently and the token expires within 30 seconds', async () => {
    const account = await signedIn()
    routeFetch(fetchMock, { refresh: () => jsonResponse({ message: `dummy-unavailable ${DUMMY_REFRESH_TOKEN}` }, 503) })
    jest.setSystemTime(NOW + 3_575_000)
    const protocol = createProtocol(account)

    const error = await protocol.getConfidentialBalances().catch(caught => caught)

    expect(error).toBeInstanceOf(OneClickApiError)
    expect(error).toMatchObject({ reason: 'INTERNAL_SERVER_ERROR', status: 503, body: '{"message":"dummy-unavailable [redacted]"}' })
    routeFetch(fetchMock)
    await expect(protocol.getConfidentialBalances()).resolves.toBeDefined()
    expect(ownerSignMock).not.toHaveBeenCalled()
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
    await expect(protocol.getConfidentialBalances()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
    expect(ownerSignMock).not.toHaveBeenCalled()
  })

  test('should end the session when 1Click refuses the refresh token (HTTP 401), with reauth, and never put a token in the error', async () => {
    const account = await signedIn()
    routeFetch(fetchMock, { refresh: () => jsonResponse({ message: `Invalid or expired refresh token ${DUMMY_REFRESH_TOKEN}` }, 401) })
    jest.setSystemTime(RENEW_AT)
    const protocol = createProtocol(account)

    const error = await protocol.getConfidentialBalances().catch(caught => caught)

    expect(error).toMatchObject({ reason: 'CONFIDENTIAL_SESSION_EXPIRED', reauth: { ownerId: OWNER_ID, family: 'evm' }, status: 401 })
    const serialised = JSON.stringify({ ...error, message: error.message, cause: { ...error.cause, message: error.cause.message } })
    for (const token of [DUMMY_ACCESS_TOKEN, DUMMY_REFRESH_TOKEN]) expect(serialised).not.toContain(token)
    await expect(protocol.getConfidentialBalances()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
  })

  test.each([
    ['no access token', { expiresIn: 3600 }],
    ['no lifetime', { accessToken: REFRESHED_ACCESS_TOKEN }],
    ['a lifetime over 24 hours', { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 86_401 }]
  ])('should fail closed on a renewal answer with %s: the new token is not used', async (_, body) => {
    const account = await signedIn()
    routeFetch(fetchMock, { refresh: () => body })
    jest.setSystemTime(NOW + 3_575_000)

    const promise = createProtocol(account).getConfidentialBalances()

    await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
    await expect(promise).rejects.toMatchObject({
      reason: 'INVALID_RESPONSE',
      message: '1Click API POST /v0/auth/refresh returned a malformed response: expected an access token and an expiresIn from 60 to 86400 seconds.',
      body: undefined
    })
    expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
  })

  test('should throw the 1Click error of a renewal that fails transiently after a status 401, and keep the session', async () => {
    const account = await signedIn()
    routeFetch(fetchMock, {
      status: () => jsonResponse({ message: 'dummy-unauthorized' }, 401),
      refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503)
    })
    const protocol = createProtocol(account)

    const promise = protocol.getSwidgeStatus('dummy-deposit-address-0000000000000000000000000000', { confidential: true })

    await expect(promise).rejects.toBeInstanceOf(OneClickApiError)
    await expect(promise).rejects.toMatchObject({ reason: 'INTERNAL_SERVER_ERROR', path: '/v0/auth/refresh' })
    routeFetch(fetchMock)
    await expect(protocol.ensureConfidentialSession()).resolves.toMatchObject({ obtained: 'cached' })
  })

  test('should throw the 1Click error of a renewal that fails transiently before a status read whose token expires within 30 seconds', async () => {
    const account = await signedIn()
    routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
    jest.setSystemTime(NOW + 3_575_000)

    const promise = createProtocol(account).getSwidgeStatus('dummy-deposit-address-0000000000000000000000000000', { confidential: true })

    await expect(promise).rejects.toMatchObject({ name: 'OneClickApiError', reason: 'INTERNAL_SERVER_ERROR', path: '/v0/auth/refresh' })
    // Retried once, and no status request.
    expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`])
  })

  test('should not renew a session dropped while the renewal was in flight', async () => {
    const account = await signedIn()
    const protocol = createProtocol(account)
    routeFetch(fetchMock, { refresh: () => { protocol.clearConfidentialSession(); return { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 } } })
    jest.setSystemTime(RENEW_AT)

    const promise = protocol.getConfidentialBalances()

    await expect(promise).rejects.toMatchObject({
      reason: 'CONFIDENTIAL_SESSION_REQUIRED',
      message: `The NEAR Confidential Balance session was dropped while it was renewed.${ENSURE_HINT} Nothing was sent.`
    })
    await expect(protocol.getConfidentialBalances()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
  })

  test('should keep a session a new sign-in stored while the renewal was in flight', async () => {
    const account = await signedIn()
    const protocol = createProtocol(account)
    routeFetch(fetchMock, {
      refresh: async () => {
        routeFetch(fetchMock, { auth: () => ({ ...AUTH_RESPONSE, accessToken: 'dummy-new-sign-in-token' }) })
        await protocol.authenticateConfidentialBalance()
        return { accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 3600 }
      }
    })
    jest.setSystemTime(RENEW_AT)

    await protocol.getConfidentialBalances()

    expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: 'dummy-new-sign-in-token' }))
  })

  test('should not renew after clearConfidentialSession: the refresh token is gone with the session', async () => {
    const account = await signedIn()
    const protocol = createProtocol(account)
    protocol.clearConfidentialSession()
    jest.setSystemTime(RENEW_AT)

    await expect(protocol.getConfidentialBalances()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_SESSION_REQUIRED' })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  test("should keep no refresh token with 'cacheSession' false: every read signs its own session and nothing is ever renewed", async () => {
    const protocol = createProtocol(ownerAccount(), { confidentialBalance: { cacheSession: false } })

    await protocol.getConfidentialBalances()
    jest.setSystemTime(RENEW_AT)
    await protocol.getConfidentialBalances()

    expect(postedBodies(fetchMock, '/v0/auth/refresh')).toEqual([])
    expect(postedBodies(fetchMock, '/v0/auth/authenticate')).toHaveLength(2)
  })

  test('should keep the access and refresh tokens out of the protocol, results and errors', async () => {
    const account = await signedIn()
    const protocol = createProtocol(account)
    jest.setSystemTime(RENEW_AT)

    const ensured = await protocol.ensureConfidentialSession()
    const balances = await protocol.getConfidentialBalances()
    routeFetch(fetchMock, { balances: () => jsonResponse({ message: 'dummy-unauthorized' }, 401), refresh: () => jsonResponse({ message: 'dummy-refused' }, 401) })
    const error = await protocol.getConfidentialBalances().catch(caught => caught)

    const serialised = JSON.stringify({ ensured, balances: balances.map(entry => ({ ...entry, amount: String(entry.amount) })), protocol, error, message: error.message })
    for (const token of [DUMMY_ACCESS_TOKEN, REFRESHED_ACCESS_TOKEN, DUMMY_REFRESH_TOKEN]) expect(serialised).not.toContain(token)
    expect(Object.keys(ensured)).toEqual(['accountId', 'expiresAt', 'obtained'])
  })
})

describe('ensureConfidentialSession', () => {
  test('should return the session as stored, with no request, while it stays valid for minValidityMs', async () => {
    const protocol = createProtocol(await signedIn())

    const session = await protocol.ensureConfidentialSession()

    expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'cached' })
    expect(fetchMock).not.toHaveBeenCalled()
    expect(ownerSignMock).not.toHaveBeenCalled()
  })

  test('should renew the session, without a signature, when it does not stay valid for minValidityMs', async () => {
    const protocol = createProtocol(await signedIn())
    jest.setSystemTime(NOW + 3_000_001)

    const session = await protocol.ensureConfidentialSession({ minValidityMs: 600_000 })

    expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor((NOW + 3_000_001) / 1000) + REFRESHED_EXPIRES_IN, obtained: 'refreshed' })
    expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
    expect(ownerSignMock).not.toHaveBeenCalled()
  })

  test('should use a renewed token shorter than minValidityMs as it is, report its real expiry, and never sign', async () => {
    const protocol = createProtocol(await signedIn())
    routeFetch(fetchMock, { refresh: () => jsonResponse({ accessToken: REFRESHED_ACCESS_TOKEN, expiresIn: 300 }, 201) })
    jest.setSystemTime(NOW + 3_000_001)

    const first = await protocol.ensureConfidentialSession({ minValidityMs: 600_000 })
    const second = await protocol.ensureConfidentialSession({ minValidityMs: 600_000 })

    const expiresAt = Math.floor((NOW + 3_000_001) / 1000) + 300
    expect(first).toEqual({ accountId: OWNER_ID, expiresAt, obtained: 'refreshed' })
    expect(second).toEqual({ accountId: OWNER_ID, expiresAt, obtained: 'refreshed' })
    expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${REFRESH_URL}`])
    expect(ownerSignMock).not.toHaveBeenCalled()
  })

  describe('with the token lifetimes measured on mainnet (2026-12-18: access 900 s, refresh 604800 s)', () => {
    const DUMMY_LIVE_AUTH = { ...AUTH_RESPONSE, expiresIn: 900, refreshExpiresIn: 604_800 }

    /** Signs the owner in with the live lifetimes (HTTP 201), then forgets the requests and the signature. */
    async function liveSignedIn () {
      routeFetch(fetchMock, { auth: () => jsonResponse(DUMMY_LIVE_AUTH, 201) })
      const protocol = createProtocol(await signedIn())
      routeFetch(fetchMock)
      return protocol
    }

    test('should keep a fresh 15-minute token for the largest minValidityMs (10 minutes), with no request', async () => {
      const protocol = await liveSignedIn()

      const session = await protocol.ensureConfidentialSession({ minValidityMs: 600_000 })

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(NOW / 1000) + 900, obtained: 'cached' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test('should renew a 15-minute token with under 10 minutes left, without a signature', async () => {
      const protocol = await liveSignedIn()
      jest.setSystemTime(NOW + 300_001)

      const session = await protocol.ensureConfidentialSession({ minValidityMs: 600_000 })

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor((NOW + 300_001) / 1000) + REFRESHED_EXPIRES_IN, obtained: 'refreshed' })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should still renew without a signature just before the 7-day refresh token expires', async () => {
      const protocol = await liveSignedIn()
      const at = NOW + 604_800_000 - 30_001
      jest.setSystemTime(at)

      const session = await protocol.ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(at / 1000) + REFRESHED_EXPIRES_IN, obtained: 'refreshed' })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should sign in once, with no refresh request, when the 7-day refresh token expires', async () => {
      const protocol = await liveSignedIn()
      const at = NOW + 604_800_000 - 30_000
      jest.setSystemTime(at)

      const session = await protocol.ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: Math.floor(at / 1000) + 3600, obtained: 'signed' })
      expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
      expect(ownerSignMock).toHaveBeenCalledTimes(1)
    })
  })

  test('should sign in once (one wallet signature) when there is no session', async () => {
    const protocol = createProtocol(ownerAccount())

    const session = await protocol.ensureConfidentialSession()

    expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'signed' })
    expect(ownerSignMock).toHaveBeenCalledTimes(1)
    expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
    await expect(protocol.ensureConfidentialSession()).resolves.toMatchObject({ obtained: 'cached' })
  })

  test('should sign in once when 1Click refuses to renew the session', async () => {
    const protocol = createProtocol(await signedIn())
    routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401) })
    jest.setSystemTime(RENEW_AT)

    const session = await protocol.ensureConfidentialSession()

    expect(session.obtained).toBe('signed')
    expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `POST ${AUTH_URL}`])
    expect(ownerSignMock).toHaveBeenCalledTimes(1)
  })

  test('should sign in once when the refresh token has expired, without a refresh request', async () => {
    const protocol = createProtocol(await signedIn())
    jest.setSystemTime(REFRESH_EXPIRES_AT)

    const session = await protocol.ensureConfidentialSession()

    expect(session.obtained).toBe('signed')
    expect(oneClickCalls()).toEqual([`POST ${AUTH_URL}`])
    expect(ownerSignMock).toHaveBeenCalledTimes(1)
  })

  test('should ask the wallet for one signature for concurrent callers', async () => {
    const account = ownerAccount()

    const sessions = await Promise.all([createProtocol(account), createProtocol(account), createProtocol(account)].map(protocol => protocol.ensureConfidentialSession()))

    expect(sessions.map(session => session.obtained)).toEqual(['signed', 'signed', 'signed'])
    expect(ownerSignMock).toHaveBeenCalledTimes(1)
    expect(postedBodies(fetchMock, '/v0/auth/authenticate')).toHaveLength(1)
  })

  test('should not sign when a renewal fails transiently: throw the 1Click error and keep the session', async () => {
    const protocol = createProtocol(await signedIn())
    routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'dummy-unavailable' }, 503) })
    jest.setSystemTime(RENEW_AT)

    await expect(protocol.ensureConfidentialSession()).rejects.toMatchObject({ name: 'OneClickApiError', reason: 'INTERNAL_SERVER_ERROR' })
    expect(ownerSignMock).not.toHaveBeenCalled()
    routeFetch(fetchMock)
    await expect(protocol.ensureConfidentialSession()).resolves.toMatchObject({ obtained: 'refreshed' })
  })

  test.each([
    ['a negative minValidityMs', -1],
    ['a minValidityMs over 10 minutes (the spend window)', 600_001],
    ['the former largest minValidityMs, 30 minutes, longer than a 15-minute token', 1_800_000],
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

    await expect(createProtocol(account).ensureConfidentialSession()).rejects.toBeInstanceOf(DisposalError)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(ownerSignMock).not.toHaveBeenCalled()
  })

  describe('on an instance bound to another account than the owner', () => {
    const config = { confidentialBalance: { owner: OWNER_REF } }

    test("should use the owner's session, with no request, and never sign", async () => {
      await signedIn()

      const session = await createProtocol(otherAccount(), config).ensureConfidentialSession()

      expect(session).toEqual({ accountId: OWNER_ID, expiresAt: EXPIRES_AT, obtained: 'cached' })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(otherSignMock).not.toHaveBeenCalled()
    })

    test("should renew the owner's session, without a signature, and the owner's instances use it", async () => {
      const owner = await signedIn()
      jest.setSystemTime(RENEW_AT)

      const session = await createProtocol(otherAccount(), config).ensureConfidentialSession()
      await createProtocol(owner).getConfidentialBalances()

      expect(session.obtained).toBe('refreshed')
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`, `GET ${BALANCES_URL}`])
      expect(fetchMock).toHaveBeenLastCalledWith(BALANCES_URL, fetchInit('GET', { bearer: REFRESHED_ACCESS_TOKEN }))
      expect(otherSignMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test('should throw CONFIDENTIAL_NOT_OWNER naming the owner account, with reauth, when the owner has no session, and never sign', async () => {
      const promise = createProtocol(otherAccount(), config).ensureConfidentialSession()

      await expect(promise).rejects.toBeInstanceOf(ConfidentialSwapError)
      await expect(promise).rejects.toMatchObject({
        reason: 'CONFIDENTIAL_NOT_OWNER',
        message: `This private balance is owned by EVM account 0 on 'ethereum' (${OWNER_ID}): use the protocol of that account to sign in, spend, swap, withdraw or send privately. Nothing was sent.`,
        reauth: { ownerId: OWNER_ID, family: 'evm', accountIndex: 0 }
      })
      expect(fetchMock).not.toHaveBeenCalled()
      expect(otherSignMock).not.toHaveBeenCalled()
    })

    test("should throw CONFIDENTIAL_NOT_OWNER when 1Click refuses to renew the owner's session, and never sign", async () => {
      await signedIn()
      routeFetch(fetchMock, { refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401) })
      jest.setSystemTime(RENEW_AT)

      await expect(createProtocol(otherAccount(), config).ensureConfidentialSession()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_NOT_OWNER' })
      expect(oneClickCalls()).toEqual([`POST ${REFRESH_URL}`])
      expect(otherSignMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })

    test("should never use the owner's session of another base url", async () => {
      await signedIn({ baseUrl: OTHER_PROXY_URL })

      await expect(createProtocol(otherAccount(), config).ensureConfidentialSession()).rejects.toMatchObject({ reason: 'CONFIDENTIAL_NOT_OWNER' })
      expect(fetchMock).not.toHaveBeenCalled()
    })

    test("should renew the owner's session for a status read after a 401, and never sign", async () => {
      await signedIn()
      let calls = 0
      routeFetch(fetchMock, { status: () => ++calls === 1 ? jsonResponse({ message: 'dummy-unauthorized' }, 401) : statusResponse('SUCCESS') })
      const protocol = createProtocol(otherAccount(), config)

      await expect(protocol.getSwidgeStatus('dummy-deposit-address-0000000000000000000000000000', { confidential: true })).resolves.toMatchObject({ status: 'completed' })
      expect(postedBodies(fetchMock, '/v0/auth/refresh')).toHaveLength(1)
      expect(otherSignMock).not.toHaveBeenCalled()
    })

    test('should throw a ConfidentialStatusUnavailableError with reauth when the owner session cannot be renewed for a status read', async () => {
      await signedIn()
      routeFetch(fetchMock, {
        status: () => jsonResponse({ message: 'dummy-unauthorized' }, 401),
        refresh: () => jsonResponse({ message: 'Invalid or expired refresh token' }, 401)
      })
      const protocol = createProtocol(otherAccount(), config)

      const promise = protocol.getSwidgeStatus('dummy-deposit-address-0000000000000000000000000000', { confidential: true })

      await expect(promise).rejects.toBeInstanceOf(ConfidentialStatusUnavailableError)
      await expect(promise).rejects.toMatchObject({ sessionSent: true, status: 401, reauth: { ownerId: OWNER_ID, family: 'evm', accountIndex: 0 } })
      expect(otherSignMock).not.toHaveBeenCalled()
      expect(ownerSignMock).not.toHaveBeenCalled()
    })
  })
})
