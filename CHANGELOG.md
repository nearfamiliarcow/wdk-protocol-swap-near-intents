# Changelog

All notable changes to `@defuse-protocol/wdk-protocol-swidge-near-intents` are recorded in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

Record every release. For each breaking change, add the steps callers need to migrate.

## [Unreleased]

First release. Nothing has been published yet, so there is nothing to migrate from.

### Added

- `NearIntentsSwidgeProtocol` (default export), a `SwidgeProtocol` for the NEAR Intents 1Click API: `quoteSwidge`, `swidge`, `getSwidgeStatus`, `getSupportedChains`, `getSupportedTokens`, plus `swap`/`bridge` from the base class.
- Exact-in, exact-out and FLEX_INPUT swaps (`swapType` per call or in config; `ANY_INPUT` rejected). FLEX_INPUT status details (`minAmountIn`, `depositedAmount`, refunds below `minAmountIn`). Keyed live dry quotes (2026-12-08) showed FLEX_INPUT works with confidentiality; `CONFIDENTIAL_FLEX_INPUT_UNSUPPORTED` stays as a defensive fallback only.
- Auth modes: keyless, `apiKey` (`X-API-Key`), `baseUrl` proxy, `quoteProvider` backend, custom `fetch`. The key is held in a private field. `apiKey`, `baseUrl` and `quoteProvider` count as authenticated; `baseUrl` means your proxy adds the key (a plain forwarder without a key should not set it, or should set `confidential: false`). A custom `fetch` alone is keyless.
- Custom `fetch` that adds the key itself: set `confidential: true` for confidential swaps. The keyless 475 bps app fee cap and the keyless echo rule still apply to such a fetch-only setup; pass the key as `apiKey` to get the 500 bps limit.
- Confidential (`basic`) swaps by default on an authenticated path, public in keyless mode; `confidential` override per call and in config. `ConfidentialSwapError` when 1Click refuses a confidential quote (no partner key, or FLEX_INPUT not accepted); never downgraded to public. Quotes and results expose `confidential` / `confidentiality`.
- Gasless and smart accounts (ERC-4337, Solana gasless, TON gasless, Tron gas-free), detected by duck-typing: balance checks and max amounts account for fees paid in a token or sponsored; `networkFeeMode` and `hashType` on quotes/results; `reportDepositTransaction(id, txHash)` for wallets that return an operation id instead of the on-chain hash.
- Bare runtime smoke test (`npm run test:bare`).
- Referral tag `tether-wdk` or `<appname>-tether-wdk`, set on every quote and checked on the returned quote.
- App fees with validation (integer bps, non-empty recipient). 1Click documents a 500 bps total cap including its own share: app fees may total at most 475 bps keyless (1Click adds 25 bps; a higher total is rejected locally by the module) and 500 bps on an authenticated path. A 1Click rejection of the fees throws a clear `OneClickRequestError`.
- App fee echo check: with a key the echo must equal the request. Keyless, 1Click echoes each fee at half (live: `fee: 50` as 25, 25 as 13), so the module accepts the requested fee or half of it (rounded down or up), with the same recipients in the same order; a keyless 1 bps fee can round to 0. Quotes and results have `appFeesEchoed`.
- Affiliate fee descriptions: with an API key, the split is 50/50 by default per 1Click docs, to be confirmed in the mainnet test; keyless, the payout split is not confirmed yet.
- Live token list with a 10-minute cache; WDK chain names, EVM chain ids and 1Click chain ids accepted. `'native'` never selects a `(DEPRECATED)` 1Click asset.
- Source chains: EVM chains listed by 1Click, Solana, TON, Tron, Aptos. Bitcoin is listed but blocked (see Known issues).
- Status mapping, including `action-required` with shortfall and deadline for incomplete deposits and `expired` for deposits never made (`expired` is derived by the module from the deadline, not a 1Click status, and the result has `derived: true`). The module never returns `cancelled`, `refund-pending` or `partial`.
- Itemised fees (network, protocol, affiliate) and the optional `maxNetworkFeeBps` / `maxProtocolFeeBps` caps.
- Request timeouts, bounded GET retries with backoff, and typed errors (`OneClickApiError`, `OneClickRequestError`) with HTTP status, correlation id and a truncated body. Clear `OneClickRequestError` messages for `Incorrect depositMode` (memo deposit chains are not supported as a source) and for a bare `Failed to get quote` (the amount may be below the route minimum, or the pair unsupported); 1Click's text is kept in the message and in `apiMessage`.
- Deposit-submit failures reported on the result (`depositSubmitted`, `depositSubmitError`) without losing the transaction hash or deposit address.
- Quote verification before any deposit: 1Click ed25519 signature (built-in key, `quoteSigningPublicKey` override), echoed request (assets, recipient, refund, swap type, referral, confidentiality, deposit/recipient/refund types, amount, slippage, app fees), quoted amounts and deposit address format. Typed `QuoteVerificationError`. Every message has the form "Unusable 1Click quote: <problem>. (correlationId: ...) Nothing was sent.", for `INVALID_SIGNATURE` followed by a hint when the cause is likely known (Bitcoin on either side, or a deprecated asset with its current replacement).
- Address format checks for recipient, refund and deposit addresses (EVM, Solana, Bitcoin, TON, Tron, Aptos, NEAR) and asset id format checks. Bitcoin addresses are checked, but Bitcoin routes are blocked (see Known issues).
- Short-deposit protections: deposit is always `quote.amountIn` (asserted), balance and gas check before sending, `getMaxSwidgeAmount()` and the `useMaxAmount` option with one requote on drift (`requoted` on the result), `maxQuoteAgeMs` (default 2 min) with `QuoteExpiredError`, one send per deposit address across all protocol instances of the process (`QuoteAlreadyUsedError`).
- Deposit memos attached as the TON text comment for native TON deposits; refused elsewhere before sending.
- `waitForCompletion(id, options)` polling helper with interval, timeout, abort signal and a grace period for deposits 1Click has not seen yet; transient errors are polled through.
- Network fee notes for first transfers to new Tron and TON addresses.
- README written from the finished code and from live dry quotes (2026-12-08); every code example lives in `examples/` and runs in the unit tests. Live responses are unit-test fixtures (`tests/live-quotes.test.js`, `tests/live-keyed.test.js`).
- Mainnet test harness (`npm run test:mainnet`, not run by `npm test`): opt-in flag, per-run USD cap, seed from the shell only, tx hashes printed for the docs.
- The npm package ships only `index.js`, `bare.js`, `src/`, `types/` and the license and changelog files (`files` in package.json).
- Security policy: report vulnerabilities through the NEAR Intents bug bounty on HackenProof. Support via the NEAR Intents Telegram community and GitHub issues.
- Copyright holder: Defuse Labs (license headers, NOTICE, `package.json` author).
- Quotes before funding: `quoteSwidge` no longer fails when the wallet cannot estimate the deposit's network fee (an unfunded EVM token transfer reverts with "missing revert data"; Tron throws `TransferError` "Insufficient token balance"). The quote is returned without the `network` fee item, and `networkFeeEstimate` (`{ available, reason?, cause? }`, reasons `INSUFFICIENT_BALANCE`, `ESTIMATE_FAILED`, `UNSUPPORTED`) says whether the fee is included. `PolicyViolationError` and `DisposalError` still throw.
- `swidge` checks the source balance before the live quote, so a wallet that cannot pay gets `SwidgeError` (`INSUFFICIENT_TOKEN_BALANCE` / `INSUFFICIENT_BALANCE`) and no deposit address is created. Skipped when the account cannot read balances. A max send whose balance dropped requotes once from that check.
- `swidge` on an account whose `disposed` is true throws `DisposalError` before any request.
- Typed wallet failures: non-WDK errors from balance reads, fee estimates (`swidge`, `getMaxSwidgeAmount`) and the deposit send are wrapped (`ProviderError` `BALANCE_READ_FAILED`, `NETWORK_FEE_ESTIMATE_FAILED`, `DEPOSIT_SEND_FAILED`, or `SwidgeError` with a balance reason when the wallet says the balance is short), with the original error as `cause`. WDK errors pass through unchanged.
- `@tetherto/wdk-wallet` dependency range `^1.0.0-beta.28` (was pinned to `1.0.0-beta.28`).
- Core-path test with the real `@tetherto/wdk` and `@tetherto/wdk-wallet-evm` (devDependencies) and an in-process EIP-1193 stub.
- `.env.example` lists every variable the examples and the mainnet harness read.

