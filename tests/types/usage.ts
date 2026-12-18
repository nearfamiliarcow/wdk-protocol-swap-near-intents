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

// Compile-only consumer of the hand-written declarations (npm run check:types). Never run.

import NearIntentsSwidgeProtocol, {
  ConfidentialStatusUnavailableError,
  ConfidentialSwapError,
  ConfidentialSwapErrorReason,
  NEAR_INTENTS_SUPPORT_URL,
  NearIntentsErrorReason,
  ProviderError,
  TimeoutError,
  UnsupportedOperationError,
  OneClickApiError,
  QuoteVerificationErrorReason,
  SwidgeError,
  WaitAbortedError,
  isValidAddress,
  resolveConfidentialOwner,
  verifyQuoteSignature,
  type ConfidentialOwnerBalance,
  type ConfidentialOwnerFamily,
  type ConfidentialOwnerRecord,
  type ConfidentialOwnerRef,
  type ResolveConfidentialOwnerOptions,
  type ResolvedConfidentialOwner,
  type IntentErrorDetails,
  type IWalletAccount,
  type NearIntentsSwidgeOptions,
  type NearIntentsSwidgeProtocolConfig,
  type NearIntentsSwidgeQuote,
  type NearIntentsSwidgeResult,
  type NearIntentsSwidgeStatusResult,
  type OneClickQuoteResponse,
  type QuoteProvider,
  type ShieldDeposit,
  type ShieldDepositOptions,
  type ConfidentialBalanceChange,
  type ConfidentialBalanceEntry,
  type ConfidentialOperation,
  type ConfidentialSession,
  type ConfidentialSettlement,
  type ConfidentialSettlementOptions,
  type ConfidentialSettlementState,
  type ConfidentialSettlementTarget,
  type SubmitOutcome,
  type SubmitRejectedBy,
  type SupportDetails,
  type SupportIds,
  type SupportInfo,
  type ConfidentialSigningStandard,
  type ConfidentialReauth,
  type EnsureConfidentialSessionOptions,
  type EnsuredConfidentialSession,
  type WaitResume,
  type CompletionWaitResume,
  type SettlementWaitResume,
  type NearIntentsSwidgeStatusOptions
} from '../../types/index.js'

import type WDK from '@tetherto/wdk'
import type { IWalletAccountWithProtocols } from '@tetherto/wdk'

declare const account: IWalletAccount
declare const coreAccount: IWalletAccountWithProtocols
declare const wdk: WDK
declare const response: OneClickQuoteResponse

// WDK core types getSwidgeProtocol as ISwidgeProtocol; the NEAR Confidential Balance methods
// need a cast to the module's class.
export async function confidentialBalance (): Promise<void> {
  const protocol = coreAccount.getSwidgeProtocol('near-intents') as NearIntentsSwidgeProtocol

  const ownerId: string = await protocol.getConfidentialAccountId()
  const session: ConfidentialSession = await protocol.authenticateConfidentialBalance()
  const standard: ConfidentialSigningStandard = session.standard
  const balances: ConfidentialBalanceEntry[] = await protocol.getConfidentialBalances()
  const amount: bigint = balances[0].amount
  protocol.clearConfidentialSession()
  void ownerId
  void standard
  void amount

  void new NearIntentsSwidgeProtocol(account, {
    apiKey: 'x',
    confidentialBalance: { sessionDeadlineMs: 60_000, nonceSalt: '252812b3', nearRpcUrl: 'https://rpc.mainnet.near.org', cacheSession: false, maxIntentLifetimeMs: 300_000, verifyingContracts: ['intents.near'] }
  })
  void new NearIntentsSwidgeProtocol(account, {
    confidentialBalance: { nearRpcUrl: ['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org'] }
  })
  void ConfidentialSwapErrorReason.SESSION_REQUIRED
  void new UnsupportedOperationError('getConfidentialAccountId')
}

