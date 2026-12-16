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

import { InvalidTokenError, MaximumFeeExceededError, NoSuchElementError, ValueError } from '@tetherto/wdk-wallet/protocols'

import { getAccountFeeProfile } from './account-types.js'
import { sameAddress } from './addresses.js'
import { BPS_PER_UNIT } from './constants.js'
import { isIntegerString } from './quote-verification.js'
import { contractAddressOf, isNativeToken } from './token-registry.js'
import { findOptional } from './utils.js'

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeFee} SwidgeFee */

/** @typedef {import('./account-types.js').AccountFeeProfile} AccountFeeProfile */
/** @typedef {import('./near-intents-swidge-protocol.js').AppFee} AppFee */
/** @typedef {import('./near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */
/** @typedef {import('./one-click-client.js').OneClickToken} OneClickToken */
/** @typedef {import('./token-registry.js').TokenSnapshot} TokenSnapshot */

/**
 * The chains and tokens of a quote, as the fee functions need them.
 *
 * @internal
 * @typedef {Object} FeeContext
 * @property {string} sourceChain - The 1Click source chain id.
 * @property {string} destinationChain - The 1Click destination chain id.
 * @property {OneClickToken} originToken - The 1Click token sent from the source chain.
 * @property {OneClickToken} destinationToken - The 1Click token received on the destination chain.
 * @property {TokenSnapshot} snapshot - The 1Click token list snapshot.
 */

/**
 * Where the deposit's network fee is paid from.
 *
 * @internal
 * @typedef {Object} FeeSource
 * @property {AccountFeeProfile} profile - How the account pays network fees: native gas, a token or a sponsor.
 * @property {boolean} inSource - True if the fee comes out of the source token's balance.
 * @property {string} [feeToken] - The contract address of a separate fee token ('token' mode), if known.
 */

/**
 * The fee caps of a swidge, in basis points of the input amount.
 *
 * @internal
 * @typedef {Object} FeeCaps
 * @property {number} [maxNetworkFeeBps] - The max. network fee, if capped.
 * @property {number} [maxProtocolFeeBps] - The max. protocol fee, if capped.
 */

/** Basis points in one whole (100%), as a bigint. */
const BPS_PER_UNIT_BIGINT = BigInt(BPS_PER_UNIT)

/** Fee ratios are computed with this many fractions of a basis point (four decimal places). */
const BPS_PRECISION = 10_000n

/** The radix of token decimals. */
const DECIMAL_BASE = 10

/**
 * Finds a token of the source chain by contract address in the token list.
 *
 * @internal
 * @param {Pick<FeeContext, 'sourceChain' | 'snapshot'>} context - The source chain and the token list snapshot.
 * @param {string} address - A token contract address on the source chain.
 * @returns {OneClickToken} The 1Click token with the address.
 * @throws {NoSuchElementError} If 1Click does not list the address on the source chain.
 */
export function findSourceToken (context, address) {
  try {
    return context.snapshot.resolve(context.sourceChain, address)
  } catch (error) {
    if (error instanceof ValueError || error instanceof InvalidTokenError) {
      throw new NoSuchElementError(`1Click lists no token '${address}' on chain '${context.sourceChain}'.`, { cause: error })
    }
    throw error
  }
}

/**
 * Returns the symbol of a token of the source chain, for messages.
 *
 * @internal
 * @param {Pick<FeeContext, 'sourceChain' | 'snapshot'>} context - The source chain and the token list snapshot.
 * @param {string} address - A token contract address on the source chain.
 * @returns {string} The token's symbol, or its address if 1Click does not list it.
 */
export function tokenSymbol (context, address) {
  return findOptional(() => findSourceToken(context, address))?.symbol ?? address
}

/**
 * Works out where the deposit's network fee is paid from: native gas, a token of a gasless
 * account (the source token itself or a separate fee token), or a sponsor.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound wallet account, if any.
 * @param {Pick<FeeContext, 'originToken'>} context - The source token of the deposit.
 * @returns {FeeSource} Where the fee is paid from.
 */
export function feeSource (account, context) {
  const profile = getAccountFeeProfile(account)
  const native = isNativeToken(context.originToken)

  if (profile.feeMode === 'native') return { profile, inSource: native }
  if (profile.feeMode === 'sponsored') return { profile, inSource: false }

  const source = native ? undefined : contractAddressOf(context.originToken)
  const feeToken = profile.feeInSourceToken === true ? source : profile.feeToken

  if (!native && sameAddress(feeToken, source)) return { profile, inSource: true }
  return { profile, inSource: false, feeToken }
}

/**
 * Builds the itemised fees of a quote: the deposit's network fee, the 1Click withdrawal fee and
 * each app fee as requested.
 *
 * @internal
 * @param {IWalletAccountReadOnly | undefined} account - The bound wallet account, if any.
 * @param {FeeContext} context - The chains and tokens of the quote.
 * @param {OneClickQuoteResponse} response - The verified quote response, with the withdrawal fee and the input amount.
 * @param {bigint | undefined} networkFee - The network fee, if known.
 * @param {AppFee[] | undefined} appFees - The configured app fees, if any.
 * @param {boolean} [estimated] - True if the network fee is the wallet's estimate, false if it is the fee the wallet charged (default: true).
 * @returns {SwidgeFee[]} The itemised fees: network, protocol and affiliate entries.
 */
