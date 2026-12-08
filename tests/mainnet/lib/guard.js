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

// Safety gates of the mainnet harness (T6, P5). Pure functions: no network, no wallet, no
// file access. Unit tested in tests/mainnet-guard.test.js.

'use strict'

export const OPT_IN_VAR = 'NEAR_INTENTS_MAINNET_TEST'
export const OPT_IN_VALUE = 'I_UNDERSTAND_THIS_SPENDS_FUNDS'

export const SEED_VAR = 'NEAR_INTENTS_MAINNET_SEED'

export const MAX_USD_VAR = 'NEAR_INTENTS_MAINNET_MAX_USD'
/** Default spend cap of one run, in USD (sum of all deposits sent). */
export const DEFAULT_MAX_USD = 5
/** No run may raise its cap above this (plan T6: roughly $60-100 moved in total). */
export const HARD_MAX_USD = 100

export const CASE_USD_VAR = 'NEAR_INTENTS_MAINNET_CASE_USD'
/** Default size of one test deposit, in USD. */
export const DEFAULT_CASE_USD = 2

/** Thrown when the harness refuses to run or to send. Nothing was sent. */
export class MainnetRefusal extends Error {
  constructor (message) {
    super(message)
    this.name = 'MainnetRefusal'
  }
}

/**
 * Refuses to run unless the operator set the opt-in flag to the exact value.
 *
 * @param {Record<string, string | undefined>} env - The environment.
 * @throws {MainnetRefusal} If the flag is missing or has another value.
 */
export function assertOptIn (env) {
  if (env[OPT_IN_VAR] !== OPT_IN_VALUE) {
    throw new MainnetRefusal(`Refusing to run: the mainnet harness spends real funds. Set ${OPT_IN_VAR}=${OPT_IN_VALUE} to run it.`)
  }
}

/**
 * Refuses environment files: the seed must come from the operator's shell, never from a file
 * (no .env auto-loading, no `node --env-file`).
 *
 * @param {string[]} execArgv - process.execArgv.
 * @param {string | undefined} nodeOptions - process.env.NODE_OPTIONS.
 * @throws {MainnetRefusal} If an env file is loaded.
 */
export function assertNoEnvFile (execArgv, nodeOptions) {
  const args = [...execArgv, ...(nodeOptions ?? '').split(/\s+/)]
  if (args.some(arg => arg.startsWith('--env-file'))) {
    throw new MainnetRefusal('Refusing to run with --env-file: set the seed in your shell for this run only, never in a file.')
  }
}

/**
 * Reads a positive USD amount from the environment.
 *
 * @param {Record<string, string | undefined>} env - The environment.
 * @param {string} name - The variable.
 * @param {number} fallback - The default.
 * @returns {number} The amount.
 * @throws {MainnetRefusal} If the value is not a positive number up to HARD_MAX_USD.
 */
export function readUsd (env, name, fallback) {
  const raw = env[name]
  if (raw === undefined || raw === '') return fallback

  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0 || value > HARD_MAX_USD) {
    throw new MainnetRefusal(`${name} must be a number of USD above 0 and at most ${HARD_MAX_USD} (got '${raw}').`)
  }
  return value
}

/**
 * Reads the seed phrase from the operator's environment and removes it from process.env, so
 * that child processes and later code cannot read it.
 *
 * @param {Record<string, string | undefined>} env - The environment (process.env).
 * @returns {string} The seed phrase.
 * @throws {MainnetRefusal} If the seed is missing or not 12 or 24 words.
 */
export function takeSeed (env) {
  const raw = env[SEED_VAR]
  delete env[SEED_VAR]

  if (typeof raw !== 'string' || raw.trim() === '') {
    throw new MainnetRefusal(`Set ${SEED_VAR} in your shell (12 or 24 words) for this run. It is never read from a file.`)
  }

  const words = raw.trim().split(/\s+/)
  if (words.length !== 12 && words.length !== 24) {
    throw new MainnetRefusal(`${SEED_VAR} must have 12 or 24 words (got ${words.length}).`)
  }
  return words.join(' ')
}

/**
 * The spend budget of one run, in USD. Every deposit reserves its USD value before the wallet
 * is called; a deposit that would exceed the cap is refused. Network fees are not counted.
 */