// Keeping the user signed in: ensure the session at a moment the app controls, and on an error
// with 'reauth', ensure it on that account and try again (a wait resumes with 'resume').
export async function keepSignedIn (protocol: NearIntentsSwidgeProtocol, shield: NearIntentsSwidgeResult): Promise<void> {
  const options: EnsureConfidentialSessionOptions = { minValidityMs: 600_000 }
  const ensured: EnsuredConfidentialSession = await protocol.ensureConfidentialSession(options)
  const obtained: 'cached' | 'refreshed' | 'signed' = ensured.obtained
  const expiresAt: number = ensured.expiresAt
  await protocol.ensureConfidentialSession()
  try {
    await protocol.waitForConfidentialSettlement(shield)
  } catch (error) {
    if (error instanceof ConfidentialSwapError && error.reauth !== undefined) {
      const reauth: ConfidentialReauth = error.reauth
      const family: 'evm' | 'solana' | 'tron' = reauth.family
      const index: number | undefined = reauth.accountIndex
      const resume: WaitResume | undefined = error.resume
      const reads: number | undefined = error.progress?.reads
      if (resume?.method === 'waitForConfidentialSettlement') {
        const settlement: SettlementWaitResume = resume
        await protocol.waitForConfidentialSettlement(...settlement.args)
      }
      void (reauth.ownerId + family + String(index) + String(resume?.method) + String(reads))
    }
    if (error instanceof ConfidentialStatusUnavailableError && error.reauth !== undefined) {
      const last: NearIntentsSwidgeStatusResult | undefined = error.progress
      if (error.resume?.method === 'waitForCompletion') {
        const completion: CompletionWaitResume = error.resume
        await protocol.waitForCompletion(...completion.args)
      }
      void last
    }
  }
  void new ConfidentialSwapError('x', { reason: ConfidentialSwapErrorReason.SESSION_EXPIRED, reauth: { ownerId: 'x', family: 'evm', accountIndex: 0 } })
  void new ConfidentialStatusUnavailableError('x', { id: 'x', reauth: { ownerId: 'x', family: 'tron' } })
  void obtained
  void expiresAt
}

// One owner for every chain of the wallet, locked: resolved through WDK core, stored by the app,
// passed back on every run, and passed to each chain.
export async function canonicalOwner (saved: ConfidentialOwnerRecord | undefined): Promise<void> {
  const config: NearIntentsSwidgeProtocolConfig = { apiKey: 'x' }
  const resolved: ResolvedConfidentialOwner = await resolveConfidentialOwner(wdk, { blockchains: ['ethereum', 'solana', 'bitcoin'], stored: saved, config })
  const owner: ConfidentialOwnerRef = resolved.owner
  const record: ConfidentialOwnerRecord = resolved.ownerRecord
  const others: ConfidentialOwnerBalance[] = resolved.otherBalances
  const source: 'stored' | 'funds' | 'rule' = resolved.source
  const pinned = await resolveConfidentialOwner(wdk, { blockchains: ['ethereum', 'solana'], owner: { family: 'solana', index: 0, blockchain: 'solana' }, discover: false })
  const family: ConfidentialOwnerFamily = pinned.owner.family
  const options: ResolveConfidentialOwnerOptions = { blockchains: ['tron'], stored: { version: 1, family: 'tron', index: 0, accountId: '0xf59f421e6bc5edc82a4d5e12efaba3ab92c3b326' } }
  wdk.registerProtocol('solana', 'near-intents', NearIntentsSwidgeProtocol, { ...config, confidentialBalance: { owner } })
  void new NearIntentsSwidgeProtocol(undefined, { confidentialBalance: { owner: { accountId: '0x0000000000000000000000000000000000000001', family: 'evm', index: 0 } } })
  void ConfidentialSwapErrorReason.NOT_OWNER
  void ConfidentialSwapErrorReason.OWNER_MISMATCH
  void NearIntentsErrorReason.OWNER_READ_FAILED
  const merged: bigint = others[0].balances[0].amount
  void record
  void source
  void family
  void options
  void merged
}

// Shields and spends: confirm them by the balance; the status needs the owner's session.
export async function confidentialSettlement (shield: NearIntentsSwidgeResult, deposit: ShieldDeposit): Promise<void> {
  const protocol = new NearIntentsSwidgeProtocol(account, { apiKey: 'x' })
  const before: ConfidentialBalanceEntry[] = await protocol.getConfidentialBalances()
  const options: ConfidentialSettlementOptions = { before, intervalMs: 5_000, timeoutMs: 600_000, signal: new AbortController().signal }
  const outcome: ConfidentialSettlement = await protocol.waitForConfidentialSettlement(shield, options)
  const target: ConfidentialSettlementTarget = deposit
  const settled: ConfidentialSettlement = await protocol.waitForConfidentialSettlement(target)
  const operation: ConfidentialOperation = outcome.operation
  const credit: ConfidentialBalanceChange | undefined = outcome.credit
  const snapshot: ConfidentialBalanceEntry[] | undefined = shield.confidentialBalanceBefore
  const statusOptions: NearIntentsSwidgeStatusOptions = { confidential: true }
  try {
    await protocol.getSwidgeStatus(shield.id, statusOptions)
  } catch (error) {
    if (error instanceof ConfidentialStatusUnavailableError) void (error.id + String(error.sessionSent satisfies boolean))
  }
  void new ConfidentialStatusUnavailableError('x', { id: 'x' })
  void new ConfidentialStatusUnavailableError('x', { id: 'x', sessionSent: true })
  void (outcome.status === 'SETTLED' || outcome.status === 'TIMEOUT')
  void settled
  void operation
  void credit
  void snapshot
}