export function buildFees (account, context, response, networkFee, appFees, estimated = true) {
  /** @type {SwidgeFee[]} */
  const fees = []

  if (networkFee !== undefined) {
    const { profile, inSource, feeToken } = feeSource(account, context)
    const nativeAsset = findOptional(() => context.snapshot.findNative(context.sourceChain))?.assetId ?? 'native'
    const label = estimated ? 'Estimated network fee of the deposit' : 'Network fee of the deposit'

    let token = nativeAsset
    let description = `${label}.`

    if (profile.feeMode === 'sponsored') {
      description = `${label}, paid by a sponsor.`
    } else if (profile.feeMode === 'token') {
      const address = inSource ? contractAddressOf(context.originToken) : feeToken
      const listed = address === undefined ? undefined : findOptional(() => findSourceToken(context, address))
      token = listed?.assetId ?? address ?? 'unknown'
      description = `${label}, paid in ${listed?.symbol ?? address ?? 'a fee token'}.`
    }

    fees.push({ type: 'network', amount: networkFee, token, chain: context.sourceChain, included: false, description })
  }

  if (isIntegerString(response.quote.withdrawFee)) {
    fees.push({
      type: 'protocol',
      amount: BigInt(/** @type {string} */ (response.quote.withdrawFee)),
      token: context.destinationToken.assetId,
      chain: context.destinationChain,
      included: true,
      description: '1Click withdrawal fee.'
    })
  }

  const amountIn = BigInt(response.quote.amountIn)
  for (const appFee of appFees ?? []) {
    fees.push({
      type: 'affiliate',
      amount: amountIn * BigInt(appFee.fee) / BPS_PER_UNIT_BIGINT,
      token: context.originToken.assetId,
      chain: context.sourceChain,
      included: true,
      description: `App fee of ${appFee.fee} bps for ${appFee.recipient}.`
    })
  }

  return fees
}

/**
 * Converts a fee to basis points of the input amount. Fees in another token than the input
 * are converted with the 1Click USD prices.
 *
 * @internal
 * @param {SwidgeFee} fee - The fee to convert, with its amount and token.
 * @param {FeeContext} context - The chains and tokens of the quote.
 * @param {bigint} amountIn - The input amount the fee is a share of, in base units.
 * @returns {number | undefined} The fee in bps of the input, or undefined if it cannot be priced.
 */
export function feeBps (fee, context, amountIn) {
  if (fee.amount === 0n) return 0

  if (fee.token === context.originToken.assetId) {
    return Number(fee.amount * BPS_PER_UNIT_BIGINT * BPS_PRECISION / amountIn) / Number(BPS_PRECISION)
  }

  const feeToken = findOptional(() => context.snapshot.findByAssetId(fee.token))
  const inPrice = context.originToken.price
  const feePrice = feeToken?.price

  if (!feeToken || typeof inPrice !== 'number' || inPrice <= 0 || typeof feePrice !== 'number' || feePrice <= 0) {
    return undefined
  }

  const feeUsd = Number(fee.amount) / DECIMAL_BASE ** feeToken.decimals * feePrice
  const inUsd = Number(amountIn) / DECIMAL_BASE ** context.originToken.decimals * inPrice
  return feeUsd / inUsd * BPS_PER_UNIT
}

/**
 * Checks the optional fee caps. Fees in another token than the input are converted with the
 * 1Click USD prices; if a price is missing, the cap fails closed.
 *
 * @internal
 * @param {FeeCaps} caps - The max. network and protocol fees, in bps of the input; an unset cap is not checked.
 * @param {SwidgeFee[]} fees - The itemised fees of the quote to check.
 * @param {FeeContext} context - The chains and tokens of the quote.
 * @param {bigint} amountIn - The input amount the caps are relative to, in base units.
 * @throws {MaximumFeeExceededError} If a capped fee exceeds its cap.
 * @throws {MaximumFeeExceededError} If a capped fee cannot be priced.
 */
export function checkFeeCaps (caps, fees, context, amountIn) {
  /** @type {[['network', number | undefined, 'maxNetworkFeeBps'], ['protocol', number | undefined, 'maxProtocolFeeBps']]} */
  const checks = [['network', caps.maxNetworkFeeBps, 'maxNetworkFeeBps'], ['protocol', caps.maxProtocolFeeBps, 'maxProtocolFeeBps']]

  for (const [type, cap, name] of checks) {
    if (cap === undefined) continue

    let bps = 0
    for (const fee of fees.filter(f => f.type === type)) {
      const value = feeBps(fee, context, amountIn)
      if (value === undefined) {
        throw new MaximumFeeExceededError(`The ${type} fee cannot be checked against '${name}': 1Click has no USD price for ${fee.token}. Nothing was sent.`, {})
      }
      bps += value
    }

    if (bps > cap) {
      throw new MaximumFeeExceededError(`The ${type} fee (${bps.toFixed(2)} bps of the input) exceeds '${name}' (${cap} bps). Nothing was sent.`, {})
    }
  }
}
