# Changelog

All notable changes to `@defuse-protocol/wdk-protocol-swidge-near-intents` are recorded in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

Record every release. For each breaking change, add the steps callers need to migrate.

## [Unreleased]

### Added

- `NearIntentsSwidgeProtocol` (default export), a `SwidgeProtocol` for the NEAR Intents 1Click API: `quoteSwidge`, `swidge`, `getSwidgeStatus`, `getSupportedChains`, `getSupportedTokens`, plus `swap`/`bridge` from the base class.
- Exact-in, exact-out and FLEX_INPUT swaps; confidential (`basic`) quotes by default, with a per-call and config override.
- Auth modes: keyless, `apiKey` (`X-API-Key`), `baseUrl` proxy, `quoteProvider` backend, custom `fetch`. The key is held in a private field.
- Referral tag `tether-wdk` or `<appname>-tether-wdk`, set on every quote and checked on the returned quote.
- App fees with validation (integer bps, non-empty recipient, total at most 500 bps).
- Live token list with a 10-minute cache; WDK chain names, EVM chain ids and 1Click chain ids accepted.
- Source chains: EVM chains listed by 1Click, Bitcoin, Solana, TON, Tron, Aptos.
- Status mapping, including `action-required` with shortfall and deadline for incomplete deposits and `expired` for deposits never made.
- Itemised fees (network, protocol, affiliate) and the optional `maxNetworkFeeBps` / `maxProtocolFeeBps` caps.
- Request timeouts, bounded GET retries with backoff, and typed errors (`OneClickApiError`, `OneClickRequestError`) with HTTP status, correlation id and a truncated body.
- Deposit-submit failures reported on the result (`depositSubmitted`, `depositSubmitError`) without losing the transaction hash or deposit address.
- Quote verification before any deposit: 1Click ed25519 signature (built-in key, `quoteSigningPublicKey` override), echoed request (assets, recipient, refund, swap type, referral, confidentiality, deposit/recipient/refund types, amount, slippage, app fees), quoted amounts and deposit address format. Typed `QuoteVerificationError`.
- Address format checks for recipient, refund and deposit addresses (EVM, Solana, Bitcoin, TON, Tron, Aptos, NEAR) and asset id format checks.
- Short-deposit protections: deposit is always `quote.amountIn` (asserted), balance and gas check before sending, `getMaxSwidgeAmount()` and the `useMaxAmount` option with one requote on drift (`requoted` on the result), `maxQuoteAgeMs` (default 2 min) with `QuoteExpiredError`, one send per deposit address (`QuoteAlreadyUsedError`).
- Deposit memos attached as the TON text comment for native TON deposits; refused elsewhere before sending.
- `waitForCompletion(id, options)` polling helper with interval, timeout, abort signal and a grace period for deposits 1Click has not seen yet.
- Network fee notes for first transfers to new Tron and TON addresses.
