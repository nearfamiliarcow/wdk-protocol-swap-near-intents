import { describe, expect, test } from '@jest/globals'

import { isValidAddress, isValidAssetId, looksLikeAssetId, sameAddress } from '../src/addresses.js'

describe('isValidAddress (S8)', () => {
  test.each([
    ['base', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['arb', '0x4838b106fce9647bdf1e7877bf73ce8b0bad5f97'],
    ['eth', '0x4838B106FCE9647BDF1E7877BF73CE8B0BAD5F97'],
    ['sol', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV'],
    ['sol', 'So11111111111111111111111111111111111111112'],
    ['btc', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['btc', 'BC1QAR0SRRR7XFKVY5L643LYDNW9RE59GTZZWF5MDQ'],
    ['btc', 'bc1p5d7rjq7g6rdk2yhzks9smlaqtedr4dekq08ge8ztwac72sfr9rusxg3297'],
    ['btc', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa'],
    ['btc', '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy'],
    ['ton', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N'],
    ['ton', 'UQCjsms__4E3wagiq7ET6p99vJ-_IkAtVDhVAAjH-OAKcVnI'],
    ['ton', '0:' + 'ab'.repeat(32)],
    ['ton', '-1:' + 'AB'.repeat(32)],
    ['tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'],
    ['aptos', '0x' + '0a'.repeat(32)],
    ['near', 'alice.near'],
    ['near', 'tether-wdk.app_1.near'],
    ['near', 'ab'.repeat(32)],
    ['near', '0x4838b106fce9647bdf1e7877bf73ce8b0bad5f97'],
    ['xrp', 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh'],
    ['some-new-chain', 'anything-printable']
  ])('accepts %s address %s', (chain, address) => {
    expect(isValidAddress(chain, address)).toBe(true)
  })

  test.each([
    ['base', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f9'],
    ['base', '4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['base', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N'],
    ['base', ' 0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['sol', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['sol', '7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLt0'],
    ['btc', 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdx'],
    ['btc', 'bc1Qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['btc', 'tb1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'],
    ['btc', '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNb'],
    ['ton', 'UQCjsms__4E3wagiq7ET6p99vJ-_IkAtVDhVAAjH-OAKcVnJ'],
    ['ton', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2'],
    ['ton', '0:abc'],
    ['tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6u'],
    ['tron', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['aptos', '0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97'],
    ['near', 'Alice.near'],
    ['near', 'a'],
    ['near', 'alice..near'],
    ['xrp', 'has space'],
    ['xrp', '']
  ])('rejects %s address %s', (chain, address) => {
    expect(isValidAddress(chain, address)).toBe(false)
  })

  test('rejects non-strings', () => {
    expect(isValidAddress('base', undefined)).toBe(false)
    expect(isValidAddress('base', 42)).toBe(false)
  })
})

describe('sameAddress', () => {
  test('0x addresses compare without letter case; other formats exactly', () => {
    expect(sameAddress('0x4838B106FCe9647Bdf1E7877BF73cE8B0BAD5f97', '0x4838b106fce9647bdf1e7877bf73ce8b0bad5f97')).toBe(true)
    expect(sameAddress('7EcDhSYGxXyscszYEp35KHN8vvw3svAuLKTzXwCFLtV', '7ecdhsygxxyscszyep35khn8vvw3svaulktzxwcfltv')).toBe(false)
    expect(sameAddress('EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N', 'EQCD39VS5jcptHL8vMjEXrzGaRcCVYto7HUn4bpAOg8xqB2N')).toBe(true)
    expect(sameAddress(undefined, 'x')).toBe(false)
  })
})

describe('asset ids (S8)', () => {
  test('well-formed asset ids', () => {
    expect(isValidAssetId('nep141:base-0x833589fcd6edb6e08f4c7c32d4f71b54bda02913.omft.near')).toBe(true)
    expect(isValidAssetId('nep245:v2_1.omni.hot.tg:1117_3tsdfyziyc7EJbP2aULWSKU4toBaAcN4FdTgfm5W1mC4ouR')).toBe(true)
    expect(isValidAssetId('nep141:')).toBe(false)
    expect(isValidAssetId('nep141:has space')).toBe(false)
    expect(isValidAssetId('nep999:x')).toBe(false)
    expect(isValidAssetId(1)).toBe(false)
    expect(looksLikeAssetId('NEP141:x')).toBe(true)
    expect(looksLikeAssetId('0xabc')).toBe(false)
  })
})
