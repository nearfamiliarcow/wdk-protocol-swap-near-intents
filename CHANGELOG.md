# Changelog

All notable changes to `@defuse-protocol/wdk-protocol-swidge-near-intents` are recorded in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

Record every release. For each breaking change, add the steps callers need to migrate.

## [1.0.0-beta.1] - Unreleased

First release. Nothing has been published yet, so there is nothing to migrate from.

### Changed before the first release (WDK review)

These changes follow the WDK review rules. No version was published with the old behaviour; they are listed for integrators who tested pre-release builds.

- Errors follow the base `SwidgeProtocol` contract. Wallet errors that a method does not declare are mapped instead of passed through, with the original as `cause`:
  - `PolicyViolationError` from the wallet is now `SwidgeError` with reason `POLICY_VIOLATION` (from `quoteSwidge`, `swidge` and `getMaxSwidgeAmount`). Catch `SwidgeError` and check `reason`, or read `error.cause`.
  - `DisposalError` from the wallet during `quoteSwidge` or `getMaxSwidgeAmount` is now `SwidgeError` with reason `ACCOUNT_DISPOSED`. `swidge` still throws `DisposalError`.
  - A wallet `TransactionError` or `TransferError` is now `SwidgeError`: a balance reason when it says the balance is short, else the operation's reason (`NETWORK_FEE_ESTIMATE_FAILED`, `DEPOSIT_SEND_FAILED`). After the deposit send it has `id` and `depositAddress`.
  - A deposit send that fails with an error that does not say whether the deposit was broadcast (an untyped error, e.g. a timeout) is now `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN` (was `DEPOSIT_SEND_FAILED`). `DEPOSIT_SEND_FAILED` now means the wallet refused the deposit and it was not made.
  - `quoteSwidge` returns a quote without the network fee only when the wallet could not simulate the deposit (an EVM revert, a `TransactionError` or `TransferError`, a balance error). Any other fee estimate failure throws: a wallet `ProviderError` (e.g. an RPC outage) unchanged, anything else as `ProviderError` `NETWORK_FEE_ESTIMATE_FAILED` with the original as `cause`. Before, an untyped error gave a quote with `networkFeeEstimate.reason` `ESTIMATE_FAILED`.
  - A wallet error of the deposit send that cannot take `id` and `depositAddress` (a frozen error) is replaced by `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN` carrying both, with the wallet's error as `cause`.
  - Every reason the module sets itself is in the new exported enum `NearIntentsErrorReason`; the `DepositErrorDetails` and `OneClickApiPath` types are exported, and `OneClickApiError.method` and `.path` are typed as the methods and paths the module calls.
  - `isValidAddress(chain, address)` also accepts WDK blockchain names and EVM chain ids for `chain`.
  - With a `maxNetworkFeeBps` cap set, `swidge` throws `MaximumFeeExceededError` when the wallet returns no network fee estimate (before, the cap was skipped).
  - `WdkError` and `SwidgeProtocol` are re-exported from the package entry.
  - A `quoteProvider` error that is not a WDK error the quote methods declare is now `ProviderError` `QUOTE_PROVIDER_ERROR` (before, any WDK error passed through).
  - `getSupportedTokens` throws `ProviderError` with reason `UNSUPPORTED_CHAIN` (unknown or non-source chain filter) or `UNSUPPORTED_TOKEN` (unknown `fromToken`) instead of `ValueError` / `InvalidTokenError`; the original error is the `cause`.
  - `waitForCompletion` throws the new `WaitAbortedError` (exported) when its signal aborts; the signal's reason is the `cause`. Before, it threw the reason itself.
  - Wallet error messages changed to one form: "The wallet failed to <action> (<message>). Nothing was sent." (or the send variant that says to check the status).