// Shield: own chain through swidge, or a deposit another account pays.
export async function shield (): Promise<void> {
  const protocol = coreAccount.getSwidgeProtocol('near-intents') as NearIntentsSwidgeProtocol

  const options: NearIntentsSwidgeOptions = { fromToken: 'native', toToken: 'native', fromTokenAmount: 1n, toConfidentialBalance: true }
  const quote: NearIntentsSwidgeQuote = await protocol.quoteSwidge(options)
  const result: NearIntentsSwidgeResult = await protocol.swidge(options)
  const recipientType: 'DESTINATION_CHAIN' | 'CONFIDENTIAL_INTENTS' = result.quoteResponse.quoteRequest.recipientType
  void quote
  void recipientType

  const depositOptions: ShieldDepositOptions = { fromChain: 'tron', fromToken: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', toToken: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', fromTokenAmount: 5_000_000n, refundAddress: 'T...' }
  const deposit: ShieldDeposit = await protocol.createShieldDeposit(depositOptions)
  const amountIn: bigint = deposit.amountIn
  const token: string | undefined = deposit.fromTokenAddress
  void (await protocol.getSwidgeStatus(deposit.id)).status
  void amountIn
  void token
  void ConfidentialSwapErrorReason.QUOTE_PROVIDER_UNSUPPORTED
}

