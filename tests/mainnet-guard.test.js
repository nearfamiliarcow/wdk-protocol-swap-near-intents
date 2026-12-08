// Unit tests of the mainnet harness gates (P5, T6). No network, no wallets: the harness itself
// is never run from the unit tests.

import { describe, expect, jest, test } from '@jest/globals'

import {
  DEFAULT_MAX_USD,
  HARD_MAX_USD,
  MAX_USD_VAR,
  MainnetRefusal,
  OPT_IN_VALUE,
  OPT_IN_VAR,
  SEED_VAR,
  UsdBudget,
  assertNoEnvFile,
  assertOptIn,
  fromUsd,
  guardAccount,
  readUsd,
  takeSeed,
  toUsd
} from './mainnet/lib/guard.js'
import { readWalletConfig, WALLETS } from './mainnet/lib/wallets.js'
import { CASES } from './mainnet/cases/index.js'

const SEED = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const USDC = { symbol: 'USDC', decimals: 6, priceUsd: 1 }

describe('mainnet harness gates (P5)', () => {
  test.each([undefined, '', '1', 'true', 'yes', `${OPT_IN_VALUE} `, OPT_IN_VALUE.toLowerCase()])('refuses to run when %s is %p', (value) => {
    expect(() => assertOptIn({ [OPT_IN_VAR]: value })).toThrow(MainnetRefusal)
  })

  test('runs only with the exact opt-in value', () => {
    expect(() => assertOptIn({ [OPT_IN_VAR]: 'I_UNDERSTAND_THIS_SPENDS_FUNDS' })).not.toThrow()
  })

  test('refuses env files', () => {
    expect(() => assertNoEnvFile(['--env-file=.env'], undefined)).toThrow(MainnetRefusal)
    expect(() => assertNoEnvFile([], '--max-old-space-size=100 --env-file .env')).toThrow(MainnetRefusal)
    expect(() => assertNoEnvFile([], undefined)).not.toThrow()
  })

  test('the USD cap has a low default and a hard maximum', () => {
    expect(DEFAULT_MAX_USD).toBeLessThanOrEqual(10)
    expect(readUsd({}, MAX_USD_VAR, DEFAULT_MAX_USD)).toBe(DEFAULT_MAX_USD)
    expect(readUsd({ [MAX_USD_VAR]: '20' }, MAX_USD_VAR, DEFAULT_MAX_USD)).toBe(20)
    for (const bad of ['0', '-1', 'abc', String(HARD_MAX_USD + 1), 'Infinity']) {
      expect(() => readUsd({ [MAX_USD_VAR]: bad }, MAX_USD_VAR, DEFAULT_MAX_USD)).toThrow(MainnetRefusal)
    }
  })

  test('the seed comes only from the env variable, which is removed after reading', () => {
    const env = { [SEED_VAR]: `  ${SEED}  ` }
    expect(takeSeed(env)).toBe(SEED)
    expect(env[SEED_VAR]).toBeUndefined()
    expect(() => takeSeed({})).toThrow(MainnetRefusal)
    const short = { [SEED_VAR]: 'one two three' }
    expect(() => takeSeed(short)).toThrow(/12 or 24 words/)
    expect(short[SEED_VAR]).toBeUndefined()
  })

  test('the budget refuses deposits past the cap and unpriced deposits', () => {
    const budget = new UsdBudget(5)
    budget.reserve(2, 'a')
    budget.reserve(3, 'b')
    expect(budget.remainingUsd).toBe(0)
    expect(() => budget.reserve(0.01, 'c')).toThrow(/exceed the run cap/)
    expect(() => new UsdBudget(5).reserve(undefined, 'x')).toThrow(/USD value is unknown/)
  })

  test('USD conversions use the 1Click price and decimals', () => {
    expect(toUsd(2_500_000n, USDC)).toBe(2.5)
    expect(toUsd(1n, { decimals: 6 })).toBeUndefined()
    expect(fromUsd(2, USDC)).toBe(2_000_000n)
    expect(() => fromUsd(2, { symbol: 'X', decimals: 6 })).toThrow(MainnetRefusal)
  })
})

