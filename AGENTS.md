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
- `src/near-intents-swidge-protocol.js`: the protocol (quoteSwidge, swidge, getSwidgeStatus, getSupportedChains, getSupportedTokens, and the NEAR Confidential Balance methods; shields and spends are options of quoteSwidge and swidge).
- `src/confidential-balance.js`: the NEAR Confidential Balance flows behind the protocol methods (config check, owner, sign-in, session token, balance read).
- `src/confidential-signers.js`, `src/intents-nonce.js`, `src/confidential-session.js`: NEAR Confidential Balance owner id and `account.sign` payload signing per family (plus the burn id and checksum helpers of a private send recipient), the versioned intents nonce and sign-in payload, and the session store (a `WeakMap` keyed by the account, then a map keyed by the 1Click client's session scope, its base url plus API key fingerprint; the token lives in a closure, never on the instance).
- `src/confidential-shield.js`: shield checks before any request (setup, options, owner id as recipient; the setup and owner checks are shared with spends) and the mapping of a 1Click demand for user authentication to `CONFIDENTIAL_SESSION_REQUIRED`. The shield itself runs through the normal quote and deposit path of the protocol (`recipientType` `CONFIDENTIAL_INTENTS`).
- `src/confidential-spend.js`: spends from the NEAR Confidential Balance (`fromConfidentialBalance`): option checks (exact-in, exact-out, `toIntentsBalance` refused, owner id recipients), token and recipient resolution (withdraw, private swap, private send to another owner id), the quote request (`depositType` and `refundType` `CONFIDENTIAL_INTENTS`), the private balance checks (exact-in before the quote; exact-out and max. need some before it, exact-out the quoted input after it), generate-intent plus the payload check, the signature and submit-intent, and the mapping of submit failures (`CONFIDENTIAL_SIGNATURE_REJECTED` only on the exact documented 1Click messages with HTTP 400 or 401, else `INTENT_OUTCOME_UNKNOWN`), the private send recipient check (`checkSendRecipient`) and the per-owner spend lock (`withSpendLock`, `SPEND_IN_PROGRESS`). The protocol plans the spend and runs the steps in order (`_planSpend`, `_spend`, `_runSpend`, `_quoteSpend`). Owner id parsing of a recipient (`parseOwnerId`, EIP-55) is in `src/confidential-signers.js`.
- `src/confidential-intent.js`: the payload verifier of a spend. Scans the raw string (one JSON object, no repeated key at any depth, no `\u` escape), decodes the payload 1Click generated and refuses anything but one `transfer` of the quoted input, as the treasury's `imt:` token of the origin asset, to the quote's deposit address, signed by the owner, with a strict RFC 3339 UTC deadline within `maxIntentLifetimeMs`, a versioned nonce, no memo and an allowed verifying contract (`CONFIDENTIAL_INTENT_REJECTED`). It returns the payload string unchanged: that exact string is signed. The default verifying contracts are one line (`DEFAULT_VERIFYING_CONTRACTS`), pinned after live test L3.
- `src/wallet-errors.js`: maps wallet errors to the declared errors of each public method (`walletError`, `wrapSendError`, the contract lists).
- `src/balances.js`: balance reads, the balance check before and after the live quote, the network fee estimate and the max. amount.
- `src/source-chain.js`: source chain resolution (option, config, wallet family, EVM provider chain id).
- `src/quote-verification.js`, `src/fees.js`, `src/status.js`: quote checks, itemised fees and caps, status mapping.
- `src/swidge-id.js`, `src/utils.js`, `src/constants.js`: swidge id encoding, small shared helpers, shared constants.
- `src/one-click-client.js`: internal 1Click HTTP client (timeouts, GET-only retries, typed errors, private API key).
- `src/token-registry.js`: cached `/v0/tokens` snapshot and token resolution.
- `src/chains.js`: WDK chain names, EVM chain ids and 1Click chain ids.
- `src/referral.js`: referral tag and app-fee validation.
- `src/quote-signature.js`: 1Click quote signature check (ported from the 1Click TS SDK, ISC).
- `src/addresses.js`: address and asset id format checks.
- `src/account-types.js`: gasless and smart account detection (duck-typing).
- `src/deposit-registry.js`: process-wide one-quote-one-send registry.
- `src/errors.js`: `OneClickApiError`, `OneClickRequestError`, `QuoteVerificationError`, `QuoteExpiredError`, `QuoteAlreadyUsedError`, `ConfidentialSwapError`, `WaitAbortedError` and the `NearIntentsErrorReason` enum (every reason the module sets itself; use it, not string literals).
- `tests/`: unit tests; `tests/fixtures/`: recorded 1Click responses; `tests/bare/`: Bare smoke test.
- `examples/`: the README code examples. The README holds exact copies; `tests/readme-examples.test.js` runs every example and checks the copies match. Change both together.
- `tests/bare/packed-flow.js` and `scripts/test-bare-packed.mjs`: the main flow from the packed Bare entry (`npm run test:bare-packed`, offline install into the ignored `tmp/`).
- `PLAN-AUDIT.md`: plan items, evidence and open points. Not published.

## Rules
- Every source file starts with the Apache-2.0 header, `Copyright 2026 Defuse Labs`.
- Errors follow the WDK review skills (`../contributing/skills/`): a method throws only the errors its base `SwidgeProtocol` definition declares, or sub-classes of them, and documents each with `@throws`. Wallet errors go through `walletError` (`src/wallet-errors.js`): a declared WDK error passes unchanged; `PolicyViolationError` becomes `SwidgeError` `POLICY_VIOLATION`; an undeclared `DisposalError` becomes `SwidgeError` `ACCOUNT_DISPOSED`; balance errors become `SwidgeError` with a balance reason; `TransactionError`/`TransferError` become `SwidgeError`, raw errors `ProviderError`, both with the operation's reason (a raw error of the deposit send is `DEPOSIT_OUTCOME_UNKNOWN`: it may have been broadcast). The original is always the `cause`; never let a raw library error escape. A set fee cap fails closed (no estimate means `MaximumFeeExceededError`).
- No runtime guards on typed arguments (WDK C005): trust the JSDoc types. Keep value checks (ranges, blank strings, formats, fee limits) and every check of 1Click responses, which are untrusted data.
- Tests use the public API only (WDK R4): no `../src/` imports, no `_` members. Mock only `fetch`, the wallet account and the clock (`tests/support.js`).
- `quoteSwidge` is always dry and must not fail for lack of balance: a failed simulation of the deposit (revert, balance, transaction or transfer error) gives `networkFeeEstimate.available: false`; any other estimate failure throws. `swidge` and a max. send check that the balance covers the amount plus gas (before the live quote, and again with the real fee estimate) and throw a typed `SwidgeError` otherwise.
- Lookups that find nothing throw `NoSuchElementError` (WDK E5, R26); a caller for whom a miss is normal wraps them in `findOptional` (`src/utils.js`).
- The Bitcoin quote signature failure is a known upstream 1Click issue: no Bitcoin exception, no change to the fail-closed signature check.
- `API-SPEC.md` is the public API spec for Tether (WDK P002). It is not published (`.npmignore`, and not in `files`).
- The API key lives only in `OneClickClient`'s private field. Never put it in `_config`, logs, errors or serialised output.
- NEAR Confidential Balance: sign only with `account.sign(payload)` over the exact payload string; never read `keyPair`. Access tokens and signatures never go into errors, results, logs or serialised output (the client scrubs them as request `secrets`). Never retry `POST /v0/auth/authenticate`. The session token goes only to the 1Click client (balance read, shield and spend quotes), never to a `quoteProvider`. `createShieldDeposit` never sends or signs.
- Spends: never sign a generated intent that `verifyConfidentialIntent` did not pass, and never re-serialise the payload. A spend variant is allowed only if the check still binds the signed amount to the quote's `amountIn` and the receiver to its deposit address (why `FLEX_INPUT` stays refused). Moving to a public NEAR Intents balance (`INTENTS`) is refused (`toIntentsBalance`) until 1Click confirms the route. Read the balance fresh before the live quote; mark the deposit address used before generate-intent; call generate-intent and submit-intent once each (never retried). After the signature, only the documented 1Click signature messages, matched exactly with HTTP 400 or 401, count as "not executed"; any other failure is `INTENT_OUTCOME_UNKNOWN` with `id`. Never loosen the intent check to a parser's reading: the check runs on the raw string (red-team F1, F7, F10). The session token goes only to clients of the scope that opened it (same base url and API key); never log or expose the API key fingerprint. One spend per owner id at a time in a process (`withSpendLock`, released in `finally`). A private send to another owner refuses burn ids and needs an EIP-55 checksummed `0x` id unless `allowUnchecksummedRecipient` is set.
- Unit tests never touch the network: inject `fetch` (see `tests/support.js`).
- Never retry `POST /v0/quote`: each live quote creates a deposit address.
- Never send a live quote or a transaction from tests or scripts without explicit approval.
- No `console` output in `src/`.
