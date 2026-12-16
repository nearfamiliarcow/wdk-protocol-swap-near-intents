# Agent Guide

WDK swidge module for NEAR Intents (1Click API). Package `@defuse-protocol/wdk-protocol-swidge-near-intents`, default export `NearIntentsSwidgeProtocol` (extends `SwidgeProtocol` from `@tetherto/wdk-wallet`), registered in examples and tests as `'near-intents'`. Runs on Node.js and Bare.

## Tooling
- JavaScript ESM (`"type": "module"`), explicit `.js` extensions in imports.
- Lint: `standard` (`npm run lint`). Tests: jest with `experimental-vm-modules` (`npm test`).
- Types: `types/` is written by hand (WDK rule TD1: never regenerate it with `tsc`). When the public JSDoc changes, edit the matching declarations in the same commit. Only the public API has declarations: `types/index.d.ts` and `types/src/{near-intents-swidge-protocol,errors,quote-signature,addresses}.d.ts`; internal modules (`@internal`) have none. `npm run check:types` compiles them strictly with `tests/types/usage.ts`, a compile-only consumer.
- `@tetherto/wdk-wallet` uses the caret range `^1.0.0-beta.28` (the `create-wdk-module` style). Keep a single installed copy (`npm ls @tetherto/wdk-wallet`), or wdk core will not recognise the protocol.
- `@tetherto/wdk` and `@tetherto/wdk-wallet-evm` are exact devDependencies for `tests/core-evm.test.js` (real Core path, in-process EIP-1193 stub, no network). The README tests map `@tetherto/wdk-wallet-evm` to a stub, so that test imports the real package by path.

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
- `tests/bare/packed-flow.js` and `scripts/test-bare-packed.mjs`: the main flow from the packed Bare entry (`npm run test:bare-packed`, offline install into the ignored `tmp/`).
- `PLAN-AUDIT.md`: plan items, evidence and open points. Not published.

## Rules
- Every source file starts with the Apache-2.0 header, `Copyright 2026 Defuse Labs`.
- Errors follow the WDK review skills (`../contributing/skills/`): a method throws only the errors its base `SwidgeProtocol` definition declares, or sub-classes of them, and documents each with `@throws`. Wallet errors go through `_walletError`: a declared WDK error passes unchanged; `PolicyViolationError` becomes `SwidgeError` `POLICY_VIOLATION`; an undeclared `DisposalError` becomes `SwidgeError` `ACCOUNT_DISPOSED`; balance errors become `SwidgeError` with a balance reason; `TransactionError`/`TransferError` become `SwidgeError`, raw errors `ProviderError`, both with the operation's reason (a raw error of the deposit send is `DEPOSIT_OUTCOME_UNKNOWN`: it may have been broadcast). The original is always the `cause`; never let a raw library error escape. A set fee cap fails closed (no estimate means `MaximumFeeExceededError`).
- No runtime guards on typed arguments (WDK C005): trust the JSDoc types. Keep value checks (ranges, blank strings, formats, fee limits) and every check of 1Click responses, which are untrusted data.
- Tests use the public API only (WDK R4): no `../src/` imports, no `_` members. Mock only `fetch`, the wallet account and the clock (`tests/support.js`).
- `quoteSwidge` is always dry and must not fail for lack of balance: a failed fee estimate gives `networkFeeEstimate.available: false`. `swidge` checks the balance before the live quote.
- The API key lives only in `OneClickClient`'s private field. Never put it in `_config`, logs, errors or serialised output.
- Unit tests never touch the network: inject `fetch` (see `tests/helpers.js`).
- Never retry `POST /v0/quote`: each live quote creates a deposit address.
- Never send a live quote or a transaction from tests or scripts without explicit approval.
- No `console` output in `src/`.