- No runtime checks of argument types any more (the JSDoc and `.d.ts` types are the contract): a `null` config or options object, non-boolean flags, non-function `quoteProvider`/`fetch`/`onStatus`, string amounts and unknown `swapType` strings are no longer rejected with `ValueError`. Value checks stay (ranges, blank strings, address and key formats, app fee limits), and so does every check of 1Click responses.
- The account's own methods are trusted: the balance pre-check no longer skips accounts without `getBalance`/`getTokenBalance`, and `getMaxSwidgeAmount` no longer throws `ReadOnlyAccountRequiredError` for an account without balance or fee methods. A wallet that returns no fee estimate is `ProviderError` `NETWORK_FEE_ESTIMATE_FAILED`.
- App fees and fee caps accept `bigint` values (`AppFeeOption.fee`).
- The protected `_client`, `_referral`, `_appFees` and `_quoteSigningPublicKey` members are private, and the unused protected `_paysNetworkFeeInNative` is removed.
- Types: `types/` is written by hand and holds only the public API. New public types: the 1Click wire types (`OneClickQuoteRequest`, `OneClickQuote`, `OneClickQuoteResponse`, now used by `QuoteProvider` and `quoteResponse`), `NetworkFeeEstimate` as a union, `NearIntentsSwidgeMaxAmountOptions`, error option types and `OneClickApiError.retryAfterMs`. `npm run build:types` is replaced by `npm run check:types`.

### Added

