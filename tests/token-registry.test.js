import { describe, expect, jest, test } from '@jest/globals'

import { InvalidTokenError, ValueError } from '@tetherto/wdk-wallet/protocols'

import { TokenSnapshot, getTokenSnapshot, normalizeAddress } from '../src/token-registry.js'
import {
  DEFAULT_DEADLINE_MS,
  SLOW_CHAIN_DEADLINE_MS,
  detectAccountFamily,
  getChainInfo,
  getDefaultDeadlineMs,
  isSourceChainFamily,
  toOneClickChainId
} from '../src/chains.js'

import { BASE_USDC, BASE_USDC_ASSET, BTC_ASSET, TOKENS, TON_USDT, TON_USDT_ASSET } from './helpers.js'

function fakeClient (baseUrl = 'https://1click.chaindefuser.com') {
  return { baseUrl, getTokens: jest.fn(async () => TOKENS) }
}

describe('normalizeAddress (S7)', () => {
  test('lowercases 0x addresses only', () => {
    expect(normalizeAddress('0xAbCdEF')).toBe('0xabcdef')
    expect(normalizeAddress('0XAbC')).toBe('0xabc')
    expect(normalizeAddress('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm')).toBe('EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm')
    expect(normalizeAddress(TON_USDT)).toBe(TON_USDT)
  })
})

