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

import { ProviderError, SwidgeError, SwidgeErrorReason } from '@tetherto/wdk-wallet/protocols'

import { NearIntentsErrorReason } from './errors.js'
import { getChainInfo } from './chains.js'
import { feeSource, tokenSymbol } from './fees.js'
import { contractAddressOf, isNativeToken } from './token-registry.js'
import { SWIDGE_CONTRACT, isFatalWalletError, walletError } from './wallet-errors.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */
/** @typedef {import('@tetherto/wdk-wallet').Transaction} Transaction */

/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** @typedef {import('./token-registry.js').TokenSnapshot} TokenSnapshot */

/**
 * The source chain and token of a balance check, and the token list they were resolved from.
 *
 * @internal
 * @typedef {Object} BalanceContext
 * @property {string} sourceChain - The 1Click source chain id.
 * @property {OneClickToken} originToken - The 1Click token sent from the source chain.
 * @property {TokenSnapshot} snapshot - The 1Click token list snapshot.
 */

/**
 * The source token, requested amount and swap type of a quote request, as the balance precheck
 * reads them.
 *
 * @internal
 * @typedef {Object} PrecheckContext
 * @property {OneClickToken} originToken - The 1Click token to deposit.
 * @property {bigint} amount - The requested amount, in base units: the input for exact-in and flex-input swaps, the output for exact-out swaps.
 * @property {'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT'} swapType - The 1Click swap type of the request.
 */

/**
 * A gasless wallet account that can read the balance of its paymaster token.
 *
 * @internal
 * @typedef {Object} PaymasterAccount
 * @property {() => Promise<bigint>} [getPaymasterTokenBalance] - Returns the paymaster token balance, in base units, if the account has a paymaster.
 */

/**
 * The fee estimate and reserve settings of a max. amount.
 *
 * @internal
 * @typedef {Object} MaxAmountOptions
 * @property {number} multiplier - The multiple of the fee estimate kept for gas.
 * @property {bigint} [knownFee] - A fee estimate of the real deposit; the reserve covers the larger of it and a fresh estimate (default: none).
 * @property {string[]} [contract] - The error class names the calling public method declares (default: those of swidge).
 */

/** Fee multipliers keep this many fractions of a unit (six decimal places). */
const FEE_MULTIPLIER_SCALE = 1_000_000

/** A max. amount whose fee estimate fails is estimated again for the balance divided by this. */
const FALLBACK_ESTIMATE_DIVISOR = 2n

/**
 * Multiplies a fee by a decimal factor, rounding up.
 *
 * @param {bigint} fee - The fee, in base units.
 * @param {number} multiplier - The decimal factor (six decimal places are kept).
 * @returns {bigint} The product, rounded up.
 */
function scaleFee (fee, multiplier) {
  const scale = BigInt(FEE_MULTIPLIER_SCALE)
  return (fee * BigInt(Math.round(multiplier * FEE_MULTIPLIER_SCALE)) + scale - 1n) / scale
}

/**
 * Returns the token reference whose balance a deposit of a token spends.
 *
 * @param {OneClickToken} token - The 1Click token to deposit.
 * @returns {string | undefined} The token's contract address, or undefined for the native token.
 */
function balanceToken (token) {
  return isNativeToken(token) ? undefined : contractAddressOf(token)
}

/**
 * Reads a balance of the account.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The bound wallet account.
 * @param {string} [token] - A token contract address, or undefined for the native token.
 * @param {string[]} [contract] - The error class names the calling public method declares (default: those of swidge).
 * @returns {Promise<bigint>} The balance, in base units.
 * @throws {ProviderError} If the wallet fails to read the balance with an error that is not a WDK error (reason BALANCE_READ_FAILED); see {@link walletError}.
 * @throws {SwidgeError} If the wallet fails to read the balance with a policy, balance, disposal, transaction or transfer error; see {@link walletError}.
 */
export async function readBalance (account, token, contract = SWIDGE_CONTRACT) {
  let balance
  try {
    balance = await (token === undefined ? account.getBalance() : account.getTokenBalance(token))
  } catch (error) {
    throw walletError(error, {
      contract,
      reason: NearIntentsErrorReason.BALANCE_READ_FAILED,
      native: token === undefined,
      action: `read the ${token === undefined ? 'native' : `'${token}'`} balance`
    })
  }
  return BigInt(balance)
}

