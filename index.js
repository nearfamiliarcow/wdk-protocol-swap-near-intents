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

/** @typedef {import('@tetherto/wdk-wallet').IWalletAccount} IWalletAccount */
/** @typedef {import('@tetherto/wdk-wallet').IWalletAccountReadOnly} IWalletAccountReadOnly */
/** @typedef {import('@tetherto/wdk-wallet').ProviderErrorOptions} ProviderErrorOptions */

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapErrorOptions} SwapErrorOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').BridgeErrorOptions} BridgeErrorOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeErrorOptions} SwidgeErrorOptions */

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapOptions} SwapOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwapResult} SwapResult */

/** @typedef {import('@tetherto/wdk-wallet/protocols').BridgeOptions} BridgeOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').BridgeResult} BridgeResult */

/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatus} SwidgeStatus */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeFeeType} SwidgeFeeType */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeProtocolConfig} SwidgeProtocolConfig */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeOptions} SwidgeOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeCommonOptions} SwidgeCommonOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeExactInOptions} SwidgeExactInOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeExactOutOptions} SwidgeExactOutOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeFee} SwidgeFee */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeTransaction} SwidgeTransaction */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeQuote} SwidgeQuote */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeResult} SwidgeResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatusOptions} SwidgeStatusOptions */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeStatusResult} SwidgeStatusResult */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedChain} SwidgeSupportedChain */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedToken} SwidgeSupportedToken */
/** @typedef {import('@tetherto/wdk-wallet/protocols').SwidgeSupportedTokensOptions} SwidgeSupportedTokensOptions */

/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeProtocolConfig} NearIntentsSwidgeProtocolConfig */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeOptions} NearIntentsSwidgeOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeExtraOptions} NearIntentsSwidgeExtraOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeQuote} NearIntentsSwidgeQuote */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeResult} NearIntentsSwidgeResult */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeStatusResult} NearIntentsSwidgeStatusResult */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsActionRequired} NearIntentsActionRequired */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSupportedChain} NearIntentsSupportedChain */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSupportedToken} NearIntentsSupportedToken */
/** @typedef {import('./src/near-intents-swidge-protocol.js').QuoteProvider} QuoteProvider */
/** @typedef {import('./src/near-intents-swidge-protocol.js').MaxSwidgeAmountOptions} MaxSwidgeAmountOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').WaitForCompletionOptions} WaitForCompletionOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NetworkFeeMode} NetworkFeeMode */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NetworkFeeEstimate} NetworkFeeEstimate */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeQuoteExtras} NearIntentsSwidgeQuoteExtras */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeResultExtras} NearIntentsSwidgeResultExtras */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeStatusExtras} NearIntentsSwidgeStatusExtras */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeMaxAmountOptions} NearIntentsSwidgeMaxAmountOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwapType} NearIntentsSwapType */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsConfidentiality} NearIntentsConfidentiality */
/** @typedef {import('./src/near-intents-swidge-protocol.js').DepositHashType} DepositHashType */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NetworkFeeEstimateAvailable} NetworkFeeEstimateAvailable */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NetworkFeeEstimateUnavailable} NetworkFeeEstimateUnavailable */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSupportedChainExtras} NearIntentsSupportedChainExtras */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSupportedTokenExtras} NearIntentsSupportedTokenExtras */
/** @typedef {import('./src/near-intents-swidge-protocol.js').SwidgeStatusListener} SwidgeStatusListener */
/** @typedef {import('./src/near-intents-swidge-protocol.js').AppFee} AppFee */
/** @typedef {import('./src/near-intents-swidge-protocol.js').AppFeeOption} AppFeeOption */
/** @typedef {import('./src/near-intents-swidge-protocol.js').OneClickQuoteRequest} OneClickQuoteRequest */
/** @typedef {import('./src/near-intents-swidge-protocol.js').OneClickQuote} OneClickQuote */
/** @typedef {import('./src/near-intents-swidge-protocol.js').OneClickQuoteResponse} OneClickQuoteResponse */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsConfidentialBalanceConfig} NearIntentsConfidentialBalanceConfig */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialSigningStandard} ConfidentialSigningStandard */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialVerifyingContract} ConfidentialVerifyingContract */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialSession} ConfidentialSession */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialBalanceEntry} ConfidentialBalanceEntry */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ShieldDepositOptions} ShieldDepositOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ShieldDeposit} ShieldDeposit */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeStatusOptions} NearIntentsSwidgeStatusOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').NearIntentsSwidgeStatusExtraOptions} NearIntentsSwidgeStatusExtraOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialOperation} ConfidentialOperation */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialBalanceChange} ConfidentialBalanceChange */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialSettlement} ConfidentialSettlement */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialSettlementOptions} ConfidentialSettlementOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialSettlementTarget} ConfidentialSettlementTarget */
/** @typedef {import('./src/near-intents-swidge-protocol.js').EnsureConfidentialSessionOptions} EnsureConfidentialSessionOptions */
/** @typedef {import('./src/near-intents-swidge-protocol.js').EnsuredConfidentialSession} EnsuredConfidentialSession */
/** @typedef {import('./src/confidential-owner.js').ConfidentialOwnerRef} ConfidentialOwnerRef */
/** @typedef {import('./src/confidential-owner.js').ConfidentialOwnerFamily} ConfidentialOwnerFamily */
/** @typedef {import('./src/confidential-owner.js').ConfidentialOwnerChoice} ConfidentialOwnerChoice */
/** @typedef {import('./src/confidential-owner.js').ConfidentialOwnerWallet} ConfidentialOwnerWallet */
/** @typedef {import('./src/confidential-owner.js').ResolveConfidentialOwnerOptions} ResolveConfidentialOwnerOptions */
/** @typedef {import('./src/confidential-owner.js').ResolvedConfidentialOwner} ResolvedConfidentialOwner */
/** @typedef {import('./src/confidential-owner.js').ConfidentialOwnerRecord} ConfidentialOwnerRecord */
/** @typedef {import('./src/confidential-owner.js').ConfidentialOwnerBalance} ConfidentialOwnerBalance */

