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

// Hand-maintained declarations: edit them together with the JSDoc of the public API.

export { default } from './src/near-intents-swidge-protocol.js'

export type { IWalletAccount, IWalletAccountReadOnly, ProviderErrorOptions } from '@tetherto/wdk-wallet'

export type {
  BridgeErrorOptions,
  BridgeOptions,
  BridgeResult,
  SwapErrorOptions,
  SwapOptions,
  SwapResult,
  SwidgeCommonOptions,
  SwidgeErrorOptions,
  SwidgeExactInOptions,
  SwidgeExactOutOptions,
  SwidgeFee,
  SwidgeFeeType,
  SwidgeOptions,
  SwidgeProtocolConfig,
  SwidgeQuote,
  SwidgeResult,
  SwidgeStatus,
  SwidgeStatusOptions,
  SwidgeStatusResult,
  SwidgeSupportedChain,
  SwidgeSupportedToken,
  SwidgeSupportedTokensOptions,
  SwidgeTransaction
} from '@tetherto/wdk-wallet/protocols'

export type {
  AppFee,
  AppFeeOption,
  ConfidentialBalanceChange,
  ConfidentialBalanceEntry,
  ConfidentialOperation,
  ConfidentialSession,
  ConfidentialSettlement,
  ConfidentialSettlementOptions,
  ConfidentialSettlementState,
  ConfidentialSettlementTarget,
  ConfidentialSigningStandard,
  ConfidentialVerifyingContract,
  DepositHashType,
  EnsureConfidentialSessionOptions,
  EnsuredConfidentialSession,
  MaxSwidgeAmountOptions,
  NearIntentsActionRequired,
  NearIntentsConfidentialBalanceConfig,
  NearIntentsConfidentiality,
  NearIntentsSupportedChain,
  NearIntentsSupportedChainExtras,
  NearIntentsSupportedToken,
  NearIntentsSupportedTokenExtras,
  NearIntentsSwapType,
  NearIntentsSwidgeExtraOptions,
  NearIntentsSwidgeMaxAmountOptions,
  NearIntentsSwidgeOptions,
  NearIntentsSwidgeProtocolConfig,
  NearIntentsSwidgeQuote,
  NearIntentsSwidgeQuoteExtras,
  NearIntentsSwidgeResult,
  NearIntentsSwidgeResultExtras,
  NearIntentsSwidgeStatusExtraOptions,
  NearIntentsSwidgeStatusExtras,
  NearIntentsSwidgeStatusOptions,
  NearIntentsSwidgeStatusResult,
  NetworkFeeEstimate,
  NetworkFeeEstimateAvailable,
  NetworkFeeEstimateUnavailable,
  NetworkFeeMode,
  OneClickQuote,
  OneClickQuoteRequest,
  OneClickQuoteResponse,
  QuoteProvider,
  ShieldDeposit,
  ShieldDepositOptions,
  SwidgeStatusListener,
  WaitForCompletionOptions
} from './src/near-intents-swidge-protocol.js'

export type {
  CompletionWaitResume,
  ConfidentialReauth,
  ConfidentialStatusUnavailableErrorOptions,
  ConfidentialSwapErrorOptions,
  DepositErrorDetails,
  IntentErrorDetails,
  SubmitOutcome,
  SubmitRejectedBy,
  OneClickApiErrorOptions,
  OneClickApiPath,
  OneClickErrorDetails,
  OneClickRequestErrorOptions,
  QuoteAlreadyUsedErrorOptions,
  QuoteExpiredErrorOptions,
  QuoteVerificationErrorOptions,
  SettlementWaitResume,
  WaitAbortedErrorOptions,
  WaitResume
} from './src/errors.js'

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

export type { SupportDetails, SupportIds, SupportInfo } from './src/support.js'

export { resolveConfidentialOwner } from './src/confidential-owner.js'

export type {
  ConfidentialOwnerBalance,
  ConfidentialOwnerChoice,
  ConfidentialOwnerFamily,
  ConfidentialOwnerRecord,
  ConfidentialOwnerRef,
  ConfidentialOwnerWallet,
  ResolveConfidentialOwnerOptions,
  ResolvedConfidentialOwner
} from './src/confidential-owner.js'