describe('guarded account', () => {
  function fakeAccount () {
    return {
      _config: { paymasterToken: { address: '0xfee' } },
      getAddress: jest.fn(async () => '0xme'),
      getUserOperationReceipt: jest.fn(),
      transfer: jest.fn(async (options) => ({ hash: '0xh', fee: 1n, options })),
      sendTransaction: jest.fn(async (tx) => ({ hash: '0xh', fee: 1n, tx }))
    }
  }

  test('reserves each deposit from the budget before the wallet is called; one send per case', async () => {
    const account = fakeAccount()
    const budget = new UsdBudget(5)
    const guarded = guardAccount(account, { budget, lookup: () => USDC })

    await guarded.transfer({ token: '0xusdc', recipient: '0xdeposit', amount: 2_000_000n })
    expect(account.transfer).toHaveBeenCalledWith({ token: '0xusdc', recipient: '0xdeposit', amount: 2_000_000n })
    expect(budget.spentUsd).toBe(2)

    await expect(guarded.transfer({ token: '0xusdc', recipient: '0xdeposit', amount: 1n })).rejects.toThrow(/allows 1 deposit/)
    expect(account.transfer).toHaveBeenCalledTimes(1)
  })

  test('a deposit over the cap never reaches the wallet', async () => {
    const account = fakeAccount()
    const guarded = guardAccount(account, { budget: new UsdBudget(5), lookup: () => USDC })
    await expect(guarded.sendTransaction({ to: '0xdeposit', value: 6_000_000n })).rejects.toThrow(MainnetRefusal)
    expect(account.sendTransaction).not.toHaveBeenCalled()
  })

  test('the short-deposit adjustment changes only the amount sent', async () => {
    const account = fakeAccount()
    const guarded = guardAccount(account, { budget: new UsdBudget(5), lookup: () => USDC, adjust: (amount) => amount * 9n / 10n })
    await guarded.transfer({ token: '0xusdc', recipient: '0xdeposit', amount: 1_000_000n })
    expect(account.transfer).toHaveBeenCalledWith({ token: '0xusdc', recipient: '0xdeposit', amount: 900_000n })
  })

  test('everything else passes through, so gasless detection still works', async () => {
    const account = fakeAccount()
    const guarded = guardAccount(account, { budget: new UsdBudget(5), lookup: () => USDC })
    expect(guarded._config.paymasterToken.address).toBe('0xfee')
    expect(typeof guarded.getUserOperationReceipt).toBe('function')
    await expect(guarded.getAddress()).resolves.toBe('0xme')
  })
})

describe('mainnet harness layout', () => {
  test('wallet configs come from JSON env variables, with bigint support', () => {
    expect(readWalletConfig({ X: '{"provider":"https://rpc","transferMaxFee":"100n"}' }, 'X')).toEqual({ provider: 'https://rpc', transferMaxFee: 100n })
    expect(readWalletConfig({}, 'X')).toBeUndefined()
    expect(() => readWalletConfig({ X: 'not json' }, 'X')).toThrow(MainnetRefusal)
    expect(() => readWalletConfig({ X: '[1]' }, 'X')).toThrow(MainnetRefusal)
    expect(Object.keys(WALLETS)).toEqual(expect.arrayContaining(['evm', 'evm-erc-4337', 'btc', 'solana', 'ton', 'ton-gasless', 'tron', 'tron-gasfree', 'aptos']))
  })

  test('one case per proposed T6 case, plus the cases for unverified behaviour', () => {
    expect(CASES.map(c => c.name)).toEqual([
      'usdc-base-arb-exact-in',
      'usdt-tron-evm',
      'solana-evm',
      'btc-max-send',
      'ton-deposit',
      'ton-gasless',
      'aptos-deposit',
      'confidential-basic',
      'exact-out',
      'gasless-4337',
      'short-deposit',
      'keyless-vs-keyed',
      'flex-input',
      'tron-gasfree'
    ])
    for (const c of CASES) {
      expect(typeof c.plan).toBe('string')
      expect(Array.isArray(c.wallets)).toBe(true)
      expect(typeof c.run).toBe('function')
    }
  })

  test('every unverified behaviour (U1-U9) is checked by a case', () => {
    const text = CASES.map(c => c.plan + c.run.toString()).join('\n')
    for (const id of ['U1', 'U2', 'U3', 'U4', 'U5', 'U6', 'U7', 'U8', 'U9']) expect(text).toContain(id)
  })
})