export class UsdBudget {
  /**
   * @param {number} maxUsd - The cap.
   */
  constructor (maxUsd) {
    this.maxUsd = maxUsd
    this.spentUsd = 0
  }

  /** @returns {number} The USD left. */
  get remainingUsd () {
    return Math.max(0, this.maxUsd - this.spentUsd)
  }

  /**
   * @param {number | undefined} usd - The USD value of the deposit.
   * @param {string} label - What is sent, for the error.
   * @throws {MainnetRefusal} If the value is unknown or exceeds the remaining budget.
   */
  reserve (usd, label) {
    if (typeof usd !== 'number' || !Number.isFinite(usd) || usd < 0) {
      throw new MainnetRefusal(`Refusing to send ${label}: its USD value is unknown, so the cap cannot be checked.`)
    }
    if (this.spentUsd + usd > this.maxUsd) {
      throw new MainnetRefusal(`Refusing to send ${label} ($${usd.toFixed(2)}): it would exceed the run cap of $${this.maxUsd} ($${this.spentUsd.toFixed(2)} already sent). Raise ${MAX_USD_VAR} if this is intended.`)
    }
    this.spentUsd += usd
  }
}

/**
 * Converts a base-unit amount to USD with a 1Click token price.
 *
 * @param {bigint} amount - The amount, in base units.
 * @param {{ decimals: number, priceUsd?: number } | undefined} token - The token.
 * @returns {number | undefined} The USD value, or undefined without a price.
 */
export function toUsd (amount, token) {
  if (!token || typeof token.priceUsd !== 'number' || !(token.priceUsd > 0)) return undefined
  return Number(amount) / 10 ** token.decimals * token.priceUsd
}

/**
 * Converts a USD value to base units with a 1Click token price (rounded up).
 *
 * @param {number} usd - The USD value.
 * @param {{ decimals: number, priceUsd?: number, symbol?: string }} token - The token.
 * @returns {bigint} The amount, in base units.
 * @throws {MainnetRefusal} If the token has no price.
 */
export function fromUsd (usd, token) {
  if (typeof token?.priceUsd !== 'number' || !(token.priceUsd > 0)) {
    throw new MainnetRefusal(`1Click has no USD price for ${token?.symbol ?? 'the token'}; cannot size the deposit.`)
  }
  return BigInt(Math.ceil(usd / token.priceUsd * 10 ** token.decimals))
}

/**
 * Wraps a wallet account so that every deposit is checked against the budget first, and at
 * most 'maxSends' deposits go out. Everything else passes through to the account, so the
 * module sees the real account (gasless detection, balances, fee estimates).
 *
 * @param {object} account - The wallet account.
 * @param {Object} options - The options.
 * @param {UsdBudget} options.budget - The run budget.
 * @param {(token: string | undefined) => ({ decimals: number, priceUsd?: number, symbol?: string } | undefined)} options.lookup - Finds a token by contract address (undefined = native).
 * @param {number} [options.maxSends] - Max. sends through this wrapper (default 1).
 * @param {(amount: bigint) => bigint} [options.adjust] - Changes the sent amount (short-deposit case only).
 * @param {(line: string) => void} [options.log] - Logger.
 * @returns {object} The wrapped account.
 */
export function guardAccount (account, { budget, lookup, maxSends = 1, adjust, log = () => {} }) {
  let sends = 0

  const before = (amount, token) => {
    if (sends >= maxSends) {
      throw new MainnetRefusal(`Refusing a send: this case allows ${maxSends} deposit(s).`)
    }
    const sent = adjust ? adjust(amount) : amount
    const info = lookup(token)
    budget.reserve(toUsd(sent, info), `${sent} ${info?.symbol ?? token ?? 'native'}`)
    sends++
    log(`sending ${sent} ${info?.symbol ?? token ?? 'native'} (budget left: $${budget.remainingUsd.toFixed(2)})`)
    return sent
  }

  return new Proxy(account, {
    get (target, key) {
      if (key === 'sendTransaction') {
        return async (tx) => target.sendTransaction({ ...tx, value: before(BigInt(tx.value), undefined) })
      }
      if (key === 'transfer') {
        return async (options) => target.transfer({ ...options, amount: before(BigInt(options.amount), options.token) })
      }
      const value = Reflect.get(target, key, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}
