import { describe, expect, test } from '@jest/globals'

import { ValueError } from '@tetherto/wdk-wallet/protocols'

import { REFERRAL_PATTERN, buildReferral, normalizeAppName, validateAppFees } from '../src/referral.js'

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
    expect(validateAppFees(input)).toEqual([{ recipient: 'fees.near', fee: 100 }, { recipient: 'b.near', fee: 400 }])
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
  })
})
