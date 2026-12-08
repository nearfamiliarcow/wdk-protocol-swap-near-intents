# Changelog

All notable changes to `@defuse-protocol/wdk-protocol-swidge-near-intents` are recorded in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

Record every release. For each breaking change, add the steps callers need to migrate.

## [Unreleased]

### Verified

- Keyed live dry quotes (2026-12-08): confidential `basic` quotes are accepted and echo `confidentiality: 'basic'` for exact-in, exact-out and FLEX_INPUT, with valid production signatures. FLEX_INPUT works with confidentiality; `amountIn` equals the requested amount. The responses are unit-test fixtures (`tests/live-keyed.test.js`). `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED` stays as a defensive fallback only.

### Added

- `NearIntentsSwidgeProtocol` (default export), a `SwidgeProtocol` for the NEAR Intents 1Click API: `quoteSwidge`, `swidge`, `getSwidgeStatus`, `getSupportedChains`, `getSupportedTokens`, plus `swap`/`bridge` from the base class.
- Exact-in, exact-out and FLEX_INPUT swaps (`swapType` per call or in config; `ANY_INPUT` rejected). FLEX_INPUT status details (`minAmountIn`, `depositedAmount`, refunds below `minAmountIn`).
- Confidential (`basic`) swaps by default whenever an authenticated path (`apiKey`, `baseUrl`, `quoteProvider`, `fetch`) is configured, public in pure keyless mode; `confidential` override per call and in config. `ConfidentialSwapError` when 1Click refuses a confidential quote (no partner key, or FLEX_INPUT not accepted); never downgraded to public. Quotes and results expose `confidential` / `confidentiality`.
- Gasless and smart accounts (ERC-4337, Solana gasless, TON gasless, Tron gas-free), detected by duck-typing: balance checks and max amounts account for fees paid in a token or sponsored; `networkFeeMode` and `hashType` on quotes/results; `reportDepositTransaction(id, txHash)` for wallets that return an operation id instead of the on-chain hash.
- Bare runtime smoke test (`npm run test:bare`).
- Auth modes: keyless, `apiKey` (`X-API-Key`), `baseUrl` proxy, `quoteProvider` backend, custom `fetch`. The key is held in a private field.
- Referral tag `tether-wdk` or `<appname>-tether-wdk`, set on every quote and checked on the returned quote.
- App fees with validation (integer bps, non-empty recipient). 1Click caps the total fee, including its own share, at 500 bps: app fees may total at most 475 bps in pure keyless mode (1Click adds 25 bps) and 500 bps on an authenticated path. A 1Click rejection of the fees throws a clear `OneClickRequestError`.
- Live token list with a 10-minute cache; WDK chain names, EVM chain ids and 1Click chain ids accepted.
- Source chains: EVM chains listed by 1Click, Bitcoin, Solana, TON, Tron, Aptos.
- Status mapping, including `action-required` with shortfall and deadline for incomplete deposits and `expired` for deposits never made (`expired` is derived by the module from the deadline, not a 1Click status, and the result has `derived: true`).
- Itemised fees (network, protocol, affiliate) and the optional `maxNetworkFeeBps` / `maxProtocolFeeBps` caps.
- Request timeouts, bounded GET retries with backoff, and typed errors (`OneClickApiError`, `OneClickRequestError`) with HTTP status, correlation id and a truncated body.
- Deposit-submit failures reported on the result (`depositSubmitted`, `depositSubmitError`) without losing the transaction hash or deposit address.
- Quote verification before any deposit: 1Click ed25519 signature (built-in key, `quoteSigningPublicKey` override), echoed request (assets, recipient, refund, swap type, referral, confidentiality, deposit/recipient/refund types, amount, slippage, app fees), quoted amounts and deposit address format. Typed `QuoteVerificationError`.
- Address format checks for recipient, refund and deposit addresses (EVM, Solana, Bitcoin, TON, Tron, Aptos, NEAR) and asset id format checks.
- Short-deposit protections: deposit is always `quote.amountIn` (asserted), balance and gas check before sending, `getMaxSwidgeAmount()` and the `useMaxAmount` option with one requote on drift (`requoted` on the result), `maxQuoteAgeMs` (default 2 min) with `QuoteExpiredError`, one send per deposit address across all protocol instances of the process (`QuoteAlreadyUsedError`).
- Deposit memos attached as the TON text comment for native TON deposits; refused elsewhere before sending.
- `waitForCompletion(id, options)` polling helper with interval, timeout, abort signal and a grace period for deposits 1Click has not seen yet.
- Network fee notes for first transfers to new Tron and TON addresses.
- README written from the finished code; every code example lives in `examples/` and runs in the unit tests.
- Mainnet test harness (`npm run test:mainnet`, not run by `npm test`): opt-in flag, per-run USD cap, seed from the shell only, tx hashes printed for the docs.
- The npm package ships only `index.js`, `bare.js`, `src/`, `types/` and the license and changelog files (`files` in package.json).
- Security policy: report vulnerabilities through the NEAR Intents bug bounty on HackenProof. Support via the NEAR Intents Telegram community and GitHub issues.
- Affiliate fee descriptions state who receives what: keyless, the full fee goes to the recipient (1Click adds 25 bps on top); with an API key, 1Click splits the fee 50/50 by default.
- Copyright holder: Defuse Labs (license headers, NOTICE, `package.json` author).
