import { describe, expect, test } from '@jest/globals'

import { ValueError } from '@tetherto/wdk-wallet/protocols'

import {
  KEYLESS_ONE_CLICK_FEE_BPS,
  MAX_AUTHENTICATED_APP_FEE_BPS,
  MAX_KEYLESS_APP_FEE_BPS,
  MAX_TOTAL_FEE_BPS,
  REFERRAL_PATTERN,
  buildReferral,
  normalizeAppName,
  validateAppFees
} from '../src/referral.js'

describe('buildReferral (D4)', () => {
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
    expect(referral).toMatch(REFERRAL_PATTERN)
  })

  test('caps the app name at 46 characters so the referral fits in 57', () => {
    const referral = buildReferral('x'.repeat(100))
    expect(referral).toBe('x'.repeat(46) + '-tether-wdk')
    expect(referral.length).toBe(57)
  })

  test('drops a separator left at the cut', () => {
    const name = normalizeAppName('a'.repeat(45) + '-b')
    expect(name).toBe('a'.repeat(45))
  })

  test.each(['', '   ', '!!!', '---', '...'])('throws ValueError when nothing valid is left (%p)', (appName) => {
    expect(() => buildReferral(appName)).toThrow(ValueError)
  })

  test('throws ValueError for a non-string app name', () => {
    expect(() => buildReferral(42)).toThrow(ValueError)
  })
})

describe('validateAppFees (K6)', () => {
  test('accepts valid fees and returns a normalised copy', () => {
    const input = [{ recipient: ' fees.near ', fee: 100 }, { recipient: 'b.near', fee: 400 }]
    expect(validateAppFees(input, { authenticated: true })).toEqual([{ recipient: 'fees.near', fee: 100 }, { recipient: 'b.near', fee: 400 }])
  })

  test('returns undefined when unset or empty', () => {
    expect(validateAppFees(undefined)).toBeUndefined()
    expect(validateAppFees(null)).toBeUndefined()
    expect(validateAppFees([])).toBeUndefined()
  })

  test.each([
    ['a non-array', { recipient: 'a.near', fee: 1 }],
    ['an empty recipient', [{ recipient: ' ', fee: 1 }]],
    ['a missing recipient', [{ fee: 1 }]],
    ['a fractional fee', [{ recipient: 'a.near', fee: 1.5 }]],
    ['a negative fee', [{ recipient: 'a.near', fee: -1 }]],
    ['a string fee', [{ recipient: 'a.near', fee: '10' }]],
    ['a total above 500 bps', [{ recipient: 'a.near', fee: 300 }, { recipient: 'b.near', fee: 201 }]]
  ])('throws ValueError for %s', (_, appFees) => {
    expect(() => validateAppFees(appFees)).toThrow(ValueError)
    expect(() => validateAppFees(appFees, { authenticated: true })).toThrow(ValueError)
  })

  describe('total cap (docs: 500 bps including 1Click\'s share)', () => {
    test('the constants follow the docs: 500 total, 25 keyless, 475 keyless app fees, 500 authenticated', () => {
      expect(MAX_TOTAL_FEE_BPS).toBe(500)
      expect(KEYLESS_ONE_CLICK_FEE_BPS).toBe(25)
      expect(MAX_KEYLESS_APP_FEE_BPS).toBe(475)
      expect(MAX_AUTHENTICATED_APP_FEE_BPS).toBe(500)
    })

    test.each([
      [474, true],
      [475, true],
      [476, false]
    ])('keyless: a total of %i bps is accepted: %s', (total, ok) => {
      const appFees = [{ recipient: 'a.near', fee: total - 100 }, { recipient: 'b.near', fee: 100 }]
      const run = () => validateAppFees(appFees)
      if (ok) expect(run()).toEqual(appFees)
      else expect(run).toThrow(/at most 475 bps/)
    })

    test('keyless is the default when the mode is not given', () => {
      expect(() => validateAppFees([{ recipient: 'a.near', fee: 476 }], {})).toThrow(ValueError)
    })

    test.each([
      [475, true],
      [500, true],
      [501, false]
    ])('authenticated: a total of %i bps is accepted: %s', (total, ok) => {
      const appFees = [{ recipient: 'a.near', fee: total - 100 }, { recipient: 'b.near', fee: 100 }]
      const run = () => validateAppFees(appFees, { authenticated: true })
      if (ok) expect(run()).toEqual(appFees)
      else expect(run).toThrow(/at most 500 bps/)
    })
  })
})