// Spend: withdraw to any chain, or a private swap inside the balance, as a signed intent.
export async function spend (): Promise<void> {
  const protocol = coreAccount.getSwidgeProtocol('near-intents') as NearIntentsSwidgeProtocol

  const withdraw: NearIntentsSwidgeOptions = {
    fromConfidentialBalance: true,
    fromToken: 'nep141:usdt.tether-token.near',
    toToken: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9',
    toChain: 'arbitrum',
    fromTokenAmount: 2_000_000n,
    recipient: '0x0000000000000000000000000000000000000001'
  }
  const quote: NearIntentsSwidgeQuote = await protocol.quoteSwidge(withdraw)
  const result: NearIntentsSwidgeResult = await protocol.swidge(withdraw)
  const hashType: 'transaction' | 'user-operation' | 'gasfree-transfer' | 'intent' = result.hashType
  const intentHash: string | undefined = result.intentHash
  const depositType: 'ORIGIN_CHAIN' | 'CONFIDENTIAL_INTENTS' = result.quoteResponse.quoteRequest.depositType
  void quote
  void hashType
  void intentHash
  void depositType

  const privateSwap: NearIntentsSwidgeOptions = { fromConfidentialBalance: true, toConfidentialBalance: true, fromToken: 'nep141:usdt.tether-token.near', toToken: 'nep141:wrap.near', fromTokenAmount: 1n }
  void (await protocol.swidge(privateSwap)).id

  // Slices 4 and 5: exact-out and max. spends, a private send to another owner id.
  const exactOut: NearIntentsSwidgeOptions = { ...withdraw, fromTokenAmount: undefined, toTokenAmount: 1_900_000n, swapType: 'EXACT_OUTPUT', minAmountOut: 1_900_000n }
  const maxSpend: NearIntentsSwidgeOptions = { fromConfidentialBalance: true, fromToken: 'nep141:usdt.tether-token.near', toToken: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', toChain: 'arbitrum', useMaxAmount: true, recipient: '0x0000000000000000000000000000000000000001' }
  const privateSend: NearIntentsSwidgeOptions = { fromConfidentialBalance: true, toConfidentialBalance: true, fromToken: 'nep141:usdt.tether-token.near', toToken: 'nep141:usdt.tether-token.near', fromTokenAmount: 1n, recipient: '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed' }
  const uncheckedSend: NearIntentsSwidgeOptions = { ...privateSend, recipient: '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed', allowUnchecksummedRecipient: true }
  void uncheckedSend
  const intentsBalance: NearIntentsSwidgeOptions = { ...withdraw, toIntentsBalance: false }
  void (await protocol.swidge(exactOut)).swapType
  void (await protocol.swidge(maxSpend)).fromTokenAmount
  void (await protocol.swidge(privateSend)).intentHash
  void intentsBalance

  try {
    await protocol.swidge(withdraw)
  } catch (error) {
    if (error instanceof ConfidentialSwapError && error.reason === ConfidentialSwapErrorReason.INTENT_REJECTED) return
    if (error instanceof ProviderError && error.reason === NearIntentsErrorReason.INTENT_OUTCOME_UNKNOWN) {
      const details = error as ProviderError & IntentErrorDetails
      const intentDeadline: string = details.intentDeadline
      void intentDeadline
      const spendTarget: ConfidentialSettlementTarget = details
      const settlement = await protocol.waitForConfidentialSettlement(spendTarget)
      const state: ConfidentialSettlementState = settlement.status
      void state
      void settlement.support?.ids.correlationIds
      void details.confidentialBalanceBefore
      const outcome: SubmitOutcome = details.outcome
      void outcome
      const support: SupportInfo | undefined = details.support
      const ticket: string | undefined = details.supportText?.()
      void support
      void ticket
    }
    if (error instanceof ConfidentialSwapError && error.reason === ConfidentialSwapErrorReason.SUBMIT_REJECTED) {
      const rejected = error as ConfidentialSwapError & IntentErrorDetails
      const notExecuted = await protocol.waitForConfidentialSettlement(rejected)
      if (notExecuted.status === 'NOT_EXECUTED') void rejected.apiMessage
      const rejectedBy: SubmitRejectedBy | undefined = rejected.rejectedBy
      if (rejectedBy === 'auth') void rejected.status
    }
  }
  const supportUrl: 'https://near.com/support' = NEAR_INTENTS_SUPPORT_URL
  void supportUrl
  const failed = await protocol.getSwidgeStatus('dummy-id')
  if (failed.status === 'failed' && failed.support !== undefined) {
    const ids: SupportIds = failed.support.ids
    void ids.txHashes
    void failed.supportText?.()
  }
  try {
    await protocol.waitForCompletion('dummy-id')
  } catch (error) {
    if (error instanceof TimeoutError) void (error as TimeoutError & SupportDetails).supportText()
  }
}

const quoteProvider: QuoteProvider = async (request) => {
  const swapType: 'EXACT_INPUT' | 'EXACT_OUTPUT' | 'FLEX_INPUT' = request.swapType
  return { ...response, quoteRequest: { ...response.quoteRequest, swapType } }
}

const config: NearIntentsSwidgeProtocolConfig = {
  appName: 'demo',
  appFees: [{ recipient: 'fees.near', fee: 10n }],
  maxNetworkFeeBps: 50n,
  quoteProvider
}

const exactIn: NearIntentsSwidgeOptions = { fromToken: 'native', toToken: 'native', toChain: 'arbitrum', fromTokenAmount: 1n }
const max: NearIntentsSwidgeOptions = { fromToken: 'native', toToken: 'native', toChain: 'arbitrum', useMaxAmount: true }

export async function usage (): Promise<void> {
  const unbound = new NearIntentsSwidgeProtocol()
  const protocol = new NearIntentsSwidgeProtocol(account, config)

  const quote: NearIntentsSwidgeQuote = await protocol.quoteSwidge(exactIn)
  if (!quote.networkFeeEstimate.available) {
    const reason: 'INSUFFICIENT_BALANCE' | 'ESTIMATE_FAILED' | 'UNSUPPORTED' = quote.networkFeeEstimate.reason
    void reason
  }

  const result: NearIntentsSwidgeResult = await protocol.swidge(max, { maxProtocolFeeBps: 30 })
  const status: NearIntentsSwidgeStatusResult = await unbound.waitForCompletion(result.id, {
    onStatus: (polled) => { void polled.rawStatus },
    signal: new AbortController().signal
  })
  void status.actionRequired?.shortfall

  const amount: bigint = await protocol.getMaxSwidgeAmount({ fromToken: 'native', feeMultiplier: 2 })
  void amount

  await protocol.reportDepositTransaction(result.id, '0xhash')
  void (await protocol.getSupportedChains())[0].sourceSupported
  void (await protocol.getSupportedTokens({ toChain: 'arbitrum' }))[0].assetId

  void verifyQuoteSignature(result.quoteResponse)
  void isValidAddress('eth', '0x0000000000000000000000000000000000000000')
  void QuoteVerificationErrorReason.INVALID_SIGNATURE

  const errors: Error[] = [
    new OneClickApiError('x', { reason: 'NETWORK_ERROR', method: 'GET', path: '/v0/tokens' }),
    new ConfidentialSwapError('x', { reason: 'CONFIDENTIAL_AUTHENTICATION_REQUIRED' }),
    new WaitAbortedError('x', { cause: 'user left' }),
    new SwidgeError('x', { reason: 'POLICY_VIOLATION' })
  ]
  void errors
}
