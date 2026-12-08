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

'use strict'

import NearIntentsSwidgeProtocol from '../../../index.js'
import OneClickClient from '../../../src/one-click-client.js'

import { CASE_USD_VAR, DEFAULT_CASE_USD, MainnetRefusal, fromUsd, guardAccount, readUsd, toUsd } from './guard.js'
import { openAccount } from './wallets.js'

export const BASE_USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
export const ARB_USDC = '0xaf88d065e77c8cc2239327c5edb3a432268e5831'
export const ARB_USDT0 = '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'
export const SOL_USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const TRON_USDT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
export const TON_USDT = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs'
export const APTOS_USDT = '0x357b0b74bc833e95a115ad22604854d6b0fca151cecd94111770e5d6ffc9dc2b'

/** Serialises bigints and errors for the log. */
export function show (value) {
  return JSON.stringify(value, (key, v) => {
    if (typeof v === 'bigint') return v.toString()
    if (v instanceof Error) return { name: v.name, message: v.message, reason: v.reason, status: v.status, correlationId: v.correlationId }
    return v
  })
}

/**
 * Builds the context a case runs with.
 *
 * @param {Object} params - The parameters.
 * @param {string} params.name - The case name.
 * @param {string} params.seed - The seed phrase.
 * @param {Record<string, string | undefined>} params.env - The environment.
 * @param {import('./guard.js').UsdBudget} params.budget - The run budget.
 * @returns {Object} The context.
 */