- `NearIntentsSwidgeProtocol` (default export), a `SwidgeProtocol` for the NEAR Intents 1Click API: `quoteSwidge`, `swidge`, `getSwidgeStatus`, `getSupportedChains`, `getSupportedTokens`, plus `swap`/`bridge` from the base class.
- Exact-in, exact-out and FLEX_INPUT swaps (`swapType` per call or in config; `ANY_INPUT` rejected). FLEX_INPUT status details (`minAmountIn`, `depositedAmount`, refunds below `minAmountIn`). Keyed live dry quotes (2026-12-08) showed FLEX_INPUT works with confidentiality; `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED` stays as a defensive fallback only.
- Auth modes: keyless, `apiKey` (`X-API-Key`), `baseUrl` proxy, `quoteProvider` backend, custom `fetch`. The key is held in a private field. `apiKey`, `baseUrl` and `quoteProvider` count as authenticated; `baseUrl` means your proxy adds the key (a plain forwarder without a key should not set it, or should set `confidential: false`). A custom `fetch` alone is keyless.
- Custom `fetch` that adds the key itself: set `confidential: true` for confidential swaps. The keyless 475 bps app fee cap still applies to such a fetch-only setup; pass the key as `apiKey` to get the 500 bps limit.
- Confidential (`basic`) swaps by default on an authenticated path, public in keyless mode; `confidential` override per call and in config. `ConfidentialSwapError` when 1Click refuses a confidential quote (no partner key, or FLEX_INPUT not accepted); never downgraded to public. Quotes and results expose `confidential` / `confidentiality`.
- Gasless and smart accounts (ERC-4337, Solana gasless, TON gasless, Tron gas-free), detected by duck-typing: balance checks and max amounts account for fees paid in a token or sponsored; `networkFeeMode` and `hashType` on quotes/results; `reportDepositTransaction(id, txHash)` for wallets that return an operation id instead of the on-chain hash.
- Bare runtime smoke test (`npm run test:bare`).
- Referral tag `tether-wdk` or `<appname>-tether-wdk`, set on every quote and checked on the returned quote.
- App fees with validation (integer bps, non-empty recipient): at most 475 bps keyless and 500 bps with a key, checked before any request. A 1Click rejection of the fees throws a clear `OneClickRequestError`.
- App fees in the quote are checked against the request. Quotes and results have `appFeesEchoed`: the app fees as 1Click returned them in the quote.
- Fee descriptions are one short factual line each.
- Live token list with a 10-minute cache; WDK chain names, EVM chain ids and 1Click chain ids accepted. `'native'` never selects a `(DEPRECATED)` 1Click asset.
- Source chains: EVM chains listed by 1Click, Solana, TON, Tron, Aptos. Bitcoin is listed but blocked (see Known issues).
- Status mapping, including `action-required` with shortfall and deadline for incomplete deposits and `expired` for deposits never made (`expired` is derived by the module from the deadline, not a 1Click status, and the result has `derived: true`). The module never returns `cancelled`, `refund-pending` or `partial`.
- Itemised fees (network, protocol, affiliate) and the optional `maxNetworkFeeBps` / `maxProtocolFeeBps` caps.
- Request timeouts, bounded GET retries with backoff, and typed errors (`OneClickApiError`, `OneClickRequestError`) with HTTP status, correlation id and a truncated body. Clear `OneClickRequestError` messages for `Incorrect depositMode` (memo deposit chains are not supported as a source) and for a bare `Failed to get quote` (the amount may be below the route minimum, or the pair unsupported); 1Click's text is kept in the message and in `apiMessage`.
- Deposit-submit failures reported on the result (`depositSubmitted`, `depositSubmitError`) without losing the transaction hash or deposit address.
- Quote verification before any deposit: 1Click ed25519 signature (built-in key, `quoteSigningPublicKey` override), echoed request (assets, recipient, refund, swap type, referral, confidentiality, deposit/recipient/refund types, amount, slippage, app fees), quoted amounts and deposit address format. Typed `QuoteVerificationError`. Every message has the form "Unusable 1Click quote: <problem>. (correlationId: ...) Nothing was sent.", for `INVALID_SIGNATURE` followed by a hint when the cause is likely known (Bitcoin on either side, or a deprecated asset with its current replacement).
- Address format checks for recipient, refund and deposit addresses (EVM, Solana, Bitcoin, TON, Tron, Aptos, NEAR) and asset id format checks. Bitcoin addresses are checked, but Bitcoin routes are blocked (see Known issues).
- Short-deposit protections: deposit is always `quote.amountIn`, balance and gas check before sending, `getMaxSwidgeAmount()` and the `useMaxAmount` option with one requote on drift (`requoted` on the result), `maxQuoteAgeMs` (default 2 min) with `QuoteExpiredError`, one send per deposit address across all protocol instances of the process (`QuoteAlreadyUsedError`).
- Deposit memos attached as the TON text comment for native TON deposits; refused elsewhere before sending.
- `waitForCompletion(id, options)` polling helper with interval, timeout, abort signal and a grace period for deposits 1Click has not seen yet; transient errors are polled through.
- README written from the finished code and from live dry quotes (2026-12-08); every code example lives in `examples/` and runs in the unit tests. Live responses are unit-test fixtures, replayed through `quoteSwidge` (`tests/live-fixtures.test.js`).
- The npm package ships only `index.js`, `bare.js`, `src/`, `types/` and the license and changelog files (`files` in package.json).
- Security policy: report vulnerabilities through the NEAR Intents bug bounty on HackenProof. Support via the NEAR Intents Telegram community and GitHub issues.
- Copyright holder: Defuse Labs (license headers, NOTICE, `package.json` author).
- Quotes before funding: `quoteSwidge` no longer fails when the wallet cannot estimate the deposit's network fee (an unfunded EVM token transfer reverts with "missing revert data"; Tron throws `TransferError` "Insufficient token balance"). The quote is returned without the `network` fee item, and `networkFeeEstimate` (`{ available, reason?, cause? }`, reasons `INSUFFICIENT_BALANCE`, `ESTIMATE_FAILED`, `UNSUPPORTED`) says whether the fee is included. A policy denial or a disposed account still throws (`SwidgeError` `POLICY_VIOLATION` / `ACCOUNT_DISPOSED`).
- `swidge` checks the source balance before the live quote, so a wallet that cannot pay gets `SwidgeError` (`INSUFFICIENT_TOKEN_BALANCE` / `INSUFFICIENT_BALANCE`) and no deposit address is created. A max send whose balance dropped requotes once from that check.
- `swidge` on an account whose `disposed` is true throws `DisposalError` before any request.
- Typed wallet failures: non-WDK errors from balance reads, fee estimates (`swidge`, `getMaxSwidgeAmount`) and the deposit send are wrapped (`ProviderError` `BALANCE_READ_FAILED`, `NETWORK_FEE_ESTIMATE_FAILED`, `DEPOSIT_OUTCOME_UNKNOWN`, or `SwidgeError` with a balance reason when the wallet says the balance is short), with the original error as `cause`. WDK errors the method declares pass through as the same instance; a failed deposit send adds `id` and `depositAddress` to every error it throws. A failed EVM chain id read is `ProviderError` `CHAIN_ID_READ_FAILED`.
- `@tetherto/wdk-wallet` dependency range `^1.0.0-beta.28` (was pinned to `1.0.0-beta.28`).
- Core-path test with the real `@tetherto/wdk` and `@tetherto/wdk-wallet-evm` (devDependencies) and an in-process EIP-1193 stub.
- `.env.example` lists every variable the examples read.
- The WDK errors the methods throw (and their reason enums) are re-exported from the package entry. `getMaxSwidgeAmount` and `useMaxAmount` without an account throw `ReadOnlyAccountRequiredError` (an `AccountRequiredError`).
- `npm run test:bare-packed`: packs the package, installs it with `@tetherto/wdk` offline, checks one `@tetherto/wdk-wallet`, and runs the main flow from the packed Bare entry with `bare`.
- README: network requests and telemetry, migration, development commands with caveats; examples use USDT and USDT0.
- NEAR Confidential Balance, read only (experimental): `getConfidentialAccountId()` (owner id, no request), `authenticateConfidentialBalance()` (signs a sign-in payload with `account.sign` and opens a User-Session at `POST /v0/auth/authenticate`, never retried), `getConfidentialBalances()` (`GET /v0/account/balances` with `Authorization: Bearer`, fresh on every call) and `clearConfidentialSession()`. Owners: EVM (`erc191`), Solana (`raw_ed25519`) and Tron (`tip191`) accounts; ERC-4337, Bitcoin, TON, Aptos and unknown accounts are refused before any request. The access token is kept in memory per account (shared by every protocol instance of the account), never on the instance, in results, errors or `JSON.stringify` output, and is dropped on expiry, 401, `clearConfidentialSession()` and account disposal. New config `confidentialBalance` (`sessionDeadlineMs`, `nonceSalt`, `cacheSession`), types `ConfidentialSession`, `ConfidentialBalanceEntry`, `ConfidentialSigningStandard`, `NearIntentsConfidentialBalanceConfig`, reasons `CONFIDENTIAL_SESSION_REQUIRED`, `CONFIDENTIAL_SESSION_EXPIRED`, `CONFIDENTIAL_AUTH_REJECTED`, `CONFIDENTIAL_OWNER_UNSUPPORTED` and `INTENT_SIGN_FAILED`, and the `UnsupportedOperationError` re-export. Not yet tested against live 1Click.
- NEAR Confidential Balance shield (experimental): `toConfidentialBalance: true` on `quoteSwidge` and `swidge` shields from the account's own chain (one `EXACT_INPUT` quote into `CONFIDENTIAL_INTENTS` with the owner id as recipient, then the usual deposit with every balance check and one quote one send). `createShieldDeposit(options)` returns a live shield deposit for another account of the host or an external wallet to pay; it signs and sends nothing and marks the deposit address used. Shield quotes carry the session token as `Authorization: Bearer` when the account has a valid session. Shields need `apiKey` or `baseUrl`: keyless setups throw `CONFIDENTIAL_AUTHENTICATION_REQUIRED` and a `quoteProvider` throws the new `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`, before any request; a 1Click demand for user authentication is `CONFIDENTIAL_SESSION_REQUIRED`. `OneClickQuoteRequest.recipientType` also allows `'CONFIDENTIAL_INTENTS'`. New types `ShieldDepositOptions` and `ShieldDeposit`. Shield amounts and timing are public.

### Documentation

- Docs only, no behaviour change: the 1Click partner key (JWT) is the expected setup. The quick start and the first example use `apiKey` from the host's config, with a backend proxy (`baseUrl` or `quoteProvider`) recommended for client apps. Keyless mode is documented as prototyping only, with its restrictions, in its own example (`examples/keyless.js`). The README links to the NEAR Intents docs for 1Click fees, auth, the Partner Portal, swap types, statuses and signatures instead of restating them.

### Known issues

- Bitcoin does not work: it is blocked as a source and as a destination. Every 1Click quote with BTC on either side that we tried fails signature verification (2026-12-08: BTC to Arbitrum USDC keyless and keyed, BTC to Solana, Solana to BTC, Base USDC to BTC), so the module refuses it before sending anything. Reported as an open item for 1Click.
- Quotes for 1Click's legacy `(DEPRECATED)` HOT-bridge natives (BNB Chain, Polygon, Avalanche, Plasma) fail signature verification. `'native'` never selects them; a caller passing such an asset id directly gets `INVALID_SIGNATURE` with the current asset id in the message.