describe('TokenSnapshot', () => {
  const snapshot = new TokenSnapshot(TOKENS, 0)

  test('lists each chain once', () => {
    expect(snapshot.chains).toHaveLength(new Set(TOKENS.map(t => t.blockchain)).size)
    expect(snapshot.chains).not.toContain('spark')
  })

  test('resolves a 0x contract address case-insensitively', () => {
    expect(snapshot.resolve('base', BASE_USDC.toUpperCase().replace('0X', '0x')).assetId).toBe(BASE_USDC_ASSET)
  })

  test('resolves case-sensitive (TON, base58) addresses exactly', () => {
    expect(snapshot.resolve('ton', TON_USDT).assetId).toBe(TON_USDT_ASSET)
    expect(() => snapshot.resolve('ton', TON_USDT.toLowerCase())).toThrow(InvalidTokenError)
    expect(snapshot.resolve('sol', 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB').symbol).toBe('USDT')
    expect(() => snapshot.resolve('sol', 'es9vmfrzacermjfrf4h2fyd4kcoNkY11McCe8BenwNYB')).toThrow(InvalidTokenError)
  })

  test('resolves a 1Click asset id on its chain only', () => {
    expect(snapshot.resolve('base', BASE_USDC_ASSET).symbol).toBe('USDC')
    expect(() => snapshot.resolve('arb', BASE_USDC_ASSET)).toThrow(/is on chain 'base'/)
  })

  test('prefers the active nep141 native token', () => {
    expect(snapshot.resolve('btc', 'native').assetId).toBe(BTC_ASSET)
    expect(snapshot.resolve('bsc', 'NATIVE').assetId).toBe('nep141:bnb.omdep.near')
    expect(snapshot.resolve('pol', 'native').assetId).toBe('nep141:pol.omdep.near')
    expect(snapshot.resolve('ton', 'native').assetId).toBe('nep245:v2_1.omni.hot.tg:1117_')
  })

  // Phase 9 sweep (2026-12-08): the '(DEPRECATED)' HOT-bridge natives fail 1Click's quote
  // signature; their current nep141 replacements verify.
  test.each([
    ['bsc', 'nep141:bnb.omdep.near', 'nep245:v2_1.omni.hot.tg:56_11111111111111111111'],
    ['pol', 'nep141:pol.omdep.near', 'nep245:v2_1.omni.hot.tg:137_11111111111111111111'],
    ['avax', 'nep141:avax.omdep.near', 'nep245:v2_1.omni.hot.tg:43114_11111111111111111111'],
    ['plasma', 'nep141:plasma.omft.near', 'nep245:v2_1.omni.hot.tg:9745_11111111111111111111']
  ])("'native' on %s resolves to the current %s, never the deprecated %s", (chain, current, deprecated) => {
    expect(snapshot.byAssetId.get(deprecated).symbol).toMatch(/DEPRECATED/)
    expect(snapshot.resolve(chain, 'native').assetId).toBe(current)
  })

  test("a '(' in the symbol outranks the nep141 preference (deprecated nep141 vs current nep245)", () => {
    const tokens = [
      { assetId: 'nep141:old.native.near', blockchain: 'zz', symbol: 'ZZ_(DEPRECATED)', decimals: 18 },
      { assetId: 'nep245:v2_1.omni.hot.tg:999_11111111111111111111', blockchain: 'zz', symbol: 'ZZ', decimals: 18 },
      { assetId: 'nep141:old.usd.near', blockchain: 'zz', symbol: 'USD(DEPRECATED)', decimals: 6, contractAddress: '0xabc' },
      { assetId: 'nep245:v2_1.omni.hot.tg:999_usd', blockchain: 'zz', symbol: 'USD', decimals: 6, contractAddress: '0xabc' }
    ]
    for (const list of [tokens, [...tokens].reverse()]) {
      const synthetic = new TokenSnapshot(list, 0)
      expect(synthetic.resolve('zz', 'native').assetId).toBe('nep245:v2_1.omni.hot.tg:999_11111111111111111111')
      expect(synthetic.resolve('zz', '0xabc').assetId).toBe('nep245:v2_1.omni.hot.tg:999_usd')
    }
  })

  test('never selects a (DEPRECATED) asset when a current one exists (whole live token list)', () => {
    for (const chain of snapshot.chains) {
      const natives = snapshot.tokens.filter(t => t.blockchain === chain && !t.contractAddress)
      if (natives.some(t => !t.symbol.includes('DEPRECATED'))) {
        expect(snapshot.resolve(chain, 'native').symbol).not.toMatch(/DEPRECATED/)
      }
    }
    for (const token of snapshot.tokens.filter(t => t.contractAddress)) {
      const sameContract = snapshot.tokens.filter(t => t.blockchain === token.blockchain && t.contractAddress &&
        normalizeAddress(t.contractAddress) === normalizeAddress(token.contractAddress))
      if (sameContract.some(t => !t.symbol.includes('DEPRECATED'))) {
        expect(snapshot.resolve(token.blockchain, token.contractAddress).symbol).not.toMatch(/DEPRECATED/)
      }
    }
  })

  test('throws InvalidTokenError for unknown tokens and chains without a native token', () => {
    expect(() => snapshot.resolve('base', '0x0000000000000000000000000000000000000001')).toThrow(InvalidTokenError)
    expect(() => snapshot.resolve('hypercore', 'native')).toThrow(InvalidTokenError)
  })

  test('throws ValueError for an empty token', () => {
    expect(() => snapshot.resolve('base', '')).toThrow(ValueError)
    expect(() => snapshot.resolve('base', undefined)).toThrow(ValueError)
  })

  test('skips malformed entries', () => {
    const s = new TokenSnapshot([{ assetId: 'x' }, null, { ...TOKENS[0], decimals: 1.5 }, TOKENS[1]], 0)
    expect(s.tokens).toEqual([TOKENS[1]])
  })
})

describe('getTokenSnapshot', () => {
  test('caches per scope and base url until the ttl expires (S7)', async () => {
    const client = fakeClient()
    const scope = {}
    let now = 1_000

    const first = await getTokenSnapshot({ client, cacheScope: scope, ttlMs: 100, now: () => now })
    now += 99
    const second = await getTokenSnapshot({ client, cacheScope: scope, ttlMs: 100, now: () => now })
    expect(second).toBe(first)
    expect(client.getTokens).toHaveBeenCalledTimes(1)

    now += 1
    const third = await getTokenSnapshot({ client, cacheScope: scope, ttlMs: 100, now: () => now })
    expect(third).not.toBe(first)
    expect(client.getTokens).toHaveBeenCalledTimes(2)
  })

  test('separates base urls and scopes', async () => {
    const scope = {}
    const a = fakeClient('https://a.example')
    const b = fakeClient('https://b.example')

    await getTokenSnapshot({ client: a, cacheScope: scope })
    await getTokenSnapshot({ client: b, cacheScope: scope })
    await getTokenSnapshot({ client: a, cacheScope: {} })

    expect(a.getTokens).toHaveBeenCalledTimes(2)
    expect(b.getTokens).toHaveBeenCalledTimes(1)
  })

  test('shares one request between concurrent callers', async () => {
    const client = fakeClient()
    const scope = {}

    const [x, y] = await Promise.all([
      getTokenSnapshot({ client, cacheScope: scope }),
      getTokenSnapshot({ client, cacheScope: scope })
    ])

    expect(x).toBe(y)
    expect(client.getTokens).toHaveBeenCalledTimes(1)
  })

  test('does not cache a failed fetch', async () => {
    const client = fakeClient()
    client.getTokens.mockRejectedValueOnce(new Error('down'))
    const scope = {}

    await expect(getTokenSnapshot({ client, cacheScope: scope })).rejects.toThrow('down')
    await expect(getTokenSnapshot({ client, cacheScope: scope })).resolves.toBeInstanceOf(TokenSnapshot)
    expect(client.getTokens).toHaveBeenCalledTimes(2)
  })
})

describe('chains', () => {
  test.each([
    ['arb', 'arb'],
    ['arbitrum', 'arb'],
    ['Ethereum', 'eth'],
    [42161, 'arb'],
    ['8453', 'base'],
    [8453n, 'base'],
    ['bitcoin', 'btc'],
    ['solana', 'sol'],
    ['tron', 'tron'],
    ['ton', 'ton'],
    ['aptos', 'aptos']
  ])('maps %p to %p', (input, expected) => {
    expect(toOneClickChainId(input)).toBe(expected)
  })

  test('returns undefined for unknown references, and accepts ids from the live list', () => {
    expect(toOneClickChainId('spark')).toBeUndefined()
    expect(toOneClickChainId(999999)).toBeUndefined()
    expect(toOneClickChainId('')).toBeUndefined()
    expect(toOneClickChainId(null)).toBeUndefined()
    expect(toOneClickChainId('newchain', ['newchain'])).toBe('newchain')
  })

  test('source chains are EVM plus btc, sol, ton, tron, aptos (A11)', () => {
    for (const id of ['eth', 'base', 'arb', 'bsc', 'pol', 'btc', 'sol', 'ton', 'tron', 'aptos']) {
      expect(isSourceChainFamily(id)).toBe(true)
    }
    for (const id of ['near', 'xrp', 'stellar', 'ltc', 'doge', 'sui', 'spark', 'unknown']) {
      expect(isSourceChainFamily(id)).toBe(false)
    }
  })

  test('default deadlines follow D10', () => {
    expect(getDefaultDeadlineMs('btc')).toBe(SLOW_CHAIN_DEADLINE_MS)
    expect(getDefaultDeadlineMs('ltc')).toBe(SLOW_CHAIN_DEADLINE_MS)
    expect(getDefaultDeadlineMs('base')).toBe(DEFAULT_DEADLINE_MS)
    expect(getDefaultDeadlineMs('sol')).toBe(DEFAULT_DEADLINE_MS)
    expect(DEFAULT_DEADLINE_MS).toBe(30 * 60 * 1000)
    expect(SLOW_CHAIN_DEADLINE_MS).toBe(2 * 60 * 60 * 1000)
  })

  test('detects the account family from the class name', () => {
    const make = (name) => new ({ [name]: class {} })[name]()
    expect(detectAccountFamily(make('WalletAccountBtc'))).toBe('btc')
    expect(detectAccountFamily(make('WalletAccountReadOnlySolana'))).toBe('sol')
    expect(detectAccountFamily(make('WalletAccountTonGasless'))).toBe('ton')
    expect(detectAccountFamily(make('WalletAccountTronGasfree'))).toBe('tron')
    expect(detectAccountFamily(make('WalletAccountAptos'))).toBe('aptos')
    expect(detectAccountFamily(make('WalletAccountEvmErc4337'))).toBe('evm')
    expect(detectAccountFamily({})).toBeUndefined()
    expect(detectAccountFamily(Object.create(null))).toBeUndefined()
  })

  test('detects the family through a policy proxy', () => {
    const target = new ({ WalletAccountTon: class {} }).WalletAccountTon()
    expect(detectAccountFamily(new Proxy(target, {}))).toBe('ton')
  })

  test('gives unknown chains a generic entry', () => {
    expect(getChainInfo('newchain')).toEqual({ id: 'newchain', name: 'newchain', type: 'other', aliases: [] })
  })
})