export function createContext ({ name, seed, env, budget }) {
  const disposers = []
  const record = { case: name, checks: [], swidges: [] }
  const caseUsd = readUsd(env, CASE_USD_VAR, DEFAULT_CASE_USD)
  const appName = env.APP_NAME || 'near-intents-t6'
  const discovery = new NearIntentsSwidgeProtocol(undefined, {})

  const log = (...parts) => console.log(`[${name}]`, ...parts.map(part => typeof part === 'string' ? part : show(part)))

  /** Tokens of a chain from the live 1Click list, for pricing. */
  const tokensOn = async (chain) => discovery.getSupportedTokens({ toChain: chain })

  const findToken = (tokens, ref) => {
    if (ref === undefined || ref === 'native') return tokens.find(token => token.address === undefined)
    const lower = ref.startsWith('0x') ? ref.toLowerCase() : ref
    return tokens.find(token => token.token === ref || (token.address !== undefined &&
      (token.address.startsWith('0x') ? token.address.toLowerCase() : token.address) === lower))
  }

  const ctx = {
    name,
    env,
    log,
    budget,
    caseUsd,
    record,

    /** Records a verification check (does not throw). */
    check (label, passed, detail) {
      record.checks.push({ label, passed: Boolean(passed), detail })
      log(`${passed ? 'PASS' : 'FAIL'} ${label}${detail !== undefined ? ` :: ${typeof detail === 'string' ? detail : show(detail)}` : ''}`)
    },

    /**
     * Opens a budget-guarded account.
     *
     * @param {string} kind - The wallet kind.
     * @param {Object} options - The options.
     * @param {string} options.chain - The 1Click source chain id, for pricing.
     * @param {(amount: bigint) => bigint} [options.adjust] - Changes the sent amount.
     */
    async account (kind, { chain, adjust } = {}) {
      const { account, dispose } = await openAccount(kind, seed, env)
      disposers.push(dispose)
      const tokens = await tokensOn(chain)
      return guardAccount(account, { budget, lookup: (token) => findToken(tokens, token), adjust, log })
    },

    /** The EVM address of the seed (recipient on EVM destinations). */
    async evmAddress () {
      if (env.NEAR_INTENTS_MAINNET_EVM_RECIPIENT) return env.NEAR_INTENTS_MAINNET_EVM_RECIPIENT
      const { account, dispose } = await openAccount('evm', seed, env)
      disposers.push(dispose)
      return account.getAddress()
    },

    /**
     * Builds a protocol. 'keyed' adds the partner key from NEAR_INTENTS_API_KEY and a fetch
     * that keeps the last raw quote response (for the checks); keyless uses no custom fetch,
     * so the module's keyless defaults apply.
     */
    protocol (account, { keyed = false, ...config } = {}) {
      const base = { appName, ...config }
      if (!keyed) return new NearIntentsSwidgeProtocol(account, base)

      const apiKey = env.NEAR_INTENTS_API_KEY
      if (!apiKey) throw new MainnetRefusal('This case needs a partner key: set NEAR_INTENTS_API_KEY in your shell.')

      const recordingFetch = async (url, init) => {
        const response = await globalThis.fetch(url, init)
        if (String(url).endsWith('/v0/quote')) {
          ctx.lastQuoteBody = await response.clone().text()
        }
        return response
      }
      return new NearIntentsSwidgeProtocol(account, { ...base, apiKey, fetch: recordingFetch })
    },

    /** A 1Click client for raw status reads (GET only). */
    client () {
      return new OneClickClient({})
    },

    /** Sizes a deposit of 'usd' dollars (default: the case size) of a token on a chain. */
    async amountForUsd (chain, token, usd = caseUsd) {
      const info = findToken(await tokensOn(chain), token)
      if (!info) throw new MainnetRefusal(`1Click does not list ${token} on ${chain}.`)
      return fromUsd(usd, info)
    },

    /** USD value of an amount of a token on a chain. */
    async usdOf (chain, token, amount) {
      return toUsd(amount, findToken(await tokensOn(chain), token))
    },

    /**
     * Dry quote, swidge, then wait. Prints everything the docs need (R5): deposit address,
     * hashes, correlation id, fees (estimated and paid) and the final status with its
     * transactions.
     *
     * @param {any} protocol - The protocol.
     * @param {Object} options - The swidge options.
     * @param {Object | false} [wait] - waitForCompletion options, or false.
     */
    async swidge (protocol, options, wait = {}) {
      const quote = await protocol.quoteSwidge(options)
      log('dry quote', { fromTokenAmount: quote.fromTokenAmount, toTokenAmount: quote.toTokenAmount, toTokenAmountMin: quote.toTokenAmountMin, confidentiality: quote.confidentiality, swapType: quote.swapType, networkFeeMode: quote.networkFeeMode, fees: quote.fees, correlationId: quote.correlationId })

      const result = await protocol.swidge(options)
      const entry = {
        id: result.id,
        depositAddress: result.depositAddress,
        hash: result.hash,
        hashType: result.hashType,
        depositSubmitted: result.depositSubmitted,
        depositSubmitError: result.depositSubmitError,
        confidentiality: result.confidentiality,
        swapType: result.swapType,
        fromTokenAmount: result.fromTokenAmount,
        toTokenAmount: result.toTokenAmount,
        requoted: result.requoted,
        correlationId: result.correlationId,
        estimatedFees: quote.fees,
        fees: result.fees
      }
      record.swidges.push(entry)
      log('SWIDGE SENT', entry)

      if (wait === false) return { quote, result, status: undefined }

      const status = await protocol.waitForCompletion(result.id, {
        intervalMs: 10_000,
        timeoutMs: 3 * 60 * 60 * 1000,
        notFoundGraceMs: 10 * 60 * 1000,
        onStatus: (s) => log('status', { status: s.status, rawStatus: s.rawStatus }),
        ...wait
      })
      entry.status = status.status
      entry.rawStatus = status.rawStatus
      entry.transactions = status.transactions
      log('FINAL', { status: status.status, rawStatus: status.rawStatus, transactions: status.transactions, actionRequired: status.actionRequired, refundReason: status.refundReason })
      return { quote, result, status }
    },

    dispose () {
      for (const dispose of disposers) dispose()
    }
  }

  return ctx
}
