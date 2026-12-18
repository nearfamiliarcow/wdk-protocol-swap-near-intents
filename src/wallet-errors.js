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

import { ProviderError, SwidgeError } from '@tetherto/wdk-wallet/protocols'

import { NearIntentsErrorReason, balanceErrorReason, errorClassNames } from './errors.js'
import { asRecord, errorMessage } from './utils.js'
import { supportHint, supportIds, withSupport } from './support.js'

/** @typedef {import('./errors.js').DepositErrorDetails} DepositErrorDetails */

/**
 * The reason of a wallet operation that failed: a balance read, a fee estimate, the deposit
 * send or the signature of a NEAR Confidential Balance payload.
 *
 * @internal
 * @typedef {'BALANCE_READ_FAILED' | 'NETWORK_FEE_ESTIMATE_FAILED' | 'DEPOSIT_SEND_FAILED' | 'INTENT_SIGN_FAILED'} WalletOperationReason
 */

/**
 * The declared errors, reasons and message parts a wallet error is mapped with.
 *
 * @internal
 * @typedef {Object} WalletErrorOptions
 * @property {string[]} contract - The error class names the calling public method declares.
 * @property {WalletOperationReason} reason - The reason of a failed operation.
 * @property {boolean} native - True if the source token is the native token.
 * @property {string} action - What the wallet was asked to do, for the message (e.g. 'read the native balance').
 * @property {string} [suffix] - The end of the message (default: ' Nothing was sent.').
 * @property {WalletOperationReason | 'DEPOSIT_OUTCOME_UNKNOWN'} [unknownReason] - The reason of an error that does not tell whether the operation happened (default: 'reason').
 * @property {string} [unknownSuffix] - The end of the message of such an error (default: 'suffix').
 */

/**
 * The deposit a failed send was for.
 *
 * @internal
 * @typedef {Object} DepositSendTarget
 * @property {boolean} native - True if the deposit is a native send.
 * @property {string} id - The swidge id of the deposit, set on the error and named in its message.
 * @property {string} depositAddress - The deposit address the send was for.
 * @property {unknown} [quoteResponse] - The verified quote of the deposit, for the support identifiers (default: none).
 * @property {string} supportUrl - The support page of an uncertain outcome: the resolved 'supportUrl' option.
 */

/**
 * The errors the base `SwidgeProtocol.quoteSwidge` declares: the contract of quoteSwidge and getMaxSwidgeAmount.
 *
 * @internal
 */
export const QUOTE_CONTRACT = ['ReadOnlyAccountRequiredError', 'ValueError', 'InvalidTokenError', 'ProviderRequiredError', 'ProviderError', 'SwidgeError']

/**
 * The errors the base `SwidgeProtocol.swidge` declares.
 *
 * @internal
 */
export const SWIDGE_CONTRACT = ['AccountRequiredError', 'DisposalError', 'ValueError', 'InvalidTokenError', 'ProviderRequiredError', 'ProviderError', 'SwidgeError', 'MaximumFeeExceededError']

/**
 * The errors both quoteSwidge and swidge declare: the contract of a quote request.
 *
 * @internal
 */
export const QUOTE_REQUEST_CONTRACT = QUOTE_CONTRACT.filter(name => SWIDGE_CONTRACT.includes(name))

/** The ethers error code of a reverted call or simulation. */
const ETHERS_REVERT_CODE = 'CALL_EXCEPTION'

/** The starts of the messages of a reverted EVM call without and with revert data. */
const REVERT_MESSAGE_PREFIXES = ['missing revert data', 'execution reverted']

/**
 * Tells whether an error is a WDK error that a contract declares, from any copy of
 * `@tetherto/wdk-wallet`.
 *
 * @internal
 * @param {unknown} error - The thrown value to check.
 * @param {string[]} contract - The error class names the calling public method declares.
 * @returns {boolean} True if the error is a WDK error of a declared class or a sub-class of one.
 */
export function isDeclared (error, contract) {
  const names = errorClassNames(error)
  return names.has('WdkError') && contract.some(name => names.has(name))
}

/**
 * Tells whether a wallet error stops every wallet call: a policy violation
 * (`@tetherto/wdk-policies`) or a disposed account.
 *
 * @internal
 * @param {unknown} error - The error the wallet account threw.
 * @returns {boolean} True for a PolicyViolationError or a DisposalError.
 */
export function isFatalWalletError (error) {
  const names = errorClassNames(error)
  return names.has('PolicyViolationError') || names.has('DisposalError')
}

/**
 * Tells whether a failed fee estimate means the wallet could not simulate the deposit: the
 * balance is short, the wallet reports a transaction or transfer error, or the EVM simulation
 * reverted (ethers code 'CALL_EXCEPTION', or a 'missing revert data' or 'execution reverted'
 * message).
 *
 * @internal
 * @param {unknown} error - The error the wallet threw on the fee estimate.
 * @param {boolean} native - True if the source token is the native token.
 * @returns {boolean} True if the error means the simulation of the deposit failed.
 */
export function isSimulationFailure (error, native) {
  if (balanceErrorReason(error, native)) return true

  const names = errorClassNames(error)
  if (names.has('TransactionError') || names.has('TransferError')) return true

  const { code, message } = asRecord(error)
  return code === ETHERS_REVERT_CODE ||
    (typeof message === 'string' && REVERT_MESSAGE_PREFIXES.some(prefix => message.startsWith(prefix)))
}

