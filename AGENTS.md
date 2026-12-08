# Agent Guide

WDK swidge module for NEAR Intents (1Click API). Package `@defuse-protocol/wdk-protocol-swidge-near-intents`, default export `NearIntentsSwidgeProtocol` (extends `SwidgeProtocol` from `@tetherto/wdk-wallet`), registered in examples and tests as `'near-intents'`. Runs on Node.js and Bare.

## Tooling
- JavaScript ESM (`"type": "module"`), explicit `.js` extensions in imports.
- Lint: `standard` (`npm run lint`). Tests: jest with `experimental-vm-modules` (`npm test`).
- Types: generated from JSDoc with `tsc` into `types/` (`npm run build:types`). Never edit `types/` by hand; commit it regenerated.
- `@tetherto/wdk-wallet` is pinned exactly. Keep a single installed copy (`npm ls @tetherto/wdk-wallet`), or wdk core will not recognise the protocol.

## Layout
- `index.js` / `bare.js`: entry points (Node / Bare via `bare-wdk-runtime`).
- `src/near-intents-swidge-protocol.js`: the protocol (quoteSwidge, swidge, getSwidgeStatus, getSupportedChains, getSupportedTokens).
- `src/one-click-client.js`: internal 1Click HTTP client (timeouts, GET-only retries, typed errors, private API key).
- `src/token-registry.js`: cached `/v0/tokens` snapshot and token resolution.
- `src/chains.js`: WDK chain names, EVM chain ids and 1Click chain ids.
- `src/referral.js`: referral tag and app-fee validation.
- `src/quote-signature.js`: 1Click quote signature check (ported from the 1Click TS SDK, ISC).
- `src/addresses.js`: address and asset id format checks.
- `src/account-types.js`: gasless and smart account detection (duck-typing).
- `src/deposit-registry.js`: process-wide one-quote-one-send registry.
- `src/errors.js`: `OneClickApiError`, `OneClickRequestError`, `QuoteVerificationError`, `QuoteExpiredError`, `QuoteAlreadyUsedError`, `ConfidentialSwapError`.
- `tests/`: unit tests; `tests/fixtures/`: recorded 1Click responses; `tests/bare/`: Bare smoke test.
- `examples/`: the README code examples. The README holds exact copies; `tests/readme-examples.test.js` runs every example and checks the copies match. Change both together.
- `tests/mainnet/`: the mainnet harness (T6). Spends real funds. Never run it without explicit approval; it refuses without `NEAR_INTENTS_MAINNET_TEST=I_UNDERSTAND_THIS_SPENDS_FUNDS`. Not part of `npm test`.
- `PLAN-AUDIT.md`: plan items, evidence and open points. Not published.

## Rules
- Every source file starts with the Apache-2.0 header, `Copyright 2026 Defuse Labs`.
- Use the typed errors from `@tetherto/wdk-wallet` and document each with `@throws`. Let `PolicyViolationError` and `DisposalError` pass through unchanged.
- The API key lives only in `OneClickClient`'s private field. Never put it in `_config`, logs, errors or serialised output.
- Unit tests never touch the network: inject `fetch` (see `tests/helpers.js`).
- Never retry `POST /v0/quote`: each live quote creates a deposit address.
- Never send a live quote or a transaction from tests or scripts without explicit approval.
- No `console` output in `src/`.