/**
 * Reads the paymaster token balance of a gasless account.
 *
 * @param {PaymasterAccount} account - The bound gasless account, which has getPaymasterTokenBalance().
 * @returns {Promise<bigint>} The paymaster token balance, in base units.
 */
async function readPaymasterBalance (account) {
  let balance
  try {
    balance = await /** @type {() => Promise<bigint>} */ (account.getPaymasterTokenBalance)()
  } catch (error) {
    throw walletError(error, { contract: SWIDGE_CONTRACT, reason: NearIntentsErrorReason.BALANCE_READ_FAILED, native: false, action: 'read the paymaster token balance' })
  }
  return BigInt(balance)
}

/**
 * Estimates the network fee of a deposit with the account. Errors from the account are left to
 * the caller to map.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The bound wallet account.
 * @param {OneClickToken} token - The 1Click token of the deposit.
 * @param {string} to - The recipient of the simulated deposit: the deposit address, or the account's own address for a max. amount.
 * @param {bigint} amount - The deposit amount, in base units.
 * @param {string} [memo] - The deposit memo, for native TON deposits that carry one (default: none).
 * @returns {Promise<bigint | undefined>} The fee, in the source chain's native base units, or undefined if the wallet returned no fee.
 */
export async function estimateNetworkFee (account, token, to, amount, memo) {
  const quote = isNativeToken(token)
    ? await account.quoteSendTransaction(/** @type {Transaction} */ (memo === undefined ? { to, value: amount } : { to, value: amount, body: memo }))
    : await account.quoteTransfer({ token: contractAddressOf(token), recipient: to, amount })

  // The fee is data of another module: numbers from wallets that return them are accepted.
  const fee = /** @type {unknown} */ (quote?.fee)
  if (typeof fee === 'bigint') return fee
  if (typeof fee === 'number' && Number.isSafeInteger(fee)) return BigInt(fee)
  return undefined
}

/**
 * Checks, before a live quote creates a deposit address, that the source balance can cover
 * the input: balance >= amount for exact-in and flex-input swaps, balance > 0 for exact-out
 * swaps (the input is known only from the quote). The gas is checked after the quote, with the
 * fee estimate of the real deposit.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The bound wallet account.
 * @param {PrecheckContext} context - The source token, requested amount and swap type of the request.
 * @returns {Promise<SwidgeError | undefined>} The balance error (INSUFFICIENT_TOKEN_BALANCE, or INSUFFICIENT_BALANCE for native), or undefined if the balance can cover the input.
 */
export async function precheckBalance (account, context) {
  const native = isNativeToken(context.originToken)
  const balance = await readBalance(account, balanceToken(context.originToken))

  const exactOut = context.swapType === 'EXACT_OUTPUT'
  if (exactOut ? balance > 0n : balance >= context.amount) return undefined

  const symbol = context.originToken.symbol
  const needed = exactOut ? `an exact-out swap needs a ${symbol} balance` : `${balance} < ${context.amount} (input)`
  return new SwidgeError(`Insufficient ${symbol} balance: ${exactOut ? `${balance}; ${needed}` : needed}. Nothing was sent and no deposit address was requested.`, {
    reason: native ? SwidgeErrorReason.INSUFFICIENT_BALANCE : SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
  })
}

/**
 * Checks that the balances cover the deposit:
 * - native gas: a native deposit needs balance >= amount + fee; a token deposit needs token
 *   balance >= amount and native balance >= fee;
 * - fee paid in a token (gasless): if it is the source token, token balance >= amount + fee;
 *   otherwise source balance >= amount and fee token balance >= fee;
 * - sponsored: source balance >= amount; no gas needed.
 * The fee token check is skipped when the account does not expose its fee token.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The bound wallet account.
 * @param {BalanceContext} context - The source chain and token of the deposit, and the token list.
 * @param {bigint} amountIn - The deposit amount, in base units.
 * @param {bigint} [networkFee] - The network fee estimate of the deposit, if the wallet returned one.
 * @returns {Promise<SwidgeError | undefined>} The balance error, or undefined if the balances cover the deposit.
 */