/**
 * Maps an error of the wallet account to the errors the calling public method declares:
 * - a policy violation (`@tetherto/wdk-policies`) becomes a SwidgeError 'POLICY_VIOLATION';
 * - a WDK error the contract declares is returned unchanged;
 * - an error that says the balance is short becomes a SwidgeError 'INSUFFICIENT_BALANCE' or
 *   'INSUFFICIENT_TOKEN_BALANCE';
 * - an undeclared DisposalError becomes a SwidgeError 'ACCOUNT_DISPOSED';
 * - an undeclared TransactionError or TransferError becomes a SwidgeError with the given reason;
 * - any other error becomes a ProviderError with the given reason, or with 'unknownReason' and
 *   'unknownSuffix' when they are set (a send whose outcome is unknown).
 * The original error is the 'cause' of every new error.
 *
 * @internal
 * @param {unknown} error - The error the wallet account threw.
 * @param {WalletErrorOptions} options - The declared errors, reasons and message parts the error is mapped with.
 * @returns {unknown} The error to throw: the wallet's error if the contract declares it, else a new SwidgeError or ProviderError.
 */
export function walletError (error, { contract, reason, native, action, suffix = ' Nothing was sent.', unknownReason = reason, unknownSuffix = suffix }) {
  const names = errorClassNames(error)
  const message = errorMessage(error)

  if (names.has('PolicyViolationError')) {
    return new SwidgeError(`A wallet policy denied the request to ${action} (${message}).${suffix}`, { reason: NearIntentsErrorReason.POLICY_VIOLATION, cause: error })
  }

  if (isDeclared(error, contract)) return error

  const balanceReason = balanceErrorReason(error, native)
  if (balanceReason) {
    return new SwidgeError(`The wallet cannot ${action} for lack of balance (${message}).${suffix}`, { reason: balanceReason, cause: error })
  }

  if (names.has('DisposalError')) {
    return new SwidgeError(`The account has been disposed: it cannot ${action}.${suffix}`, { reason: NearIntentsErrorReason.ACCOUNT_DISPOSED, cause: error })
  }

  if (names.has('TransactionError') || names.has('TransferError')) {
    return new SwidgeError(`The wallet failed to ${action} (${message}).${suffix}`, { reason, cause: error })
  }

  return new ProviderError(`The wallet failed to ${action} (${message}).${unknownSuffix}`, { reason: unknownReason, cause: error })
}

/**
 * Types a failed deposit send with {@link walletError}, then adds the swidge 'id' and
 * 'depositAddress' to the error (a declared WDK error of the wallet keeps its instance). A
 * failure the wallet reports as such (a policy denial, a missing balance, a transaction or
 * transfer error) means the deposit was not made: reason DEPOSIT_SEND_FAILED or the balance
 * reason. Any other error leaves the outcome unknown (e.g. a timeout after the broadcast):
 * ProviderError 'DEPOSIT_OUTCOME_UNKNOWN', and the message says to check the status first, then
 * open a support ticket. A ProviderError of the send (that one, or the wallet's own) also gets
 * 'outcome' 'unknown' and the support path ('support', 'supportText'). A
 * wallet error that cannot take the details (frozen or not extensible) is replaced by a
 * ProviderError 'DEPOSIT_OUTCOME_UNKNOWN' with the wallet's error as 'cause'. The deposit
 * address stays marked used either way.
 *
 * @internal
 * @param {unknown} error - The error the wallet threw on the deposit send.
 * @param {DepositSendTarget} target - The deposit the send was for.
 * @param {string[]} contract - The error class names swidge declares.
 * @returns {Error & DepositErrorDetails} The error to throw, with 'id' and 'depositAddress' set.
 */
export function wrapSendError (error, { native, id, depositAddress, quoteResponse, supportUrl }, contract) {
  const action = `send the deposit to '${depositAddress}'`
  const unknownSuffix = ` It may have been broadcast: do not send again for this swidge. The quote is marked used.${supportHint(`getSwidgeStatus('${id}') or waitForCompletion('${id}')`, 'error', supportUrl)}`

  const mapped = /** @type {Error} */ (walletError(error, {
    contract,
    reason: NearIntentsErrorReason.DEPOSIT_SEND_FAILED,
    native,
    action,
    suffix: ' The deposit was not made. The quote is marked used: request a new quote.',
    unknownReason: NearIntentsErrorReason.DEPOSIT_OUTCOME_UNKNOWN,
    unknownSuffix
  }))

  /** @type {DepositErrorDetails} */
  const details = { id, depositAddress }
  const summary = `The deposit send of the swidge '${id}' to '${depositAddress}' failed (${errorMessage(error)}) without telling whether it was broadcast.`
  /**
   * Adds the unknown outcome and the support path to a ProviderError of the send (a wallet's
   * ProviderError passed through, or DEPOSIT_OUTCOME_UNKNOWN): it may follow a broadcast.
   *
   * @param {Error & DepositErrorDetails} target - The error with the deposit details.
   * @returns {Error & DepositErrorDetails} The error, with 'outcome' and the support path if it is a ProviderError.
   */
  const uncertain = (target) => {
    if (!errorClassNames(target).has('ProviderError')) return target
    target.outcome = 'unknown'
    return withSupport(target, summary, supportIds({ id, quoteResponse }, Date.now()), supportUrl)
  }

  try {
    return uncertain(Object.assign(mapped, details))
  } catch {
    // The wallet's error is frozen or not extensible: it cannot carry the deposit details.
    const replacement = new ProviderError(`The wallet failed to ${action} (${errorMessage(error)}).${unknownSuffix}`, {
      reason: NearIntentsErrorReason.DEPOSIT_OUTCOME_UNKNOWN,
      cause: mapped
    })
    return uncertain(Object.assign(replacement, details))
  }
}
