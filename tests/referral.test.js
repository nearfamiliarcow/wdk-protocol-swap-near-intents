import { describe, expect, test } from '@jest/globals'

import { ValueError } from '@tetherto/wdk-wallet/protocols'

import {
  MAX_AUTHENTICATED_APP_FEE_BPS,
  MAX_KEYLESS_APP_FEE_BPS,
  MAX_TOTAL_FEE_BPS,
  buildReferral,
  normalizeAppName,
  validateAppFees
} from '../src/referral.js'

function catchError (fn) {
  try {
    fn()
  } catch (error) {
    return error
  }
}

const keylessTotalMessage = (total) => `The total of 'appFees' is ${total} bps; the module allows at most 475 bps keyless.`

const authenticatedTotalMessage = (total) => `The total of 'appFees' is ${total} bps; the module allows at most 500 bps with a key.`

describe('buildReferral', () => {
  test.each([undefined, null, 'your-app-name'])('is tether-wdk when appName is %p', (appName) => {
    expect(buildReferral(appName)).toBe('tether-wdk')
  })

  test.each([
    ['myapp', 'myapp-tether-wdk'],
    ['My App', 'my-app-tether-wdk'],
    ['  Wallet!!  Pro  ', 'wallet-pro-tether-wdk'],
    ['app.name_v2', 'app.name_v2-tether-wdk'],
    ['a__b..c', 'a_b.c-tether-wdk'],
    ['a-_.b', 'a-b-tether-wdk'],
    ['--App--', 'app-tether-wdk'],
    ['Ünïcode Wället', 'n-code-w-llet-tether-wdk'],
    ['ACME', 'acme-tether-wdk']
  ])('normalises %p to %p', (appName, referral) => {
    expect(buildReferral(appName)).toBe(referral)
  })

  test('caps the app name at 46 characters so the referral fits in 57', () => {
    expect(buildReferral('x'.repeat(100))).toBe('x'.repeat(46) + '-tether-wdk')
  })

  test.each(['', '   ', '!!!', '---', '...'])('throws ValueError when nothing valid is left (%p)', (appName) => {
    const error = catchError(() => buildReferral(appName))

    expect(error).toBeInstanceOf(ValueError)
    expect(error).toMatchObject({ message: `The 'appName' option '${appName}' has no valid characters (use letters and digits).` })
  })
})

describe('normalizeAppName', () => {
  test('drops a separator left at the cut', () => {
    expect(normalizeAppName('a'.repeat(45) + '-b')).toBe('a'.repeat(45))
  })
})

describe('validateAppFees', () => {
  test('accepts valid fees and returns a normalised copy', () => {
    const input = [{ recipient: ' fees.near ', fee: 100 }, { recipient: 'b.near', fee: 400 }]
    expect(validateAppFees(input, { authenticated: true })).toEqual([{ recipient: 'fees.near', fee: 100 }, { recipient: 'b.near', fee: 400 }])
  })

  test('returns undefined when unset or empty', () => {
    expect(validateAppFees(undefined)).toBeUndefined()
    expect(validateAppFees([])).toBeUndefined()
  })

  test.each([
    ['an empty recipient', [{ recipient: ' ', fee: 1 }], 'appFees[0].recipient must be a non-empty string.', 'appFees[0].recipient must be a non-empty string.'],
    ['a fractional fee', [{ recipient: 'a.near', fee: 1.5 }], 'appFees[0].fee must be a non-negative integer (basis points).', 'appFees[0].fee must be a non-negative integer (basis points).'],
    ['a negative fee', [{ recipient: 'a.near', fee: -1 }], 'appFees[0].fee must be a non-negative integer (basis points).', 'appFees[0].fee must be a non-negative integer (basis points).'],
    ['a total above 500 bps', [{ recipient: 'a.near', fee: 300 }, { recipient: 'b.near', fee: 201 }], keylessTotalMessage(501), authenticatedTotalMessage(501)]
  ])('throws ValueError for %s', (_, appFees, keylessMessage, authenticatedMessage) => {
    const keylessError = catchError(() => validateAppFees(appFees))
    expect(keylessError).toBeInstanceOf(ValueError)
    expect(keylessError).toMatchObject({ message: keylessMessage })

    const authenticatedError = catchError(() => validateAppFees(appFees, { authenticated: true }))
    expect(authenticatedError).toBeInstanceOf(ValueError)
    expect(authenticatedError).toMatchObject({ message: authenticatedMessage })
  })

  describe('total cap', () => {
    const feesTotalling = (total) => [{ recipient: 'a.near', fee: total - 100 }, { recipient: 'b.near', fee: 100 }]

    test('the caps are 475 bps keyless and 500 bps with a key', () => {
      expect(MAX_TOTAL_FEE_BPS).toBe(500)
      expect(MAX_KEYLESS_APP_FEE_BPS).toBe(475)
      expect(MAX_AUTHENTICATED_APP_FEE_BPS).toBe(500)
    })

    test.each([474, 475])('keyless: accepts a total of %i bps', (total) => {
      const appFees = feesTotalling(total)
      expect(validateAppFees(appFees)).toEqual(appFees)
    })

    test('keyless: rejects a total of 476 bps', () => {
      const error = catchError(() => validateAppFees(feesTotalling(476)))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: keylessTotalMessage(476) })
    })

    test('keyless is the default when the mode is not given', () => {
      const error = catchError(() => validateAppFees([{ recipient: 'a.near', fee: 476 }], {}))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: keylessTotalMessage(476) })
    })

    test.each([475, 500])('authenticated: accepts a total of %i bps', (total) => {
      const appFees = feesTotalling(total)
      expect(validateAppFees(appFees, { authenticated: true })).toEqual(appFees)
    })

    test('authenticated: rejects a total of 501 bps', () => {
      const error = catchError(() => validateAppFees(feesTotalling(501), { authenticated: true }))

      expect(error).toBeInstanceOf(ValueError)
      expect(error).toMatchObject({ message: authenticatedTotalMessage(501) })
    })
  })
})
