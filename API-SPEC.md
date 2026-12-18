# NEAR Intents swidge protocol for WDK: public API specification

Status: draft for Tether review (WDK P002); implementation exists in 1.0.0-beta.1

Package: `@defuse-protocol/wdk-protocol-swidge-near-intents`

## 1. Scope

This document specifies the public API of the package: the default export `NearIntentsSwidgeProtocol`, its configuration, its option, result and status types, its error classes and reason values, its exported helpers, and the WDK types and errors it re-exports. It also lists the behaviour callers can rely on (safety guarantees) and the limitations they must plan for.

It does not describe how the module is built. Anything not listed here is not public and may change without notice.

### 1.1 What the module does

`NearIntentsSwidgeProtocol` is a WDK `SwidgeProtocol` (from `@tetherto/wdk-wallet/protocols`) for NEAR Intents through the 1Click API. A swidge (swap or bridge) works like this:

1. The module requests a quote from 1Click (or from the integrator's `quoteProvider`). A live quote carries a one-time deposit address.
2. The module verifies the quote on the device: 1Click signature, echoed request, amounts, deposit address, age.
3. The bound wallet account sends exactly the quoted input amount to the deposit address.
4. The module reports the deposit transaction hash to 1Click.
5. 1Click solvers settle the swap and pay out on the destination chain. The caller follows progress with `getSwidgeStatus` or `waitForCompletion`, for a NEAR Confidential Balance shield or spend, with `waitForConfidentialSettlement` (the balance), and with the owner signed in also with `getSwidgeStatus` (section 11.16).

### 1.2 Chains

- Source chains: the EVM chains the module knows that 1Click lists, Bitcoin, Solana, TON, Tron and Aptos (the chain families Tether ships a WDK wallet for). Bitcoin is currently refused in practice; see section 10.
- Destination chains: every chain in the live 1Click token list.
- Mainnet only. 1Click has no testnet.

### 1.3 Conventions

- All amounts are `bigint` in the token's base units unless stated otherwise. Inputs typed `number | bigint` accept both.
- A token identifier is `'native'`, a contract address, or a 1Click asset id (for example `nep141:...`).
- A chain identifier is a WDK blockchain name (`'arbitrum'`), a 1Click chain id (`'arb'`) or an EVM chain id (`42161`).
- Basis points (bps): 1 bps = 0.01% of the input amount.
- "Authenticated path" means at least one of `apiKey`, `baseUrl` or `quoteProvider` is configured. A custom `fetch` alone is not an authenticated path. "Keyless" means none of the three is configured.
- The swidge id is the deposit address, or `'<address>#<memo>'` when the quote has a deposit memo.

## 2. Exports

| Export | Kind | Section |
|---|---|---|
| `default` (`NearIntentsSwidgeProtocol`) | class | 3, 11 |
| `ConfidentialStatusUnavailableError`, `ConfidentialSwapError`, `OneClickApiError`, `OneClickRequestError`, `QuoteAlreadyUsedError`, `QuoteExpiredError`, `QuoteVerificationError`, `WaitAbortedError` | error classes | 6 |
| `QuoteVerificationErrorReason`, `ConfidentialSwapErrorReason`, `NearIntentsErrorReason` | reason enums (value and type) | 6 |
| `verifyQuoteSignature`, `DEFAULT_QUOTE_SIGNING_PUBLIC_KEY`, `isValidAddress`, `resolveConfidentialOwner` | helpers | 8, 11.1.1 |
| `NEAR_INTENTS_SUPPORT_URL` (`'https://near.com/support'`) | constant | 6.6 |
| Module typedefs (sections 5 and 11), error option types (section 6) and `SupportInfo`, `SupportIds`, `SupportDetails`, `SubmitOutcome`, `ConfidentialSettlementState` | types | 5, 6, 11 |
| WDK classes, enums and types | re-exports | 9 |

## 3. Class `NearIntentsSwidgeProtocol`

```ts
export default class NearIntentsSwidgeProtocol extends SwidgeProtocol
```

The WDK swidge protocol for NEAR Intents (1Click API): swaps and bridges between any pair of assets 1Click supports. It is registered with WDK like any other swidge protocol, for example `wdk.registerProtocol('ethereum', 'near-intents', NearIntentsSwidgeProtocol, config)`, and obtained with `account.getSwidgeProtocol('near-intents')`.

### 3.1 Constructor

Three overloads, matching the base `SwidgeProtocol`:

```ts
constructor (account?: undefined, config?: NearIntentsSwidgeProtocolConfig)
constructor (account: IWalletAccountReadOnly, config?: NearIntentsSwidgeProtocolConfig)
constructor (account: IWalletAccount, config?: NearIntentsSwidgeProtocolConfig)
```

| Parameter | Type | Description |
|---|---|---|
| `account` | `undefined \| IWalletAccountReadOnly \| IWalletAccount` | The wallet account to use to interact with the protocol. |
| `config` | `NearIntentsSwidgeProtocolConfig` | The NEAR Intents protocol configuration (section 4). Optional; every option has a default. |

Throws:

| Error | When |
|---|---|
| `ValueError` | A configuration value is out of range or malformed (section 4 lists every constraint). |

What each account kind allows:

| Account | Allowed |
|---|---|
| none | Discovery (`getSupportedChains`, `getSupportedTokens`), status (`getSwidgeStatus`, `waitForCompletion`, `reportDepositTransaction`), and `quoteSwidge` with explicit `fromChain`, `recipient` and `refundAddress`. |
| read-only | Everything above, plus `quoteSwidge` with defaults from the account (a shield or spend quote included), `getMaxSwidgeAmount`, `getConfidentialAccountId` and `createShieldDeposit`. |
| full | Everything, including `swidge` (and the inherited `swap`, `bridge`), a shield from the account's own chain, the NEAR Confidential Balance session and balance read, and a spend from the balance (section 11). |

The constructor makes no network request. The API key is held privately: it is not part of the protocol's configuration object, and it never appears in errors, results or `JSON.stringify` output (section 7).

### 3.2 `quoteSwidge`

```ts
quoteSwidge (options: NearIntentsSwidgeOptions): Promise<NearIntentsSwidgeQuote>
```

Quotes the estimated costs and output of a swidge operation. Returns a non-binding quote; the actual execution is performed by `swidge`.

| Parameter | Type | Description |
|---|---|---|
| `options` | `NearIntentsSwidgeOptions` | The tokens, chains and amount (exact-in, exact-out or max. send) to quote, and the optional recipient, refund address, slippage, min. output, swap type, confidentiality, shield flag (`toConfidentialBalance`) and spend flag (`fromConfidentialBalance`). |

Returns: `Promise<NearIntentsSwidgeQuote>`, the quoted swidge details.

Behaviour contract:

- The quote is a dry 1Click quote: no deposit address is created and nothing is sent.
- The quote's 1Click signature and echoed request are verified exactly as for a live quote. A quote that fails is never returned.
- The network fee of the deposit is estimated with the bound account. A quote needs no balance: if the wallet cannot simulate the deposit (an EVM revert, a balance error, a transaction or transfer error, as an unfunded wallet gives), the quote is returned without a `network` fee item and `networkFeeEstimate` says why. Any other estimate failure is thrown: a wallet `ProviderError` (for example an RPC outage) unchanged, anything else as `ProviderError` `NETWORK_FEE_ESTIMATE_FAILED` with the wallet's error as `cause`.
- `recipient` and `refundAddress` default to the bound account's address. Without an account, `fromChain`, `recipient` and `refundAddress` must be given.
- `toChain` defaults to the source chain (same-chain swap).
- Keyless quotes are public only (section 4.3).
- The quote request is never retried.
- With `toConfidentialBalance: true`, the quote is a shield into the bound account's NEAR Confidential Balance (section 11.8).
- With `fromConfidentialBalance: true`, the quote is a spend from the bound account's NEAR Confidential Balance (section 11.10): a preview that needs no session, reads no balance and has no network fee (`networkFeeEstimate` `{ available: false, reason: 'UNSUPPORTED' }`, `networkFeeMode` `'sponsored'`).

Throws:

| Error | Reason | When |
|---|---|---|
| `ReadOnlyAccountRequiredError` | | No account is bound and `refundAddress` is missing. |
| `ReadOnlyAccountRequiredError` | | `useMaxAmount` is set and no account is bound. |
| `ReadOnlyAccountRequiredError` | | `toConfidentialBalance` or `fromConfidentialBalance` is set and no account is bound. |
| `ValueError` | | The swidge options are not valid, including recipient and refund address formats, unknown chains, and malformed asset ids. |
| `ValueError` | | `toConfidentialBalance` is set with `toTokenAmount`, a swap type other than `EXACT_INPUT`, `confidential: false`, or a `recipient` other than the owner id. |
| `ValueError` | | `fromConfidentialBalance` is set with more than one of `fromTokenAmount`, `toTokenAmount` and `useMaxAmount`, with `useMaxAmount` (`quoteSwidge` only: a preview reads no balance), with `FLEX_INPUT` or a swap type that does not match the amount option (`EXACT_OUTPUT` needs `toTokenAmount`), `confidential: false`, `fromChain` or `refundAddress`; a withdraw without `toChain` or `recipient`; a `fromToken` that is not a 1Click asset id; a private swap whose `toToken` is not an asset id without `toChain`, whose `recipient` is not the owner id, or whose tokens are the same asset (section 11.10). |
| `OneClickRequestError` | | 1Click rejects the request (unsupported pair, amount too low, invalid recipient, app fees above its cap). |
| `InvalidTokenError` | | The from or to token is not listed by 1Click on its chain. |
| `QuoteVerificationError` | `INVALID_RESPONSE` | The quote is malformed. |
| `QuoteVerificationError` | `INVALID_SIGNATURE` | The quote is unsigned or its signature does not verify. |
| `QuoteVerificationError` | `QUOTE_MISMATCH` | The echoed request or the quoted amounts do not match the request. |
| `ConfidentialSwapError` | `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED` | 1Click refuses a confidential quote. |
| `ConfidentialSwapError` | `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`, `CONFIDENTIAL_AUTHENTICATION_REQUIRED` | `toConfidentialBalance` or `fromConfidentialBalance` is set with a `quoteProvider`, or without `apiKey` or `baseUrl`. No request. |
| `ConfidentialSwapError` | `CONFIDENTIAL_OWNER_UNSUPPORTED` | `toConfidentialBalance` or `fromConfidentialBalance` is set, `confidentialBalance.owner` is not, and the account cannot own a NEAR Confidential Balance. No request. |
| `ConfidentialSwapError` | `CONFIDENTIAL_NOT_OWNER` | `fromConfidentialBalance` is set, `confidentialBalance.owner` is set, and the bound account is not that owner (11.1.1). No request. |
| `ConfidentialSwapError` | `CONFIDENTIAL_SESSION_REQUIRED` | `toConfidentialBalance` or `fromConfidentialBalance` is set and 1Click requires user authentication for the quote. |
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails (network, timeout, 401, 403, 429, 5xx, malformed body). |
| `ProviderError` | `QUOTE_PROVIDER_ERROR` | The configured `quoteProvider` throws (other than a confidentiality refusal). |
| `ProviderError` | `CHAIN_ID_READ_FAILED` | An EVM account's provider fails to return its chain id. |
| `ProviderError` | (wallet's own) | The wallet fails the fee estimate with a provider error; passed through unchanged. |
| `ProviderError` | `BALANCE_READ_FAILED`, `NETWORK_FEE_ESTIMATE_FAILED` | `useMaxAmount` is set and the wallet fails to read the balance or to estimate the gas reserve with an untyped error (`cause` holds it). |
| `ProviderRequiredError` | | The wallet account is not connected to a provider (the wallet's error, passed through). |
| `SwidgeError` | `COULD_NOT_MET_THRESHOLD` | The quoted minimum output is below `minAmountOut`. |
| `SwidgeError` | `INSUFFICIENT_BALANCE`, `INSUFFICIENT_TOKEN_BALANCE` | `useMaxAmount` is set and the max. amount is zero or the balance does not cover the gas reserve. |
| `SwidgeError` | `POLICY_VIOLATION` | A wallet policy denies the fee estimate; the policy error is the `cause`. |
| `SwidgeError` | `ACCOUNT_DISPOSED` | The account has been disposed and refuses the fee estimate; the wallet's error is the `cause`. |
| `SwidgeError` | `NETWORK_FEE_ESTIMATE_FAILED` | `useMaxAmount` is set and the wallet fails the gas reserve estimate with a transaction or transfer error (`cause`). |

### 3.3 `swidge`

```ts
swidge (options: NearIntentsSwidgeOptions, config?: SwidgeProtocolConfig): Promise<NearIntentsSwidgeResult>
```

Executes a swidge operation.

| Parameter | Type | Description |
|---|---|---|
| `options` | `NearIntentsSwidgeOptions` | Same as `quoteSwidge`. |
| `config` | `SwidgeProtocolConfig` | Optional fee caps for this call: `maxNetworkFeeBps`, `maxProtocolFeeBps` (bps of the input amount). They override the configured caps for this call. Nothing else is accepted here. |

Returns: `Promise<NearIntentsSwidgeResult>`, resolved when the deposit is broadcast, not when the swap settles.

Behaviour contract, in order:

1. Validates the options and checks the account can send (and is not disposed, when the account exposes `disposed`).
2. Checks the balance before the live quote: an account that cannot cover the input gets an error and no deposit address is created. For an exact-out swap, where the input is unknown until the quote, a non-zero balance is checked first and the exact input after the quote.
3. Requests one live quote. It is never retried.
4. Verifies the quote: signature, echoed request (assets, recipient, refund address, swap type, referral, confidentiality, deposit and recipient types, amount, slippage, app fees), amounts, deposit address format, deadline and age.
5. Checks fee caps, if any are set.
6. Checks the account holds the quoted input plus the deposit's network fee.
7. Refuses a deposit address that already received a deposit from this process.
8. Sends exactly the quote's `amountIn` to the deposit address (with the memo as a native TON comment, if the quote has a memo; any other memo is refused before sending).
9. Reports the deposit's on-chain transaction hash to 1Click. A failed report does not throw: the result has `depositSubmitted: false` and `depositSubmitError`.

Further guarantees:

- With `useMaxAmount: true`, the input is `getMaxSwidgeAmount({ fromToken, fromChain })`. If the balance or gas no longer covers the quote at step 6, the max. amount is computed again and the swidge is quoted once more (`requoted: true`, `initialFromTokenAmount`). A second shortfall throws.
- Only an on-chain transaction hash (`hashType: 'transaction'`) is reported to 1Click and listed in `transactions`. ERC-4337 and Tron gas-free wallets return an operation id; then `depositSubmitted` is false, `depositSubmitError.reason` is `NOT_A_CHAIN_TX_HASH`, and the caller may report the on-chain hash later with `reportDepositTransaction`.
- An error raised after the deposit send started carries `id` and `depositAddress` (see `DepositErrorDetails`, section 6.5), so the caller can check `getSwidgeStatus(error.id)` before requesting a new quote.
- Keyless quotes are public only (section 4.3). The quote and deposit-report requests are never retried.
- With `toConfidentialBalance: true`, the swidge is a shield into the bound account's NEAR Confidential Balance (section 11.8): the same steps 1 to 9, with the shield checks before step 2 and a shield quote at step 3.
- With `fromConfidentialBalance: true`, the swidge is a spend from the bound account's NEAR Confidential Balance, executed as a signed intent instead of steps 2, 6, 8 and 9: a fresh balance read, one live quote, the deposit address marked used, then generate-intent, the payload check, `account.sign` and submit-intent, each once (section 11.10). The result has no `hash`, `transactions: []`, `hashType: 'intent'` and `intentHash`.

Throws:

| Error | Reason | When |
|---|---|---|
| `AccountRequiredError` | | No account able to send transactions is bound; for a spend, no account able to sign. |
| `DisposalError` | | The account has been disposed. Checked before any request when the account exposes `disposed` (and again before a spend's signature); otherwise the wallet's error passes through unchanged. |
| `ValueError` | | The swidge options are not valid. |
| `ValueError` | | `toConfidentialBalance` is set with `toTokenAmount`, a swap type other than `EXACT_INPUT`, `confidential: false`, or a `recipient` other than the owner id. |
| `ValueError` | | `fromConfidentialBalance` is set with options a spend refuses (as for `quoteSwidge`, except that `swidge` accepts `useMaxAmount`: the whole balance of `fromToken`). No request, or only the token list. |
| `ValueError` | | The deposit needs a memo the account cannot attach. |
| `ValueError` | | The account can only send tokens and `fromToken` is the native token (TON gasless, Tron gas-free). |
| `OneClickRequestError` | | 1Click rejects the request. |
| `InvalidTokenError` | | The from or to token is not listed by 1Click on its chain. |
| `QuoteVerificationError` | `INVALID_RESPONSE`, `INVALID_SIGNATURE`, `QUOTE_MISMATCH`, `INVALID_DEPOSIT_ADDRESS` | The live quote fails verification. Nothing is sent. |
| `ConfidentialSwapError` | see 6.2 | 1Click refuses a confidential quote. Nothing is sent. |
| `ConfidentialSwapError` | `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`, `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, `CONFIDENTIAL_OWNER_UNSUPPORTED` | `toConfidentialBalance` or `fromConfidentialBalance` is set with a `quoteProvider`, without `apiKey` or `baseUrl`, or (with no `confidentialBalance.owner`) with an account that cannot own a NEAR Confidential Balance. No request. |
| `ConfidentialSwapError` | `CONFIDENTIAL_NOT_OWNER` | `fromConfidentialBalance` is set, `confidentialBalance.owner` is set, and the bound account is not that owner (11.1.1). No request. |
| `ConfidentialSwapError` | `CONFIDENTIAL_SESSION_REQUIRED` | `toConfidentialBalance` is set and 1Click requires user authentication for the quote. Nothing is sent. |
| `ConfidentialSwapError` | `CONFIDENTIAL_SESSION_REQUIRED`, `CONFIDENTIAL_SESSION_EXPIRED`, `CONFIDENTIAL_AUTH_REJECTED` | `fromConfidentialBalance` is set and the balance cannot be read with a valid session (`CONFIDENTIAL_AUTH_REJECTED` with `cacheSession: false` only), or 1Click refuses the session on the live quote. Nothing is quoted or signed. |
| `ConfidentialSwapError` | `CONFIDENTIAL_INTENT_REJECTED` | `fromConfidentialBalance` is set and the intent 1Click generated is not exactly the expected transfer (section 11.11). Nothing is signed; the deposit address stays marked used. |
| `ConfidentialSwapError` | `CONFIDENTIAL_SUBMIT_REJECTED` | `fromConfidentialBalance` is set and 1Click rejects the signed intent before publishing it: HTTP 400, 401 or 422, any message (mainnet T7: HTTP 400 `Signed intent simulation failed`). `outcome: 'rejected'`: not executed, will not execute, nothing spent. `rejectedBy: 'intent'` (400, 422): a new quote is safe. `rejectedBy: 'auth'` (401): 1Click refused the API key or session, so it did not accept the intent; the message says to fix the credentials before a new quote. Has the `IntentErrorDetails` and the 1Click `status`, `apiMessage` and `correlationId`. `waitForConfidentialSettlement(error)` returns `NOT_EXECUTED` after one read (section 11.10). |
| `SwidgeError` | `SPEND_IN_PROGRESS` | `fromConfidentialBalance` is set and another spend from the same NEAR Confidential Balance (same owner id) is in progress in this process. No request. |
| `QuoteVerificationError` | `INVALID_RESPONSE` | `fromConfidentialBalance` is set and the live quote has a deposit memo. Nothing is signed. |
| `QuoteExpiredError` | `QUOTE_EXPIRED`, `QUOTE_STALE` | The quote is past its deadline or older than `maxQuoteAgeMs` (for a spend, checked again after generate-intent, before the signature). Nothing is sent. |
| `QuoteAlreadyUsedError` | `QUOTE_ALREADY_USED` | A deposit was already sent (or, for a spend, an intent prepared) to this deposit address in this process. Nothing is sent. |
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails (for a spend: the balance read, the quote or generate-intent; nothing is signed). |
| `ProviderError` | `INTENT_OUTCOME_UNKNOWN` | `fromConfidentialBalance` is set and the submission of the signed intent fails in a way that does not tell whether 1Click executed it: a timeout, a network error, a 5xx or any HTTP status other than 400, 401 and 422, or a malformed answer (`cause`). `outcome: 'unknown'`. Has `id`, `depositAddress`, `intentDeadline`, `correlationId`, `quoteResponse`, `confidentialBalanceBefore` (`IntentErrorDetails`), `support` and `supportText()` (section 6.6); 1Click may still execute the intent until `intentDeadline`. Pass the error to `waitForConfidentialSettlement`; if it stays unresolved, open a ticket at `https://near.com/support`. |
| `ProviderError` | `INTENT_SIGN_FAILED` | `fromConfidentialBalance` is set and the wallet fails to sign the intent, or returns a signature in an unexpected format. Nothing is submitted. |
| `ProviderError` | `NONCE_SALT_READ_FAILED` | `fromConfidentialBalance` is set with `cacheSession: false` and without `nonceSalt`, and the sign-in of the balance read cannot read the current salt of `intents.near` (11.2). Nothing is signed or quoted. |
| `ProviderError` | `QUOTE_PROVIDER_ERROR` | The `quoteProvider` throws. |
| `ProviderError` | `CHAIN_ID_READ_FAILED` | An EVM account's provider fails to return its chain id. |
| `ProviderError` | `BALANCE_READ_FAILED`, `NETWORK_FEE_ESTIMATE_FAILED` | The wallet fails to read a balance or estimate the network fee with an error that is not a WDK error (`cause`), or returns no fee estimate. WDK errors the base contract declares pass through unchanged. |
| `ProviderError` | `DEPOSIT_OUTCOME_UNKNOWN` | The deposit send fails with an error that does not tell whether it was broadcast (for example a timeout), or with a wallet error that cannot carry `id` and `depositAddress` (a frozen error, kept as `cause`). Has `id`, `depositAddress`, `outcome: 'unknown'`, `support` and `supportText()` (section 6.6). A wallet `ProviderError` of the deposit send passes through with the same fields. |
| `ProviderRequiredError` | | The wallet account is not connected to a provider (passed through). |
| `SwidgeError` | `COULD_NOT_MET_THRESHOLD` | The quoted minimum output is below `minAmountOut`. |
| `SwidgeError` | `INSUFFICIENT_TOKEN_BALANCE` | The token balance does not cover the input; for a spend, the fresh read of the NEAR Confidential Balance holds less than the input (no quote is requested). |
| `SwidgeError` | `INSUFFICIENT_BALANCE` | The native balance does not cover the input (native send) or the gas. |
| `SwidgeError` | `POLICY_VIOLATION` | A wallet policy denies a wallet call; the policy error is the `cause`. |
| `SwidgeError` | `NETWORK_FEE_ESTIMATE_FAILED` | The wallet fails a fee estimate with a transaction or transfer error (`cause`). |
| `SwidgeError` | `DEPOSIT_SEND_FAILED` | The wallet refuses the deposit with a transaction or transfer error (`cause`): the deposit was not made. Has `id` and `depositAddress`. |
| `MaximumFeeExceededError` | | A fee cap is set and the capped fee exceeds it. |
| `MaximumFeeExceededError` | | A fee cap is set and a capped fee in another token than the input cannot be priced (1Click has no USD price for it). |
| `MaximumFeeExceededError` | | `maxNetworkFeeBps` is set and the wallet returns no network fee estimate to check against. |
| `MaximumFeeExceededError` | | The wallet's own fee cap refuses the deposit (passed through). |

### 3.4 `getMaxSwidgeAmount`

```ts
getMaxSwidgeAmount (options: MaxSwidgeAmountOptions): Promise<bigint>
```

Computes the max. amount of a token the bound account can swidge. When the network fee is paid from that token (native gas on a native send, or a gasless account paying its fee in the same token), it is the balance minus the fee estimate times the fee multiplier, never negative. Otherwise it is the full balance. Works with read-only accounts. Makes no quote request.

| Parameter | Type | Description |
|---|---|---|
| `options` | `MaxSwidgeAmountOptions` | The source token, and optionally the source chain and fee multiplier. |

Returns: `Promise<bigint>`, the max. amount in base units.

Throws:

| Error | Reason | When |
|---|---|---|
| `ReadOnlyAccountRequiredError` | | No account is bound. |
| `ValueError` | | `feeMultiplier` is not between 1 and 100. |
| `ValueError` | | The source chain cannot be determined, is not listed by 1Click, is not a supported source chain, or does not match the account's chain family. |
| `ValueError` | | The account can only send tokens and `fromToken` is the native token. |
| `ValueError` | | `fromToken` is empty, blank or a malformed 1Click asset id. |
| `InvalidTokenError` | | The token is not listed by 1Click on the source chain. |
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails to return the token list. |
| `ProviderError` | `CHAIN_ID_READ_FAILED` | An EVM account's provider fails to return its chain id. |
| `ProviderError` | `BALANCE_READ_FAILED`, `NETWORK_FEE_ESTIMATE_FAILED` | The wallet fails to read the balance or estimate the gas reserve with an error that is not a WDK error (`cause`), or returns no fee estimate. |
| `ProviderRequiredError` | | The wallet account is not connected to a provider (passed through). |
| `SwidgeError` | `INSUFFICIENT_BALANCE` | The balance does not cover the gas reserve estimate. |
| `SwidgeError` | `POLICY_VIOLATION` | A wallet policy denies the call (`cause`). |
| `SwidgeError` | `ACCOUNT_DISPOSED` | The account has been disposed (`cause`). |
| `SwidgeError` | `NETWORK_FEE_ESTIMATE_FAILED` | The wallet fails with a transaction or transfer error (`cause`). |

### 3.5 `getSwidgeStatus`

```ts
getSwidgeStatus (id: string, options?: NearIntentsSwidgeStatusOptions): Promise<NearIntentsSwidgeStatusResult>
```

Retrieves the current status of an in-flight swidge.

| Parameter | Type | Description |
|---|---|---|
| `id` | `string` | The swidge id returned by `swidge`: the deposit address, or `'<address>#<memo>'`. |
| `options` | `NearIntentsSwidgeStatusOptions` | Optional `fromChain` and `toChain` hints that label the transactions (default: the chains of the quoted assets), and `confidential: true` to mark an id as a NEAR Confidential Balance shield or spend this process did not quote (default: false). |

NEAR Confidential Balance shields and spends: 1Click shows their status only with the owner's session next to the API key (observed live on mainnet, 2026-12-17; not in the 1Click OpenAPI; section 11.16). For an id this process quoted as a shield or spend, or with `confidential: true`, the account's valid cached session goes with the request as `Authorization: Bearer`, and the status maps as above. The token is renewed without a signature near its expiry, and once after a 401 (the status is then asked again), as 11.2.1 says. Without a session 1Click answers 404, which throws `ConfidentialStatusUnavailableError` (a `NoSuchElementError`, `sessionSent: false`, with `reauth`, 11.2.2) instead of a plain `NoSuchElementError`; a 404 or 403 with the session, or a 401 after the renewal (the session is dropped, `reauth` set), throws it with `sessionSent: true`. No new session is signed for a status read.

Returns: `Promise<NearIntentsSwidgeStatusResult>`.

Status mapping (1Click status to `status`). The 1Click OpenAPI (`GetExecutionStatusResponse.status`, the copy of 2026-12-17) lists exactly these seven values; `rawStatus` always keeps the 1Click value.

| 1Click status | `status` | Final for `waitForCompletion` | What the result carries |
|---|---|---|---|
| `PENDING_DEPOSIT` | `pending`; `expired` once the quote deadline has passed (`derived: true`) | `expired` only | The quote fields. For a spend 1Click rejected (T7), `PENDING_DEPOSIT` is what stays. |
| `KNOWN_DEPOSIT_TX` | `pending` | no | The deposit transaction, if listed. |
| `PROCESSING` | `pending` | no | The transactions so far. |
| `INCOMPLETE_DEPOSIT` | `action-required` | returns by default (`returnOnActionRequired`) | `actionRequired`: `requiredAmount`, `depositedAmount`, `shortfall`, `deadline`, `depositAddress`, `depositMemo`. Top up the shortfall before the deadline, or 1Click refunds the deposit. The module never tops up on its own. |
| `SUCCESS` | `completed` | yes | The source and destination transactions. |
| `REFUNDED` | `refunded` | yes | `refundedAmount` (base units of the origin asset) and `refundReason` when 1Click gives them (`DEPOSIT_BELOW_MIN_AMOUNT_IN` derived for a FLEX_INPUT deposit below `minAmountIn` refunded without a reason). 1Click has no refund transaction field: a refund transfer, if listed, is in the origin-chain transactions; a spend's refund goes back into the balance. |
| `FAILED` | `failed` | yes | `support` and `supportText()` (section 6.6): 1Click handles failed swaps by hand ("Deposits with a FAILED status are currently handled manually", NEAR Intents FAQ). |
| any other value | `pending` | no (until `timeoutMs`) | `rawStatus` with the new value. Never read as final. |

The base statuses `cancelled`, `refund-pending` and `partial` are never returned. `expired` is the only derived status; it is not a 1Click state. A live underpaid deposit shows `INCOMPLETE_DEPOSIT`, then `REFUNDED` once 1Click refunds it (`waitForCompletion` with `returnOnActionRequired: false` follows it to `refunded`).

Transport: the status request is a GET, retried by the client on HTTP 408, 429 (honouring `Retry-After`, at most 5 s) and 5xx, a timeout or a network error, `retries` times with exponential backoff from `retryDelayMs`. A body that is not JSON, or has no string `status`, is `OneClickApiError` `INVALID_RESPONSE` (fail closed: never a status). An answer for another swap is malformed too (decision of 2026-12-18): one whose `quoteResponse.quote.depositAddress` names another address than the id's (a `0x` hex address may differ in letter case only), or, when the id has a memo, whose `quoteResponse.quote.depositMemo` names another memo. It is read again within the same GET retries, and if every attempt answers so, `OneClickApiError` `INVALID_RESPONSE` with the message `... returned a malformed response: it is for the deposit address '<named>', not '<asked>'.` (or `deposit memo`). It is never mapped, so it can never report another swap as final. A field the answer does not name is not compared. Nothing is ever resubmitted from a status read.

Throws:

| Error | Reason | When |
|---|---|---|
| `ValueError` | | The id is empty or blank, or has a memo separator with an empty address or memo. |
| `NoSuchElementError` | | 1Click knows no swidge with this id (common right after a deposit). |
| `ConfidentialStatusUnavailableError` (a `NoSuchElementError`) | | 1Click gives no status for a shield or spend (see above). Has `id`, `sessionSent` and, when a sign-in would help, `reauth` (11.2.2); the message then says to call `ensureConfidentialSession()` on that account, and it always names `waitForConfidentialSettlement`. |
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails to return the status. |
| `OneClickApiError` (a `ProviderError`) | `INVALID_RESPONSE` | Every answer, after the GET retries, is for another deposit address, or another deposit memo than the id's (see Transport). |

### 3.6 `waitForCompletion`

```ts
waitForCompletion (id: string, options?: WaitForCompletionOptions): Promise<NearIntentsSwidgeStatusResult>
```

Polls the status of a swidge until it is final (`completed`, `refunded`, `failed`, `expired`) or, by default, `action-required`.

| Parameter | Type | Description |
|---|---|---|
| `id` | `string` | The swidge id returned by `swidge`. |
| `options` | `WaitForCompletionOptions` | Interval, timeout, abort signal, grace period, listener and chain hints (each defaults as in section 5.6). |

Returns: `Promise<NearIntentsSwidgeStatusResult>`, the last polled status: a final one, or `action-required` when `returnOnActionRequired` is true.

Behaviour contract:

- An unknown id counts as pending for `notFoundGraceMs`, since 1Click may not have seen the deposit yet. A `ConfidentialStatusUnavailableError` (a shield or spend without a usable session, section 3.5) is thrown at once, without the grace; with the owner's session, a shield or spend is polled like a public swap.
- Transient API failures (network errors, timeouts, HTTP 429 and 5xx) are retried by the client with backoff, then polled through until `timeoutMs`. Any other API error (a 401, a malformed body, an answer for another deposit address or memo after the client's retries, section 3.5) is thrown at once: it never ends the wait as final.
- `signal` also ends a status request in flight and its retry backoff: the wait throws `WaitAbortedError` at once, without waiting for `timeoutMs` of the client.
- A shield or spend is read with the owner's cached session, looked up on every poll (a sign-in during the wait is picked up). The wait never signs: an expired or refused session ends it with `ConfidentialStatusUnavailableError`.
- `onStatus` is called with every polled status. An error it throws stops the wait with that error.
- On timeout, the `TimeoutError` carries `support` and `supportText()` (section 6.6) with the id and the last status read.

Throws:

| Error | Reason | When |
|---|---|---|
| `ValueError` | | The id is empty or blank, or has a memo separator with an empty address or memo. |
| `ValueError` | | `intervalMs`, `timeoutMs` or `notFoundGraceMs` is not a non-negative integer. |
| `TimeoutError` | | The swidge is not final after `timeoutMs`. Has `support` and `supportText()`; the message says to check again, then open a ticket at the support page (`supportUrl`, default `https://near.com/support`). |
| `NoSuchElementError` | | 1Click still does not know the id after `notFoundGraceMs`. |
| `ConfidentialStatusUnavailableError` (a `NoSuchElementError`) | | At once when 1Click gives no status for a shield or spend. The wait never signs; with `reauth` it also has `progress` (the last status) and `resume` (`{ method: 'waitForCompletion', args }`): call `ensureConfidentialSession()` on that account and resume, or use `waitForConfidentialSettlement`. |
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails with a non-transient error. |
| `WaitAbortedError` | | The `signal` aborts the wait; the signal's reason is the `cause`. |

### 3.7 `reportDepositTransaction`

```ts
reportDepositTransaction (id: string, txHash: string): Promise<void>
```

Reports the on-chain transaction hash of a deposit to 1Click, for deposits `swidge` could not report (ERC-4337 and Tron gas-free wallets return an operation id instead of the on-chain hash). Optional for the caller: 1Click also detects deposits at the deposit address. The request is never retried.

| Parameter | Type | Description |
|---|---|---|
| `id` | `string` | The swidge id returned by `swidge`. |
| `txHash` | `string` | The on-chain hash of the deposit transaction. |

Returns: `Promise<void>`, resolved once 1Click accepted the report.

Throws:

| Error | Reason | When |
|---|---|---|
| `ValueError` | | The id is empty or blank, or has a memo separator with an empty address or memo. |
| `ValueError` | | The transaction hash is empty or blank. |
| `OneClickRequestError` | | 1Click rejects the report. |
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails. |

### 3.8 `getSupportedChains`

```ts
getSupportedChains (): Promise<NearIntentsSupportedChain[]>
```

Retrieves the chains supported for swidge operations: the chains of the live 1Click token list, in list order. Every listed chain is a valid destination; `sourceSupported` marks the chains the module can deposit from. The token list is cached for `tokenCacheTtlMs`.

Returns: `Promise<NearIntentsSupportedChain[]>`.

Throws:

| Error | Reason | When |
|---|---|---|
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails to return the token list. |

### 3.9 `getSupportedTokens`

```ts
getSupportedTokens (options?: SwidgeSupportedTokensOptions): Promise<NearIntentsSupportedToken[]>
```

Retrieves the tokens supported for swidge operations. With `toChain`, the tokens that can be received on that chain; with only `fromChain` or `fromToken`, the tokens that can be sent from the source chain; otherwise every listed token. 1Click routes any listed token to any other, so a route filter narrows the result by chain only. Each token's `token` is the 1Click asset id, accepted by `quoteSwidge` and `swidge`.

| Parameter | Type | Description |
|---|---|---|
| `options` | `SwidgeSupportedTokensOptions` | Optional `fromChain`, `fromToken`, `toChain` filters (default: none). |

Returns: `Promise<NearIntentsSupportedToken[]>`.

Throws:

| Error | Reason | When |
|---|---|---|
| `OneClickApiError` (a `ProviderError`) | see 6.3 | The 1Click API fails to return the token list. |
| `ProviderError` | `CHAIN_ID_READ_FAILED` | An EVM account's provider fails to return its chain id. |
| `ProviderError` | `UNSUPPORTED_CHAIN` | A chain filter is unknown, `fromChain` is not a supported source chain, or the source chain cannot be determined. The `ValueError` is the `cause`. |
| `ProviderError` | `UNSUPPORTED_TOKEN` | `fromToken` is not supported on the source chain. The `InvalidTokenError` or `ValueError` is the `cause`. |

Rationale: the base contract of `getSupportedTokens` declares only `ProviderRequiredError` and `ProviderError`, so invalid filters are reported as `ProviderError` with the original error as `cause`.

### 3.10 Inherited methods

`swap`, `quoteSwap`, `bridge` and `quoteBridge` are inherited unchanged from `SwidgeProtocol`. They delegate to `swidge` and `quoteSwidge`, and the base class turns `SwidgeError` into `SwapError` or `BridgeError` with the same reason.

## 4. Configuration: `NearIntentsSwidgeProtocolConfig`

Every option is optional. Invalid values throw `ValueError` from the constructor.

| Option | Type | Default | Constraints and description |
|---|---|---|---|
| `apiKey` | `string` | none (keyless) | The 1Click partner key (JWT), sent as the `X-API-Key` header, the scheme the 1Click OpenAPI recommends (audit in 11.17). Makes the instance an authenticated path. Never exposed (section 7). |
| `baseUrl` | `string` | `'https://1click.chaindefuser.com'` | The 1Click API base url, for example the integrator's proxy that adds the key. Makes the instance an authenticated path. |
| `fetch` | `typeof fetch` | the global `fetch` | The fetch function used for every 1Click request and for the NEAR RPC salt read of a sign-in (11.2). On its own it does not make the instance an authenticated path. |
| `quoteProvider` | `QuoteProvider` | none | Fetches quotes on the integrator's backend instead of the 1Click API. Status, token and deposit-report requests still go to `baseUrl`. Makes the instance an authenticated path. |
| `appName` | `string` | none | The 1Click referral becomes `'<appname>-tether-wdk'` (default `'tether-wdk'`). Lowercased, other characters replaced by `-`, cut to 46 characters. A value with no letters or digits throws `ValueError`. `'your-app-name'` counts as unset. |
| `appFees` | `AppFeeOption[]` | none | App fees charged on every swidge. Each `fee` is an integer from 0 (bps); each `recipient` is not blank. The total is at most 475 bps keyless and 500 bps on an authenticated path. |
| `fromChain` | `string \| number` | detected from the account | The source chain (WDK name, 1Click chain id or EVM chain id). |
| `defaultSlippage` | `number` | `0.01` (1%) | Slippage tolerance as a decimal, from 0 to below 1. |
| `deadlineMs` | `number` | 30 minutes; 2 hours for Bitcoin-family source chains | How long the deposit address of a live quote accepts deposits. A positive integer. For a spend from the NEAR Confidential Balance, 1Click adds 72 hours to the requested deadline and writes the result into the intent (11.11). |
| `quoteWaitingTimeMs` | `number` | the 1Click default | How long 1Click waits for solver quotes. A non-negative integer. |
| `confidential` | `boolean` | `true` on an authenticated path, `false` keyless | `true` for confidential (`'basic'`) swaps, `false` for public ones. |
| `swapType` | `'EXACT_INPUT' \| 'FLEX_INPUT'` | `'EXACT_INPUT'` | The swap type of swidges with `fromTokenAmount`. |
| `timeoutMs` | `number` | `15000` | Timeout of every 1Click request, and the time budget of the whole NEAR RPC salt read of a sign-in (all urls and retries). A non-negative integer. Quotes add `quoteWaitingTimeMs`. |
| `retries` | `number` | `2` | Max. retries of a failed GET request. A non-negative integer. Quote and deposit-report requests are never retried. |
| `retryDelayMs` | `number` | `300` | Base delay of the exponential retry backoff, and the wait before the one retry of a NEAR RPC url in the salt read (capped at 1 second). A non-negative integer. |
| `tokenCacheTtlMs` | `number` | `600000` (10 min) | How long the 1Click token list is cached. A non-negative integer. |
| `maxNetworkFeeBps` | `number \| bigint` | no cap | Max. network fee of a swidge, in bps of the input amount. Can be overridden per `swidge` call. |
| `maxProtocolFeeBps` | `number \| bigint` | no cap | Max. protocol fee of a swidge, in bps of the input amount. Can be overridden per `swidge` call. |
| `quoteSigningPublicKey` | `string` | `DEFAULT_QUOTE_SIGNING_PUBLIC_KEY` | The 1Click quote signing key, `'ed25519:<base58>'`. Lets integrators follow a key rotation without a release. |
| `maxQuoteAgeMs` | `number` | `120000` (2 min) | Max. age of a live quote when its deposit is sent, or when the intent of a spend from the NEAR Confidential Balance is signed. A positive integer. For a spend this, not the intent deadline, protects the quoted price (11.11). |
| `maxAmountFeeMultiplier` | `number` | `1.5` | The multiple of the network fee estimate a max. send keeps for gas. From 1 to 100. |
| `confidentialBalance` | `NearIntentsConfidentialBalanceConfig` | every field at its default | The NEAR Confidential Balance settings (section 11.3): `sessionDeadlineMs` (an integer from 1 to 3600000, default 300000), `nonceSalt` (8 hex characters, default: the current salt read from `intents.near`), `nearRpcUrl` (an https url or a list of 1 to 5, default `['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org']`), `cacheSession` (default `true`), `maxIntentLifetimeMs` (an integer from 1 to 345600000, default 345600000), `verifyingContracts` (one or both of `intents.near` and `intents.far`, default both; an empty list throws `ValueError`), `owner` (the one owner of the wallet's balance, from `resolveConfidentialOwner`, section 11.1.1; default: the bound account). |
| `supportUrl` | `string` | `'https://near.com/support'` | The support page every uncertain outcome points to: `support.url`, `supportText()` and the error messages (section 6.6). An https url without credentials, else `ValueError`. |

### 4.1 Per-call options

`swidge(options, config)` accepts only the base `SwidgeProtocolConfig` (`maxNetworkFeeBps`, `maxProtocolFeeBps`) as `config`. Per-call values win over the constructor values. Per-call `confidential`, `swapType` and `fromChain` live in the swidge options (section 5.3) and win over the configuration.

### 4.2 Authentication setups

| Setup | Options | Where the key lives |
|---|---|---|
| Proxy (recommended for client apps) | `baseUrl` | on the integrator's proxy |
| Backend quotes | `quoteProvider` | on the integrator's backend; the device still verifies and sends |
| Local key | `apiKey` | in the host's config (extractable in a client app) |
| Keyless (prototyping only) | none | nowhere |

`quoteProvider` contract: it receives the complete request body (referral and all fields already set) and must resolve with the 1Click response unchanged, including `signature` and `timestamp`. To report a failure it throws an error carrying the HTTP `status` and the 1Click `message`; a confidentiality 401 becomes `ConfidentialSwapError`, anything else `ProviderError` with reason `QUOTE_PROVIDER_ERROR`.

### 4.3 Keyless restrictions

- Confidential swaps are not available: the default is public, and `confidential: true` throws `ConfidentialSwapError` (`CONFIDENTIAL_AUTHENTICATION_REQUIRED`).
- App fees total at most 475 bps.

## 5. Types

### 5.1 `AppFeeOption`

An app fee to charge on every swidge, as configured.

| Field | Type | Description |
|---|---|---|
| `recipient` | `string` | The NEAR Intents account that receives the fee (not blank). |
| `fee` | `number \| bigint` | The fee in bps of the input amount (an integer from 0). |

### 5.2 `AppFee`

An app fee as sent to and returned by 1Click.

| Field | Type | Description |
|---|---|---|
| `recipient` | `string` | The NEAR Intents account that receives the fee. |
| `fee` | `number` | The fee in bps of the input amount (an integer from 0). |

### 5.3 Swidge options

```ts
type NearIntentsSwidgeOptions =
  SwidgeCommonOptions &
  (SwidgeExactInOptions | SwidgeExactOutOptions | NearIntentsSwidgeMaxAmountOptions) &
  NearIntentsSwidgeExtraOptions
```

Exactly one amount option is given: `fromTokenAmount` (exact-in), `toTokenAmount` (exact-out) or `useMaxAmount: true` (max. send).

Base fields (`SwidgeCommonOptions`, `SwidgeExactInOptions`, `SwidgeExactOutOptions`, from WDK):

| Field | Type | Description |
|---|---|---|
| `fromToken` | `string` | The source token: `'native'`, a contract address or a 1Click asset id. |
| `toToken` | `string` | The destination token: `'native'`, a contract address or a 1Click asset id. |
| `toChain` | `string \| number` | The destination chain (default: the source chain). |
| `recipient` | `string` | The address that receives the output (default: the account's address). Must be valid on the destination chain. |
| `refundAddress` | `string` | The address that receives refunds on the source chain (default: the account's address). Required without an account. |
| `slippage` | `number` | Slippage as a decimal (default: `defaultSlippage`). |
| `minAmountOut` | `number \| bigint` | The min. acceptable output; a quote whose guaranteed output is lower throws `SwidgeError` `COULD_NOT_MET_THRESHOLD`. |
| `fromTokenAmount` | `number \| bigint` | Exact-in: the input amount. |
| `toTokenAmount` | `number \| bigint` | Exact-out: the output amount. |

`NearIntentsSwidgeMaxAmountOptions`:

| Field | Type | Description |
|---|---|---|
| `useMaxAmount` | `true` | Spends the max. amount of `fromToken` (see `getMaxSwidgeAmount`). Needs a bound account. |
| `fromTokenAmount` | `never` | Not applicable. |
| `toTokenAmount` | `never` | Not applicable: a max. send is exact-in. |

`NearIntentsSwidgeExtraOptions`:

| Field | Type | Description |
|---|---|---|
| `fromChain` | `string \| number` | The source chain (default: the `fromChain` configuration, else detected from the account). |
| `swapType` | `NearIntentsSwapType` | `'FLEX_INPUT'` needs `fromTokenAmount`; `'EXACT_INPUT'` and `'EXACT_OUTPUT'` must match the amount option (default: the `swapType` configuration with `fromTokenAmount`, `'EXACT_OUTPUT'` with `toTokenAmount`). |
| `confidential` | `boolean` | `true` for a confidential (`'basic'`) swap, `false` for a public one (default: the `confidential` configuration). |
| `toConfidentialBalance` | `boolean` | `true` to deliver the output into a NEAR Confidential Balance instead of an address on `toChain`: a shield into the bound account's balance (section 11.8; exact-in with `fromTokenAmount` or `useMaxAmount`, `recipient` unset or the owner id), or with `fromConfidentialBalance` a private swap inside the balance (section 11.10) or a private send to another owner id (section 11.13). Needs `apiKey` or `baseUrl` (default: `false`). |
| `fromConfidentialBalance` | `boolean` | `true` to spend from the bound account's NEAR Confidential Balance with a signed intent instead of a chain send (section 11.10). `fromToken` is the 1Click asset id the balance holds. Without `toConfidentialBalance` it is a withdraw to `recipient` on `toChain` (both required). Exact-in, exact-out, or on `swidge` the whole balance of `fromToken` with `useMaxAmount` (section 11.12); not `FLEX_INPUT`. Needs `apiKey` or `baseUrl`; `fromChain` and `refundAddress` do not apply (default: `false`). |
| `toIntentsBalance` | `boolean` | Not supported: `true` throws `ValueError` before any request (section 11.14). |
| `allowUnchecksummedRecipient` | `boolean` | `true` to allow a private send to another owner's `0x` id in one letter case, which carries no EIP-55 checksum, so a typo cannot be detected; a wrong id loses the funds (section 11.13, default: `false`). |

### 5.4 `MaxSwidgeAmountOptions`

| Field | Type | Description |
|---|---|---|
| `fromToken` | `string` | The source token: `'native'`, a contract address or a 1Click asset id. |
| `fromChain` | `string \| number` | Optional source chain (default: the `fromChain` configuration, else detected from the account). |
| `feeMultiplier` | `number` | Optional multiple of the fee estimate kept for gas, from 1 to 100 (default: `maxAmountFeeMultiplier`). |

### 5.5 Enumerated string types

| Type | Values | Meaning |
|---|---|---|
| `NearIntentsSwapType` | `'EXACT_INPUT' \| 'EXACT_OUTPUT' \| 'FLEX_INPUT'` | Exact input amount; exact output amount; any deposit from `minAmountIn` up is swapped. `ANY_INPUT` is not supported. |
| `NearIntentsConfidentiality` | `'basic' \| 'public'` | Confidential settlement inside NEAR Intents, or public. |
| `NetworkFeeMode` | `'native' \| 'token' \| 'sponsored'` | How the account pays the deposit's network fee: the chain's gas token, a token (gasless account), or a sponsor (also a spend from a NEAR Confidential Balance, which costs the account no network fee). |
| `DepositHashType` | `'transaction' \| 'user-operation' \| 'gasfree-transfer' \| 'intent'` | What a result's `hash` identifies: an on-chain transaction, an ERC-4337 UserOperation, or a Tron gas-free relay transfer; `'intent'` for a spend from a NEAR Confidential Balance, which has no `hash` (see `intentHash`). |

### 5.6 `WaitForCompletionOptions`

| Field | Type | Default | Description |
|---|---|---|---|
| `intervalMs` | `number` | `5000` | Polling interval. A non-negative integer. |
| `timeoutMs` | `number` | `3600000` (1 h) | How long to wait for a final status. A non-negative integer. |
| `signal` | `AbortSignal` | none | Stops the wait with `WaitAbortedError`. |
| `notFoundGraceMs` | `number` | `120000` (2 min) | How long an unknown id counts as pending. A non-negative integer. |
| `returnOnActionRequired` | `boolean` | `true` | Return on `action-required`; `false` keeps polling until a final status. |
| `onStatus` | `SwidgeStatusListener` | none | Called with every polled status. |
| `statusOptions` | `NearIntentsSwidgeStatusOptions` | none | Chain hints (and `confidential`) passed to every `getSwidgeStatus` call. |

`SwidgeStatusListener`: `(status: NearIntentsSwidgeStatusResult) => void`. An error it throws stops the wait with that error.

`NearIntentsSwidgeStatusOptions`: `SwidgeStatusOptions & NearIntentsSwidgeStatusExtraOptions`. `NearIntentsSwidgeStatusExtraOptions`: `confidential?: boolean` (default `false`), true if the id is a NEAR Confidential Balance shield or spend this process did not quote, so that the account's session goes with the request and a 1Click 404 throws `ConfidentialStatusUnavailableError`.

### 5.7 `NetworkFeeEstimate`

`NetworkFeeEstimateAvailable | NetworkFeeEstimateUnavailable`: whether a quote's `fees` include the deposit's network fee.

`NetworkFeeEstimateAvailable`:

| Field | Type | Description |
|---|---|---|
| `available` | `true` | `fees` has a `network` item. |

`NetworkFeeEstimateUnavailable`:

| Field | Type | Description |
|---|---|---|
| `available` | `false` | `fees` has no `network` item. |
| `reason` | `'INSUFFICIENT_BALANCE' \| 'ESTIMATE_FAILED' \| 'UNSUPPORTED'` | The balance cannot pay the simulated deposit; the simulated deposit failed with a revert or a transaction or transfer error; or no account is bound, the wallet returned no fee, or the quote spends from a NEAR Confidential Balance (no chain transaction, no network fee). |
| `cause` | `unknown` | The wallet's error, for `INSUFFICIENT_BALANCE` and `ESTIMATE_FAILED`. |

### 5.8 `NearIntentsSwidgeQuote`

`SwidgeQuote & NearIntentsSwidgeQuoteExtras`.

Base fields (`SwidgeQuote`): `fromTokenAmount: bigint` (input; for exact-out the max. input), `toTokenAmount: bigint` (estimated output), `toTokenAmountMin: bigint` (guaranteed output after slippage), `fees: SwidgeFee[]` (`network`, `protocol`, one `affiliate` item per app fee), `estimatedDuration?: number` (seconds), `expiry?: number` (unix seconds), `priceImpact?: number` (not set by this module).

`NearIntentsSwidgeQuoteExtras`:

| Field | Type | Description |
|---|---|---|
| `minAmountIn` | `bigint` | The smallest deposit 1Click swaps. |
| `swapType` | `NearIntentsSwapType` | The swap type of the quote. |
| `confidential` | `boolean` | True if the swap is confidential (`'basic'`). |
| `confidentiality` | `NearIntentsConfidentiality` | The confidentiality mode of the quote. |
| `networkFeeMode` | `NetworkFeeMode` | How the account pays the deposit's network fee. |
| `appFeesEchoed` | `AppFee[]` | The app fees as 1Click returned them (empty if none). |
| `networkFeeEstimate` | `NetworkFeeEstimate` | Whether `fees` includes the network fee, and why not. |
| `correlationId` | `string` (optional) | The 1Click correlation id, for support requests. |

### 5.9 `NearIntentsSwidgeResult`

`SwidgeResult & NearIntentsSwidgeResultExtras`.

Base fields (`SwidgeResult`): `id: string` (the swidge id), `hash?: string` (the deposit hash), `fees: SwidgeFee[]`, `transactions?: SwidgeTransaction[]` (the source deposit, only when `hashType` is `'transaction'`), `fromTokenAmount: bigint` (the amount sent), `toTokenAmount: bigint` (expected output), `toTokenAmountMin?: bigint`.

`NearIntentsSwidgeResultExtras`:

| Field | Type | Description |
|---|---|---|
| `depositAddress` | `string` | The deposit address the input was sent to. |
| `depositMemo` | `string` (optional) | The memo the deposit carried, if the quote had one. |
| `swapType` | `NearIntentsSwapType` | The swap type of the quote. |
| `minAmountIn` | `bigint` | The smallest deposit 1Click swaps; a smaller deposit is refunded. |
| `confidential` | `boolean` | True if the swap is confidential. |
| `confidentiality` | `NearIntentsConfidentiality` | The confidentiality mode. |
| `networkFeeMode` | `NetworkFeeMode` | How the account paid the network fee. |
| `appFeesEchoed` | `AppFee[]` | The app fees as 1Click returned them (empty if none). |
| `hashType` | `DepositHashType` | What `hash` identifies; `'intent'` for a spend. |
| `depositSubmitted` | `boolean` | True if the deposit was reported to 1Click: the deposit hash, or for a spend the signed intent (`POST /v0/submit-intent`). |
| `depositSubmitError` | `ProviderError \| ValueError` (optional) | Why the hash was not reported. Reason `MISSING_TX_HASH`, `NOT_A_CHAIN_TX_HASH`, or a `OneClickApiError` reason; a rejected report is a `OneClickRequestError`. Never set for a spend (a failed submission throws). |
| `intentHash` | `string` (optional) | For a spend only: the hash of the signed intent 1Click accepted. |
| `confidentialBalanceBefore` | `ConfidentialBalanceEntry[]` (optional) | For a spend only: the amounts of the origin and destination tokens in the fresh balance read taken before the live quote (0 for a token it did not hold). `waitForConfidentialSettlement` compares with it. |
| `correlationId` | `string` (optional) | The 1Click correlation id: of the quote, or for a spend of the intent submission. |
| `quoteSignature` | `string` | The 1Click signature of the quote. |
| `quoteResponse` | `OneClickQuoteResponse` | The verified 1Click quote response. |
| `expiry` | `number` | Unix seconds of the quote deadline; later deposits are refunded. |
| `estimatedDuration` | `number` (optional) | Estimated seconds from deposit confirmation to settlement. |
| `requoted` | `boolean` | True if a max. send was quoted again because the balance or gas no longer covered the first quote. |
| `initialFromTokenAmount` | `bigint` (optional) | The input amount of the first quote, if requoted. |

### 5.10 `NearIntentsSwidgeStatusResult`

`SwidgeStatusResult & NearIntentsSwidgeStatusExtras`.

Base fields (`SwidgeStatusResult`): `status: SwidgeStatus` (one of `pending`, `action-required`, `completed`, `refunded`, `failed`, `expired` for this module), `transactions?: SwidgeTransaction[]` (labelled `source` or `destination`).

`NearIntentsSwidgeStatusExtras`:

| Field | Type | Description |
|---|---|---|
| `rawStatus` | `string` | The status as 1Click reported it. |
| `derived` | `boolean` (optional) | True if `status` is `expired`, derived from `PENDING_DEPOSIT` and the quote deadline. |
| `updatedAt` | `string` (optional) | When 1Click last updated the status (ISO 8601). |
| `correlationId` | `string` (optional) | The 1Click correlation id. |
| `swapType` | `NearIntentsSwapType` (optional) | The swap type, if 1Click returned the quote. |
| `minAmountIn` | `bigint` (optional) | The smallest deposit 1Click swaps, if 1Click returned the quote. |
| `depositedAmount` | `bigint` (optional) | The amount the deposit address received, if reported. |
| `refundedAmount` | `bigint` (optional) | The amount refunded, if reported. |
| `refundReason` | `string` (optional) | The 1Click refund reason, or `'DEPOSIT_BELOW_MIN_AMOUNT_IN'` for a FLEX_INPUT deposit below `minAmountIn` refunded without a reason. |
| `actionRequired` | `NearIntentsActionRequired` (optional) | Set when `status` is `action-required`. |
| `support` | `SupportInfo` (optional) | Set when `status` is `failed` (section 6.6). |
| `supportText` | `() => string` (optional, not enumerable) | With `support`: the plain ticket body. |

`NearIntentsActionRequired`:

| Field | Type | Description |
|---|---|---|
| `reason` | `'INCOMPLETE_DEPOSIT'` | The deposit address received less than required. |
| `requiredAmount` | `bigint` | The amount the deposit address must receive. |
| `depositedAmount` | `bigint` | The amount received so far. |
| `shortfall` | `bigint` | The missing amount. |
| `deadline` | `number` (optional) | Unix seconds by which the shortfall must arrive, if known. |
| `depositAddress` | `string` | The address the shortfall must be sent to. |
| `depositMemo` | `string` (optional) | The memo the shortfall transfer must carry, if any. |

### 5.11 Discovery types

`NearIntentsSupportedChain = SwidgeSupportedChain & { sourceSupported: boolean }`. Base fields: `id`, `name`, `type`, `nativeToken`. `sourceSupported` is true if the module can deposit from the chain.

`NearIntentsSupportedToken = SwidgeSupportedToken & { assetId: string, priceUsd?: number }`. Base fields: `token` (the 1Click asset id), `chain`, `symbol`, `decimals`, `address?`, `name?`. `assetId` is the 1Click asset id; `priceUsd` the USD price of one whole token, if 1Click has one.

### 5.12 1Click wire types

These describe the `quoteProvider` contract and `NearIntentsSwidgeResult.quoteResponse`.

`QuoteProvider`: `(request: OneClickQuoteRequest) => Promise<OneClickQuoteResponse>`.

`OneClickQuoteRequest` (body of `POST /v0/quote`):

| Field | Type | Description |
|---|---|---|
| `dry` | `boolean` | True for a dry quote (no deposit address). |
| `swapType` | `NearIntentsSwapType` | The swap type. |
| `slippageTolerance` | `number` | Slippage in bps. |
| `originAsset` | `string` | 1Click asset id of the input token. |
| `depositType` | `'ORIGIN_CHAIN' \| 'CONFIDENTIAL_INTENTS'` | The source chain, or `'CONFIDENTIAL_INTENTS'` for a spend from the NEAR Confidential Balance. |
| `destinationAsset` | `string` | 1Click asset id of the output token. |
| `amount` | `string` | Base units, decimal string: the input for exact-in and flex-input, the output for exact-out. |
| `refundTo` | `string` | Refund address on the source chain, or the owner id for a spend. |
| `refundType` | `'ORIGIN_CHAIN' \| 'CONFIDENTIAL_INTENTS'` | The source chain, or `'CONFIDENTIAL_INTENTS'` for a spend (refunds go back into the balance). |
| `recipient` | `string` | Recipient on the destination chain, or the owner id of the NEAR Confidential Balance for a shield or a private swap. |
| `recipientType` | `'DESTINATION_CHAIN' \| 'CONFIDENTIAL_INTENTS'` | The destination chain, or `'CONFIDENTIAL_INTENTS'` for a shield or a private swap. |
| `deadline` | `string` | ISO 8601; when the deposit address stops accepting deposits. |
| `referral` | `string` | `'tether-wdk'` or `'<appname>-tether-wdk'`. |
| `confidentiality` | `NearIntentsConfidentiality` | The confidentiality mode. |
| `appFees` | `AppFee[]` (optional) | The app fees, if configured. |
| `quoteWaitingTimeMs` | `number` (optional) | If configured. |
| `depositMode` | `'SIMPLE' \| 'MEMO'` (optional) | As 1Click echoes it. The module never sends it (1Click uses `SIMPLE`). |

`OneClickQuoteResponse`:

| Field | Type | Description |
|---|---|---|
| `correlationId` | `string` | The 1Click correlation id. |
| `timestamp` | `string` | ISO 8601 issue time; part of the signed message. |
| `signature` | `string` | `'ed25519:<base58>'`. |
| `quoteRequest` | `OneClickQuoteRequest` | The request as 1Click echoes it. |
| `quote` | `OneClickQuote` | The quoted amounts, deposit address, deadline and fees. |

`OneClickQuote` (amounts are base-unit decimal strings): `amountIn`, `amountInFormatted`, `amountInUsd`, `minAmountIn`, `amountOut`, `amountOutFormatted`, `amountOutUsd`, `minAmountOut` (all `string`), `timeEstimate: number` (seconds), and optional `depositAddress`, `depositMemo`, `deadline`, `timeWhenInactive`, `refundFee`, `withdrawFee` (all `string`; deposit fields on live quotes only).

## 6. Errors

All module errors extend WDK error classes, so callers can branch on the WDK parent (`ValueError`, `ProviderError`) or on the specific class. Every class is exported; the WDK classes are re-exported from `@tetherto/wdk-wallet`, so `instanceof` works with either import path.

### 6.1 Module error classes

| Class | Parent | `reason` values | Extra public fields |
|---|---|---|---|
| `OneClickApiError` | `ProviderError` | `ProviderErrorReason` values (`NETWORK_ERROR`, `REQUEST_TIMEOUT`, `UNAUTHORIZED`, `FORBIDDEN`, `INTERNAL_SERVER_ERROR`) or `NOT_FOUND`, `RATE_LIMITED`, `INVALID_RESPONSE` | `method`, `path`, `status?`, `correlationId?`, `body?` (max. 500 characters), `apiMessage?`, `retryAfterMs?` |
| `OneClickRequestError` | `ValueError` | none | `method`, `path`, `status?`, `correlationId?`, `body?`, `apiMessage?` |
| `QuoteVerificationError` | `ProviderError` | `QuoteVerificationErrorReason` | `correlationId?` |
| `QuoteExpiredError` | `ProviderError` | `QUOTE_EXPIRED` (past the deadline), `QUOTE_STALE` (older than `maxQuoteAgeMs`) | `correlationId?` |
| `QuoteAlreadyUsedError` | `ProviderError` | `QUOTE_ALREADY_USED` | `correlationId?` |
| `ConfidentialSwapError` | `ProviderError` | `ConfidentialSwapErrorReason` | `method?`, `path?`, `status?`, `correlationId?`, `body?`, `apiMessage?`; with `CONFIDENTIAL_SUBMIT_REJECTED` also `outcome: 'rejected'` and the `IntentErrorDetails` (6.5) |
| `WaitAbortedError` | `WdkError` | none | `cause`: the signal's reason |
| `ConfidentialStatusUnavailableError` | `NoSuchElementError` | none | `id`: the shield or spend 1Click gave no status for; `sessionSent`: whether the owner's session went with the request; `reauth`, `progress`, `resume` (11.2.2); the 1Click details of the 404, 403 or 401 (`method`, `path`, `status`, `correlationId?`, `body?`, `apiMessage?`); `cause`: the `OneClickApiError` |

Constructors take `(message: string, options)`; the option types `OneClickApiErrorOptions`, `OneClickRequestErrorOptions`, `QuoteVerificationErrorOptions`, `QuoteExpiredErrorOptions`, `QuoteAlreadyUsedErrorOptions`, `ConfidentialSwapErrorOptions`, `WaitAbortedErrorOptions` and `ConfidentialStatusUnavailableErrorOptions` (`{ id: string, sessionSent?: boolean, cause?: unknown, reauth?: ConfidentialReauth }`) mirror the fields above plus an optional `cause: unknown`; `ConfidentialSwapErrorOptions` also takes `reauth?`. `ConfidentialSwapError` and `ConfidentialStatusUnavailableError` have `reauth: ConfidentialReauth | undefined`, `progress: unknown` and `resume: WaitResume | undefined` (11.2.2). `OneClickErrorDetails` is the shared shape `{ method: 'GET' | 'POST', path: '/v0/tokens' | '/v0/quote' | '/v0/status' | '/v0/deposit/submit' | '/v0/auth/authenticate' | '/v0/auth/refresh' | '/v0/account/balances' | '/v0/generate-intent' | '/v0/submit-intent', status?: number, correlationId?: string, body?: string, apiMessage?: string }`; the `method` and `path` fields of the error classes use the same narrow types. Callers do not normally construct these errors; they are public so that integrators (for example a `quoteProvider` test double) can.

No error message, field or `body` ever contains the API key, a NEAR Confidential Balance access token, or a sign-in or intent signature.

### 6.2 Reason enums

`QuoteVerificationErrorReason` (read-only object and union type):

| Key | Value | Meaning |
|---|---|---|
| `INVALID_RESPONSE` | `'INVALID_RESPONSE'` | Not a usable quote: missing fields, non-integer amounts, no deposit address or no valid deadline. |
| `INVALID_SIGNATURE` | `'INVALID_SIGNATURE'` | The 1Click signature is missing or does not match. |
| `QUOTE_MISMATCH` | `'QUOTE_MISMATCH'` | The echoed request or the quoted amounts do not match the request. |
| `INVALID_DEPOSIT_ADDRESS` | `'INVALID_DEPOSIT_ADDRESS'` | The deposit address is not valid on the source chain. |

`ConfidentialSwapErrorReason`:

| Key | Value | Meaning |
|---|---|---|
| `AUTHENTICATION_REQUIRED` | `'CONFIDENTIAL_AUTHENTICATION_REQUIRED'` | 1Click quotes confidential swaps for authenticated partners only. |
| `FLEX_INPUT_UNSUPPORTED` | `'CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED'` | 1Click rejected confidentiality for a FLEX_INPUT swap. |
| `SESSION_REQUIRED` | `'CONFIDENTIAL_SESSION_REQUIRED'` | The account has no NEAR Confidential Balance session (section 11). |
| `SESSION_EXPIRED` | `'CONFIDENTIAL_SESSION_EXPIRED'` | The session has expired, or 1Click answered 401 to its token. |
| `AUTH_REJECTED` | `'CONFIDENTIAL_AUTH_REJECTED'` | 1Click refused the signed sign-in payload. |
| `OWNER_UNSUPPORTED` | `'CONFIDENTIAL_OWNER_UNSUPPORTED'` | The account cannot own a NEAR Confidential Balance: its family has no signing standard, or its address is not the key it signs with (ERC-4337 or Safe, Tron gas-free, unknown gasless; 11.4), on the account itself or as the chosen account of `resolveConfidentialOwner`; or a wallet with no EVM, Solana or Tron wallet. |
| `NOT_OWNER` | `'CONFIDENTIAL_NOT_OWNER'` | `confidentialBalance.owner` is set and the bound account is not that owner: sign-in, spends and a balance read with `cacheSession: false` are refused before any request (11.1.1). |
| `OWNER_MISMATCH` | `'CONFIDENTIAL_OWNER_MISMATCH'` | `resolveConfidentialOwner` with `stored`: the wallet's account at the record's family and index derives another owner id (another seed or wallet). Nothing signed or sent; no fallback (11.1.2). |
| `QUOTE_PROVIDER_UNSUPPORTED` | `'CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED'` | A shield or a spend was requested with a `quoteProvider`, which never receives the session token. |
| `INTENT_REJECTED` | `'CONFIDENTIAL_INTENT_REJECTED'` | The intent 1Click generated for a spend is not exactly the expected transfer; the module refused to sign it (section 11.11). |
| `SUBMIT_REJECTED` | `'CONFIDENTIAL_SUBMIT_REJECTED'` | 1Click rejected the signed intent of a spend before publishing it (HTTP 400, 401 or 422). `outcome: 'rejected'`: not executed, will not execute, nothing spent. `rejectedBy` is `'auth'` for 401 (credentials refused), else `'intent'`. Replaces `CONFIDENTIAL_SIGNATURE_REJECTED` (2026-12-18). Not to be confused with `CONFIDENTIAL_INTENT_REJECTED`, the module's own refusal to sign. |

`NearIntentsErrorReason` (read-only object and union type, keys equal values): every reason the module sets on the errors it throws or returns, besides the WDK enums and the two enums above:

| Value | Raised as | Meaning |
|---|---|---|
| `CHAIN_ID_READ_FAILED` | `ProviderError` | An EVM account's provider failed to return its chain id. |
| `BALANCE_READ_FAILED` | `ProviderError` | The wallet failed to read a balance (`cause`). |
| `NETWORK_FEE_ESTIMATE_FAILED` | `ProviderError` or `SwidgeError` | The wallet failed to estimate the deposit's network fee or a max. send's gas reserve, or returned none. |
| `DEPOSIT_SEND_FAILED` | `SwidgeError` | The wallet reported that the deposit send failed: the deposit was not made. |
| `DEPOSIT_OUTCOME_UNKNOWN` | `ProviderError` | The deposit send failed without telling whether it was broadcast. |
| `MISSING_TX_HASH` | `ProviderError` (on `depositSubmitError`) | The wallet returned no hash, so the deposit was not reported. |
| `NOT_A_CHAIN_TX_HASH` | `ProviderError` (on `depositSubmitError`) | The wallet returned a UserOperation hash or gas-free transfer id, not an on-chain hash. |
| `QUOTE_PROVIDER_ERROR` | `ProviderError` | The `quoteProvider` failed. |
| `UNSUPPORTED_CHAIN` | `ProviderError` | `getSupportedTokens`: a chain filter is unknown or not a supported source chain. |
| `UNSUPPORTED_TOKEN` | `ProviderError` | `getSupportedTokens`: `fromToken` is not supported on the source chain. |
| `POLICY_VIOLATION` | `SwidgeError` | A wallet policy denied a wallet call. |
| `ACCOUNT_DISPOSED` | `SwidgeError` | The account has been disposed. |
| `QUOTE_ALREADY_USED` | `QuoteAlreadyUsedError` | A deposit was already sent to the deposit address in this process. |
| `QUOTE_EXPIRED` | `QuoteExpiredError` | The live quote is past its deadline. |
| `QUOTE_STALE` | `QuoteExpiredError` | The live quote is older than `maxQuoteAgeMs`. |
| `NOT_FOUND` | `OneClickApiError` | 1Click answered HTTP 404. |
| `RATE_LIMITED` | `OneClickApiError` | 1Click answered HTTP 429. |
| `INVALID_RESPONSE` | `OneClickApiError` | 1Click returned a malformed response or an unexpected HTTP status. |
| `INTENT_SIGN_FAILED` | `ProviderError` or `SwidgeError` | The wallet failed to sign a NEAR Confidential Balance payload, or returned a signature in an unexpected format. |
| `INTENT_OUTCOME_UNKNOWN` | `ProviderError` | The submission of a spend's signed intent failed without telling whether 1Click executed it. Has `IntentErrorDetails`. |
| `SPEND_IN_PROGRESS` | `SwidgeError` | Another spend from the same NEAR Confidential Balance is in progress in this process; nothing was requested. |
| `NONCE_SALT_READ_FAILED` | `ProviderError` | A sign-in could not read the current salt of `intents.near` from the NEAR RPC; nothing was signed. |
| `OWNER_READ_FAILED` | `ProviderError` | `resolveConfidentialOwner`: the wallet failed to return the address of the owner account with an error that is not a WDK error. |

`SwidgeError` also uses the WDK `SwidgeErrorReason` values `INSUFFICIENT_BALANCE`, `INSUFFICIENT_TOKEN_BALANCE` and `COULD_NOT_MET_THRESHOLD` (the base library's spelling).

### 6.3 `OneClickApiError` reasons

| Reason | When |
|---|---|
| `NETWORK_ERROR` | The request could not be sent or the connection failed. |
| `REQUEST_TIMEOUT` | No response within `timeoutMs` (plus `quoteWaitingTimeMs` for quotes). |
| `UNAUTHORIZED`, `FORBIDDEN` | HTTP 401, 403 (other than a confidentiality refusal). |
| `NOT_FOUND` | HTTP 404 on a request other than status (status lookups throw `NoSuchElementError`, or `ConfidentialStatusUnavailableError` for a shield or spend). |
| `RATE_LIMITED` | HTTP 429. |
| `INTERNAL_SERVER_ERROR` | HTTP 5xx or another unexpected status. |
| `INVALID_RESPONSE` | The body is not valid JSON or not the expected shape. |

HTTP 400 and 422 are `OneClickRequestError` instead.

### 6.4 Base-contract mapping

Every method throws only the errors its base `SwidgeProtocol` definition declares, or subclasses of them. A wallet error the method declares passes through as the same instance; any other wallet error is mapped to a declared class with the original as `cause`.

| Method | Base contract declares | Module subclasses and reasons thrown under it |
|---|---|---|
| `quoteSwidge` | `ReadOnlyAccountRequiredError`, `ValueError`, `InvalidTokenError`, `ProviderRequiredError`, `ProviderError`, `SwidgeError` | `ValueError`: `OneClickRequestError`. `ProviderError`: `OneClickApiError`, `QuoteVerificationError`, `ConfidentialSwapError` (a shield's refusals included: `UnsupportedOperationError` is not declared here, so an unsupported owner is `CONFIDENTIAL_OWNER_UNSUPPORTED`), reasons from `NearIntentsErrorReason`. `SwidgeError`: `COULD_NOT_MET_THRESHOLD`, `INSUFFICIENT_BALANCE`, `INSUFFICIENT_TOKEN_BALANCE`, `POLICY_VIOLATION`, `ACCOUNT_DISPOSED`, `NETWORK_FEE_ESTIMATE_FAILED`. |
| `swidge` | `AccountRequiredError`, `DisposalError`, `ValueError`, `InvalidTokenError`, `ProviderRequiredError`, `ProviderError`, `SwidgeError`, `MaximumFeeExceededError` | As `quoteSwidge`, plus `QuoteExpiredError`, `QuoteAlreadyUsedError`, `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN`, `SwidgeError` `DEPOSIT_SEND_FAILED`; for a spend `ConfidentialSwapError` `CONFIDENTIAL_INTENT_REJECTED` and `CONFIDENTIAL_SUBMIT_REJECTED`, `ProviderError` `INTENT_OUTCOME_UNKNOWN` and `INTENT_SIGN_FAILED`, and the balance read's errors (all `ProviderError`, `SwidgeError`, `DisposalError` or `AccountRequiredError`). |
| `getSwidgeStatus` | `ValueError`, `NoSuchElementError`, `ProviderRequiredError`, `ProviderError` | `NoSuchElementError`: `ConfidentialStatusUnavailableError`. `ProviderError`: `OneClickApiError`. |
| `getSupportedChains` | `ProviderRequiredError`, `ProviderError` | `ProviderError`: `OneClickApiError`. |
| `getSupportedTokens` | `ProviderRequiredError`, `ProviderError` | `ProviderError`: `OneClickApiError`, reasons `CHAIN_ID_READ_FAILED`, `UNSUPPORTED_CHAIN`, `UNSUPPORTED_TOKEN`. |
| `swap`, `bridge`, `quoteSwap`, `quoteBridge` | as in WDK | Inherited; `SwidgeError` becomes `SwapError` or `BridgeError`. |

Methods with no base definition (module additions):

| Method | Errors |
|---|---|
| `getMaxSwidgeAmount` | `ReadOnlyAccountRequiredError`, `ValueError`, `InvalidTokenError`, `ProviderRequiredError`, `ProviderError` (incl. `OneClickApiError`), `SwidgeError`. Same families as `quoteSwidge`. |
| `waitForCompletion` | `ValueError`, `NoSuchElementError` (incl. `ConfidentialStatusUnavailableError`), `ProviderError` (incl. `OneClickApiError`), `TimeoutError`, `WaitAbortedError`. |
| `reportDepositTransaction` | `ValueError` (incl. `OneClickRequestError`), `ProviderError` (incl. `OneClickApiError`). |
| `getConfidentialAccountId` | `ReadOnlyAccountRequiredError`, `UnsupportedOperationError`. |
| `authenticateConfidentialBalance` | `AccountRequiredError`, `DisposalError`, `UnsupportedOperationError`, `SwidgeError` (`POLICY_VIOLATION`), `ProviderError` (`INTENT_SIGN_FAILED`, `NONCE_SALT_READ_FAILED`), `ConfidentialSwapError` (`CONFIDENTIAL_AUTH_REJECTED`, `CONFIDENTIAL_NOT_OWNER`), `OneClickApiError`. |
| `ensureConfidentialSession` | `ValueError`, `DisposalError`, `ConfidentialSwapError` (`CONFIDENTIAL_NOT_OWNER`), `OneClickApiError`, and the errors of `authenticateConfidentialBalance` when it signs in. |
| `getConfidentialBalances` | `ConfidentialSwapError` (`CONFIDENTIAL_OWNER_UNSUPPORTED`, `CONFIDENTIAL_SESSION_REQUIRED`, `CONFIDENTIAL_SESSION_EXPIRED`, `CONFIDENTIAL_NOT_OWNER`), `DisposalError`, `OneClickApiError`; with `cacheSession: false` also the sign-in errors of `authenticateConfidentialBalance`. |
| `resolveConfidentialOwner` (function) | `ValueError`, `ConfidentialSwapError` (`CONFIDENTIAL_OWNER_UNSUPPORTED`, `CONFIDENTIAL_OWNER_MISMATCH`), `DisposalError` and other WDK errors of the wallet (unchanged), `ProviderError` (`OWNER_READ_FAILED`); with discovery, also the errors of `authenticateConfidentialBalance` and `getConfidentialBalances`, unchanged. |
| `waitForConfidentialSettlement` | `ValueError`, `ReadOnlyAccountRequiredError`, `UnsupportedOperationError`, `WaitAbortedError`, and the errors of `getConfidentialBalances` (a transient `OneClickApiError` only if no read succeeded before `timeoutMs`). Never `TimeoutError`: a timeout is the `TIMEOUT` outcome, which carries the support path. |
| `createShieldDeposit` | `ReadOnlyAccountRequiredError`, `DisposalError`, `ValueError` (incl. `OneClickRequestError`), `InvalidTokenError`, `ConfidentialSwapError` (`CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`, `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, `CONFIDENTIAL_OWNER_UNSUPPORTED`, `CONFIDENTIAL_SESSION_REQUIRED`), `QuoteVerificationError`, `QuoteExpiredError`, `QuoteAlreadyUsedError`, `OneClickApiError`. |
| `clearConfidentialSession` | none. |

Arguments of the wrong type (for example `null` where a string is declared) are caller bugs and are not checked at runtime.

### 6.5 `DepositErrorDetails`

Errors raised after the deposit send started (`SwidgeError` `DEPOSIT_SEND_FAILED`, `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN`) carry:

| Field | Type | Description |
|---|---|---|
| `id` | `string` | The swidge id (pass to `getSwidgeStatus`; for a shield, 1Click shows the status only with the owner's session, see section 11.16). |
| `depositAddress` | `string` | The deposit address of the quote. |
| `outcome` | `'unknown'` (optional) | `DEPOSIT_OUTCOME_UNKNOWN` (or a wallet `ProviderError` of the send) only: the deposit may have been broadcast. |
| `support`, `supportText()` | `SupportInfo`, `() => string` (optional) | With `outcome` only (section 6.6). |

`IntentErrorDetails`: errors raised after a spend's signed intent was submitted (`ConfidentialSwapError` `CONFIDENTIAL_SUBMIT_REJECTED`, `ProviderError` `INTENT_OUTCOME_UNKNOWN`) carry `outcome: 'rejected' | 'unknown'` (`SubmitOutcome`), `id` and `depositAddress` as above, `intentDeadline: string` (the payload deadline as the payload writes it, RFC 3339 UTC), and `INTENT_OUTCOME_UNKNOWN` also `correlationId?: string` (of the failed submission, else of the generated intent), `support` and `supportText()` (section 6.6). `CONFIDENTIAL_SUBMIT_REJECTED` has `rejectedBy: 'auth' | 'intent'` (`SubmitRejectedBy`; `'auth'` for HTTP 401, where 1Click refused the API key or session before it read the intent, so the app fixes its credentials before a new quote; `'intent'` for 400 and 422), the 1Click error's `status`, `apiMessage` and `correlationId` through the `ConfidentialSwapError` fields, and no support path (the outcome is known). Both carry `quoteResponse: OneClickQuoteResponse` (the verified quote of the spend) and `confidentialBalanceBefore: ConfidentialBalanceEntry[]` (the origin and destination amounts of the balance read before the live quote), as a spend result does, so the error itself is a `ConfidentialSettlementTarget` (11.2, `waitForConfidentialSettlement`). Added after mainnet T7 (2026-12-17): before, a caller whose spend threw had no result to confirm.

### 6.6 Support path for uncertain outcomes

Support page: the config option `supportUrl` (an https url without credentials, checked like `baseUrl` and `nearRpcUrl`, else `ValueError` from the constructor), by default `https://near.com/support` (exported as `NEAR_INTENTS_SUPPORT_URL`), the "Contact support" link of near.com (footer and FAQ, read 2026-12-18; topics include Deposits, Swaps and Withdrawals). The NEAR Intents docs (docs.near-intents.org) name no support page or ticket form; their "Going live" page points integrators to the Telegram community `https://t.me/near_intents`.

Carried by every outcome the module cannot settle on its own:

| Where | When |
|---|---|
| `ProviderError` `INTENT_OUTCOME_UNKNOWN` (`outcome: 'unknown'`) | A spend's submission failed without telling whether 1Click executed it. |
| `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN`, or a wallet `ProviderError` of the deposit send (`outcome: 'unknown'`) | The deposit may have been broadcast. |
| `NearIntentsSwidgeStatusResult` with `status: 'failed'` | 1Click reports `FAILED`. |
| `TimeoutError` of `waitForCompletion` | The swidge is not final after `timeoutMs`. |
| `ConfidentialSettlement` with `status: 'TIMEOUT'`, or with `unexpectedAfterRejection` | The balance did not show the change in time, or moved after a rejection. |

Fields: `support: SupportInfo` (enumerable) and `supportText(): string` (a non-enumerable method, so spreads and serialisation carry only the data). `SupportInfo`: `{ url: string, summary: string, ids: SupportIds }`. `SupportIds`: `swidgeId?`, `depositAddress?`, `depositMemo?`, `correlationIds: string[]` (quote, intent, submission, status; oldest first, no repeats), `quoteCorrelationId?` (identifies the quote), `ownerId?` (shields and spends), `intentHashes: string[]`, `txHashes: string[]`, `rawStatus?`, `quoteTimestamp?`, `quoteDeadline?`, `intentDeadline?`, `statusUpdatedAt?`, `reportedAt` (all strings). Only public identifiers: never an API key, an access token, a quote or intent signature, or a balance. `supportText()` renders a plain ticket body: a header line, `Support page: <url>`, the summary, then one `Label: value` line per known id. `url` is the `supportUrl` of the instance that reported the outcome.

The message of each error says: check again with `waitForConfidentialSettlement` or `getSwidgeStatus` (the deposit errors: `getSwidgeStatus` or `waitForCompletion`); if it is still unresolved, open a ticket at the support page (`supportUrl`, default `https://near.com/support`) with the text of `supportText()`. The module never contacts support itself. A certain outcome (`CONFIDENTIAL_SUBMIT_REJECTED`, `DEPOSIT_SEND_FAILED`, `NOT_EXECUTED`, a plain `SETTLED`, `completed`, `refunded`) has no support path.

## 7. Safety guarantees

These hold in every setup (keyless, `apiKey`, `baseUrl`, `quoteProvider`, custom `fetch`):

1. Signature fail-closed. Every quote, dry or live, from 1Click or a `quoteProvider`, must carry a valid 1Click ed25519 signature for the configured key. A missing or invalid signature throws `QuoteVerificationError` (`INVALID_SIGNATURE`) and nothing is sent. The check cannot be turned off.
2. Echo and amount checks. The echoed request must match what was asked, exact-in and flex-input `amountIn` must equal the requested amount, exact-out `amountOut` must be at least the requested amount, and `minAmountOut` must not exceed `amountOut`. The amount sent is always the quote's `amountIn`.
3. One quote, one send per process. A second deposit to the same deposit address from the same process throws `QuoteAlreadyUsedError`. The guard is in memory: it does not survive a restart and is not shared between processes or devices.
4. Balance and gas check before a live quote and before the send. `swidge` checks the balance before it requests the live quote (no deposit address is created for an account that cannot pay), and checks the quoted input plus the network fee before sending.
5. Quote freshness. A quote past its deadline or older than `maxQuoteAgeMs` is not sent (`QuoteExpiredError`).
6. No retry of quote requests. `POST /v0/quote` is never retried, and neither is the deposit report, `POST /v0/generate-intent` or `POST /v0/submit-intent`. Only GET requests (tokens, status, balances) are retried, within `retries`.
7. API key never exposed. The key is sent only as the `X-API-Key` header to `baseUrl`. It is not in the protocol's configuration object, results, errors, messages or `JSON.stringify` output; an echoed key in a response is redacted.
8. No silent downgrade. A refused confidential quote throws `ConfidentialSwapError`; the module never retries as public.
9. Traceable failures after a send. Any error after the deposit send started has `id` and `depositAddress`; a failed deposit report never throws and never loses the hash.
10. Network scope. The module talks only to the 1Click API (or `baseUrl`), the integrator's `quoteProvider`, and, for a NEAR Confidential Balance sign-in without `nonceSalt`, one read-only NEAR RPC view call (`nearRpcUrl`, retried or sent to the next url only on HTTP 429, 5xx, a timeout or a network error, 11.2). No telemetry, no console output.
11. NEAR Confidential Balance secrets never exposed. The access token is sent only as `Authorization: Bearer` on `GET /v0/account/balances` and on a shield's or spend's `POST /v0/quote`, to `baseUrl` only (never to a `quoteProvider`); it is kept in memory per account, never on the protocol instance, and is not in results, errors, messages or `JSON.stringify` output. A sign-in or intent signature, or a token, echoed by 1Click is redacted. The refresh token is held the same way and sent only in the body of `POST /v0/auth/refresh` to `baseUrl` (11.2.1). `POST /v0/auth/authenticate` is never retried; `POST /v0/auth/refresh` is retried once on a 5xx, a timeout or a network error, never on a 4xx. No call but `authenticateConfidentialBalance` and `ensureConfidentialSession` (and reads with `cacheSession: false`) ever asks the wallet for a sign-in signature.
12. Host account only. NEAR Confidential Balance signatures come only from the bound account's `sign(message)`, over the exact payload string: the sign-in payload the module built, or a spend's intent after the module decoded and checked it (section 11.11); the module reads no key material (section 11.1).
13. A shield is a normal swidge. The own-chain shield keeps every guarantee above (balance checks, one quote one send, fail-closed signature). `createShieldDeposit` never signs, never sends and never calls the wallet's `transfer` or `sendTransaction`; it marks the deposit address used so this process never pays it twice.
14. A spend signs only the expected transfer. Before a spend's live quote the NEAR Confidential Balance is read fresh and must hold the input. The live quote is verified like any quote, and its deposit address is marked used before anything is signed. The account signs nothing unless the intent 1Click generated decodes to exactly one transfer of exactly the quoted input, from the balance, to that deposit address, by this owner (section 11.11). One quote, one signed intent: a submission that fails without a clear refusal is reported as `INTENT_OUTCOME_UNKNOWN` with `id`, never retried and never re-signed.

## 8. Exported helpers

### 8.1 `verifyQuoteSignature`

```ts
function verifyQuoteSignature (response: unknown, publicKey?: string): boolean
```

Verifies the 1Click signature of a quote response, as the 1Click TypeScript SDK computes it. Usable on an integrator backend that serves a `quoteProvider`.

| Parameter | Type | Description |
|---|---|---|
| `response` | `unknown` | A 1Click quote response as received (raw parsed JSON accepted). |
| `publicKey` | `string` | `'ed25519:<base58>'` or bare base58 (default: `DEFAULT_QUOTE_SIGNING_PUBLIC_KEY`). |

Returns: `true` if the signature is valid for the response and key, `false` otherwise. Never throws: a malformed response, signature or key yields `false`.

### 8.2 `DEFAULT_QUOTE_SIGNING_PUBLIC_KEY`

```ts
const DEFAULT_QUOTE_SIGNING_PUBLIC_KEY: 'ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc'
```

The key 1Click signs quotes with, as built into the 1Click TypeScript SDK. Default of `verifyQuoteSignature` and of the `quoteSigningPublicKey` option.

### 8.3 `isValidAddress`

```ts
function isValidAddress (chain: string | number, address: string): boolean
```

Tells whether an address has a valid format for a 1Click chain (length, alphabet, and checksum where the format has one). It does not check that the address exists on chain. EVM, Solana, Tron, TON, Aptos, NEAR and Bitcoin get a dedicated check; any other chain, including one the module does not know, a generic one (1 to 128 printable ASCII characters, no whitespace). An empty address, or one with leading or trailing whitespace, is never valid.

| Parameter | Type | Description |
|---|---|---|
| `chain` | `string \| number` | The chain: a 1Click chain id (`'arb'`), a WDK blockchain name (`'arbitrum'`) or an EVM chain id (`42161`). |
| `address` | `string` | The address to check. |

Returns: `true` if the format is valid for the chain, `false` otherwise. Never throws.

### 8.4 `resolveConfidentialOwner`

```ts
function resolveConfidentialOwner (wallet: ConfidentialOwnerWallet, options: ResolveConfidentialOwnerOptions): Promise<ResolvedConfidentialOwner>
```

Chooses and locks the one owner of a wallet's NEAR Confidential Balance (sections 11.1.1 and 11.1.2). Reads accounts through `wallet.getAccount` and their addresses; reads no key. The owner, in order: (1) with `stored`, the stored owner after a check, no signature, no request; (2) else, unless `discover` is false, discovery: the first funded candidate, even over the `owner` choice; (3) no funded candidate or `discover: false`: the `owner` choice, else EVM account 0, Solana account 0, Tron account 0. README "Choosing the owner" is the integrator guide: `discover: false` for a wallet just created in the app and for hardware wallets, `stored` on every later launch, discovery on a restore, import, new device or reinstall.

| Parameter | Type | Description |
|---|---|---|
| `wallet` | `ConfidentialOwnerWallet` | The WDK instance, or any object with `getAccount(blockchain, index?)`. |
| `options.blockchains` | `string[]` | The blockchain names the app registered, non-empty, no blank or repeated name. |
| `options.stored` | `ConfidentialOwnerRecord` (optional) | The `ownerRecord` of an earlier run. Its owner is returned after a check; neither the rule nor discovery runs. |
| `options.discover` | `boolean` (optional) | `false` skips discovery and applies the rule without signing. Default: discovery runs when no record is stored. |
| `options.config` | `NearIntentsSwidgeProtocolConfig` (optional) | The protocol config discovery signs in and reads with (`apiKey` or `baseUrl`; `confidentialBalance.owner` is ignored). Required for discovery. |
| `options.owner` | `ConfidentialOwnerChoice` (optional) | `{ family: 'evm' \| 'solana' \| 'tron', index?: number, blockchain?: string }`; default: the rule of 11.1.1. The owner when no candidate is funded or discovery is off; with discovery, the first candidate, and a funded candidate wins over it; with `stored`, it must name the stored family and index. |

Returns: `ResolvedConfidentialOwner`:

| Field | Type | Description |
|---|---|---|
| `owner` | `ConfidentialOwnerRef` | `{ accountId, family, index, blockchain? }`: pass it as `confidentialBalance.owner` to every chain. |
| `ownerRecord` | `ConfidentialOwnerRecord` | `{ version: 1, family, index, accountId }`: public, JSON-safe; store it and pass it back as `stored`. |
| `otherBalances` | `ConfidentialOwnerBalance[]` | Funded candidates discovery did not choose: `{ accountId, family, index, blockchain?, balances: ConfidentialBalanceEntry[] }`, in the order of the rule. Empty with `stored`, without discovery, or with at most one funded candidate. |
| `source` | `'stored' \| 'funds' \| 'rule'` | How the owner was chosen. |

| Error | When |
|---|---|
| `ValueError` | Invalid options or `stored` record; `stored` and `owner` naming different owners; discovery without `config`; the WDK does not return a listed account (the WDK error is the `cause`); an override or stored family the wallet lacks; two plain accounts of the family with different owner ids. |
| `ConfidentialSwapError` `CONFIDENTIAL_OWNER_MISMATCH` | `stored`: the account at the record's family and index derives another owner id (another seed or wallet). No fallback. |
| Discovery errors, unchanged | Those of `authenticateConfidentialBalance` and `getConfidentialBalances` (e.g. `ConfidentialSwapError` `CONFIDENTIAL_AUTH_REJECTED` or `CONFIDENTIAL_AUTHENTICATION_REQUIRED`, `SwidgeError` `POLICY_VIOLATION`, `ProviderError` `NONCE_SALT_READ_FAILED` or `INTENT_SIGN_FAILED`, `OneClickApiError`). Discovery stops at the first; no owner is chosen. |
| `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED` | The chosen account's address is not the key it signs with (ERC-4337 or Safe, Tron gas-free, unknown gasless; 11.4); or no listed wallet is EVM, Solana or Tron. |
| WDK errors of the wallet (e.g. `DisposalError`) | Passed through unchanged from `getAddress`. |
| `ProviderError` `OWNER_READ_FAILED` | `getAddress` failed with an error that is not a WDK error (`cause`). |

## 9. Re-exported WDK API

So integrators can import everything from this package, it re-exports (same classes and types as `@tetherto/wdk-wallet`):

- Classes and enums from `@tetherto/wdk-wallet/protocols`: `SwidgeProtocol`, `WdkError`, `ValueError`, `ProviderError`, `ProviderRequiredError`, `AccountRequiredError`, `ReadOnlyAccountRequiredError`, `DisposalError`, `InvalidTokenError`, `MaximumFeeExceededError`, `NoSuchElementError`, `UnsupportedOperationError`, `SwidgeError`, `SwapError`, `BridgeError`, `SwidgeErrorReason`, `SwapErrorReason`, `BridgeErrorReason`.
- From `@tetherto/wdk-wallet`: `TimeoutError`, `ProviderErrorReason`.
- Types from `@tetherto/wdk-wallet`: `IWalletAccount`, `IWalletAccountReadOnly`, `ProviderErrorOptions`.
- Types from `@tetherto/wdk-wallet/protocols`: `SwidgeProtocolConfig`, `SwidgeOptions`, `SwidgeCommonOptions`, `SwidgeExactInOptions`, `SwidgeExactOutOptions`, `SwidgeQuote`, `SwidgeResult`, `SwidgeFee`, `SwidgeFeeType`, `SwidgeTransaction`, `SwidgeStatus`, `SwidgeStatusOptions`, `SwidgeStatusResult`, `SwidgeSupportedChain`, `SwidgeSupportedToken`, `SwidgeSupportedTokensOptions`, `SwidgeErrorOptions`, `SwapOptions`, `SwapResult`, `SwapErrorOptions`, `BridgeOptions`, `BridgeResult`, `BridgeErrorOptions`.

Supported range: `@tetherto/wdk-wallet` `^1.0.0-beta.28`. A single installed copy is required for WDK to recognise the protocol.

## 10. Known limitations visible to callers

- No testnet. NEAR Intents and 1Click have no testnet, and a fork cannot run the 1Click relay; every quote and swidge is mainnet. Live tests run on mainnet with small amounts from a separate harness (README, "Live tests on mainnet (waiver of WDK M18)"); the package tests use fakes only.
- Bitcoin quote signatures: a known upstream issue, being fixed by 1Click. Quotes with Bitcoin on either side currently fail signature verification, so the module refuses them with `QuoteVerificationError` (`INVALID_SIGNATURE`) before anything is sent. No Bitcoin-specific exception exists or is planned; quotes will pass once 1Click's signatures verify.
- Deprecated `(DEPRECATED)` HOT-bridge native assets fail signature verification; `'native'` always resolves to the current asset, and the error names the replacement asset id.
- The quote signature does not cover `confidentiality` or `appFees`. The module checks them against the echoed request instead, so a `quoteProvider` or proxy is trusted for those two fields.
- The one-send-per-quote guard is per process and in memory.
- Memo deposits are not supported: a source that 1Click accepts only with memo deposits throws `OneClickRequestError`.
- Fee-on-transfer tokens cannot be detected and deliver less than `amountIn` (incomplete deposit, then refund). Do not use them as the source token.
- Tron and TON network fee estimates may miss the extra cost of the first transfer to a new deposit address.
- A token max. send keeps no gas reserve; the native balance must cover the gas.
- Quote age counts from the signed `timestamp`: a device clock more than about 2 minutes ahead causes `QUOTE_STALE`.
- Address checks: EVM addresses are not EIP-55 checked; Bitcoin is mainnet only; Aptos needs the long form.
- Not supported: limit orders, reusable deposit addresses, `FLEX_INPUT` spends and a max. spend on `quoteSwidge`, a swap into another owner's NEAR Confidential Balance, shielding into another owner's balance, moving it to the public NEAR Intents balance (section 11.9), `ANY_INPUT`, NEAR Intents accounts as recipient or refund address.
- Confidentiality covers settlement inside NEAR Intents only: the deposit and the payout are public on-chain transactions and can often be linked.

## 11. NEAR Confidential Balance

A NEAR Confidential Balance is a balance held inside NEAR Intents for one owner, read and spent through 1Click. This release adds the owner id, the sign-in session, the balance read, funding it (shield: the `toConfidentialBalance` option of `quoteSwidge` and `swidge`, and `createShieldDeposit`), and spending from it (the `fromConfidentialBalance` option: withdraw to any wallet and chain, private swap inside the balance, and private send to another owner id; sections 11.10 and 11.11). What ran on mainnet and what did not is in section 11.9.

### 11.1 One host account per instance (WDK rule M8)

WDK rule M8: "Signing and submission go only through the account given to the constructor. There is no seed or private key input, and no second signer."

The design keeps this rule:

- Each protocol instance has exactly one owner: the account it was constructed with. Its NEAR Confidential Balance is that account's balance, and 1Click knows it by an owner id derived from that account's address (11.4).
- The only signer is that account, through `account.sign(message)`: the wallet's own message signature, the same call an app uses for "sign message". The module builds the payload string, passes it to `sign` unchanged, and only re-encodes the returned signature (hex to base58, recovery byte 27/28 to 0/1). It never reads `keyPair`, takes no seed or key, and never signs with another account.
- There is no multi-account state: an instance never reads or signs for a second account. Another account of the same wallet gets its own instance (and its own balance) through `getSwidgeProtocol`.
- Funding from other chains does not need a second signer. Funds arrive through a 1Click deposit address: the host app pays that address with whatever account holds the funds (for example a Bitcoin or Tron account of the same wallet), as a normal send by that account under the host's control. The module does not sign that send. The owner of the balance stays the one bound account.
- Funding from the bound account's own chain (`toConfidentialBalance` on `swidge`) is an ordinary swidge deposit by the bound account: the same single signer, the same `transfer` or `sendTransaction` as any swidge.
- Spending (`fromConfidentialBalance` on `swidge`) is signed by the bound account only, with the same `account.sign(message)`: one signature over the intent 1Click generated for this account's own owner id, after the module checked it (11.11). No other account signs, and the module never signs for another owner id: an intent whose `signer_id` is not this account's owner id is refused.

Funding from another account is `createShieldDeposit` (11.8). Why it never sends a transaction and never calls `transfer`:

- It runs on the owner's instance, which is bound to the owner account only. Sending from the paying account would make that account a second signer of this instance, which M8 forbids, and the module would need a reference to an account it was not constructed with.
- So `createShieldDeposit` only quotes. It returns the deposit address, the exact `amountIn`, the token and the verified quote. The host app then pays with the paying account's own send (for example `tronAccount.transfer(...)`), or the user pays from an external wallet. That send is the host's action, under the host's control and policies, outside this module.
- It signs nothing either: the owner id is derived from the bound account's address, and a shield needs no intent signature (1Click credits the balance when the deposit arrives). A read-only owner account is enough.
- One quote, one payment still holds: the deposit address is marked used in this process, and a second `createShieldDeposit` that received the same address throws `QuoteAlreadyUsedError`.

So the protocol still signs only with its host account, holds no keys, and custodies one NEAR Confidential Balance per instance: the host account's, or the configured owner's (11.1.1).

#### 11.1.1 One owner per wallet (`confidentialBalance.owner`)

Problem: WDK registers the protocol per chain, so without a setting a wallet on EVM and Solana has two balances, and a shield from the Solana account lands in a Solana-owned balance. The goal is one private balance per wallet, owned by one canonical key and reachable from every chain.

Options weighed:

| Option | Verdict |
|---|---|
| Resolve the owner account through WDK core from inside the protocol | Not possible: core builds each protocol as `new Protocol(account, ...config)` (`@tetherto/wdk` `_buildProtocol`), with no reference to the WDK instance, the wallet managers or sibling accounts. Signing with a sibling account would also make it a second signer (M8). |
| Pass the owner account object in the config | Rejected: a second signer in the instance (M8). |
| A public owner reference in the config, chosen once by the app | Chosen. |

The choice:

1. `resolveConfidentialOwner(wallet, { blockchains, stored?, config?, discover?, owner? })` (exported function, 8.4). The app calls it after it registers its wallets, with the WDK instance (any object with WDK's `getAccount(blockchain, index)`) and the blockchain names it registered. It reads the listed accounts and their addresses, and reads no key. With the stored record of an earlier run it signs nothing and sends no request; without one it runs discovery (11.1.2). It returns `owner`, a `ConfidentialOwnerRef` `{ accountId, family, index, blockchain }`, and `ownerRecord` for the app to store.
   - Default rule, fixed: EVM account 0 if any listed blockchain is an EVM wallet, else Solana account 0, else Tron account 0.
   - Override `owner: { family: 'evm' | 'solana' | 'tron', index = 0, blockchain? }`. `blockchain` limits the read to one chain of the family.
   - Refused, `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED`: a chosen account whose address is not the key it signs with (ERC-4337 and Safe, Tron gas-free, gasless of an unknown package; the rule of 11.4, the same as per instance; Solana gasless and EVM 7702 gasless are allowed), with a message naming the plain wallet of the same seed to register; and a wallet with no EVM, Solana or Tron wallet (Bitcoin only, TON only). The rule never falls back to another family when the first family's account is refused: that would move the owner silently when the wallet changes.
   - `ValueError`: two plain accounts of the chosen family with different owner ids (custom derivation paths; set `owner.blockchain`), an override family the wallet does not have, and invalid options.
2. `confidentialBalance.owner: ConfidentialOwnerRef`, the same value for the protocol of every chain. The constructor checks the format: the family, the index (0 to 2147483647), a lowercase owner id of the family's format (`0x` and 40 hex characters for EVM and Tron, 64 hex characters for Solana), not a burn id (`isBurnOwnerId`), a non-blank `blockchain` if set. It cannot know whether the app controls the id.
3. Each instance compares the reference with its bound account. The bound account is the owner if it can own a balance (11.4) and is of the reference's family, and its owner id is the reference's `accountId`.

| Method | Owner instance | Other instance (another account, a Bitcoin or smart account, or none) |
|---|---|---|
| `getConfidentialAccountId` | owner id | owner id; no account needed |
| shield (`toConfidentialBalance`, `createShieldDeposit`) | into the owner's balance | into the owner's balance; the deposit is the bound account's own send (`createShieldDeposit` needs no account) |
| `getConfidentialBalances`, `waitForConfidentialSettlement` | its own session | the owner account's session, found by owner id and session scope (same `baseUrl` and API key); `CONFIDENTIAL_SESSION_REQUIRED` naming the owner if there is none or the owner account is disposed; `CONFIDENTIAL_NOT_OWNER` with `cacheSession: false` |
| shield and spend quotes | carry its own session, if any | carry the owner's session, if any (same scope) |
| `getSwidgeStatus`, `waitForCompletion` of a shield or spend (11.16) | its own session, if any | the owner account's cached session, under the rules of a balance read (owner-id index, same scope, none with `cacheSession: false`); never signs. Renews it without a signature (11.2.1). Without one, `ConfidentialStatusUnavailableError` `sessionSent: false` naming the owner account, with `reauth`; a 401 the renewal does not fix drops the owner's session |
| `authenticateConfidentialBalance` | signs in | `CONFIDENTIAL_NOT_OWNER`, nothing signed |
| `ensureConfidentialSession` | as is, renewed, or one sign-in | the owner's session as is or renewed (no signature), else `CONFIDENTIAL_NOT_OWNER` naming the owner, with `reauth`, nothing signed |
| spends (`fromConfidentialBalance`) | sign one intent | `CONFIDENTIAL_NOT_OWNER`, before any request |

Without `owner`, nothing changes: the bound account is the owner.

Why this is the cleanest WDK fit:

- M8 holds: an instance signs only with its own account, and only the owner account's instance ever signs for the owner. Nothing in the reference can sign.
- The reference is public data (the owner id is the owner's address). It can be stored and passed to every chain's config, and survives restarts without reading accounts again.
- The rule runs once, in one place, so all instances agree. Same seed, same registered wallets, same owner id (seed recovery).
- The session store keeps its scope rule: a token goes only to clients of the base url and API key that opened it. The only addition is an index from owner id to the account that last opened a session for it, cleared with that account's sessions.

Limits: the default depends on the registered wallets (an app that adds an EVM wallet to a Solana-only wallet gets a new default owner); the lock of 11.1.2 keeps the owner from changing. Changing the owner hides the old owner's balance until it is moved with a private send from the old owner (no helper: a private send already does it with every check). Confidential is not anonymous: the owner id is a public address, and shields and withdraws are public transfers.

#### 11.1.2 Locking the owner

Goal: the owner never changes silently, across a reinstall, a restore on a new device, or a wallet that adds a chain. Full design: `DESIGN-OWNER.md`, "Locking the owner". Integrator guide (the rule in order, the three moments, the checklist): README "Choosing the owner".

| Moment | Call | Signatures |
|---|---|---|
| Wallet just created in the app; hardware wallets | `discover: false`, with the app's `owner` choice | none |
| Every later launch | `stored` | none |
| Restore, import, new device or reinstall | no `stored`, `config` | up to one off-chain sign-in per candidate |

- State is the app's: WDK protocols are stateless and the module stores nothing. `resolveConfidentialOwner` returns `ownerRecord` (`{ version: 1, family, index, accountId }`, public, JSON-safe) for the app to persist.
- `stored`: validated, then the wallet's account at that family and index must derive the record's owner id; that owner is returned (`source: 'stored'`), no signature, no request, the rule never re-applied. Another id: `CONFIDENTIAL_OWNER_MISMATCH`; no wallet of the family: `ValueError`; the account can no longer own a balance: `CONFIDENTIAL_OWNER_UNSUPPORTED`. Never a fallback.
- No `stored`: discovery. Candidates once per owner id, in this order: the `owner` choice, EVM account 0, Solana account 0, Tron account 0 (accounts that cannot own a balance are skipped). Each signs in through a protocol instance bound to its own account and its balance is read (one signature each). One funded candidate is the owner even if it is not the default or the `owner` choice (`source: 'funds'`); several: the first in the order, the others in `otherBalances`; none: the `owner` choice, else the rule (`source: 'rule'`). No quote, no spend, no sign-in retry; the first failure is thrown and no owner is chosen. Sessions stay cached per the config.
- `discover: false`: the `owner` choice, else the rule, no signature. Risk: a restore without the record misses a balance under another candidate (shown as empty until the app passes the right record or `owner`; not lost).
- Merging: the app offers a private send from each `otherBalances` entry to the owner, asking the user first, signed by that entry's account through an instance without `owner` (README example `mergeIntoOwner`).

### 11.2 Methods

These methods have no base `SwidgeProtocol` definition; each declares its own errors.

#### `getConfidentialAccountId`

```ts
getConfidentialAccountId (): Promise<string>
```

Returns the owner id of the bound account's NEAR Confidential Balance (11.4). Works with read-only accounts. Sends no request.

| Error | When |
|---|---|
| `ReadOnlyAccountRequiredError` | No account is bound. |
| `UnsupportedOperationError` | The account has no signing standard: ERC-4337 smart accounts, Bitcoin, TON, Aptos and unknown accounts. |

#### `authenticateConfidentialBalance`

```ts
authenticateConfidentialBalance (): Promise<ConfidentialSession>
```

Reads the current salt of `intents.near` for the payload nonce (unless `nonceSalt` is set; see below), signs a sign-in payload with `account.sign(payload)` and exchanges it at `POST /v0/auth/authenticate` for a User-Session access token and a refresh token. Never retried. The answer must have every field of `AuthenticateResponseDto` (fail closed): `accessToken`, `expiresIn` (60 to 86400 s), `refreshToken` and `refreshExpiresIn` (finite, at least 60 s; kept for at most 30 days). Observed on mainnet (2026-12-18, 11.2.3): `expiresIn` 900 (15 minutes), `refreshExpiresIn` 604800 (7 days), HTTP 201; any 2xx is accepted, and the module uses the lifetimes of the answer, never fixed ones. With `cacheSession` (default) both tokens are kept for the account (11.5) and the access token is renewed without a signature (11.2.1); with `cacheSession: false` both are dropped at once. Returns the owner id, the signing standard and the expiry; never a token. Apps should prefer `ensureConfidentialSession`, which signs only when it must.

The salt read is a read-only NEAR RPC view call through the configured `fetch`: `POST` to each url of `nearRpcUrl` in turn (headers `Accept` and `Content-Type: application/json`) with the JSON-RPC id `'wdk-near-intents-salt'`, the method `query`, `request_type: 'call_function'`, `finality: 'final'`, `account_id: 'intents.near'`, `method_name: 'current_salt'`, `args_base64: 'e30='`. The answer's `result.result` bytes must decode to a JSON string of 8 lowercase hex characters. A view call changes nothing, so it may be repeated: a url that answers HTTP 429 or 5xx, times out or cannot be reached is retried once after `retryDelayMs` (capped at 1 second; 0 retries at once), then the next url is tried. Each url gets an equal share of the instance's `timeoutMs`, its retry and wait included, so the whole read ends within `timeoutMs`. Any other HTTP status, an answer that is not JSON, or one that holds no salt ends the read at once (fail closed): no retry, no other url. The default list is `https://rpc.fastnear.com`, then `https://rpc.mainnet.near.org` (deprecated by NEAR for production and rate limited: it answered HTTP 429 in mainnet test T12, 2026-12-17). We did not check NEAR's current list of recommended public RPCs; production integrators should set their own provider. The salt is cached in memory for 5 minutes per `fetch` function and url list, shared by every protocol instance with the same pair (a single url and a list of only that url share it); a failed read is not cached; a refused sign-in (`CONFIDENTIAL_AUTH_REJECTED`) drops the cached salt so the next sign-in reads it again. There is no built-in fallback salt: the contract rotates its salt, and a stale one makes every sign-in fail.

| Error | When |
|---|---|
| `AccountRequiredError` | No account able to sign is bound (none, or read-only). |
| `DisposalError` | The account has been disposed: checked before signing when the account exposes `disposed`; otherwise the wallet's own error passes through. |
| `UnsupportedOperationError` | The account has no signing standard (as above). Nothing is signed. |
| `SwidgeError` `POLICY_VIOLATION` | A wallet policy denied the signature; the policy error is the `cause`. |
| `ProviderError` `INTENT_SIGN_FAILED` | The wallet failed to sign (`cause`), or returned a signature in an unexpected format (not hex, wrong length, recovery byte other than 27 or 28). |
| `ProviderError` `NONCE_SALT_READ_FAILED` | `nonceSalt` is not set and the salt cannot be read: every url of `nearRpcUrl` failed with HTTP 429 or 5xx, a timeout or a network error (`cause`: the last network error or timeout), or one url answered another HTTP status other than 2xx or no salt of 8 lowercase hex characters. Nothing is signed. The message lists the origin of each url tried (never its path or query) and the outcome of each attempt (e.g. `https://rpc.fastnear.com: HTTP 429, then HTTP 429; https://rpc.mainnet.near.org: HTTP 503, then HTTP 503`), and names the fix: retry, set `nearRpcUrl`, or set `nonceSalt`. |
| `ConfidentialSwapError` `CONFIDENTIAL_AUTH_REJECTED` | 1Click refused the signed payload: HTTP 401 (`signature verification failed`, `invalid salt`) or 400/422 (for example `invalid nonce`, `timestamp validation failed`). The 1Click error is the `cause`; `status`, `apiMessage`, `correlationId` are copied. 1Click reports every `intents.near` rejection of the payload as `signature verification failed`; for it and for `invalid salt` the message adds a hint: the nonce salt may be stale, or the contract does not know the signer's public key or has locked the account. |
| `OneClickApiError` | Network error, timeout, other HTTP status, or a response without an access token, with an `expiresIn` outside 60 to 86400 seconds, without a refresh token, or without a finite `refreshExpiresIn` of at least 60 seconds (reason `INVALID_RESPONSE`; no session is kept). |

#### `ensureConfidentialSession`

```ts
ensureConfidentialSession (options?: EnsureConfidentialSessionOptions): Promise<EnsuredConfidentialSession>
```

The re-login helper: the app calls it at a moment it controls (opening the private balance or history screen, before a spend, after an error with `reauth`). It makes sure the owner's session stays valid for `minValidityMs` (integer, 0 to 600000, default 300000), signing at most once. The cap is the spend window (10 minutes), which a 15-minute access token covers; the former cap of 30 minutes was longer than the token 1Click issues (11.2.3). If a renewal returns a token whose `expiresIn` is shorter than `minValidityMs`, that token is used as it is and `expiresAt` reports its real expiry: a short server lifetime never asks for a signature and is not an error.

| Session | What happens | `obtained` |
|---|---|---|
| Valid for `minValidityMs` | Returned as is, no request. | `'cached'` |
| Renewable (refresh token not expired) | `POST /v0/auth/refresh`, no signature (11.2.1). | `'refreshed'` |
| None, or the renewal was refused (4xx) or the refresh token expired | One sign-in, as `authenticateConfidentialBalance` (one wallet signature). Concurrent calls for the same account and scope share it. | `'signed'` |

Returns `{ accountId, expiresAt, obtained }` (`EnsuredConfidentialSession`); never a token. On an instance bound to another account than `confidentialBalance.owner`, it never signs: it uses or renews the owner account's session of this process (same scope, through the owner-id index of 11.1.1), else throws `CONFIDENTIAL_NOT_OWNER` naming the owner account, with `reauth`.

| Error | When |
|---|---|
| `ValueError` | `minValidityMs` is not an integer from 0 to 600000; or `cacheSession` is false (no session is kept). No request. |
| `DisposalError` | The bound account has been disposed. No request, nothing signed. |
| `ConfidentialSwapError` `CONFIDENTIAL_NOT_OWNER` | Bound account is not the configured owner, and the owner has no session of this process that can be renewed without a signature. Has `reauth` (the owner). Nothing signed. |
| `OneClickApiError` | The renewal failed with a 5xx, a timeout or a network error (retried once) or a malformed answer. The session is kept; nothing is signed. |
| Errors of `authenticateConfidentialBalance` | When it signs in. |

##### 11.2.1 Session renewal (refresh token)

- The refresh token is held like the access token: in a closure of the session store, never on the instance, in results, errors, messages, logs or `JSON.stringify` output; it is a request secret of `POST /v0/auth/refresh` (redacted if echoed); it is dropped with the session; it is never kept with `cacheSession: false`.
- `POST /v0/auth/refresh` (`RefreshRequestDto { refreshToken }`, answer `RefreshResponseDto { accessToken, expiresIn }`, checked strictly, fail closed) runs, with no signature, when a session request finds the access token within 5 minutes of its expiry (a spend: within 10 minutes), and once after 1Click refuses the token (HTTP 401) on a balance read, a status read or a dry confidential quote, which is then sent once more. A live quote is never sent twice (each opens a deposit address): the session is renewed for the next attempt and the call throws. Generate-intent and submit-intent carry no session; a submission is never resent.
- One renewal in flight per session: concurrent callers share it. A renewal that finds the session dropped (signed out) or replaced (a new sign-in) in the meantime keeps that state.
- Retried once on a 5xx, a timeout or a network error; never on a 4xx. Any 4xx (401: invalid or expired refresh token) ends the session (dropped) and the caller gets the re-login signal (11.2.2). A refresh token past its expiry (30 seconds early) ends the session without a request.
- If a renewal fails transiently, a token still valid for more than 30 seconds is used for a read; `ensureConfidentialSession` and spends do not use it (they need the full validity) and throw the `OneClickApiError`.
- Non-owner instances (11.1.1) may renew the owner's session through the owner-id index, under the same scope rules; they never sign.
- Lifetimes come from 1Click, never from a constant: the access token expires `expiresIn` seconds after the answer (sign-in or renewal), the refresh token `refreshExpiresIn` seconds after the sign-in (kept at most 30 days; a renewal does not move it). A renewed token is used whatever its `expiresIn` (at least 60 s), even one shorter than the validity the caller needs (`minValidityMs`, a spend's 10 minutes, the 5-minute margin): the next request renews again, without a signature. A short server lifetime never ends a session, never fails a request and never asks for a signature.
- Both HTTP 200 and 201 (any 2xx) are accepted from `POST /v0/auth/authenticate` and `POST /v0/auth/refresh`; mainnet answers 201 (11.2.3).

##### 11.2.2 The re-login signal

When no session can be had without a signature, every session request throws one signal: `ConfidentialSwapError` `CONFIDENTIAL_SESSION_REQUIRED` (no session) or `CONFIDENTIAL_SESSION_EXPIRED` (not renewable, or refused even renewed) from balance reads, confidential quotes, spends and `waitForConfidentialSettlement`; `ConfidentialStatusUnavailableError` (a `NoSuchElementError`, as the base status contract declares) from `getSwidgeStatus` and `waitForCompletion`. Each carries `reauth: { ownerId, family, accountIndex? }` (`ConfidentialReauth`: the account that must sign; `accountIndex` when `confidentialBalance.owner` gives it) and a message that says to call `ensureConfidentialSession()` on that account and try again. A wait that stops this way never signs; its error also carries `progress` (the last observation or status, if any) and `resume` (`WaitResume`: `{ method, args }`, the same call and arguments; a settlement wait's options include `before`). With `cacheSession: false`, or without an account that can own a balance, `reauth` is undefined.

##### 11.2.3 Token lifetimes and refresh behaviour (observed live)

Observed live on mainnet, 2026-12-18 (test C17, read only: sign-in, renewals and balance reads; nothing quoted, spent or sent). The module relies on none of these values: it uses the `expiresIn` and `refreshExpiresIn` each answer carries.

| Fact | Observed |
|---|---|
| Access token lifetime | Sign-in `expiresIn` 900 s (15 minutes). |
| Refresh token lifetime | Sign-in `refreshExpiresIn` 604800 s (7 days). |
| `POST /v0/auth/refresh` answer | HTTP 201 with exactly `{ accessToken, expiresIn }`, `expiresIn` 900. |
| Refresh token rotation | None: the same refresh token renews again (not single-use). |
| Old access token after a renewal | Still accepted. |
| Garbage refresh token | HTTP 401 `invalid refresh token`. |
| Garbage access token on `GET /v0/account/balances` | HTTP 401 `Invalid or expired token`. |
| `GET /v0/tokens` | Does not check the API key. |
| `ensureConfidentialSession` | Signed once (`'signed'`), then renewed with no signature (`'refreshed'`). |

Consequences for the module: `minValidityMs` is capped at 600000 (10 minutes, the spend window) so a fresh 15-minute token satisfies it; with the default 5-minute margin a session renews about every 10 minutes while in use, and the user signs again only after 7 days, on a refused renewal, or after sign-out.

#### `getConfidentialBalances`

```ts
getConfidentialBalances (): Promise<ConfidentialBalanceEntry[]>
```

Reads `GET /v0/account/balances` with the session token as `Authorization: Bearer <token>`, fresh on every call (never cached). Returns the entries whose `source` is `'private'`. GET requests are retried within `retries`. Never signs: renews the token as 11.2.1 says (near its expiry, and once after a 401, then reads once more). With `cacheSession: false`, it signs a new session for the call first.

| Error | When |
|---|---|
| `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED` | The account has no signing standard. No request. |
| `ConfidentialSwapError` `CONFIDENTIAL_SESSION_REQUIRED` | No account is bound, or the account (or the configured owner) has no session for this scope. No request. With `reauth` (11.2.2). |
| `ConfidentialSwapError` `CONFIDENTIAL_SESSION_EXPIRED` | The session cannot be renewed (refresh token expired: no request; or the renewal got a 4xx), or 1Click refused the token even renewed. The session is dropped. With `reauth`. |
| `DisposalError` | The account has been disposed. The session is dropped. No request. |
| `OneClickApiError` | Network error, timeout, other HTTP status, or a malformed balance list; or the renewal of a token that expires within 30 seconds failed transiently (the session is kept). |
| With `cacheSession: false` only | `AccountRequiredError`, `SwidgeError` `POLICY_VIOLATION`, `ProviderError` `INTENT_SIGN_FAILED` and `NONCE_SALT_READ_FAILED`, `ConfidentialSwapError` `CONFIDENTIAL_AUTH_REJECTED`, as for `authenticateConfidentialBalance`. |

#### `clearConfidentialSession`

```ts
clearConfidentialSession (): void
```

Drops the bound account's session, for every protocol instance of that account. Safe with no session or no account. Never throws.

#### `waitForConfidentialSettlement`

```ts
waitForConfidentialSettlement (result: ConfidentialSettlementTarget, options?: ConfidentialSettlementOptions): Promise<ConfidentialSettlement>
```

Confirms a shield or spend by the bound account's NEAR Confidential Balance, independently of the 1Click status (which 1Click shows only with the owner's session and does not document for these quotes, 11.16). Reads the balance like `getConfidentialBalances` every `intervalMs` and compares it with the read from before the operation, until the change the verified quote of `result` implies is seen, or until `timeoutMs`. Only reads: nothing is quoted or sent, on any path, and nothing is signed except the one session of a `cacheSession: false` wait.

| Parameter | Type | Description |
|---|---|---|
| `result` | `ConfidentialSettlementTarget` (`NearIntentsSwidgeResult \| ShieldDeposit \| IntentErrorDetails`) | The `swidge` result of a shield (`toConfidentialBalance`) or spend (`fromConfidentialBalance`), the `createShieldDeposit` result, or the error of a spend whose signed intent was submitted (`CONFIDENTIAL_SUBMIT_REJECTED`, `INTENT_OUTCOME_UNKNOWN`). Its `quoteResponse` says what must change. |
| `options` | `ConfidentialSettlementOptions` | `before`, `intervalMs`, `timeoutMs`, `signal` (section 11.3). |

What settles (`expected` in the outcome):

| Operation (`quoteRequest`) | `operation` | Settled when |
|---|---|---|
| `depositType` `ORIGIN_CHAIN`, `recipientType` `CONFIDENTIAL_INTENTS`, recipient the owner id | `'shield'` | `destinationAsset` credited by at least `quote.minAmountOut`. |
| `depositType` `CONFIDENTIAL_INTENTS`, `recipientType` `CONFIDENTIAL_INTENTS`, recipient the owner id | `'private-swap'` | `originAsset` debited by at least `quote.amountIn` (exact-out: by any amount, since the unused input is refunded into the balance) and `destinationAsset` credited by at least `quote.minAmountOut`. |
| `depositType` `CONFIDENTIAL_INTENTS`, `recipientType` `CONFIDENTIAL_INTENTS`, another owner id | `'private-send'` | The debit only; the other owner's credit is not readable. |
| `depositType` `CONFIDENTIAL_INTENTS`, `recipientType` `DESTINATION_CHAIN` | `'withdraw'` | The debit only; the arrival on the destination chain is the caller's check. |

Behaviour contract:

- `before` defaults to `result.confidentialBalanceBefore` (set on spend results). A shield has none: read `getConfidentialBalances()` before `swidge` or before paying the shield deposit, and pass it.
- A token missing from a read counts as 0. Other credits or debits of the same tokens between the two reads change the comparison; the module cannot tell them apart.
- Transient 1Click failures of a read (network error, timeout, HTTP 429, 5xx) are retried by the client with backoff, then polled through until `timeoutMs`; any other error is thrown at once (for example `CONFIDENTIAL_SESSION_EXPIRED` with `reauth`, `progress` and `resume`: call `ensureConfidentialSession()` on that account, then call again with `resume.args`, the comparison still holds). A malformed balance body is `OneClickApiError` `INVALID_RESPONSE`, thrown at once (fail closed).
- Sessions: each poll reads the cached session afresh, like `getConfidentialBalances`, so a sign-in during the wait is picked up. The wait never signs: a session that nears its expiry mid-wait, or that 1Click refuses once (401), is renewed with its refresh token (11.2.1); one that cannot be renewed ends the wait with the re-login signal (11.2.2), with `progress` and `resume`. With `cacheSession: false`, the wait signs one session before its first read (after the account checks) and uses that token for every poll; it is not cached.
- `signal` ends the wait before the first request, during a sleep, during a read in flight and during the client's retry backoff (`WaitAbortedError`).
- Rejected spend (`result` is a `ConfidentialSwapError` `CONFIDENTIAL_SUBMIT_REJECTED`): the first successful read decides. No change of the spend's tokens (debit and credit observed 0): `NOT_EXECUTED`, returned at once, no waiting. A change (which should not happen): `unexpectedAfterRejection: true` and the support path on the outcome, and the wait goes on as for any spend (`SETTLED` or `TIMEOUT`).
- `timeoutMs` 0 reads once. The outcome is `TIMEOUT` with the last read when the change is not seen in time: the operation may be pending, refunded or failed. It is never resent. `TIMEOUT` carries `support` and `supportText()` (6.6).

Returns `ConfidentialSettlement` (11.3).

| Error | When |
|---|---|
| `ValueError` | `intervalMs` or `timeoutMs` is not a non-negative integer; `result` is not a shield or spend; it is a shield into, or a spend from, another owner's balance; `before` is missing and `result` has no `confidentialBalanceBefore`. No request. |
| `ReadOnlyAccountRequiredError` | No account is bound. No request. |
| `UnsupportedOperationError` | The account has no signing standard. No request. |
| `WaitAbortedError` | `signal` aborted the wait (before the first read, or while it sleeps); the signal's reason is the `cause`. |
| Errors of `getConfidentialBalances` | As listed there; a transient `OneClickApiError` only if no read succeeded before `timeoutMs`. |

#### `createShieldDeposit`

```ts
createShieldDeposit (options: ShieldDepositOptions): Promise<ShieldDeposit>
```

Requests a live shield quote into the bound account's NEAR Confidential Balance for another account or wallet to pay (11.1, 11.8). The bound account is the owner; it signs nothing and sends nothing, so a read-only account works. The quote is verified like a swidge quote (signature, echoed request, amounts, deposit address valid on `fromChain`, deadline and age), the deposit address is marked used in this process, and the request is never retried. Read `getConfidentialBalances()` before the payment and confirm it with `waitForConfidentialSettlement(deposit, { before })`; with the owner signed in, `getSwidgeStatus(deposit.id)` also shows its 1Click status (section 11.16).

| Parameter | Type | Description |
|---|---|---|
| `options` | `ShieldDepositOptions` | The chain, token and exact amount of the payment, the token the balance receives, and the refund address on the paying chain (11.3). |

Returns: `Promise<ShieldDeposit>`, the deposit to pay.

| Error | When |
|---|---|
| `ReadOnlyAccountRequiredError` | No account is bound. |
| `DisposalError` | The account has been disposed. No request. |
| `ValueError` | `refundAddress` is blank, `fromTokenAmount` is not a positive integer amount, or `slippage` is not a decimal from 0 to below 1. No request. |
| `ValueError` | `fromChain` or `toChain` is not supported by 1Click, or `fromChain` is not a supported source chain. |
| `ValueError` | `fromToken` or `toToken` is empty or a malformed 1Click asset id. |
| `ValueError` | The refund address is not valid on `fromChain`. |
| `ConfidentialSwapError` `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`, `CONFIDENTIAL_AUTHENTICATION_REQUIRED` | A `quoteProvider` is configured, or neither `apiKey` nor `baseUrl` is. No request. |
| `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED` | The account cannot own a NEAR Confidential Balance. No request. |
| `ConfidentialSwapError` `CONFIDENTIAL_SESSION_REQUIRED` | 1Click requires user authentication for the quote. If a session token was sent, the session is dropped. |
| `OneClickRequestError` | 1Click rejects the request (unsupported pair or asset, amount too low). |
| `InvalidTokenError` | A token is not listed by 1Click on its chain. |
| `QuoteVerificationError` | `INVALID_RESPONSE`, `INVALID_SIGNATURE` (quotes with Bitcoin on either side currently fail here, section 10), `QUOTE_MISMATCH`, `INVALID_DEPOSIT_ADDRESS`. |
| `QuoteExpiredError` | The quote is already past its deadline or older than `maxQuoteAgeMs`. |
| `QuoteAlreadyUsedError` | 1Click returned a deposit address already used in this process. |
| `OneClickApiError` | Network error, timeout, other HTTP status, or a malformed body. |

### 11.3 Types

`NearIntentsConfidentialBalanceConfig` (the `confidentialBalance` configuration option):

| Field | Type | Default | Description |
|---|---|---|---|
| `sessionDeadlineMs` | `number` | `300000` | How long the signed sign-in payload is valid, in ms. An integer from 1 to 3600000, else `ValueError`. |
| `nonceSalt` | `string` | the current salt of `intents.near` | The `intents.near` salt written into the sign-in nonce, 8 hex characters (else `ValueError`). Unset, the module reads the contract's view `current_salt` from `nearRpcUrl` before it signs and reuses it for 5 minutes (11.2, `authenticateConfidentialBalance`). Set, it is used as is and the NEAR RPC is not called. |
| `nearRpcUrl` | `string \| string[]` | `['https://rpc.fastnear.com', 'https://rpc.mainnet.near.org']` | The NEAR RPC the salt is read from: an https url without credentials, or a list of 1 to 5 such urls tried in order (11.2), else `ValueError`. |
| `cacheSession` | `boolean` | `true` | `true` keeps the access token per account, base url and API key until it expires; `false` keeps none and signs a new session for every balance read. |
| `maxIntentLifetimeMs` | `number` | `345600000` (96 h) | The longest time from now to the deadline of a spend intent the account signs, in ms; a later deadline is refused (11.11). An integer from 1 to 345600000, else `ValueError`. Seen on mainnet (2026-12-17): the quote deadline of a spend is the requested deadline plus 72 hours, and the intent deadline equals the quote deadline. 96 hours is the maximum the NEAR Intents docs give for 1Click's generated payloads. A lower value refuses every spend whose intent 1Click dates further out. |
| `verifyingContracts` | `ConfidentialVerifyingContract[]` | `['intents.near', 'intents.far']` | The verifying contracts a spend intent may name (11.11). A non-empty list of `'intents.near'` and `'intents.far'` (the type allows only these; an empty list throws `ValueError`). Set one to pin it. The spend intent inspected on mainnet (T4, 2026-12-17) named `intents.far`; the default still accepts both. |
| `owner` | `ConfidentialOwnerRef` | none: the bound account is the owner | The one owner of the wallet's balance, as `resolveConfidentialOwner` returns it; the same value on every chain (11.1.1). Format checked in the constructor, else `ValueError`. |

`ConfidentialVerifyingContract`: `'intents.near' | 'intents.far'`.

`ConfidentialOwnerRef`: `{ accountId: string, family: ConfidentialOwnerFamily, index: number, blockchain?: string }`. `ConfidentialOwnerFamily`: `'evm' | 'solana' | 'tron'`. `ConfidentialOwnerChoice`: `{ family, index?, blockchain? }`. `ResolveConfidentialOwnerOptions`: `{ blockchains: string[], owner?: ConfidentialOwnerChoice, stored?: ConfidentialOwnerRecord, discover?: boolean, config?: NearIntentsSwidgeProtocolConfig }`. `ConfidentialOwnerWallet`: `{ getAccount (blockchain: string, index?: number): Promise<IWalletAccountReadOnly> }`. `ConfidentialOwnerRecord`: `{ version: 1, family: ConfidentialOwnerFamily, index: number, accountId: string }`. `ConfidentialOwnerBalance`: `{ accountId, family, index, blockchain?, balances: ConfidentialBalanceEntry[] }`. `ResolvedConfidentialOwner`: `{ owner: ConfidentialOwnerRef, ownerRecord: ConfidentialOwnerRecord, otherBalances: ConfidentialOwnerBalance[], source: 'stored' | 'funds' | 'rule' }`.

`ConfidentialSession`:

| Field | Type | Description |
|---|---|---|
| `accountId` | `string` | The owner id the session was opened for. |
| `standard` | `ConfidentialSigningStandard` | The signing standard used. |
| `expiresAt` | `number` | Unix timestamp (seconds) at which the access token expires. |

`ConfidentialBalanceEntry`:

| Field | Type | Description |
|---|---|---|
| `token` | `string` | The 1Click asset id, for example `'nep141:usdt.tether-token.near'`. |
| `amount` | `bigint` | The available amount, in base units. |

`ConfidentialSigningStandard`: `'erc191' | 'raw_ed25519' | 'tip191'`.

`ShieldDepositOptions`:

| Field | Type | Description |
|---|---|---|
| `fromChain` | `string \| number` | The chain the deposit is paid on (required): a WDK blockchain name, 1Click chain id or EVM chain id. It need not be the bound account's chain. |
| `fromToken` | `string` | The token paid: `'native'`, a contract address or a 1Click asset id on `fromChain`. |
| `toToken` | `string` | The token the balance receives: `'native'`, a contract address or a 1Click asset id on `toChain`. |
| `toChain` | `string \| number` | The chain of `toToken` (default: `fromChain`). |
| `fromTokenAmount` | `number \| bigint` | The exact amount to pay, in base units. |
| `refundAddress` | `string` | The address on `fromChain` that receives refunds (required): usually the paying account's address. |
| `slippage` | `number` | Slippage as a decimal (default: `defaultSlippage`). |

`ShieldDeposit`:

| Field | Type | Description |
|---|---|---|
| `id` | `string` | The swidge id (confirm with `waitForConfidentialSettlement`; with the owner signed in, `getSwidgeStatus` also works, section 11.16). |
| `depositAddress` | `string` | The one-time deposit address to pay. |
| `depositMemo` | `string` (optional) | The memo the payment must carry, if the quote has one. |
| `fromChain` | `string` | The 1Click id of the chain the payment is made on. |
| `fromToken` | `string` | The 1Click asset id of the token to pay. |
| `fromTokenAddress` | `string` (optional) | The contract address of the token to pay; absent for the native token. |
| `amountIn` | `bigint` | The exact amount to pay, in base units. |
| `toToken` | `string` | The 1Click asset id the balance receives. |
| `toTokenAmount` | `bigint` | The expected amount credited. |
| `toTokenAmountMin` | `bigint` | The amount credited at least, after slippage. |
| `recipient` | `string` | The owner id of the receiving NEAR Confidential Balance. |
| `fees` | `SwidgeFee[]` | The 1Click and app fees; the payer's network fee is not included. |
| `expiry` | `number` | Unix seconds of the quote deadline; later payments are refunded. |
| `correlationId` | `string` (optional) | The 1Click correlation id. |
| `quoteResponse` | `OneClickQuoteResponse` | The verified 1Click quote response. |

`ConfidentialSettlementTarget`: `NearIntentsSwidgeResult | ShieldDeposit | IntentErrorDetails`.

`ConfidentialSettlementOptions`:

| Field | Type | Default | Description |
|---|---|---|---|
| `before` | `ConfidentialBalanceEntry[]` | the result's `confidentialBalanceBefore` | The balance read before the operation. Required for a shield. |
| `intervalMs` | `number` | `5000` | Polling interval. A non-negative integer. |
| `timeoutMs` | `number` | `3600000` (1 h) | How long to wait for the expected change. A non-negative integer; 0 reads once. |
| `signal` | `AbortSignal` | none | Stops the wait with `WaitAbortedError`. |

`ConfidentialOperation`: `'shield' | 'private-swap' | 'private-send' | 'withdraw'`.

`ConfidentialBalanceChange`:

| Field | Type | Description |
|---|---|---|
| `token` | `string` | The 1Click asset id. |
| `expected` | `bigint` | The quoted input for a debit (for an exact-out spend any debit settles), the quoted min. output for a credit. |
| `observed` | `bigint` | The change since `before`: the decrease for a debit, the increase for a credit (negative if it moved the other way). |

`ConfidentialSettlement`:

| Field | Type | Description |
|---|---|---|
| `status` | `ConfidentialSettlementState` (`'SETTLED' \| 'TIMEOUT' \| 'NOT_EXECUTED'`) | `SETTLED` once every expected change is seen; `TIMEOUT` if not after `timeoutMs`; `NOT_EXECUTED` for a rejected spend whose first read shows no change. The only outcome field. |
| `unexpectedAfterRejection` | `true` (optional) | A rejected spend whose balance changed anyway. |
| `support`, `supportText()` | `SupportInfo`, `() => string` (optional) | On `TIMEOUT` and with `unexpectedAfterRejection` (6.6). |
| `operation` | `ConfidentialOperation` | The kind of operation. |
| `id` | `string` | The swidge id of `result`. |
| `debit` | `ConfidentialBalanceChange` (optional) | The debit of the origin token, for a spend. |
| `credit` | `ConfidentialBalanceChange` (optional) | The credit of the destination token, for a shield or a private swap. |
| `balances` | `ConfidentialBalanceEntry[]` | The last balance read. |
| `reads` | `number` | How many reads succeeded. |

### 11.4 Owners

| Account (WDK class) | Standard | Owner id | Signature sent to 1Click |
|---|---|---|---|
| `WalletAccountEvm` (and read-only) | `erc191` | the lowercase `0x` address | `secp256k1:` + base58 of r, s and the recovery byte (0 or 1) |
| `WalletAccountSolana` (and read-only) | `raw_ed25519` | hex of the 32-byte public key (64 characters) | `ed25519:` + base58 of the 64-byte signature, plus `public_key: 'ed25519:' + address` |
| `WalletAccountTron` (and read-only) | `tip191` | `0x` + the 20 address bytes (the `41` prefix of the base58check address dropped) | as erc191 |

Rule (DESIGN-OWNER, "Gasless and smart accounts"): an account can own a balance only if intents.near would verify its `sign` output for the address it reports, i.e. the address is the key it signs with. The owner never needs gas (sign-in and spends are off-chain signatures), so gasless wallets lose nothing. One rule (`ownerRefusal`) for the per-instance owner and for `resolveConfidentialOwner` / `confidentialBalance.owner`:

| Account kind | Owner | Evidence (published package) |
|---|---|---|
| Solana gasless (`WalletAccountSolanaGasless`) | yes, `raw_ed25519` | address and `sign` from the plain Solana signer; the paymaster only pays the fee |
| EVM 7702 gasless (`WalletAccountEvm7702Gasless`, detected by `_config.delegationAddress`) | yes, `erc191` | address is the EOA, `sign` is the EOA's |
| ERC-4337 / Safe (`WalletAccountEvmErc4337`) | no | address is the Safe, `sign` is a Safe signature |
| Tron gas-free (`WalletAccountTronGasfree`) | no | address is the GasFree contract account, `sign` uses the owner key |
| gasless of an unknown package (`getPaymasterTokenBalance` only) | no (fail closed) | not known |

Refused before any request: the "no" kinds above, with `UnsupportedOperationError` (`getConfidentialAccountId`, `authenticateConfidentialBalance`) or `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED` (balance reads, shields, spends, `resolveConfidentialOwner`), whose message names the plain wallet of the same seed to register for the owner and says the account can still fund the balance; and Bitcoin, TON (also TON gasless), Aptos and accounts whose family is not recognised. The family comes from the wallet class name, as for the source chain.

### 11.5 Session lifetime

- The sign-in payload is the JSON string `{"signer_id","verifying_contract":"intents.near","deadline","nonce","intents":[]}`, with `deadline` `sessionDeadlineMs` ahead and a 32-byte versioned nonce: magic `5628f6c6`, version 0, the 4-byte salt (`nonceSalt`, else the current salt read from `intents.near`, 11.2), the deadline and the start time (u64 little endian, nanoseconds) and 7 random bytes, as base64.
- The access token is kept in memory only, keyed by the wallet account object and by the session scope of the 1Click client: its base url and a fingerprint of its API key. Every protocol instance of that account with the same `baseUrl` and `apiKey` (WDK core builds a new one on every `getSwidgeProtocol` call) shares it. An instance with another `baseUrl` (a partner proxy, a test server) or another or no `apiKey` never receives it and must sign in itself. It is never on the protocol instance.
- The API key fingerprint is a SHA-256 of the key with a module-specific prefix. It is non-reversible, held in a private field and a module-level map only, and never logged, returned, serialised or put in an error. A random per-process key was not used because the fingerprint is only compared inside the process and the API key is already high entropy.
- The access token lifetime 1Click returns (`expiresIn`) must be 60 to 86400 seconds (1 minute to 24 hours). Anything else, including `1e400` (read as Infinity), is a failed sign-in (`OneClickApiError` `INVALID_RESPONSE`) and no session is kept: a server number cannot keep a token in memory for the life of the process.
- The refresh token is kept with it, in a closure, and renews the access token without a signature (11.2.1). The session (both tokens) is dropped when the refresh token expires (as 1Click sets `refreshExpiresIn`: 7 days on mainnet, 2026-12-18, 11.2.3; kept at most 30 days after the sign-in, 30 seconds early; a renewal does not extend it), when a renewal gets a 4xx or 1Click refuses the renewed token (for that scope), on `clearConfidentialSession()` (every scope), and on the first use after the account reports `disposed` (through `account.dispose()` or the wallet manager's `dispose()`, every scope). Then `ensureConfidentialSession()` signs in again.

Why the scope: before it, a second protocol instance of the same account pointed at another `baseUrl` found the first instance's session and sent `Authorization: Bearer <token>` to that host, which could then read the private balance until the token expired.

### 11.6 TypeScript and WDK core

WDK core returns this class from `getSwidgeProtocol`, so the methods exist at runtime, but core types the result as `ISwidgeProtocol`. TypeScript callers cast:

```ts
const nearIntents = account.getSwidgeProtocol('near-intents') as NearIntentsSwidgeProtocol
```

The inherited `swap` and `bridge` map only base options into `swidge`; `toConfidentialBalance` and `fromConfidentialBalance` are reachable through `quoteSwidge` and `swidge` only.

### 11.7 Requests

| Request | Auth | Retry |
|---|---|---|
| NEAR RPC `POST` to each url of `nearRpcUrl` in turn, `{ jsonrpc: '2.0', id: 'wdk-near-intents-salt', method: 'query', params: { request_type: 'call_function', finality: 'final', account_id: 'intents.near', method_name: 'current_salt', args_base64: 'e30=' } }`, before a sign-in with no cached salt, unless `nonceSalt` is set | none; no API key, token or account data is sent | read-only view: once per url after HTTP 429, 5xx, a timeout or a network error, then the next url, within `timeoutMs`; never after a malformed answer or another status |
| `POST /v0/auth/authenticate` `{ signedData }` | none needed; `X-API-Key` is sent when `apiKey` is set | never |
| `GET /v0/account/balances` (also every poll of `waitForConfidentialSettlement`) | `Authorization: Bearer <access token>`; `X-API-Key` when `apiKey` is set | within `retries` |
| `GET /v0/status` (a shield or spend) | `X-API-Key` when `apiKey` is set, plus the owner's valid cached session as `Authorization: Bearer` (observed live, not in the OpenAPI; 11.16); public swaps never carry the session | within `retries` |
| `POST /v0/quote` (shield, spend preview) | `X-API-Key` when `apiKey` is set; `Authorization: Bearer <access token>` when the account has a valid session | never |
| `POST /v0/quote` (spend, live) | `X-API-Key` when `apiKey` is set; `Authorization: Bearer` with the token of the balance read just before | never |
| `POST /v0/generate-intent` `{ type: 'swap_transfer', standard, signerId, depositAddress }` | `X-API-Key` when `apiKey` is set; no Bearer | never |
| `POST /v0/submit-intent` `{ type: 'swap_transfer', signedData }` | `X-API-Key` when `apiKey` is set; no Bearer | never |

### 11.8 Shield

A shield moves funds from a chain into the bound account's NEAR Confidential Balance. It is one hop: one 1Click quote, one deposit, no intent signature.

| | Own chain | Another payer |
|---|---|---|
| Call | `quoteSwidge` / `swidge` with `toConfidentialBalance: true` | `createShieldDeposit(options)` |
| Who pays | the bound account, a normal swidge deposit | another account of the host app, or any wallet, with its own send |
| Source chain | the account's chain (as for any swidge) | `fromChain`, any supported source chain |
| Refund address | the account's address, or `refundAddress` | `refundAddress` (required) |
| Checks | every swidge check: balance before the live quote, balance and gas after it, fee caps, one quote one send | quote verification; the deposit address is marked used |

The quote request:

- `depositType: 'ORIGIN_CHAIN'`, `recipientType: 'CONFIDENTIAL_INTENTS'`, `recipient`: the owner id (11.4), `refundType: 'ORIGIN_CHAIN'`, `swapType: 'EXACT_INPUT'` (1Click does not support `FLEX_INPUT` into a NEAR Confidential Balance; the `swapType` configuration does not apply), `confidentiality: 'basic'`. The amount is `fromTokenAmount`, or on `quoteSwidge` and `swidge` `useMaxAmount: true` (the max. send of `fromToken`, with the gas reserve of any max. send, section 3.4); `toTokenAmount` throws `ValueError`. `createShieldDeposit` takes `fromTokenAmount` only.
- `destinationAsset` is `toToken` on `toChain` (default: the source chain). The same asset in and out is allowed for a shield.
- The echoed `recipientType` and `recipient` are checked like every other echoed field (`QUOTE_MISMATCH`).
- The account's session token is sent as `Authorization: Bearer` when the account has a session that does not expire within 30 seconds (an expiring session is dropped and not sent). Whether 1Click requires it is not confirmed (open question for 1Click). A 1Click refusal that asks for user authentication (HTTP 401 or 403, or an authentication message, about confidential or user authentication) is `ConfidentialSwapError` `CONFIDENTIAL_SESSION_REQUIRED`; if a token was sent, the session is dropped. With `cacheSession: false` no token exists, so none is sent.
- A shield needs `apiKey` or `baseUrl`. A `quoteProvider` is refused (`CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`): it would receive only the request body, and the session token never leaves the module. Keyless is refused (`CONFIDENTIAL_AUTHENTICATION_REQUIRED`). Both before any request.
- The recipient is always the owner id in this release: a `recipient` option must be unset or equal to the owner id (any letter case). Shielding into another owner's balance is not supported.

After the deposit, `getSwidgeStatus(id)` and `waitForCompletion(id)` work with the owner signed in (the session goes with the status request, section 11.16); without a session they throw `ConfidentialStatusUnavailableError`. Read `getConfidentialBalances()` before the shield and confirm it with `waitForConfidentialSettlement(result, { before })`. Bitcoin stays refused at the quote signature check (section 10), before anything is sent.

What is public: the deposit on the source chain (sender, amount, time), and the transfer into the balance on `intents.near`, which names the owner id. A shield hides later activity inside the balance, not the shield.

### 11.9 Limitations

- Live runs (separate harness, small amounts, mainnet; runs T0 to T25 on 2026-12-17 and C1 to C7 on 2026-12-18): spends, swaps, withdraws and private sends, shields from Solana and Base, the one owner per wallet (11.1.1), the owner lock with discovery (11.1.2), the 1Click status of shields and spends with the owner's session (11.16), and `waitForConfidentialSettlement`; on 2026-12-18 also restore discovery, two owners and the merge, a Tron owner (shield into it, withdraw by it), a spend 1Click rejected (HTTP 400, nothing moved) and the session renewal with the refresh token (11.2.1, 11.2.3, read only). Not run live yet: Bitcoin (dry quotes only), gasless owners, a completed refund (an underpaid shield waits for its refund until its deposit deadline, 2026-12-21T22:16:24.993Z), the re-login path after a refresh token expires (11.2.2), and shields from other chains.
- Spends in this release: withdraw (`DESTINATION_CHAIN`), private swap into the own balance and private send to another owner id (`CONFIDENTIAL_INTENTS`), exact-in, exact-out, and on `swidge` a max. spend. Not supported: `FLEX_INPUT` spends, a max. spend on `quoteSwidge`, a swap into another owner's balance (a private send keeps the token), moving the balance to the public NEAR Intents balance (`INTENTS`, section 11.14), and shielding into another owner's balance.
- Spend: live spends ran on mainnet (above). The intent shape the verifier accepts is the one the near.com app checks before it signs; the verifying contract is accepted as `intents.near` or `intents.far` by default (or the `verifyingContracts` setting). The spend intent inspected on mainnet (T4, 2026-12-17) named `intents.far`; the default is unchanged, and `verifyingContracts: ['intents.far']` pins it. The first live spend attempt (2026-12-17, refused before signing) showed 1Click's intent deadline: the requested deadline plus 72 hours, so the intent deadline cap is 96 hours (11.11). A spend quote with a deposit memo is refused.
- The spend lock is per process. Two processes or devices of the same owner can still spend at the same time; the intents contract then refuses the one the balance does not cover.
- Shield: the need for the session token on a shield quote, and the assets 1Click shields, are not confirmed. A refused asset is `OneClickRequestError`.
- Gasless owners and Tron owners have not run on mainnet (gasless variants were checked in the published wallet code only, DESIGN-OWNER). A wrapper class must keep the `WalletAccountEvm`, `WalletAccountSolana` or `WalletAccountTron` name prefix.
- Confidential, not anonymous: the owner id is the account's public address, and the transfers into and out of the balance are public on their chains.

### 11.10 Spend: withdraw, private swap and private send

A spend takes funds out of the bound account's NEAR Confidential Balance. It is a 1Click quote whose deposit comes from the balance, executed as an intent the account signs, not as a chain transaction.

| | Withdraw | Private swap | Private send (11.13) |
|---|---|---|---|
| Call | `swidge({ fromConfidentialBalance: true, fromToken, toToken, toChain, recipient, fromTokenAmount })` | `swidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken, toToken, fromTokenAmount })` | `swidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken, toToken: fromToken, recipient: <owner id>, fromTokenAmount })` |
| Quote | `depositType` and `refundType` `CONFIDENTIAL_INTENTS`, `refundTo` the owner id, `recipientType` `DESTINATION_CHAIN`, `recipient` the given address (checked on `toChain`) | the same, with `recipientType` `CONFIDENTIAL_INTENTS` and the owner id as `recipient` | the same, with `recipientType` `CONFIDENTIAL_INTENTS` and the other owner id as `recipient` |
| Tokens | `fromToken`: the 1Click asset id the balance holds. `toToken`: resolved on `toChain` | `toToken`: a 1Click asset id, or a token on `toChain` if set; not the same asset as `fromToken` | `toToken`: the same asset as `fromToken` |

Common: `confidentiality` `'basic'`, `apiKey` or `baseUrl` required, refused with a `quoteProvider` and keyless (before any request). The amount is exactly one of `fromTokenAmount` (`EXACT_INPUT`), `toTokenAmount` (`EXACT_OUTPUT`) or, on `swidge` only, `useMaxAmount` (section 11.12); more than one throws `ValueError`, because a spend signs a transfer and a mix would have to be guessed. `FLEX_INPUT`, a `swapType` that does not match the amount option, `confidential: false`, `fromChain`, `refundAddress` and `toIntentsBalance: true` throw `ValueError`. A spend into a balance with a `recipient` that is not an owner id throws `ValueError` before any request. The echo check covers `swapType`, `amount`, `depositType`, `refundType`, `refundTo`, `recipientType` and `recipient` like every echoed field.

`quoteSwidge` with these options is a dry preview: no session needed (the token is sent when the account has a valid one), no balance read, nothing signed, no network fee. Because it reads no balance, it refuses `useMaxAmount` (`ValueError`): quote the amount `getConfidentialBalances()` returns instead.

`swidge`, in order, each request once:

1. Option, setup and owner checks; the account must be able to sign and not be disposed. Fee caps of the call are validated.
2. The token list (`GET /v0/tokens`, only when it is not cached yet, as on the first spend; it is cached for `tokenCacheTtlMs`); tokens and recipient are resolved. So the first request of a spend can be the token list, before the balance read.
3. A fresh balance read (`GET /v0/account/balances`) with the account's session (with `cacheSession: false`, a new sign-in). Exact-in: if the balance holds less than `fromTokenAmount` of `fromToken`, `SwidgeError` `INSUFFICIENT_TOKEN_BALANCE`, no quote. Exact-out and max.: if it holds none of `fromToken`, the same error, no quote. A max. spend takes the amount held as `fromTokenAmount`. The quote request is built.
4. One live quote (`POST /v0/quote`) with the read's token as Bearer, verified (signature, echo, amounts). The deposit address must be a NEAR account id; a quote with a deposit memo is refused (`QuoteVerificationError` `INVALID_RESPONSE`). Deadline and age (`QuoteExpiredError`) and `minAmountOut` are checked. Exact-out: if the balance read of step 3 holds less than the quote's `amountIn`, `SwidgeError` `INSUFFICIENT_TOKEN_BALANCE`, nothing signed. Then the fee caps. There is no network fee item: the account pays none, so a `maxNetworkFeeBps` cap passes.
5. The deposit address is marked used for this process (`QuoteAlreadyUsedError` if it already was). From here, the quote is never used again, whatever happens next.
6. `POST /v0/generate-intent` `{ type: 'swap_transfer', standard, signerId: <owner id>, depositAddress }`.
7. The payload check of 11.11. Any deviation: `ConfidentialSwapError` `CONFIDENTIAL_INTENT_REJECTED`, nothing signed.
8. Deadline and age of the quote again (`maxQuoteAgeMs`: this, not the intent deadline, keeps the price fresh; see 11.11), then the disposal check.
9. `account.sign(payload)` over the exact string 1Click returned; the signature is re-encoded as for the sign-in (11.4).
10. `POST /v0/submit-intent` `{ type: 'swap_transfer', signedData: { standard, payload, signature[, public_key] } }`.

Result: `id` and `depositAddress` are the quote's deposit address (confirm the spend with `waitForConfidentialSettlement(result)`; with the owner signed in, `getSwidgeStatus` shows its 1Click status, section 11.16), `confidentialBalanceBefore` the origin and destination amounts of the balance read before the live quote, `hash` absent, `transactions: []`, `hashType: 'intent'`, `intentHash` from 1Click, `depositSubmitted: true`, `networkFeeMode: 'sponsored'`, `fees` the protocol and app fees, `correlationId` of the submission (else of the generation, else of the quote).

After the signature:

| Outcome | Error | Meaning |
|---|---|---|
| HTTP 400, 401 or 422, any message (mainnet T7: HTTP 400 `Signed intent simulation failed`) | `ConfidentialSwapError` `CONFIDENTIAL_SUBMIT_REJECTED`, `outcome: 'rejected'`, with `id`, `depositAddress`, `intentDeadline`, `quoteResponse`, `confidentialBalanceBefore`, the 1Click `status`, `apiMessage`, `correlationId` and `body`, and the 1Click error as `cause`. Message: "1Click rejected the signed intent (HTTP <status>: <message>, correlationId: <id>): it was not executed and will not execute, and nothing was spent. It is safe to get a new quote; this one is marked used." | 1Click rejected the intent before publishing it. Get a new quote. `waitForConfidentialSettlement(error)` confirms it with one balance read (`NOT_EXECUTED`). |
| Timeout, network error, a 5xx or any other HTTP status (403, 404, 409, 429 included), or a 2xx without `intentHash` or not JSON | `ProviderError` `INTENT_OUTCOME_UNKNOWN`, `outcome: 'unknown'`, with `id`, `depositAddress`, `intentDeadline`, `correlationId`, `quoteResponse`, `confidentialBalanceBefore`, `support`, `supportText()` and the original error as `cause` | The intent may have been executed, or may still be until `intentDeadline`. Check again before a new quote (`waitForConfidentialSettlement(error)`; with the owner signed in, `getSwidgeStatus`): a second spend can execute next to the first. If it stays unresolved, open a ticket at `https://near.com/support` with `error.supportText()` (6.6). |

Neither is retried, and the module never signs the same quote twice. The deposit address stays marked used either way: a rejected spend gets a new quote and a new deposit address, never the old one.

Why 400, 401 and 422 are a rejection (decision of 2026-12-18, Tyler, after mainnet T7): the OpenAPI documents HTTP 400 "Invalid signature or intent data" and 401 "API key or JWT token is invalid" for `POST /v0/submit-intent`, both refusals before the intent is processed; 422 is a validation refusal. T7 (a tampered signature) got HTTP 400 `Signed intent simulation failed`; nothing moved in the balance and, with the owner's session, the status stayed `PENDING_DEPOSIT`. A spend 1Click rejects will not go through, so the module says so. This replaces the earlier exact-message rule (`CONFIDENTIAL_SIGNATURE_REJECTED`, 400 or 401 with one of four documented messages). A 5xx is never a rejection: the server may have published the intent before it failed.

Spend lock: `swidge` with `fromConfidentialBalance` holds an in-memory lock on the owner id from the owner check to the end of the submission, released in all cases. A second concurrent spend of the same owner id in this process (another protocol instance or account object included) throws `SwidgeError` `SPEND_IN_PROGRESS` before any request. Two concurrent spends would both pass the balance check; the second would fail at the intents contract after its deposit address was used. The lock is per process: it does not cover other processes or devices. Fail fast was chosen over waiting so a caller never signs a spend it started under a balance read that is no longer true.

### 11.11 The intent check (why the module signs only decoded payloads)

1Click generates the intent of a spend; the account signs it with its wallet's message signature. A message signature authorises whatever the message says, and the account cannot see it. So the module never signs a payload it has not decoded and matched against the verified quote. This is the spend's counterpart of the quote signature check (section 7.1): the quote check proves 1Click issued the deposit address for this request; the intent check proves the account signs a transfer of exactly the quoted amount to exactly that address, and nothing else.

The payload string must decode to a JSON object with exactly the fields `deadline`, `intents`, `nonce`, `signer_id` and `verifying_contract`, and:

| Rule | Refused when |
|---|---|
| One object | The string has any byte before its opening brace or after its closing brace (whitespace included). |
| Repeated keys | Any object of the payload, at any depth, repeats a key. Checked on the raw string with a small strict scanner, not with `JSON.parse` (which keeps the last copy). |
| Escapes | The string writes any character as a `\u` escape, in a key or a value. |
| Standard | The intent's `standard` is not the owner's (`erc191`, `raw_ed25519`, `tip191`). |
| Signer | `signer_id` is not this account's owner id. |
| Contract | `verifying_contract` is not one of the allowed contracts: `intents.near` or `intents.far`, or the `confidentialBalance.verifyingContracts` list if set. |
| Deadline | `deadline` is not a strict RFC 3339 UTC date (`YYYY-MM-DDTHH:MM:SS[.1 to 9 digits]Z`, real calendar fields), is not after now, is after the quote deadline, or is more than `confidentialBalance.maxIntentLifetimeMs` (default 345600000, 96 hours) after now. A fraction finer than a millisecond counts as the next millisecond. |
| Nonce | `nonce` is not the base64 encoding of exactly 32 bytes, does not start with the versioned nonce magic `5628f6c6` and version `0`, or its deadline (bytes 9 to 16, u64 little endian, nanoseconds) is after the payload deadline, compared to the nanosecond. An equal or earlier nonce deadline passes. |
| One intent | `intents` is not a list of exactly one element, or that element is not an object. |
| Transfer | The intent is not `"intent": "transfer"`, or has fields other than `intent`, `receiver_id`, `tokens` and `memo`. |
| Memo | `memo` is present and not the empty string. |
| Receiver | `receiver_id` is not exactly the quote's deposit address. |
| Token | `tokens` is not an object with exactly one key, `imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe:<originAsset>` (the treasury's token of the quote's origin asset). |
| Amount | The amount is not the quote's `amountIn`, as the same decimal string. |

Any failure throws `ConfidentialSwapError` `CONFIDENTIAL_INTENT_REJECTED` with the rule in the message and the generation's `correlationId`; `account.sign` is not called. The payload is never re-serialised: the string that passed the check is the string the account signs and the string that is submitted (1Click rejects any byte difference). Beyond the magic, the version and the deadline, the nonce's inner layout (salt, start time, random bytes) is not checked: 1Click and the intents contract own it, and a wrong nonce is a refused intent, not a different transfer.

Why the raw-string rules: the account signs the whole string, but the check reads a decoded object. If the two can differ, the signature authorises something the check never saw. A repeated key is read as its last copy by `JSON.parse`, while another parser may read the first copy or merge them; so a payload whose last copies are honest could carry a hostile first copy. Bytes around the object and `\u` escapes do not change what `JSON.parse` reads, but a wallet that shows the raw message would show something that does not look like the deposit address. A deadline in a loose form (`Date.parse` accepts RFC 1123, local times, offsets and hour 24) could be read differently by the intents contract, which parses RFC 3339.

Why these deadline rules: 1Click writes the quote deadline into the intent it generates, and the payload must be signed as generated. A mainnet spend attempt on 2026-12-17 showed that for a spend the quote deadline is the requested deadline (`deadlineMs`) plus exactly 72 hours, and the intent and nonce deadlines equal it. The 72 hours are inferred from the exact timestamps of that run, not documented; no request field shortens them. The NEAR Intents docs allow up to 96 hours for the payloads 1Click generates, so the cap is 96 hours by default and at most: it refuses an absurd deadline, and the quote deadline rule is what binds the intent. A caller may set a lower cap, but then every spend is refused while 1Click dates its intents further out.

What a signed intent can do until its deadline: 1Click can execute it (only 1Click can submit it; `intents.far` has no public RPC) as the quoted swap only: the quoted input to the quote's deposit address, the output to the quote's recipient, a refund to the quote's `refundTo` (the owner's balance), and no less than the quote's `minAmountOut` (the price floor). The intent deadline therefore does not protect the price; `maxQuoteAgeMs` does (default 120000, 2 minutes; set it lower for tighter pricing): the module checks the quote age after generate-intent and refuses to sign a quote older than that. It also means a signed intent whose submission timed out (or failed with a 5xx) stays valid: `INTENT_OUTCOME_UNKNOWN` carries `intentDeadline`, and a new quote signed before the balance shows that the first did not run can execute next to it. An intent 1Click rejected (`CONFIDENTIAL_SUBMIT_REJECTED`) was not published and will not execute (11.10).

Why the nonce and memo rules: a payload that is not a versioned nonce is not what 1Click generates; and a memo cannot change the amount or receiver, but 1Click documents none for a spend, so a memo the module cannot read does not ride along with the signature.

### 11.12 Exact-out, max. and min. output of a spend

Each variant was added only because the intent check of 11.11 still binds the signature to the verified quote: the signed amount must equal the quote's `amountIn`, and the receiver must equal the quote's deposit address. Neither rule depends on the swap type.

| Variant | Option | What changes | Why it is safe |
|---|---|---|---|
| Exact-out | `toTokenAmount` (`swapType` `EXACT_OUTPUT`, optional) | The quote request has `swapType: 'EXACT_OUTPUT'` and `amount` the output. The quote's `amountIn` is the input the balance pays. | The quote check already requires `amountOut >= amount` and `minAmountIn <= amountIn` for exact-out quotes. The signed transfer is exactly `amountIn`. If 1Click needs less, the rest is refunded to `refundTo` with `refundType` `CONFIDENTIAL_INTENTS`: back into the balance, not to a chain. The balance must hold some of `fromToken` before the live quote and at least `amountIn` after it, else nothing is signed. |
| Max. | `useMaxAmount: true`, `swidge` only | The input is the amount of `fromToken` in the fresh balance read, as an exact-in spend. There is no gas to keep back: a spend pays no network fee. | It is an exact-in spend of an amount the module read just before. If the balance moves before the intent executes, the intents contract refuses the transfer; nothing else can be spent. `quoteSwidge` refuses it because it never reads the balance (it needs no session). |
| Min. output | `minAmountOut` | Nothing in the request. The quote's `minAmountOut` must be at least the option, for withdraws, private swaps and private sends, on `quoteSwidge` and on `swidge` before the intent is generated (`SwidgeError` `COULD_NOT_MET_THRESHOLD`). | A local check of the verified quote; nothing is signed when it fails. |

`FLEX_INPUT` stays refused: with a flexible input the transfer 1Click generates might not be the quote's `amountIn`, and the module signs only an exact amount.

### 11.13 Private send to another owner

`swidge({ fromConfidentialBalance: true, toConfidentialBalance: true, fromToken, toToken, recipient, fromTokenAmount })` with `recipient` another owner id moves `fromToken` from the bound account's NEAR Confidential Balance into the balance of that owner id. It is the private swap of 11.10 with another recipient: the same quote type (`CONFIDENTIAL_INTENTS` to `CONFIDENTIAL_INTENTS`), the same intent check, the same signature and submission.

A wrong owner id loses the funds. A private send cannot be undone, and funds sent to an id nobody signs for stay there for good.

Recipient rules, checked before any request (`ValueError` otherwise):

| Recipient | Accepted form |
|---|---|
| EVM owner (erc191) | `0x` and 40 hex characters in mixed case with a valid EIP-55 checksum. Lower case, upper case or no letters (no checksum) only with `allowUnchecksummedRecipient: true`. Sent in lower case. |
| Tron owner (tip191) | `0x` and the 20 address bytes as 40 hex characters (what the Tron owner's `getConfidentialAccountId()` returns, in lower case), with the same case rule: the EIP-55 form, or `allowUnchecksummedRecipient: true`. Or the Tron owner's `T...` address with a valid base58check checksum: read as its `0x` owner id (the 20 address bytes, the `0x41` prefix dropped, as `getConfidentialAccountId()` derives it) and treated as checksummed, so no `allowUnchecksummedRecipient` is needed. Sent in lower case. |
| Solana owner (raw_ed25519) | 64 lowercase hex characters (the public key). A Solana base58 address is refused. The form has no checksum. |
| Obvious burn ids | Refused, also with `allowUnchecksummedRecipient`: a `0x` id below `0x10000` (the zero address, the precompiles, `0x...dEaD`), `0xdead` followed by zeros, one hex digit repeated, the all-zero Solana key and a Solana key of one repeated digit. |
| Anything else | Refused: a NEAR account name, a wrong length, a wrong EIP-55 checksum, a `T...` address with a wrong base58check checksum. |

The owner's own id (a private swap) is not held to the checksum and burn rules.

Why the checksum rule: an owner id is a bare hex string with no chain context, and a lowercase `0x` id carries no EIP-55 checksum, so a one-character typo gives another valid id. The module cannot detect it. `allowUnchecksummedRecipient: true` is the caller's statement that the recipient confirmed the id. The error message says this.

What the module cannot tell: whether anyone controls an owner id, whether it is a contract, a token or a smart account (an ERC-4337 or Safe address never signs for a NEAR Confidential Balance, see 11.4), and whether the id has ever authenticated with 1Click (open question to 1Click). It cannot tell an EVM owner id from a Tron owner id either (same form). The id is the recipient's own: get it from the recipient's `getConfidentialAccountId()` and confirm it with them.

- Same asset: `toToken` must be `fromToken`. A swap into another owner's balance is refused (`ValueError`): 1Click classifies a confidential transfer by the same asset on both sides, and a swap to another owner is not a flow this module was built for.
- Self send: `recipient` equal to the owner id (any accepted case) is a private swap and needs another token; the same asset into the own balance is refused as a no-op (`ValueError`).
- Exact-out and `minAmountOut` work as in 11.12; `useMaxAmount` on `swidge` sends the whole balance of the token.

What a private send reveals:

- The amounts and timing of every shield are public (11.8). A private send hides only the move inside the balance.
- It is only as private as 1Click: 1Click and the operators of the private shard see the sender, the recipient, the token and the amount.
- The recipient must already control the NEAR Confidential Balance of that owner id: it is the account whose wallet signs for that id (EVM, Tron or Solana key). Funds sent to an id nobody controls are lost, and beyond the burn ids above the module cannot detect that.

### 11.14 Public NEAR Intents balance: not supported

Moving funds from a NEAR Confidential Balance into a public NEAR Intents balance (1Click `recipientType` `INTENTS`) is not offered. The option `toIntentsBalance: true` on `quoteSwidge` or `swidge` (for any swidge, not only spends) throws `ValueError` before any request.

Why: the NEAR Intents Agent API refuses moves from a confidential balance back to the public balance (`public_balance_exit_only`), and whether 1Click keeps the `CONFIDENTIAL_INTENTS` to `INTENTS` route for partners is an open question to 1Click. Until 1Click confirms it, the module offers no flow that could stop working or strand funds in a balance the user does not expect. Withdraw to an address on a chain instead (11.10).

### 11.15 Bridge style: USDT from chain A to chain B

Two ways, both through `swidge`:

| | Option A: confidential swap | Option B: through the NEAR Confidential Balance |
|---|---|---|
| Calls | One: `swidge({ fromToken, toToken, toChain, recipient, fromTokenAmount, confidential: true })` from the account on chain A. | Two: a shield on chain A (`toConfidentialBalance: true`, 11.8), later a withdraw (`fromConfidentialBalance: true`, `toChain`, `recipient`, 11.10). |
| Setup | `apiKey` or `baseUrl` (keyless is public only). | `apiKey` or `baseUrl`, an EVM, Solana or Tron owner account, and a session (`ensureConfidentialSession()`) for the withdraw. |
| Signatures | The deposit transaction only. | The shield deposit, the sign-in message, and the intent of the withdraw. |
| What is public | The deposit on chain A and the payout on chain B, close in time and amount. | The shield deposit and the payout, each at its own time and amount; the shield names the owner id on `intents.near`. |
| Costs | The fees the quote shows. | The fees each of the two quotes shows. |

Option A is the default recommendation: one call, one quote, no session and no intent signature. Option B is for a user who wants the time gap: the funds wait in the balance, and the withdraw can go out later, in other amounts, to another chain. In exchange the user pays the fees of two quotes, signs a sign-in message and an intent with the owner account, and exposes the owner id in the shield. Neither option hides the deposit or the payout.

### 11.16 Status of shields and spends

**Observed live, not in the OpenAPI (read-only probe, mainnet, 2026-12-17).** `GET /v0/status?depositAddress=<confidential deposit address>` answers:

| Headers | Answer |
|---|---|
| none | 404 "Deposit address ... not found" |
| `X-API-Key` (partner key) | 404 |
| `Authorization: Bearer` (partner key) | 404 |
| `Authorization: Bearer` (owner session) alone | 401 "Invalid token" |
| `X-API-Key` (partner key) + `Authorization: Bearer` (owner session) | **200** with the status |

With the pair, 13 settled shields and spends of two owners (T2, T4, T6, T9, T11, T12, T14, T15, T16, T18, T22, T23, T24) answered `SUCCESS`, and T7 (the tampered-signature spend that `POST /v0/submit-intent` refused with HTTP 400) answered `PENDING_DEPOSIT`: not executed at the time of the probe. `GET /v0/account/history` stays HTTP 403 (invite-only). The earlier reading (status 404 for every confidential quote, so no status) came from requests without the session; it is corrected here and in 11.17.

What the 1Click OpenAPI spec (the copy reviewed on 2026-12-17) says:

- `GET /v0/status` (`getExecutionStatus`): security `X-API-Key` or `JWT-auth` (the legacy partner JWT); the `User-Session` scheme (the owner's token from `/v0/auth/authenticate`) is not listed. 404 means "Deposit address not found". The session requirement for confidential quotes is undocumented (asked of 1Click: document it and confirm it is stable).
- `GET /v0/account/history` (`getHistory`): "public and confidential transaction history" with the owner's session, filters by `depositAddress`, `status` and the confidential types. "History is invite-only for now" (HTTP 403). The module does not call it.
- `GET /v0/account/balances` (`getBalances`): `User-Session` security, the source of `getConfidentialBalances`.

What the module does:

- `getSwidgeStatus` sends the account's cached session (from a sign-in, same `baseUrl` and `apiKey`; renewed without a signature near its expiry and once after a 401, 11.2.1) as `Authorization: Bearer` next to `X-API-Key` for an id this process quoted as a shield or spend (a process-wide registry of ids and expiry times, kept 7 days after the quote deadline, at most 10,000), or any id with `confidential: true`. The status maps like a public swap (3.5). Public swaps never carry the session. A status read never signs a new session (with `cacheSession: false` there is none to send). The token is a request secret: never in errors or logs.
- With `confidentialBalance.owner` set, an instance bound to another account sends the owner account's cached session instead, found as for a balance read (11.1.1: owner-id index, same scope, none with `cacheSession: false` on that instance). It never signs; it may renew the owner's session. Without an owner session, its error message names the owner account to sign in with (`reauth`); a 401 the renewal does not fix drops the owner's session.
- Without a session that can be had without a signature (another instance or scope, signed out, not renewable, disposed), the 404 is `ConfidentialStatusUnavailableError` with `sessionSent: false` and `reauth`, whose message says to call `ensureConfidentialSession()` on that account or use `waitForConfidentialSettlement`. With the session, a 404 or 403 is `ConfidentialStatusUnavailableError` with `sessionSent: true` (use the balance), and a 401 renews the session once and asks again; a second 401, or a renewal that fails with a 4xx, drops the session and is the same error with `reauth` (sign in again, or use the balance). `waitForCompletion` throws it at once, without `notFoundGraceMs`. Any other 404 stays a plain `NoSuchElementError`.
- `waitForConfidentialSettlement` (11.2) stays the confirmation the module relies on, from the owner's balance and the verified quote. It does not read the status: the status is undocumented for these quotes, and the two are independent checks (rationale in 12).
- `INTENT_OUTCOME_UNKNOWN` tells the caller to check again from the balance (`waitForConfidentialSettlement(error)`) or with `getSwidgeStatus(id)` (owner signed in) before a new quote, then to open a support ticket (6.6). `CONFIDENTIAL_SUBMIT_REJECTED` says the spend did not and will not execute; a `PENDING_DEPOSIT` status after it (T7) matches that.

### 11.17 1Click spec audit after the mainnet run (2026-12-17)

Sources: the OpenAPI at `https://1click.chaindefuser.com/docs/v0/openapi.yaml` (read 2026-12-17; the quoted lines are identical in the copy of 2026-12-07) and the docs pages named below (docs.near-intents.org, read 2026-12-17). Nothing state-changing was sent for this audit.

**Authentication (partner key, owner session).** The OpenAPI declares three schemes:

```yaml
X-API-Key:    { type: apiKey, in: header, name: X-API-Key }
              description: API key for partner authentication (recommended)
JWT-auth:     { type: http, scheme: bearer, bearerFormat: JWT }
              description: JWT token in Authorization header (legacy, use X-API-Key instead)
User-Session: { type: http, scheme: bearer, bearerFormat: JWT }
              description: User session token obtained from /auth/authenticate
```

`/v0/quote`, `/v0/status`, `/v0/deposit/submit`, `/v0/generate-intent` and `/v0/submit-intent` list `X-API-Key` or `JWT-auth`; `/v0/account/balances` lists `User-Session`; `/v0/auth/authenticate` and `/v0/tokens` list none. The docs page "API Keys" (`integration/distribution-channels/1click-api/authentication`) says of the partner JWT: "Send it as `X-API-Key` on API requests", and "`Authorization: Bearer` is also accepted for the same partner JWT"; its examples send `X-API-Key: YOUR_JWT_TOKEN`. For the owner: "Send it as `Authorization: Bearer <accessToken>` on `GET /v0/account/balances` and `GET /v0/account/history`". The "Signed Intent Execution" page: generate-intent and submit-intent "use partner authentication (`X-API-Key` recommended, `JWT-auth` legacy)" and "do not use the end-user `User-Session` token".

Result: the module authenticates as specified. The partner key (a JWT) goes as `X-API-Key`, the recommended scheme, which accepts the JWT as the docs show. The owner's session, when sent, goes as `Authorization: Bearer`. Sending the partner JWT as Bearer (the legacy scheme) would take the one `Authorization` header the session needs, so `X-API-Key` is the only form that works with both. No change.

**Fees without a key.** The "Fees" page (`resources/fees`): without an API key, "Additional 0.25% (25 bps) on every non-ANY_INPUT quote"; with a key, "0.20% (20 bps) normally; 0.01% (1 bp) for stablecoin pairs (USDC, USDT, DAI) and same-asset multichain routes". So the 1000 bps of mainnet T7 (a 0.01 USDT spend) is not the keyless surcharge. The docs give no minimum fee; it looks like a minimum absolute fee on a tiny amount (open question for 1Click). A caller that wants a bound sets `maxProtocolFeeBps`.

**`POST /v0/deposit/submit` (HTTP 500 on the shields T2, T12 and T16).** The schema `SubmitDepositTxRequest`:

```yaml
txHash:            { type: string, description: Transaction hash of your deposit }
depositAddress:    { type: string, description: Deposit address for the quote }
nearSenderAccount: { type: string, description: Sender account (used only for NEAR blockchain) }
memo:              { type: string, description: Memo (use if deposit was submitted with one) }
required: [txHash, depositAddress]
```

The module sends `{ txHash, depositAddress }`, plus `memo` when the quote had one. `txHash` is the hash the wallet returned for the deposit: the `0x` transaction hash on EVM, the base58 transaction signature (the Solana transaction id) on Solana; a UserOperation hash or gas-free relay id is never sent (`NOT_A_CHAIN_TX_HASH`). `nearSenderAccount` is not needed: NEAR is not a source chain of this module. The body matches the schema field by field. The endpoint documents only 200, 400 ("Bad Request - Invalid input data") and 401; a 500 is not documented, and its description says the call is optional ("Optionally notifies the 1Click service ... This step can speed up swap processing"). On mainnet every shield was credited anyway, and with the owner's session `GET /v0/status` shows them `SUCCESS` (11.16); why the report answers 500 stays an open question for 1Click. No change: a failed report never fails a swidge (`depositSubmitted: false`, `depositSubmitError`).

**`GET /v0/status` for confidential quotes (corrected 2026-12-17, after the read-only status probe).** The OpenAPI gives only `depositAddress` (required) and `depositMemo`, security `X-API-Key` or `JWT-auth`, and 404 "Deposit address not found"; `GET /v0/account/history` is invite-only (HTTP 403). The docs status page "Get the status of an intent or execution" is the NEAR Intents Agent API (`https://api.agentsonintents.com/v1/status`, by `correlation_id`), another service. This audit first concluded that 1Click does not accept the owner's session on status, and so has no status for confidential quotes. That was wrong: the probe of 11.16 shows that `X-API-Key` plus the owner's session as `Authorization: Bearer` answers 200 with the real status (observed live, not in the OpenAPI). The module now sends that pair for shields and spends (11.16); the 404 fallback (`ConfidentialStatusUnavailableError`, `waitForConfidentialSettlement`) stays for a missing or refused session.

**`POST /v0/submit-intent` HTTP 400.** The OpenAPI: "The system validates the signature, processes the intent, and returns the intent hash upon successful submission", and for 400 "Bad Request - Invalid signature or intent data" (body `BadRequestResponse`, `message` only). The docs pages of the endpoint and of signed intent execution say nothing about simulation, or about whether a refused intent is published or can still execute. Mainnet T7 got HTTP 400 `Signed intent simulation failed` for a tampered signature. Superseded on 2026-12-18 (Tyler's decision, 11.10): HTTP 400, 401 and 422 of submit-intent are `CONFIDENTIAL_SUBMIT_REJECTED` (not executed, will not execute). The audit's earlier reading kept them `INTENT_OUTCOME_UNKNOWN` because the docs say nothing about whether a refused intent is published; T7's balance (unchanged) and status (`PENDING_DEPOSIT`) agree with the new rule. A 5xx, a timeout and a network error keep the "may have executed" text and are never read as a rejection.

## 12. Rationale (non-normative)

- Swidge base class: every third-party routed provider in Tether's module list is a swidge module, and swidge covers swaps and bridges with one quote and status model.
- Integrator-agnostic auth: no backend is required; `baseUrl` and `quoteProvider` let client apps keep the partner key off the device while signing and sending stay on the device.
- Confidential by default on authenticated paths: 1Click answers keyless confidential quotes with HTTP 401, so keyless defaults to public, and an explicit request for confidentiality never silently downgrades.
- On-device verification: the deposit address comes from a remote service (or the integrator's backend); a signature check plus an echo check is the only protection against sending funds to an address that 1Click did not issue for this request.
- No quote retries: a retried live quote creates a second deposit address and invites a double send.
- Narrow per-call config: the second argument of `swidge` carries only the base fee caps, so the base contract stays intact; NEAR Intents options live in the swidge options and the constructor config.
- Error mapping to base classes: callers written against `SwidgeProtocol` handle every error this module throws without knowing it.
- `getMaxSwidgeAmount` and requote-once: a max. send must never silently send less than quoted, and never strand a native balance without gas.
- NEAR Confidential Balance session keyed by account and scope: WDK core creates a protocol instance per `getSwidgeProtocol` call, so instance state would force a new signature on every call; a `WeakMap` keyed by the account shares one session per account, keeps nothing after the account is gone, and keeps the token off every serialisable object. The second key, the client's base url and API key fingerprint, keeps the token from going to any host or partner key other than the one that issued it.
- Intent check on the raw string: the signature covers the bytes, so the check refuses anything a different parser could read differently (repeated keys, escapes, bytes around the object, loose dates) instead of trusting one parser's reading.
- Short intent lifetime and a narrow rejection rule: a signed intent is a standing authorisation until its deadline, so the module keeps that window short and reports "not executed" only when 1Click refuses the submission before publishing it (HTTP 400, 401, 422), never on a 5xx or a lost answer.
- One owner, the host account (11.1): the balance belongs to the account that signs for it, which keeps WDK rule M8 without a second signer or key input; other chains fund it through deposit addresses that the host pays itself.
- Shield as a swidge option: a shield from the own chain moves funds and returns a `SwidgeResult`, so it is an option of `quoteSwidge` and `swidge` and keeps their checks, rather than a new method. `createShieldDeposit` is a separate method because its payer is not the bound account and it returns a deposit to pay, not a result.
- Shield refused with a `quoteProvider`: the provider receives only the request body, so it cannot carry the session token without handing the token to the integrator's backend.
- Spend as a swidge option: a withdraw or private swap moves funds and returns a `SwidgeResult` whose `id` is the deposit address, so status, waiting and the base error contract work unchanged; only the execution step (a signed intent instead of a send) differs.
- Spend balance short as `SwidgeError` `INSUFFICIENT_TOKEN_BALANCE`: the base swidge contract already declares it, so callers written against `SwidgeProtocol` handle it; a new `ConfidentialSwapError` reason would hide a balance error behind a provider error.
- Spend variants bound to the intent check: exact-out, max. and min. output were added only because they keep the two rules that make signing safe (signed amount = the quote's `amountIn`, receiver = the quote's deposit address); `FLEX_INPUT` would loosen the amount rule, so it stays refused.
- Private send recipients checked locally: an owner id is a bare hex string with no chain context, so a typo or a chain address in the wrong form would send funds to an id nobody controls. The module accepts only the owner id forms of the supported families, requires the EIP-55 checksum of a `0x` id unless the caller confirms an unchecksummed one (`allowUnchecksummedRecipient`), refuses obvious burn ids, and keeps the token as is.
- `INTENTS` recipient refused: 1Click has not confirmed the route stays, and a related NEAR Intents API already refuses it; an option that throws keeps the refusal explicit instead of silent.
- Status and balance as two independent checks of a shield or spend (11.16): `getSwidgeStatus` reports what 1Click says about the quote, with the owner's session, a behaviour observed live but not in the OpenAPI; `waitForConfidentialSettlement` reports what the owner's balance shows. The settlement wait does not use the status as a first signal: a `SUCCESS` before the balance moves would only shorten a wait that the balance ends anyway, a `PENDING_DEPOSIT` (T7) cannot prove that a signed intent will never execute, and tying the wait to an undocumented answer would let a change at 1Click alter the one check the module relies on. A caller who wants both runs both.
- Unknown submission outcomes: only HTTP 400, 401 and 422 of submit-intent count as a rejection (11.10). Everything else after the signature is reported as possibly executed, because a signed intent that reached 1Click can settle, and reporting it as failed could lead to a second spend.
- Support path, not support calls: an uncertain outcome carries the ids support needs and a ticket body (6.6), and the module never contacts support itself: what to send, and when, is the user's choice, and nothing private leaves the device.