### Documentation

- Docs only, no behaviour change: the 1Click partner key (JWT) is the expected setup. The quick start and the first example use `apiKey` from the host's config, with a backend proxy (`baseUrl` or `quoteProvider`) recommended for client apps. Keyless mode is documented as prototyping only, with its restrictions, in its own example (`examples/keyless.js`). The README links to the NEAR Intents docs for 1Click fees, auth, the Partner Portal, swap types, statuses and signatures instead of restating them.

### Known issues

- Bitcoin does not work: it is blocked as a source and as a destination. Every 1Click quote with BTC on either side that we tried fails signature verification (2026-12-08: BTC to Arbitrum USDC keyless and keyed, BTC to Solana, Solana to BTC, Base USDC to BTC), so the module refuses it before sending anything. Reported as an open item for 1Click.
- Quotes for 1Click's legacy `(DEPRECATED)` HOT-bridge natives (BNB Chain, Polygon, Avalanche, Plasma) fail signature verification. `'native'` never selects them; a caller passing such an asset id directly gets `INVALID_SIGNATURE` with the current asset id in the message.
- Keyless app fees: 1Click echoes each fee at half (observed 2026-12-08 and 2026-12-16), while the NEAR Intents docs say a keyless partner gets the full fee. We are confirming the payout with 1Click. The keyed payout (per the NEAR Intents docs) is to be confirmed in the mainnet test.