export async function checkBalances (account, context, amountIn, networkFee) {
  const fee = networkFee ?? 0n
  const native = isNativeToken(context.originToken)
  const symbol = context.originToken.symbol
  const nativeSymbol = getChainInfo(context.sourceChain).nativeToken ?? 'native token'
  const { profile, inSource, feeToken } = feeSource(account, context)

  const required = inSource ? amountIn + fee : amountIn
  const balance = await readBalance(account, balanceToken(context.originToken))

  if (balance < required) {
    const feeText = !inSource
      ? ''
      : profile.feeMode === 'native'
        ? ` + ${fee} (estimated gas)`
        : ` + ${fee} (network fee paid in ${symbol})`
    return new SwidgeError(`Insufficient ${symbol} balance: ${balance} < ${amountIn}${feeText ? ' (input)' : ''}${feeText}. Nothing was sent.`, {
      reason: native ? SwidgeErrorReason.INSUFFICIENT_BALANCE : SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
    })
  }

  if (inSource || fee <= 0n || profile.feeMode === 'sponsored') return undefined

  if (profile.feeMode === 'native') {
    const nativeBalance = await readBalance(account, undefined)
    if (nativeBalance < fee) {
      return new SwidgeError(`Insufficient ${nativeSymbol} for gas: ${nativeBalance} < ${fee} (estimated gas of the ${symbol} deposit). Nothing was sent.`, {
        reason: SwidgeErrorReason.INSUFFICIENT_BALANCE
      })
    }
    return undefined
  }

  if (feeToken === undefined) return undefined

  const paymaster = /** @type {PaymasterAccount} */ (account)
  const feeBalance = profile.feeToken === feeToken && typeof paymaster.getPaymasterTokenBalance === 'function'
    ? await readPaymasterBalance(paymaster)
    : await readBalance(account, feeToken)

  if (feeBalance < fee) {
    const feeSymbol = tokenSymbol(context, feeToken)
    return new SwidgeError(`Insufficient ${feeSymbol} for the gasless network fee: ${feeBalance} < ${fee} (fee of the ${symbol} deposit, paid in ${feeSymbol}). Nothing was sent.`, {
      reason: SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE
    })
  }

  return undefined
}

/**
 * Computes the max. input amount of the source token: the balance, minus the scaled network
 * fee estimate when the fee comes out of the source token.
 *
 * @internal
 * @param {IWalletAccountReadOnly} account - The bound wallet account.
 * @param {BalanceContext} context - The source chain and token whose max. amount is computed, and the token list snapshot.
 * @param {MaxAmountOptions} options - The fee multiplier, a known fee estimate and the declared errors of the calling public method.
 * @returns {Promise<bigint>} The max. amount, in base units, never negative.
 * @throws {ProviderError} If the wallet returns no fee estimate (reason NETWORK_FEE_ESTIMATE_FAILED).
 */
export async function computeMaxAmount (account, context, { multiplier, knownFee, contract = SWIDGE_CONTRACT }) {
  const token = context.originToken
  const native = isNativeToken(token)
  const mapError = (/** @type {unknown} */ error) => walletError(error, {
    contract,
    reason: NearIntentsErrorReason.NETWORK_FEE_ESTIMATE_FAILED,
    native,
    action: `estimate the gas reserve of a ${token.symbol} send`
  })

  const balance = await readBalance(account, balanceToken(token), contract)

  // The fee is reserved only when it comes out of the source token: native gas on a native
  // send, or a gasless fee paid in the source token itself.
  if (balance <= 0n || !feeSource(account, context).inSource) return balance > 0n ? balance : 0n

  const self = await account.getAddress()

  // Fees can depend on the amount (UTXO input selection); some wallets refuse to estimate a
  // send of the full balance (it leaves nothing for gas), so fall back to a part of it.
  const fallback = balance / FALLBACK_ESTIMATE_DIVISOR
  let estimate
  let lastError
  for (const value of [balance, fallback > 0n ? fallback : 1n]) {
    try {
      estimate = await estimateNetworkFee(account, token, self, value)
      break
    } catch (error) {
      if (isFatalWalletError(error)) throw mapError(error)
      lastError = error
    }
  }

  if (estimate === undefined && lastError !== undefined) throw mapError(lastError)
  if (estimate === undefined) {
    throw new ProviderError(`The wallet returned no fee estimate for a ${token.symbol} send; the max. amount cannot be computed. Nothing was sent.`, {
      reason: NearIntentsErrorReason.NETWORK_FEE_ESTIMATE_FAILED
    })
  }

  const fee = knownFee !== undefined && knownFee > estimate ? knownFee : estimate
  const reserve = scaleFee(fee, multiplier)

  return balance > reserve ? balance - reserve : 0n
}
