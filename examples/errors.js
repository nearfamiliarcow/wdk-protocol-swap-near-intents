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

import {
  MaximumFeeExceededError,
  ProviderError,
  SwidgeError,
  SwidgeErrorReason,
  ValueError
} from '@tetherto/wdk-wallet/protocols'
import {
  ConfidentialSwapError,
  QuoteExpiredError,
  QuoteVerificationError
} from '@defuse-protocol/wdk-protocol-swidge-near-intents'

export function explain (error) {
  if (error instanceof QuoteExpiredError) return 'The quote expired. Get a new quote.'
  if (error instanceof QuoteVerificationError) return 'The quote failed the safety checks. Nothing was sent.'
  if (error instanceof ConfidentialSwapError) return 'Confidential swaps need a partner key. Nothing was sent.'
  if (error instanceof MaximumFeeExceededError) return 'Fees are above your limit. Nothing was sent.'
  if (error instanceof SwidgeError && error.reason === SwidgeErrorReason.INSUFFICIENT_TOKEN_BALANCE) return 'Not enough tokens.'
  if (error instanceof SwidgeError && error.reason === SwidgeErrorReason.INSUFFICIENT_BALANCE) return 'Not enough funds for the amount and the network fee.'
  if (error instanceof SwidgeError && error.reason === SwidgeErrorReason.COULD_NOT_MET_THRESHOLD) return 'The quote is below your minimum output.'
  if (error instanceof SwidgeError && error.reason === 'POLICY_VIOLATION') return `A wallet policy refused it: ${error.cause.message}`
  if (error instanceof ValueError) return `Check the swap details: ${error.message}`
  if (error instanceof ProviderError) return `NEAR Intents did not answer. Try again later (id: ${error.correlationId ?? 'none'}).`
  throw error // for example DisposalError from the wallet
}