/** @typedef {import('./src/near-intents-swidge-protocol.js').ConfidentialSettlementState} ConfidentialSettlementState */
/** @typedef {import('./src/support.js').SupportIds} SupportIds */
/** @typedef {import('./src/support.js').SupportInfo} SupportInfo */
/** @typedef {import('./src/support.js').SupportDetails} SupportDetails */
/** @typedef {import('./src/errors.js').SubmitOutcome} SubmitOutcome */
/** @typedef {import('./src/errors.js').SubmitRejectedBy} SubmitRejectedBy */
/** @typedef {import('./src/errors.js').ConfidentialReauth} ConfidentialReauth */
/** @typedef {import('./src/errors.js').WaitResume} WaitResume */
/** @typedef {import('./src/errors.js').CompletionWaitResume} CompletionWaitResume */
/** @typedef {import('./src/errors.js').SettlementWaitResume} SettlementWaitResume */
/** @typedef {import('./src/errors.js').DepositErrorDetails} DepositErrorDetails */
/** @typedef {import('./src/errors.js').IntentErrorDetails} IntentErrorDetails */
/** @typedef {import('./src/errors.js').OneClickApiPath} OneClickApiPath */
/** @typedef {import('./src/errors.js').OneClickErrorDetails} OneClickErrorDetails */
/** @typedef {import('./src/errors.js').OneClickApiErrorOptions} OneClickApiErrorOptions */
/** @typedef {import('./src/errors.js').OneClickRequestErrorOptions} OneClickRequestErrorOptions */
/** @typedef {import('./src/errors.js').QuoteVerificationErrorOptions} QuoteVerificationErrorOptions */
/** @typedef {import('./src/errors.js').QuoteExpiredErrorOptions} QuoteExpiredErrorOptions */
/** @typedef {import('./src/errors.js').QuoteAlreadyUsedErrorOptions} QuoteAlreadyUsedErrorOptions */
/** @typedef {import('./src/errors.js').ConfidentialSwapErrorOptions} ConfidentialSwapErrorOptions */
/** @typedef {import('./src/errors.js').WaitAbortedErrorOptions} WaitAbortedErrorOptions */
/** @typedef {import('./src/errors.js').ConfidentialStatusUnavailableErrorOptions} ConfidentialStatusUnavailableErrorOptions */

export { default } from './src/near-intents-swidge-protocol.js'

export {
  AccountRequiredError,
  BridgeError,
  BridgeErrorReason,
  DisposalError,
  InvalidTokenError,
  MaximumFeeExceededError,
  NoSuchElementError,
  ProviderError,
  ProviderRequiredError,
  ReadOnlyAccountRequiredError,
  SwapError,
  SwapErrorReason,
  SwidgeError,
  SwidgeErrorReason,
  SwidgeProtocol,
  UnsupportedOperationError,
  ValueError,
  WdkError
} from '@tetherto/wdk-wallet/protocols'

export { ProviderErrorReason, TimeoutError } from '@tetherto/wdk-wallet'

export {
  ConfidentialStatusUnavailableError,
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  NearIntentsErrorReason,
  OneClickApiError,
  OneClickRequestError,
  QuoteAlreadyUsedError,
  QuoteExpiredError,
  QuoteVerificationError,
  QuoteVerificationErrorReason,
  WaitAbortedError
} from './src/errors.js'

export { DEFAULT_QUOTE_SIGNING_PUBLIC_KEY, verifyQuoteSignature } from './src/quote-signature.js'

export { isValidAddress } from './src/addresses.js'

export { NEAR_INTENTS_SUPPORT_URL } from './src/support.js'

export { resolveConfidentialOwner } from './src/confidential-owner-lock.js'
