# WDK review (phase 14, 2026-12-16)

The six WDK review skills (saved copies in `../contributing/skills/`: `wdk-review-module`, `wdk-review-errors`, `wdk-review-dts`, `wdk-review-jsdocs`, `wdk-review-tests`, `code-of-conduct`) run against this repository at the phase 14h commits. Not published: `.npmignore` and the `files` list in `package.json` keep it out of the package (`npm pack --dry-run`: 32 files, none of the internal docs). Contract: installed `@tetherto/wdk-wallet` 1.0.0-beta.28, `src/protocols/swidge-protocol.js`, the latest release (`npm view`, checked in the rc10 pass, 2026-12-18).

Columns: **Before** = start of phase 13 (commit 920da10). **After 13** = end of phase 13 (commit b0cd335). **Now** = this commit. Counts marked `~` come from one manual read and are estimates.

How "now" was checked: mechanical rules with greps over `src/`, `index.js`, `types/` and `tests/` (the patterns are listed per skill); judgement rules (R3, R6, R11 of the tests skill, R13, R17, R20, R28, R32, R33 of the JSDoc skill, C001, C002) by reading the public API (protocol JSDoc and every public typedef, `types/`) and sampled test files (`quote-swidge.test.js` 280 to 540, `swidge.test.js` 2150 to 2250, the error-reason tests). Every reason the module sets was grepped in `tests/` and has a test.

## Summary: violation counts per skill

| Skill | Before | After 13 | Phase 14 | rc10 pass 1 (dc92a3a..653ce02) | Now (after rc10, 2026-12-18) | Notes |
|---|---|---|---|---|---|---|
| wdk-review-module (M1 to M25) | 9 FAIL | 3 FAIL | 0 FAIL, 1 Cannot comply (M18) | 1 FAIL (M6) | 0 FAIL, 1 Cannot comply (M18) | 22 PASS, 3 N/A. M13 and M16 checked against the registry (PASS); M18 waiver open with Tether |
| wdk-review-errors (E1 to E8) | 12 | 7 | 0 | 1 (E4) | 0 | |
| wdk-review-dts (TD1 to TD9) | 32 | 12 | 0 | 1 (TD3) | 0 | |
| wdk-review-jsdocs (R1 to R35) | 293 | ~321 | 0 | 14, plus R32 in the shipped CHANGELOG | 0 | |
| wdk-review-tests (R1 to R11 and conventions) | ~720 sites | ~620 sites | 0 found | 13 findings, ~150 sites | 0 | Integration conventions: see Cannot comply 1 |
| code-of-conduct (P, C, T) | C004 32, C003 4 groups, C005 FAIL, T001 to T005 FAIL | C004 ~30, C003 2 groups, C005 FAIL, T001 to T005 FAIL | 0 FAIL | C001 2 in src, ~25 sites in tests | 0 FAIL, 1 Cannot comply (C001 refresh retry, Cannot comply 2) | P001 N/A, P002 waiting on Tether (API-SPEC.md) |

Full CI at the end of rc10: 1599 tests, 99.52% lines, 97.61% branches; lint, check:types, test:bare and test:bare-packed pass. Details per pass in "Independent review pass rc10"; open items in "Open with Tether (after rc10)".

Branch `shield/s1` (NEAR Confidential Balance slice 1, 2026-12-16): the six skills were rerun on every file the slice changed; 0 new findings after the fixes listed in "NEAR Confidential Balance slice 1" below. M20 moves from N/A to PASS (the slice adds per-account state).

Branch `shield/s2` (NEAR Confidential Balance slice 2, shield, 2026-12-16): the six skills were rerun on every file the slice changed; 0 new findings after the fixes listed in "NEAR Confidential Balance slice 2" below. M18 stays Cannot comply.

Branch `shield/s3` (NEAR Confidential Balance slice 3, spend: withdraw and private swap, 2026-12-16): the six skills were rerun on every file the slice changed; 0 new findings after the fixes listed in "NEAR Confidential Balance slice 3" below. M18 stays Cannot comply.

Branch `shield/s5` (NEAR Confidential Balance red-team fixes, 2026-12-16): the six skills were run on every file the branch changed until each showed 0 findings (ten passes); see "NEAR Confidential Balance red-team fixes" below. M18 stays Cannot comply.

Branch `shield/s7` (docs match the code, 2026-12-16): the six skills were run over everything changed in s5, s6 and s7 by six independent reviewers, then rechecked twice; 9, then 1, then 0 findings; see "NEAR Confidential Balance s7" below. M18 stays Cannot comply.

Branch `fix/nonce-salt`, intent deadline fix (mainnet T4, 2026-12-17): the six skills were run on every file the fix changed, four passes by independent reviewers (8, 10, 4, then 3 findings counting docs against code, none in module, errors or dts); see "Intent deadline fix" below.

Known upstream issue, being fixed by 1Click: quotes with Bitcoin on either side fail the 1Click signature check. The module keeps the check fail-closed and has no Bitcoin exception. This is not counted as a module violation.

## wdk-review-module

| Rule | Before | After 13 | Now | Evidence (now) |
|---|---|---|---|---|
| M1 Run on Bare | PASS | PASS | PASS | `exports["."].bare` = `./bare.js`, which loads `bare-wdk-runtime`. `npm run test:bare`: "bare smoke test passed (Bare v1.40.0; 4 fake API calls)". |
| M2 One wdk-wallet | PASS | PASS | PASS | `"@tetherto/wdk-wallet": "^1.0.0-beta.28"`. `npm ls @tetherto/wdk-wallet`: one 1.0.0-beta.28, deduped. |
| M3 Distinct failures | FAIL | FAIL | PASS | Every public method throws only what its base definition declares (see errors E1). Wallet errors go through `walletError` (src/wallet-errors.js); lookups that find nothing throw `NoSuchElementError` (src/token-registry.js, src/chains.js, src/fees.js). |
| M4 Never lose a transaction | FAIL | PASS | PASS | `wrapSendError` (src/wallet-errors.js) puts `id` and `depositAddress` on every send error; a frozen wallet error is replaced by `ProviderError` `DEPOSIT_OUTCOME_UNKNOWN` carrying both (test swidge > ... frozen declared error). `DEPOSIT_SEND_FAILED` (not made) is distinct from `DEPOSIT_OUTCOME_UNKNOWN`. A failed deposit report keeps the hash (`depositSubmitError`). |
| M5 Add, don't redefine | PASS | PASS | PASS | Extends `SwidgeProtocol`; `quoteSwidge`, `swidge`, `getSwidgeStatus`, `getSupportedChains`, `getSupportedTokens` keep the base shapes. |
| M6 Export what callers need | FAIL | FAIL | PASS | TD3, TD4, TD5 hold (below). |
| M7 Secrets and logs | FAIL | PASS | PASS | `grep -rnE "console\.[a-z]+\(" src index.js bare.js`: 0. README "Network requests and telemetry". |
| M8 Host's account | PASS | PASS | PASS | Sends only through `this._account` (`_sendDeposit`). No key input. NEAR Confidential Balance (shield/s1): signs only with `this._account.sign(payload)` (`src/confidential-signers.js:signPayload`), never reads `keyPair`; one owner per instance, explained in API-SPEC 11.1. Shield (shield/s2): the own-chain shield is the normal `_sendDeposit` of the bound account; `createShieldDeposit` only quotes, never calls `transfer`, `sendTransaction` or `sign` (test confidential-shield > createShieldDeposit > should return the deposit another account pays, without signing or sending anything), and API-SPEC 11.1 explains why (decision 4). Spend (shield/s3): the only signature is `this._account.sign(payload)` over the intent generated for this account's own owner id, after `verifyConfidentialIntent` (`src/confidential-intent.js`) refused any other `signer_id`; nothing is sent from the account (test confidential-spend > should withdraw: ... asserts no `transfer`, `sendTransaction` or balance call); API-SPEC 11.1 and 11.11. |
| M9 Honest status | PASS | PASS | PASS | Unknown status is `pending` (src/status.js); invalid id `ValueError`, 404 `NoSuchElementError` (for a shield or spend the owner's session goes with the request; without a usable one, `ConfidentialStatusUnavailableError`, a subclass naming `waitForConfidentialSettlement`), failures `ProviderError`. |
| M10 Fee caps | PASS | PASS | PASS | `checkFeeCaps` (src/fees.js) throws `MaximumFeeExceededError`; a set `maxNetworkFeeBps` with no estimate fails closed (`_prepareDeposit`). |
| M11, M12 | N/A | N/A | N/A | Protocol module. |
| M13 Name | PASS | PASS | PASS | `wdk-protocol-swidge-near-intents`. rc10: `npm view @defuse-protocol/wdk-protocol-swidge-near-intents maintainers` answers 404 (name free). |
| M14 Lint and types | FAIL | FAIL | PASS | `npm run lint` clean; `npm run check:types` clean; `types/` hand-written and synced with the JSDoc in this pass (no `build:types` script). |
| M15 Dependencies | PASS | PASS | PASS | `@noble/curves`, `@noble/hashes`, `@scure/base`, `@tetherto/wdk-wallet` (src), `bare-wdk-runtime` (bare.js). |
| M16 Packed install | NOT RUN | PASS | PASS | `npm run test:bare-packed`: offline install with `@tetherto/wdk@1.0.0-beta.24`, "one @tetherto/wdk-wallet (1.0.0-beta.28)". rc10: the skill's install with `@tetherto/wdk@latest` (1.0.0-beta.24, the latest release) from the registry: one `@tetherto/wdk-wallet` 1.0.0-beta.28. |
| M17 Tests | PASS | PASS | PASS | `npm test`: 770 passed (848 on shield/s1, 916 on shield/s2, 1055 on shield/s3). `grep -rnE "(test\|it)\.todo" tests`: 0. All 22 reasons the module sets have a test (27 on shield/s1, with the 5 new ones; 28 on shield/s2 with `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED`; 31 on shield/s3 with `CONFIDENTIAL_INTENT_REJECTED`, `CONFIDENTIAL_SIGNATURE_REJECTED`, `INTENT_OUTCOME_UNKNOWN`). |
| M18 Main flow on a fork or testnet | FAIL | FAIL | Cannot comply | See "Cannot comply". |
| M19 Bare runtime, packed | FAIL | PASS | PASS | `tests/bare/packed-flow.js` (quote, swidge, status; on shield/s2 also the NEAR Confidential Balance sign-in, balance read and a shield quote with the session as Bearer; on shield/s3 also a withdraw from the balance: balance read, live quote with Bearer, generate-intent, a signature over the exact payload that recovers to the owner, submit-intent) from the installed tarball with `bare`. |
| M20 Disposal | N/A | N/A | PASS (shield/s1) | Before the slice: no per-account state. shield/s1 adds the NEAR Confidential Balance session (WeakMap keyed by the account, `src/confidential-session.js`). `tests/core-confidential.test.js` disposes through the account (`account.dispose()`) and through the manager (`wdk.dispose()`) with the real `@tetherto/wdk` and `@tetherto/wdk-wallet-evm`, and asserts the session is gone (`DisposalError`, no request); `confidential-balance.test.js` shows the dropped session stays gone (`CONFIDENTIAL_SESSION_REQUIRED`). The deposit registry and token cache stay process-wide (README "Disposal and state"). |
| M21 Companion skills | done | done | done | This file. |
| M22 README | FAIL | PASS | PASS | Install, example, configuration, chains and operations, errors with actions, fees, limitations, WDK versions, migration, support and security. Updated in this pass for the quote fee estimate and send error changes. |
| M23 Caveats | FAIL | PASS | PASS | README "Development and tests". |
| M24 Credentials | PASS | PASS | PASS | `.env.example` lists `NEAR_INTENTS_API_KEY` (empty) and `APP_NAME`, the only `process.env` reads in tests and examples. |
| M25 Example assets | FAIL | PASS | PASS | USDT on Ethereum, USDT0 on Arbitrum. |

Now: 22 PASS, 3 N/A, 1 Cannot comply (M18).

## wdk-review-errors

| Rule | Before | After 13 | Now | Evidence (now) |
|---|---|---|---|---|
| E1 | 7 | 6 | 0 | `quoteSwidge` and `getMaxSwidgeAmount` map wallet errors with `QUOTE_CONTRACT`, `swidge` with `SWIDGE_CONTRACT` (src/wallet-errors.js): `PolicyViolationError` is `SwidgeError` `POLICY_VIOLATION`, an undeclared `DisposalError` is `SwidgeError` `ACCOUNT_DISPOSED`. `getSupportedTokens` throws `ProviderError` `UNSUPPORTED_CHAIN` / `UNSUPPORTED_TOKEN`. `waitForCompletion` (added method) throws `WaitAbortedError`. No `new Error(` is thrown from src (`_scrubCause` builds a cause only). |
| E2 | 2 | 0 | 0 | External calls: `fetch` (client, mapped to `OneClickApiError`), `getNetwork` (`CHAIN_ID_READ_FAILED`), wallet balance, fee and send calls (`walletError`), `quoteProvider` (`QUOTE_PROVIDER_ERROR` or a declared WDK error). Selective matches end in `throw error`. |
| E3 | 0 | 0 | 0 | `getAddress()` is not wrapped: wallet-evm returns a stored address and cannot fail. The `isValidAddress` lookup now uses `findOptional` instead of a try/catch with an unreachable rethrow. |
| E4 | 1 | 0 | 0 | Each public `@throws` lists what the body can throw, one tag per condition; `ProviderRequiredError` is the wallet's own error passed through. |
| E5 | 0 | 0 | 0 | Lookups throw `NoSuchElementError` instead of returning `undefined`; a set fee cap fails closed. |
| E6, E7 | 1, 0 | 0, 0 | 0, 0 | No `AssertionError` or `NotImplementedError` anywhere in src. |
| E8 | 1 | 1 | 0 | The assertion in `_sendDeposit` is gone (phase 14); `grep AssertionError src`: 0. |

## wdk-review-dts

| Rule | Before | After 13 | Now | Evidence (now) |
|---|---|---|---|---|
| TD1, TD9 | 1 | 1 | 0 | `types/` is hand-written; `build:types` does not exist; this pass edited only the changed declarations (`errors.d.ts`, `near-intents-swidge-protocol.d.ts`, `index.d.ts`). |
| TD2 | 5 | 0 | 0 | Every type declared in `types/src/*.d.ts` is re-exported from `types/index.d.ts` (checked by listing both). |
| TD3 | 2 | 2 | 0 | `NearIntentsErrorReason`, `DepositErrorDetails` and `OneClickApiPath`, referenced by public errors, are now exported from `index.js` and `types/index.d.ts`. No protected members reference internal types. |
| TD4 | 0 | 0 | 0 | `Swidge*`, `Swap*`, `Bridge*` and the wallet account interfaces are re-exported. |
| TD5 | 14 | 1 | 0 | Every error in a public `@throws` is exported (test public-helpers > should export ...). `PolicyViolationError` is no longer thrown, so it needs no export. |
| TD6 | 10 files | 8 files | 0 | Only the public API has declarations: `types/index.d.ts` plus `types/src/{near-intents-swidge-protocol,errors,quote-signature,addresses}.d.ts`. |
| TD7, TD8 | N/A | N/A | N/A | No `@interface` or `@abstract` classes. |

## wdk-review-jsdocs

Mechanical greps over `src/`, all 0 now: R1 (`/\*\*\n\s*\* @`), R2 (`{object}`), R3 (`@param`/`@property` without a dash), R4 (`[x=`), R11 (inline `import(` in a tag), R12 (`Array<`, index signatures), R13 (`{Object}` outside an R25 options bag: the two hits in `verifyQuoteResponse` and `getTokenSnapshot` are options bags with dotted params), R21 (blank line before a declaration), R22/R25 (`{{`), R32 (plan codes, "Phase", dates), `any` (none in src or types).

| Rule | Before | After 13 | Now | Notes (now) |
|---|---|---|---|---|
| R1 | 97 | 59 | 0 | Two undocumented module constants got a description in this pass. |
| R8 | 3 | 1 | 0 | Overrides carry the base description and the narrowed `@throws`. |
| R11 | 1 | 1 | 0 | |
| R13 | 7 | 9 | 0 | Wire types typed; no bare `Object` value types. |
| R14 | 1 | ~1 | 0 | `NetworkFeeMode` defined once. |
| R17 | 11 | 7 | 0 | One `@throws` per condition on every public method (read). |
| R18 | 2 | ~2 | 0 | 1Click docs linked with `@see`. |
| R20 | 1 | 1 | 0 | `NetworkFeeEstimate` is a union; `PreparedDeposit` is a union. |
| R22 | 7 | 7 | 0 | |
| R23 | 5 | ~5 | 0 | `types/` matches the JSDoc (synced in this pass: optional 1Click quote fields, error `method`/`path` unions). |
| R24 | 0 | 0 | 0 | Every typedef import is used (counted per file). |
| R25 | 17 | 14 | 0 | |
| R26 | 3 | 5 | 0 | `findEquivalent`, `findByAssetId`, `findNative`, `findSourceToken`, `toOneClickChainId` throw `NoSuchElementError`. |
| R28 | 54 | ~121 | 0 | Public typedefs and methods read: every field has a behavioural description. |
| R31 | 6 | 8 | 0 | |
| R32 | 73 | ~74 | 0 | |
| R33 | 1 | ~1 | 0 | `AppFeeOption.fee`, fee caps: `number \| bigint`; chains: `string \| number`. |
| R34 | 4 | 5 | 0 | 3 trailing `\| undefined` params changed to brackets in this pass (`_resolveSourceChain`, `_maxAmountFeeMultiplier`, `readEvmChain`). |
| Others | 0 | 0 | 0 | R2 to R7, R9, R10, R12, R15, R16, R19, R21, R27, R29, R30, R35. |

## wdk-review-tests

Mechanical greps over `tests/*.test.js`, all 0 now: R1 (`typeof ...).toBe`, `toBeDefined`, `toBeGreaterThan`, `toMatch(/`, `toBeTruthy`), R2 (`toHaveBeenCalled()` with arguments expected, `expect.any`, `objectContaining`; the remaining `not.toHaveBeenCalled()` assert absence), R4 (`from '../src/`: 0 files; `._x` hits are fields of the dummy wallet classes the module reads, not SUT members), R5 (bare `.toThrow()`), R9 (`jest.spyOn`: 0), seed phrases (`abandon abandon`: 0), `mock-` placeholders (0).

| Rule | Before | After 13 | Now | Notes (now) |
|---|---|---|---|---|
| R1 concrete values | ~109 | ~80 | 0 | |
| R2 exact mock args | 44 | ~35 | 0 | |
| R3 one unit per test | ~106 | ~95 | 0 found | Sampled; the cache test calls `quoteSwidge` twice as setup, not as data. |
| R4 public API only | 4 files + ~58 | 4 files + ~58 | 0 | Internal-module test files removed in 14f; coverage moved to the public API. |
| R5 class, reason, message | ~221 | ~190 | 0 | |
| R6 all return fields | ~84 | ~70 | 0 found | Results compared whole with `toEqual`. |
| R7, R8, R10 | 0 | 0 | 0 | |
| R9 only mock external | 5 | ~7 | 0 | Only `fetch`, the wallet account and the clock. |
| R11 beyond the contract | ~32 | ~25 | 0 found | |
| Naming, structure, seeds | ~33, ~25, 4 | ~28, ~25, 2 | 0 found | |
| Integration conventions | 1 | 0 | Cannot comply | Same as M18. |

Coverage now (public API only, `npm run test:coverage`): 99.15% lines, 97.32% branches, 98.59% statements, 99.01% functions (thresholds 99% lines, 94% branches).

## code-of-conduct

| Rule | Before | After 13 | Now | Evidence (now) |
|---|---|---|---|---|
| P001 Single-feature PRs | N/A | N/A | N/A | No PR; local commits only. |
| P002 Design first | PASS | PASS | Waiting on Tether | `API-SPEC.md` is the public API spec for Tether review (not published). Consensus is Tether's step, not a code change. |
| C001 Code smells | PASS with notes | PASS with notes | PASS | The protocol file went from 2,400+ to 1,866 lines (about 650 of them public typedefs): wallet errors, balances, source chain, quote checks, fees, status, swidge ids and helpers are separate modules. Magic numbers are named constants; HTTP status codes stay literal. |
| C002 SOLID | PASS | PASS | PASS | Account-family detection reads wallet private fields by duck-typing (documented in src/account-types.js); a policy proxy that hides them is tested. |
| C003 Docs | FAIL (4) | FAIL (2) | PASS | Every public type and error property documented; see jsdocs R28. |
| C004 Narrow types | FAIL (32) | FAIL (~30) | PASS | No `any`; 1Click data is `unknown` until verified; error `method`/`path` are unions. |
| C005 No defensive programming | FAIL | FAIL | PASS | Type guards on typed arguments removed in 14c. Kept on purpose: checks the `@throws` declare (ranges, blank strings, address and key formats, fee limits) and every check of 1Click responses and wallet return values, which are untrusted data, not typed inputs. |
| T001 to T005 | FAIL | FAIL | PASS | Same evidence as wdk-review-tests R1 to R5, R9. |

## NEAR Confidential Balance slice 1 (branch shield/s1)

Scope: owner id, signers, nonce, session, balance read (`../shielding-build-plan.md` section 7). Files checked: `src/confidential-balance.js`, `src/confidential-signers.js`, `src/confidential-session.js`, `src/intents-nonce.js`, the changed parts of `src/near-intents-swidge-protocol.js`, `src/one-click-client.js`, `src/errors.js`, `src/wallet-errors.js`, `index.js`, `types/index.d.ts`, `types/src/{near-intents-swidge-protocol,errors}.d.ts`, `tests/confidential-balance.test.js`, `tests/core-confidential.test.js`, the changed parts of `tests/support.js`, `tests/readme-examples.test.js`, `tests/public-helpers.test.js`, `tests/types/usage.ts`, `tests/bare/packed-flow.js`, `examples/confidential-balance.js`. Same method as above: the mechanical greps over the changed files, then a rule-by-rule read of every new block and test.

| Skill | First pass | Fixed in | Now |
|---|---|---|---|
| wdk-review-module | 0 FAIL; M20 newly applicable | | 0 FAIL; M20 PASS, M8 PASS (evidence above) |
| wdk-review-errors | 0 | | 0. New methods have no base definition; their own `@throws` are the contract. Wallet `sign` errors go through `walletError` (declared `DisposalError` unchanged, policy denial `SwidgeError` `POLICY_VIOLATION`, anything else `ProviderError` `INTENT_SIGN_FAILED`); 1Click auth refusals are `ConfidentialSwapError` `CONFIDENTIAL_AUTH_REJECTED` with the original as `cause` (`src/errors.js:mapAuthRejection`); `getAddress` is not wrapped (E3, as before). |
| wdk-review-dts | 0 | | 0. `ConfidentialSession`, `ConfidentialBalanceEntry`, `ConfidentialSigningStandard`, `NearIntentsConfidentialBalanceConfig` in `types/index.d.ts` and `index.js`; `UnsupportedOperationError` re-exported (TD5); the new internal modules have no declarations (TD6). |
| wdk-review-jsdocs | 5 (R13 1, R26 2, R17 1, R32 1) plus 1 R34 | `fixes from the WDK skill rerun` | 0. `{object}` params became `IWalletAccountReadOnly`; `readSession` throws `NoSuchElementError` and `getSigningStandard` throws `UnsupportedOperationError` instead of returning `undefined` (with `hasSigningStandard` for the yes/no check); one `@throws {ConfidentialSwapError}` on `getConfidentialBalances`; no behaviour prose on `ConfidentialSession`; `[account]` instead of `\| undefined`. |
| wdk-review-tests | R5: 11 rejection asserts lacked the class or the message | `fixes from the WDK skill rerun` | 0. Every rejection asserts class, reason and message (`expectSessionRequired`). Mocks: `fetch`, the wallet account, the clock, and `randomBytes` of `@noble/hashes` (the entropy source, an external input like the clock), spread over the real module. Signatures come from throwaway keys, hardcoded, and are verified independently with `@noble/curves`. |
| code-of-conduct | C004 1 (same site as R13), C001 1 (unnamed Tron prefix length) and a growing protocol class | `fixes from the WDK skill rerun`, `move the session flows out of the protocol class` | 0. The protocol file is 2,009 lines (was 1,866; the increase is the public JSDoc of four methods and four typedefs); the logic sits in `src/confidential-balance.js`. |

Coverage on shield/s1 (`npm run test:coverage`): 99.24% lines, 97.33% branches, 98.74% statements, 99.14% functions. `npm test`: 848 passed (770 before the slice, +1 re-export case, +74 in the two new files, +3 README example cases).

Safety rules of the slice, each tested: sign only `account.sign(payload)` over the exact payload string (the tests assert the string passed to `sign` and the one submitted); `POST /v0/auth/authenticate` never retried (one call on HTTP 500); the access token and the signature never in results, errors or `JSON.stringify(protocol)` (exact serialisation asserted; echoed values `[redacted]`; private response bodies and parse errors kept off errors); refused families make zero requests; no live call (fixtures are synthetic, `tests/fixtures/confidential/README.md`).

## NEAR Confidential Balance slice 2 (branch shield/s2)

Scope: shield (`../shielding-build-plan.md` section 3, S2): the `toConfidentialBalance` option of `quoteSwidge` and `swidge`, and `createShieldDeposit`. Files checked: `src/confidential-shield.js` (new), the changed parts of `src/near-intents-swidge-protocol.js`, `src/confidential-balance.js` (`activeSessionToken`), `src/one-click-client.js` (`getQuote` Bearer), `src/errors.js`, `index.js`, `types/index.d.ts`, `types/src/{near-intents-swidge-protocol,errors}.d.ts`, `tests/confidential-shield.test.js` (new), the changed parts of `tests/readme-examples.test.js`, `tests/public-helpers.test.js`, `tests/types/usage.ts`, `tests/bare/packed-flow.js`, `examples/shield.js`. Same method as slice 1: the mechanical greps over the changed files, then a rule-by-rule read of every new block and test.

| Skill | First pass | Fixed in | Now |
|---|---|---|---|
| wdk-review-module | 0 FAIL | | 0 FAIL. M3: the shield refusals inside `quoteSwidge`/`swidge` are `ConfidentialSwapError` (a `ProviderError`), `ValueError` or `ReadOnlyAccountRequiredError`, all declared; `UnsupportedOperationError` cannot occur there (`hasSigningStandard` is checked first). M4: the own-chain shield uses the unchanged send path; `createShieldDeposit` submits nothing. M5: the flag defaults to off; `id` stays the deposit address. M8: see the table above. M18 stays Cannot comply. |
| wdk-review-errors | 1 (E5: `activeSessionToken` returned `undefined` for a missing session) | `fixes from the WDK skill rerun` | 0. It throws `NoSuchElementError`; the shield quote, for which no session is normal, wraps it in `findOptional`. A 1Click demand for user authentication on a shield quote is `CONFIDENTIAL_SESSION_REQUIRED` with the 1Click error as `cause` (`src/confidential-shield.js:mapShieldRejection`); any other quote error keeps its mapping. `createShieldDeposit` (no base definition) declares each error it can throw. |
| wdk-review-dts | 0 | | 0. `ShieldDepositOptions`, `ShieldDeposit` in `types/index.d.ts` and `index.js`; `CONFIDENTIAL_QUOTE_PROVIDER_UNSUPPORTED` in `errors.d.ts`; `OneClickQuoteRequest.recipientType` widened in both; `ShieldTarget` and `QuoteDeposit` are `@internal` with no declaration (TD6); `SwidgeFee` imported in the declaration file. |
| wdk-review-jsdocs | 3 (R17: merged `@throws` on the shield `ValueError`, the setup `ConfidentialSwapError` and `createShieldDeposit`; R26 same site as E5) | `fixes from the WDK skill rerun` | 0. One tag per condition in the JSDoc and `types/`. |
| wdk-review-tests | 2 (R5: two dropped-session asserts checked the reason only; T004: `jest.fn()` created inside tests) plus M17 gaps (new tags without a test) | `fixes from the WDK skill rerun`, `test mocks at the top level, constants in their suites` | 0. Every rejection asserts class, reason and message; mocks are top-level; one test per new tag (`createShieldDeposit` slippage, chain, malformed asset, 1Click 400 and 500; swidge-side refusals). Quotes are synthetic echoes signed with the test key (no live shield quote existed then; shields from Solana and Base ran on mainnet later, see "Module follow-ups"); Tron deposit addresses are generated with base58check in the test. |
| code-of-conduct | 1 (C005: `=== undefined` guards on the required `fromChain` and `refundAddress` of `createShieldDeposit`) | `fixes from the WDK skill rerun` | 0. The blank check on `refundAddress` stays (a value check). C001: the protocol file is 2,268 lines (2,009 before); of the 303 added lines 168 are JSDoc and typedefs, and the shield checks live in `src/confidential-shield.js`. |

Coverage on shield/s2 (`npm run test:coverage`): 99.28% lines, 97.48% branches, 98.8% statements, 99.17% functions (thresholds 99 / 94). `npm test`: 916 passed (848 before the slice, +66 in `confidential-shield.test.js`, +2 README example cases). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` (now with a shield quote) pass.

Safety rules of the slice, each tested: own-chain shield keeps the balance check before the live quote and one quote one send (`INSUFFICIENT_TOKEN_BALANCE` with only the token list requested; `QuoteAlreadyUsedError` on a reused address); `createShieldDeposit` never calls `transfer`, `sendTransaction` or `sign`, and marks its deposit address used; the echoed `recipientType` and `recipient` are checked (`QUOTE_MISMATCH`); the session token is sent as Bearer only to the 1Click client, never to a `quoteProvider` (refused before any request), and is redacted from errors; the shield quote is never retried (one call on a network error and on HTTP 500); Bitcoin stays fail-closed at the signature check with no exception; keyless and `quoteProvider` setups and unsupported owners make zero requests.

## NEAR Confidential Balance slice 3 (branch shield/s3)

Scope: spend from the balance (`../shielding-build-plan.md` sections 1.2, 2.4 and S3): the `fromConfidentialBalance` option of `quoteSwidge` and `swidge` (withdraw to `DESTINATION_CHAIN`, private swap into `CONFIDENTIAL_INTENTS`), the payload verifier, generate-intent and submit-intent. Files checked: `src/confidential-intent.js` (new), `src/confidential-spend.js` (new), the changed parts of `src/near-intents-swidge-protocol.js`, `src/confidential-shield.js` (`getBalanceOwner`, `checkShieldSetup` action), `src/confidential-balance.js` (`readBalancesWithSession`), `src/one-click-client.js` (`generateIntent`, `submitIntent`), `src/errors.js`, `index.js`, `types/index.d.ts`, `types/src/{near-intents-swidge-protocol,errors}.d.ts`, `tests/confidential-spend.test.js` (new), the changed parts of `tests/support.js`, `tests/readme-examples.test.js`, `tests/public-helpers.test.js`, `tests/types/usage.ts`, `tests/bare/packed-flow.js`, `examples/withdraw.js`, `examples/private-swap.js`. Same method as slices 1 and 2: the mechanical greps over the changed files (all 0; the remaining hits are `@typedef {Object}` markers and the English word "any"), then a rule-by-rule read of every new block and test.

| Skill | First pass | Fixed in | Now |
|---|---|---|---|
| wdk-review-module | 0 FAIL | | 0 FAIL. M3: every spend error is declared by `swidge`/`quoteSwidge` or a sub-class (`ConfidentialSwapError` and `QuoteVerificationError` are `ProviderError`s; the balance shortfall is the base `SwidgeError` `INSUFFICIENT_TOKEN_BALANCE`; `ReadOnlyAccountRequiredError` cannot reach `swidge` because the sign check comes first). M4: every error after the signature has `id` and `depositAddress`; a refused signature (`CONFIDENTIAL_SIGNATURE_REJECTED`, not executed) is distinct from an unknown outcome (`INTENT_OUTCOME_UNKNOWN`, with `correlationId` and the original as `cause`); the deposit address stays marked used after either. M5: the flag defaults to off, `id` stays the deposit address, status works unchanged. M8: see the table above. M10: fee caps are checked before the deposit address is marked used; a spend has no network fee, so `maxNetworkFeeBps` passes. M18 stays Cannot comply. |
| wdk-review-errors | 1 (E2: the submit-intent mapping turned any thrown value, a bug included, into `INTENT_OUTCOME_UNKNOWN`) | `fixes from the WDK skill rerun` | 0. Only `OneClickApiError` and `OneClickRequestError` (the client's own errors, transport failures included) are mapped; anything else is re-thrown (E3). Wallet `sign` errors go through `walletError` as for the sign-in. generate-intent errors pass through typed. Every new error sets `reason` and `cause` where the class takes them. |
| wdk-review-dts | 0 | | 0. `IntentErrorDetails` in `index.js` and `types/index.d.ts`; `fromConfidentialBalance`, `intentHash`, `DepositHashType` `'intent'`, the `CONFIDENTIAL_INTENTS` deposit and refund types, the new reasons and the two paths in `types/`; the new modules are `@internal` with no declaration (TD6). `types/` diffed against shield/s2: additions and widened unions only. |
| wdk-review-jsdocs | 6 (R17: merged conditions in 3 public `@throws` of `quoteSwidge` and `swidge`, mirrored in `types/`, and 3 internal tags) | `fixes from the WDK skill rerun` | 0. One tag per condition in the JSDoc and `types/`; `@throws` added on the spend helpers. |
| wdk-review-tests | 12 (R1: a substring check for secrets; R3: the status test fed `swidge`'s output into `getSwidgeStatus`; R5: 3 rejections without a message; naming: 2 stub constants without `DUMMY_`; constants placement: 5 suite-only constants at the top) plus 6 `@throws` without a test (M17) | `fixes from the WDK skill rerun`, `a test for every remaining spend @throws` | 0. Exact `JSON.stringify(protocol)` instead of substring checks; the status test uses a hardcoded NEAR deposit address; every rejection asserts class, reason and message. Mocks: `fetch`, the wallet account (dummy classes whose `sign` signs with throwaway keys made in the test) and the clock. Every submitted signature is verified independently with `@noble/curves`. |
| code-of-conduct | 1 (C001: the spend quote request builder made the protocol class larger than needed) | `spend quote request built in src/confidential-spend.js` | 0. The protocol file is 2,516 lines (2,268 before); of the 289 added lines 140 are JSDoc. C005: value checks only (`@throws` conditions) and checks of 1Click data; no type guards on typed arguments. |

Coverage on shield/s3 (`npm run test:coverage`): 99.36% lines, 97.45% branches, 98.88% statements, 99.25% functions (thresholds 99 / 94). `npm test`: 1055 passed (916 before the slice, +135 in `confidential-spend.test.js`, +4 README example cases). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` (now with a spend) pass.

Safety rules of the slice (plan 2.4), each tested in `tests/confidential-spend.test.js`:

1. Sign only the exact payload string: the string passed to `sign` and the one submitted equal the generated string, also with unusual spacing and key order ("should sign the exact payload string ...").
2. The payload check: one passing fixture per accepted variant (`intents.near`, `intents.far`, a memo, a deadline equal to the quote deadline and one second ahead) and one failing fixture per rule (30 cases plus the standard and no-correlation cases); `sign` is never called on a failure.
3. No retry: one call each for the live quote (HTTP 500 with `retries: 3`), generate-intent (HTTP 500) and submit-intent (timeout, 500, 503, 400, malformed, network error). The deposit address is marked used before generate-intent and stays used after a refused intent and after an unknown outcome.
4. Fresh balance read before the live quote: a short balance or a token the balance does not hold stops after the balance read; no session, an expiring session or a 401 stops before the quote.
5. Token and signature never exposed: exact `JSON.stringify(protocol)` after a spend; a refusal that echoes the signature has it `[redacted]` in `body`; a transport error carrying it has it scrubbed from the `cause`.

## NEAR Confidential Balance slices 4, 5 and 6 (branch shield/s4)

Scope: spend variants (exact-out, max., min. output), `toIntentsBalance` refused, private send to another owner id, bridge style docs. Files checked: `git diff shield/s3..HEAD`: `src/confidential-spend.js`, `src/confidential-signers.js` (`parseOwnerId`, EIP-55), `src/near-intents-swidge-protocol.js` (`_planSpend`, `_quoteSpend`, `_spend`, option typedefs, `quoteSwidge`/`swidge` JSDoc), `src/utils.js` (`impliedSwapType`), `src/addresses.js` (`isNearImplicitAccount`), `types/src/near-intents-swidge-protocol.d.ts`, `tests/confidential-spend.test.js`, `tests/confidential-shield.test.js`, `tests/readme-examples.test.js`, `tests/types/usage.ts`, `tests/bare/packed-flow.js`, `examples/private-send.js`, `examples/bridge.js`. Method: each of the six skills run by an independent reviewer over the diff (reading the skill in full), fixes, then a second independent run of the four skills that had findings.

| Skill | First pass | Fixed in | Second pass | Now |
|---|---|---|---|---|
| wdk-review-module | 1 (M3: a spend with `useMaxAmount` and `toTokenAmount` became an exact-out quote for the held input amount) | `fixes from the WDK skill run` | 0 | 0 FAIL. M3, M4 (exact-out balance check before the deposit address is marked used), M5, M8, M10, M17, M22 to M25 PASS. M18 stays Cannot comply. |
| wdk-review-errors | 0 | | not rerun | 0. New throws are `ValueError` and `SwidgeError` `INSUFFICIENT_TOKEN_BALANCE`, both declared by `quoteSwidge` and `swidge`; every new `@throws` reachable. |
| wdk-review-dts | 0 | | not rerun (d.ts edits mirrored after) | 0. `toIntentsBalance` and the changed texts and `@throws` mirrored in `types/`; no new public type; new helpers `@internal`. `check:types` passes. |
| wdk-review-jsdocs | 7 (R17 merged tags x2, R25 inline object, R32 rationale x2, R28 x2) plus a merged `SwidgeError` tag | `fixes from the WDK skill run` | 2 (R25 repeated literal union, R28 tautology) | 0 after `fixes from the WDK skill recheck` (`ExactSwapType` alias, `SpendPlan.swapType` text). |
| wdk-review-tests | 7 (R1 EIP-55 re-implemented in the test, R2, R3, R6, R11 swidge rows, naming, constants placement) | `fixes from the WDK skill run` | 3 (shield `swidge` FLEX_INPUT row missing, option B test ran two example functions, one constant at describe scope) | 0 after `fixes from the WDK skill recheck`. EIP-55 checked with the spec's test vector; every new `@throws` tested through `quoteSwidge` and `swidge`. |
| code-of-conduct | 5 (C001 duplicated swap type check, duplicated regexes and `slice(2)`, flag argument, nested ternary; C004 `string` swap type) | `fixes from the WDK skill run` | 0 | 0. P001 (one PR per feature) noted: the slices are local branches with small commits; split per feature if submitted as PRs. Protocol file 2,586 lines (2,516 at shield/s3). |

Totals: first pass 20 findings, second pass 5, now 0 new (M18 stays Cannot comply).

Coverage on shield/s4 (`npm run test:coverage`): 99.38% lines, 97.51% branches (thresholds 99 / 94). `npm test`: 1107 passed (1055 before the slices; 5 slice 3 tests changed to the lifted refusals; 52 added in the spend, shield and README example tests). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` (now with a private send quote) pass.

Safety rules of the slices, each tested: the signed amount is the quote's `amountIn` and the receiver its deposit address for every variant (an exact-out intent for the requested output, and a private send intent paying the recipient directly, are refused with nothing signed); exact-out never signs when the balance read is below the quoted input; owner id recipients are checked before any request; `toIntentsBalance` makes zero requests; no live call (synthetic echoes signed with the test key).

## NEAR Confidential Balance red-team fixes (branch shield/s5)

Scope: the fixes of `../shielding-redteam.md` F1 to F12 (see `PLAN-AUDIT.md`, "NEAR Confidential Balance red-team fixes", for each finding and its commit). Files checked: `git diff shield/s4..HEAD -- src types tests examples index.js`: `src/confidential-intent.js`, `confidential-spend.js`, `confidential-signers.js`, `confidential-session.js`, `confidential-balance.js`, `one-click-client.js`, `intents-nonce.js`, `errors.js`, `near-intents-swidge-protocol.js` (`_spendOwner`, `_spend`, `_runSpend`, `_requestQuote`, session methods, typedefs, JSDoc), `index.js`, `types/index.d.ts`, `types/src/near-intents-swidge-protocol.d.ts`, `types/src/errors.d.ts`, `tests/confidential-spend.test.js`, `confidential-balance.test.js`, `confidential-shield.test.js`, `tests/support.js`, `tests/fixtures/confidential/hostile-payloads.json`, `tests/types/usage.ts`, `tests/bare/packed-flow.js`, `examples/private-send.js`. Method: each skill run by an independent reviewer over the diff (reading the skill in full), fixes, then reruns of every skill that still had findings, and two final runs of all six together, until each showed 0.

| Skill | Pass 1 | Later passes (findings per pass) | Fixed in | Now |
|---|---|---|---|---|
| wdk-review-module | 1 (M3: a non-array `verifyingContracts` gives a TypeError, not ValueError) | 1 (pass 2: the check of contract names re-validates the literal-union type), then 0 at passes 3, 5, 6, 7, 8 | not changed for pass 1 (see below); pass 2 item fixed in `fixes from the WDK skill recheck` | 0 FAIL. M3, M4, M7, M14, M15, M17 PASS. M18 stays Cannot comply. |
| wdk-review-errors | 1 (E1: same item as module pass 1) | 1 (pass 2, same as module), then 0 at passes 3, 5, 6, 7, 8 | as module | 0. New throws: `ValueError` (recipient, config), `SwidgeError` `SPEND_IN_PROGRESS`, `ConfidentialSwapError` `CONFIDENTIAL_INTENT_REJECTED`, `OneClickApiError` `INVALID_RESPONSE`, all declared and each with `@throws`. |
| wdk-review-dts | 0 | 0 at passes 5, 6, 7, 8, 9 | | 0. New public: `ConfidentialVerifyingContract`, `maxIntentLifetimeMs`, `verifyingContracts`, `allowUnchecksummedRecipient`, `SPEND_IN_PROGRESS`; internal helpers have no declarations. |
| wdk-review-jsdocs | 15 (R17 merged `@throws` x4, R32 rationale and live-test labels x6, R12/R13 types, R25 inline object, R4 template form, R28 wording, R18 missing `@see`) | 7, 3, 1, 1, 0, 2, 2, 1, 0 | `fixes from the WDK skill run` to `fix from the ninth WDK skill pass` | 0 (pass 10). |
| wdk-review-tests | 10 (R2 count-only `sign` checks, R5 missing messages, R6 partial results, R11 missing variants, a test-side EIP-55 helper) | 4, 2, 2, 2, 1, 1, 0 | `fixes from the WDK skill run` to `fixes from the seventh WDK skill pass` | 0 (pass 8). Every new `@throws` tested through the public API with class, reason and exact message. |
| code-of-conduct | 11 (C001 duplicated checks and magic numbers, C004 loose types, a flag-argument `dropSession`, T001, T003, T004) | 9, 5, 0, 0, 1, 0, 0 | `fixes from the WDK skill run` to `fixes from the sixth WDK skill pass` | 0 (pass 8). P001 noted as before. |

Reviewer disagreement resolved by an existing rule: passes 1 of wdk-review-module (M3) and wdk-review-errors (E1) asked for an `Array.isArray` guard on `confidentialBalance.verifyingContracts`. Not done: code-of-conduct C005 ("Runtime null/type guards on already-typed parameters are redundant; do not write them") and the repo's recorded decision (CHANGELOG "No runtime checks of argument types any more", AGENTS "No runtime guards on typed arguments (WDK C005)"). The pass 2 reviewer of both skills agreed it is not a finding under C005 and wdk-review-errors E3. For the same reason the check that the list names only the two known contracts was removed (the type `ConfidentialVerifyingContract[]` guarantees it); only the empty list, which the type allows, throws `ValueError`.

Existing tests changed because a red-team rule contradicts them are listed in `PLAN-AUDIT.md`. The skill passes also touched two pre-existing tests: the balance test "should send the API key along with the Bearer token" now uses the shared `DUMMY_API_KEY`, and the spend test helpers `signIn` and `signedInOwner` take the configuration of the session scope.

Coverage on shield/s5 (`npm run test:coverage`): 99.41% lines, 97.64% branches (thresholds 99 / 94). `npm test`: 1231 passed (1107 at shield/s4, net 124 added; the existing tests changed for new rules are listed in `PLAN-AUDIT.md`, none deleted). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass.

Safety rules of the fixes, each tested: no payload with a repeated key, a `\u` escape, bytes around the object, a loose deadline, a deadline beyond the cap, an unversioned nonce, a memo or a verifying contract outside the setting is ever signed (`sign` not called, the request sequence ends at generate-intent); a private send never goes to a burn id, nor to a `0x` id without a checksum unless the caller allows it, before any request; a session token never goes to a base url or API key other than the one that opened it; a sign-in with a lifetime outside 1 minute to 24 hours keeps no session; "not executed" is reported only on 1Click's documented refusal; a second concurrent spend of an owner makes no request. No live call.

## NEAR Confidential Balance s6 (branch shield/s6)

Scope: a private send accepts a Tron `T...` address as the recipient (read as its `0x` owner id, counted as checksummed). Files checked: `git diff shield/s5..HEAD -- src types tests`: `src/confidential-signers.js` (`parseOwnerId`, `hasOwnerIdChecksum`, new `tronOwnerId`), `src/confidential-spend.js` (`checkSendRecipient`), `src/near-intents-swidge-protocol.js` and `types/src/near-intents-swidge-protocol.d.ts` (`@throws` text), `tests/confidential-spend.test.js`. The mainnet harness is outside the repository and was not reviewed with the skills. Method: all six skills run by one independent reviewer over the diff (reading each skill in full), fixes, then a recheck by the same reviewer.

| Skill | Pass 1 | Fixed in | Recheck | Now |
|---|---|---|---|---|
| wdk-review-module | 0 | | 0 | 0 FAIL. M3, M14, M17 PASS; M18 stays Cannot comply. |
| wdk-review-errors | 0 | | 0 | 0. No new throw; a `T...` decode error cannot occur (`isTronAddress` checks it first, E3). |
| wdk-review-dts | 0 | | 0 | 0. Changed texts mirrored by hand; no new public type. |
| wdk-review-jsdocs | 2 (R28 `@returns` tautology on `tronOwnerId`; R32 recipient format prose on the `toConfidentialBalance` typedef) | `fixes from the WDK skill run` | 0 | 0. The accepted recipient forms are stated on the `quoteSwidge` and `swidge` `@throws`. |
| wdk-review-tests | 1 (R3 a separate Tron zero address test repeating the burn id table) | `fixes from the WDK skill run` | 0 | 0. The Tron zero address is a row of the shared burn id table (quote and swidge). |
| code-of-conduct | 1 (C001 the burn message copied, same site) | `fixes from the WDK skill run` | 0 | 0. P001 noted as before. |

Totals: pass 1 found 4, the recheck found 0; now 0 new (M18 stays Cannot comply).

Coverage on shield/s6 (`npm run test:coverage`): 99.42% lines, 97.64% branches (thresholds 99 / 94). `npm test`: 1236 passed (1231 at shield/s5; 5 added; the "Tron base58 address" not-an-owner-id case now uses a `T...` address with a wrong checksum). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass.

## NEAR Confidential Balance s7 (branch shield/s7)

Scope: everything changed in s5, s6 and s7, `git diff shield/s4..shield/s7` over `src`, `types`, `tests`, `index.js`, `bare.js`, `examples`, README, API-SPEC, CHANGELOG, AGENTS, `.env.example` and `package.json`. s7 itself changes docs to match the code (`../docs-vs-code.md`), two source comments or messages, and no behaviour. Method: each skill run by its own independent reviewer over the range (reading the skill in full), fixes, then one reviewer rechecking all six, more fixes, and a final pass of all six. The mainnet harness outside the repository was given to the tests and code-of-conduct reviewers as secondary scope (not counted; it is a test script, not a WDK module).

| Skill | Pass 1 | Recheck (all six) | Final pass (all six) | Fixed in | Now |
|---|---|---|---|---|---|
| wdk-review-module | 0 | 0 | 0 | | 0 FAIL. M1, M3, M4, M7, M8, M14, M16, M17, M19, M22, M24, M25 PASS. M18 stays Cannot comply. |
| wdk-review-errors | 0 | 0 | 0 | | 0. |
| wdk-review-dts | 0 | 0 | 0 | | 0. |
| wdk-review-jsdocs | 1 (R32 an internal review label in a source comment) | 1 (R32 internal review labels in the shipped CHANGELOG and in API-SPEC) | 0 | `fixes from the WDK skill run`, `fixes from the WDK skill recheck` | 0. |
| wdk-review-tests | 7 (all in the new `tests/error-reasons.test.js`: R3 duplicate scenarios, R5 messages, R1, R2, R6, R8) | 0 | 0 | `fixes from the WDK skill run` (file removed; PLAN-AUDIT traces each reason to its existing test) | 0. |
| code-of-conduct | 1 (C001 the nonce refusal message repeated the magic and version constants) | 0 | 0 | `nonce refusal message built from the nonce constants` | 0. P001 noted as before. |

Totals: pass 1 found 9, the recheck 1, the final pass 0. Docs checked against the code by the recheck and final reviewers found 3 more doc defects, fixed: the README error table listed three of the four signature refusal messages; README "Disposal and state" called the spend mark per account and left out the session scopes (both process-wide); and the label removal in the CHANGELOG had lost its line breaks (fixed in `restore the CHANGELOG line breaks lost with the labels`).

Reviewer disagreements and how they were settled:

- R3 against the brief: the s7 brief asked for tests of the reasons the docs report could not trace. Every reason already had a public-API test asserting class, reason and message; a catalogue with one more scenario per reason was written, and the tests reviewer flagged it (R3: "merge test cases that cover the same scenario"). WDK rules win (2026-12-16 decision): the file was removed and `PLAN-AUDIT.md` ("NEAR Confidential Balance s7") traces each reason to its test.
- R32 against the brief: the brief asks that the docs say the verifying contract pin waits for "live test L4". The label stays in AGENTS, PLAN-AUDIT, API-SPEC and the CHANGELOG, always explained as "the first signed spend on mainnet (live test L4)"; the red-team finding numbers and the internal file name were removed from the CHANGELOG (published) and API-SPEC (for Tether). AGENTS and PLAN-AUDIT keep them (internal, not published).
- Not findings, recorded decisions restated by reviewers: no `Array.isArray` on `verifyingContracts` (C005); the spend lock is released in `finally` also after `INTENT_OUTCOME_UNKNOWN` (fail fast, F12; the error tells the caller to check the status first); a serialisation test lists private field names through `JSON.stringify` (no `_` member is read; an existing pattern).

Secondary scope, the mainnet harness (not counted): the tests reviewer noted pattern and class-only assertions and bundled cases in `shield/selftest/shield.test.mjs` (R1, R5, R3 by analogy); the code-of-conduct reviewer noted bare decimal literals (C001, fixed: `USD_DECIMALS`, `USD_UNIT`, `usdToUnits`, `BTC_DECIMALS` in `shield/lib/gates.mjs`) and `any`/`object` types on `checkConfig` (C004, not changed). The harness self test passes 22 of 22 and `guard.test.js` 20 of 20.

Coverage on shield/s7 (`npm run test:coverage`): 99.42% lines, 97.64% branches (thresholds 99 / 94). `npm test`: 1236 passed (as at shield/s6; s7 adds no repo test, see R3 above). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass.

## Nonce salt fix (branch fix/nonce-salt)

Scope: the live sign-in bug found on mainnet on 2026-12-17 (`../triage-T1-auth401.md`). The sign-in nonce carried the hardcoded salt `e110f317`, which intents.near no longer accepts (`current_salt` is `252812b3`), so every sign-in failed with HTTP 401 `signature verification failed`. The module now reads `current_salt` from intents.near over a NEAR RPC (`confidentialBalance.nearRpcUrl`), caches it 5 minutes per fetch function and url, drops it on a refused sign-in, and throws `ProviderError` `NONCE_SALT_READ_FAILED` before signing when it cannot read it; `nonceSalt` overrides. Files checked: `git diff main..fix/nonce-salt` over `src`, `types`, `tests`, README, API-SPEC, AGENTS, CHANGELOG. Method: each pass one independent reviewer reading all six skills in full over the whole range, fixes, then a new reviewer.

| Skill | Pass 1 | Pass 2 | Pass 3 | Pass 4 | Pass 5 | Fixed in |
|---|---|---|---|---|---|---|
| wdk-review-module | 0 | 0 | 0 | 0 | 0 | |
| wdk-review-errors | 0 | 1 (E1, kept, see below) | 0 | 0 | 0 | |
| wdk-review-dts | 0 | 0 | 0 | 0 | 1 (TD6 `@internal` on a typedef) | `fixes from the last WDK skill pass` |
| wdk-review-jsdocs | 2 (R13 bare `object`, R32 rationale) | 1 (R28 tautological `@param`) | 2 (R28 `timeoutMs` and the request docs) | 0 | 1 (R28 cache wording) | `fixes from the WDK skill run` to `fixes from the last WDK skill pass` |
| wdk-review-tests | 3 (R5, R3, R6) | 3 (R1/R2 exact payload, R3, `DUMMY_` naming) | 3 (R5, R2, R3) | 2 (R2 exact NEAR RPC calls, packed flow) | 1 (R2 exact sign-in calls) | same |
| code-of-conduct | 2 (C001 duplicated signer, T001) | 2 (C001 duplicated fetch race, unused parameter and exports) | 1 (C001 default fetch) | 1 (C001 url check) | 0 | same |

Docs against code: pass 2 found the JSON-RPC `id` and headers missing from API-SPEC and "8 hex characters" where the code needs 8 lowercase hex characters (README); pass 1 noted the README `cause` wording. All fixed. Pass 5's fixes were checked by the full suite, lint, types and both Bare runs, not by a sixth reviewer pass.

Reviewer disagreement resolved by keeping the change: wdk-review-errors E1 (pass 2) says to use an enum value when one fits; a timeout or network failure of the salt read could take `ProviderErrorReason.REQUEST_TIMEOUT` or `NETWORK_ERROR`. Kept `NONCE_SALT_READ_FAILED` for every salt read failure: it is the one reason that tells the caller what to do (set `nearRpcUrl` or `nonceSalt`), the transport error stays the `cause`, and the message says timeout or request failure. Passes 3 to 5 accepted it as a recorded decision.

Test changes forced by the fix: the fake `/v0/auth/authenticate` of `tests/support.js` (and of `tests/bare/packed-flow.js`) now checks like intents.near (signature per standard, signer, versioned nonce with the current salt) instead of answering any body, so a stale salt fails offline. Wallet stubs that returned a canned signature now sign with the throwaway keys (`signAsEvmWallet`); the precomputed sign-in fixtures were re-signed with the same keys; the README tests use the throwaway EVM owner for the confidential examples. The salt cache is keyed by the fetch function, so the confidential test files use a new fetch function per test.

Coverage on fix/nonce-salt (`npm run test:coverage`): 99.43% lines, 97.70% branches (thresholds 99 / 94); `src/intents-nonce.js` 100%. `npm test`: 1267 passed (1236 on main; 31 net added). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. No live call: the NEAR RPC and 1Click are fakes behind the injected fetch.

## Mainnet finding: shield status (2026-12-17, harness test T2)

For reviewers. A mainnet shield of 8 USDT from Solana worked on chain, but 1Click `GET /v0/status` answered 404 "Deposit address not found" for its deposit address, with and without the partner key, for 30 minutes. On chain, 1Click swept the deposit within 3 seconds, minted it to its per-quote account on intents.near and sent it to its private treasury with an encrypted recipient memo. So the shield was processed and the status endpoint does not show it.

What this means for the module: `getSwidgeStatus(id)` and `waitForCompletion(id)` cannot confirm a shield live. Today the module throws `NoSuchElementError` for it, and `waitForCompletion` times out. Docs that say "follow a shield with `getSwidgeStatus`" are wrong for shields until 1Click changes this. Confirm a shield by reading `getConfidentialBalances()` for the credit. The mainnet harness does this: it waits 2 minutes on the status, then polls the owner balance, and records the 404 as a finding.

Status (updated 2026-12-17, branch fix/confidential-confirm): spend status behaves the same (mainnet T4: `GET /v0/status` 404 for a spend whose `submit-intent` returned HTTP 201). The module now offers the confirmation itself, not only the harness:

- `waitForConfidentialSettlement(result, { before, intervalMs, timeoutMs, signal })` polls the owner's balance until the change the verified quote implies is seen (shield: credit of at least `minAmountOut`; private swap: debit of `amountIn` and that credit; withdraw and private send: the debit; exact-out: any debit) and returns `SETTLED` or `TIMEOUT` with the last read. It only reads: nothing is quoted, signed or resent on any path (tests assert only `GET /v0/account/balances` during the wait). A spend result carries `confidentialBalanceBefore`; a shield takes `before` from `getConfidentialBalances()`.
- `getSwidgeStatus` maps the 404 for a shield or spend id quoted in this process (or with `confidential: true`) to `ConfidentialStatusUnavailableError`, a `NoSuchElementError` (the base status contract) that names the new method; `waitForCompletion` throws it at once instead of waiting out the grace.
- The spend error messages and README, API-SPEC (section 11.16) and examples point to the balance, not the status.
- The 1Click spec documents only partner auth (`X-API-Key`, legacy partner JWT) on `/v0/status`, not the owner session, so the module does not send the session token there. `GET /v0/account/history` (owner session, confidential entries, `depositAddress` filter) is invite-only (HTTP 403); not used yet.

The question to 1Click about the 404 stays open (Tyler sends it). The offline fake used to walk every status to success, which hid this; the harness fake and the new tests answer 404.

Correction (2026-12-17, branch fix/status-session): the 404 came from not sending the owner's session. With `X-API-Key` plus the owner's session as `Authorization: Bearer`, 1Click answers the status of shields and spends (see "Mainnet finding: status needs the owner session" below). The "with and without the partner key" requests above carried no session.

## Intent deadline fix (branch fix/nonce-salt, mainnet T4)

Scope: `git diff 281e6eb..HEAD` over `src`, `types`, `tests`, README, API-SPEC, AGENTS, CHANGELOG, PLAN-AUDIT (see the next section for the finding). Method as for the nonce salt fix: each pass one new independent reviewer reading all six skills in full over the whole range, then fixes.

| Skill | Pass 1 | Pass 2 | Pass 3 | Pass 4 | Fixed in |
|---|---|---|---|---|---|
| wdk-review-module | 0 | 0 | 0 | 0 | |
| wdk-review-errors | 0 | 0 | 0 | 0 | |
| wdk-review-dts | 0 | 0 | 0 | 0 | |
| wdk-review-jsdocs | 1 (R32 rationale in the `maxIntentLifetimeMs` typedef) | 2 (R32 behaviour on the `deadlineMs` typedef; run id in comments) | 2 (R25 inline object in a typedef; run id in the shipped CHANGELOG) | 0 | `fixes from the WDK skill pass` to `fixes from the third WDK skill pass` |
| wdk-review-tests | 3 (R1 type-only assertion, R6 partial result, R3 two stale-quote tests) | 3 (R3 duplicate row, jargon in names, nonce filler comment) | 2 (`DUMMY_` prefix, R3 fake-output assertions) | 3 (R3 duplicate test and row, `DUMMY_` prefix) | same, and `fixes from the fourth WDK skill pass` |
| code-of-conduct | 1 (P001, kept: one branch is Tyler's decision) | 1 (C001 duplicated typedef; reverted in pass 3 for R25) | 0 | 0 | |

Docs against code: pass 1 found the README error table without `intentDeadline` and an unclear message ("can execute twice", now "next to the first"); pass 2 found run ids in API-SPEC, two "not yet tested live" lines, and a PLAN-AUDIT row and test name out of date. All fixed. Pass 4's fixes were checked by the full suite, lint, types and both Bare runs, not by a fifth reviewer pass.

Coverage (`npm run test:coverage`): 99.44% lines, 97.70% branches (thresholds 99 / 94); `src/confidential-intent.js` and `src/intents-nonce.js` 100%. `npm test`: 1278 passed (1267 before; 11 net added). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. `npm audit --omit=dev`: 0 vulnerabilities; the full audit lists 28 in dev tooling only (jest and standard via `glob`, `ethers` via `@tetherto/wdk-wallet-evm`), unchanged by this branch. No live call.

## Mainnet finding: spend intent deadline (2026-12-17, harness test T4)

For reviewers. The first live spend (withdraw of 3 USDT from a Solana owner's NEAR Confidential Balance to USDC on Base) stopped before signing with `CONFIDENTIAL_INTENT_REJECTED`: the intent 1Click generated was due 2026-12-20T18:41:45.868Z, about 72 hours out, and the module's `maxIntentLifetimeMs` cap was 10 minutes (max 1 hour). Nothing was signed or sent. Correlation id 9fd2fcdd-e105-4173-93c7-782c3ccbfc0c; triage `../triage-T4-intent-deadline.md`.

What 1Click returned: the quote deadline, the payload deadline and the deadline field of the nonce are the same time. The module requested a 30 minute deadline, and the returned quote deadline is that plus exactly 72 hours, to the millisecond. The 72 hours are inferred from these exact timestamps, not documented: the OpenAPI spec says nothing about extending the deadline for CONFIDENTIAL_INTENTS, `/v0/generate-intent` takes no deadline field, and the harness did not store `quoteRequest.deadline`. The NEAR Intents docs (Agent API sign-intent rules) say 1Click writes up to 96 hours into the payloads it generates.

What the module does now (branch fix/nonce-salt, see "Intent deadline fix" in `PLAN-AUDIT.md`): `maxIntentLifetimeMs` defaults to and allows up to 345600000 (96 hours); the intent deadline still must not be after the quote deadline; the nonce deadline must not be after the payload deadline (red-team F8); `CONFIDENTIAL_SIGNATURE_REJECTED` and `INTENT_OUTCOME_UNKNOWN` carry `intentDeadline`. Price freshness stays with `maxQuoteAgeMs` (default 2 minutes), checked again after generate-intent and before the signature.

Accepted risk (Tyler's decision): 1Click can execute a signed spend intent until its deadline, about 72 hours, bounded to the quoted swap: the quoted input to the one-time deposit address, the output to the quote's recipient, a refund to `refundTo`, and the quote's `minAmountOut` as price floor. The short retry window the 10-minute cap gave after an ambiguous submit (red-team F4) is now up to 72 hours; the errors name the deadline and tell the caller to check the balance before a new quote (with the owner signed in, `getSwidgeStatus` is a second check; see "Mainnet finding: status needs the owner session"). Open: the live retest of T4, T8 (cannot run against a 72 hour deadline), the question to 1Click, and the optional "unresolved intent" guard. For what ran live later, see "Module follow-ups" below.

## Mainnet finding: NEAR RPC rate limit on the salt read (2026-12-17, harness test T12), fixed

For reviewers. At 21:05 UTC a sign-in failed with `ProviderError` `NONCE_SALT_READ_FAILED`: the salt read of `intents.near` got HTTP 429 from the module's default NEAR RPC, `https://rpc.mainnet.near.org`, which NEAR deprecated for production and rate limits heavily. Nothing was signed. Every integrator on the default would hit it; `https://rpc.fastnear.com` answered the same view call with 200.

Fixed on branch fix/salt-rpc (see "NEAR RPC fallback for the salt read" in `PLAN-AUDIT.md`): the default is the ordered list `https://rpc.fastnear.com`, `https://rpc.mainnet.near.org`; `nearRpcUrl` also takes a list of 1 to 5. The read is a read-only view call, so on HTTP 429, 5xx, a timeout or a network error a url is retried once after `retryDelayMs` (at most 1 s) and then the next url is tried, each url within an equal share of `timeoutMs`. A malformed answer or another status still fails closed at once, and there is still no fallback salt. The error lists the origin of each url tried and each outcome. The 5 minute cache (now per fetch and url list) and its drop on a refused sign-in are unchanged. We could not check NEAR's current list of recommended public RPCs; the docs tell production integrators to set their own. Open: the live retest of T12 with the repacked module. For what ran live later, see "Module follow-ups" below.

## Design note for reviewers: one owner per wallet (branch feat/canonical-owner, 2026-12-17)

For reviewers. Approved by Tyler on 2026-12-17. Full text: `DESIGN-OWNER.md` (not published) and API-SPEC 11.1.1.

- Problem: WDK registers this protocol per chain, so each account owned its own NEAR Confidential Balance, and a user on EVM and Solana had two. The goal is one private balance per wallet.
- M8 (sign only with the constructor's account, no second signer) decides the mechanism. WDK core builds each protocol with its own account and config only (`_buildProtocol`), so the protocol cannot reach sibling accounts, and holding one would make it a second signer. The owner is therefore a public reference in the config, `confidentialBalance.owner` (`{ accountId, family, index, blockchain }`), chosen once by the new exported function `resolveConfidentialOwner(wdk, { blockchains, owner? })`, which reads accounts through WDK's public `getAccount` and the owner's address only.
- Each instance compares the reference with its bound account. The owner's instance signs as before. Every other instance shields into the owner's balance (its own deposit send, as before), answers `getConfidentialAccountId` with the owner id, reads the balance with the owner account's session (same scope only), and refuses sign-in and spends with `ConfidentialSwapError` `CONFIDENTIAL_NOT_OWNER` before any request. No instance ever signs for an account it was not constructed with.
- Errors (M3, E-rules): `resolveConfidentialOwner` is a module-added function, so it throws its own `WdkError` subclasses: `ValueError`, `ConfidentialSwapError` `CONFIDENTIAL_OWNER_UNSUPPORTED`, WDK errors of the wallet unchanged, other wallet failures as `ProviderError` `OWNER_READ_FAILED` with the `cause`. `quoteSwidge` and `swidge` throw the new reason on `ConfidentialSwapError`, a `ProviderError` subclass they already declare. Every new `@throws` has a test (`tests/confidential-owner.test.js`) through the public API only.
- Types (TD1): `types/src/confidential-owner.d.ts` written by hand, exported from `types/index.d.ts`; `tests/types/usage.ts` passes a real `WDK` instance as the wallet.
- Without `owner`, behaviour is unchanged (every earlier test passes as is).
- Owner lock (approved by Tyler, 2026-12-18; `DESIGN-OWNER.md` "Locking the owner", API-SPEC 8.4 and 11.1.2): `resolveConfidentialOwner` returns `{ owner, ownerRecord, otherBalances, source }`. WDK protocols are stateless, so the app persists `ownerRecord` (public data) and passes it back as `stored`; the check is an address read (no signature). Without it, discovery signs in each candidate through a protocol instance bound to that candidate's own account, so M8 still holds (no instance signs for another account), and reads its balance. The function now signs when it discovers, which its JSDoc, `types/` and API-SPEC say; `discover: false` keeps the old no-signature behaviour. Errors: one new reason, `CONFIDENTIAL_OWNER_MISMATCH`, on `ConfidentialSwapError`; discovery passes the declared errors of `authenticateConfidentialBalance` and `getConfidentialBalances` through unchanged (each `@throws` documented). `resolveConfidentialOwner` moved to `src/confidential-owner-lock.js` to avoid an import cycle with the protocol. Breaking for pre-release users of this branch: the return value is an object, not the owner reference (unreleased; CHANGELOG). 32 owner tests failed on the code before.
- Gasless and smart accounts (decided 2026-12-18, details and file:line evidence in `DESIGN-OWNER.md`): one rule, `ownerRefusal`, for the per-instance owner and the canonical owner: an account owns a balance only if its reported address is the key its `sign` signs with. Read in the published tarballs (not run): Solana gasless and EVM 7702 gasless pass (allowed); ERC-4337 (Safe address, Safe signature) and Tron gas-free (GasFree contract address, owner-key signature) fail (refused, message names the plain wallet of the same seed). Unknown paymaster accounts are refused (fail closed). 7702 is told from 4337 by `_config.delegationAddress`. The rule lives in internal modules; public behaviour changes only in which accounts are refused and in the messages, all through declared errors (`UnsupportedOperationError`, `ConfidentialSwapError`). 18 tests failed on the code before.
- Owner guide (docs only, decided by Tyler 2026-12-18, branch docs/owner-guide): README "Choosing the owner" is rewritten as an integrator guide (framing, the rule in order, the three moments with hardware wallets, a four-point checklist), with the mechanism kept below as reference. Each claim was checked against `src/confidential-owner-lock.js` and `src/confidential-owner.js`; no code disagreed, and no code changed. The JSDoc and `types/` of `resolveConfidentialOwner` and its `owner`, `stored` and `discover` options (TD1, hand-edited), and API-SPEC 8.4 and 11.1.2, state the same rule (R32: what the function does, the rationale stays in the README). M22: the README gains a table of contents. R3: `examples/choose-owner.js` has one function per moment, each run by `tests/readme-examples.test.js`, plus two new tests of the rule through the example (funds win over the `owner` choice; the choice applies when nothing is funded).
- Status after the merge of main (fix/status-session): a non-owner instance sends the owner account's cached session on `GET /v0/status` for a shield or spend, found like a balance read (owner-id index, same scope, not with `cacheSession: false`). It never signs; a 401 drops the owner's session; without a session the `ConfidentialStatusUnavailableError` names the owner account. Six tests in `tests/confidential-owner.test.js` (four failed before).

## Mainnet findings: auth, deposit report, status, submit refusal (2026-12-17, harness T2, T7, T12, T16)

For reviewers. Branch fix/live-findings. Each finding checked against the 1Click OpenAPI and docs first; quotes in API-SPEC 11.17.

| Finding | What the spec says | Module change |
|---|---|---|
| Is the partner key sent right? | `X-API-Key`: "API key for partner authentication (recommended)"; `JWT-auth` (Bearer): "legacy, use X-API-Key instead"; docs: send the partner JWT "as `X-API-Key`". The owner session is `Authorization: Bearer`. | None. The module sends the JWT as `X-API-Key`, so the `Authorization` header stays free for the session. Keyless pays 25 bps more (docs); the 1000 bps of T7 (0.01 USDT) is not that surcharge, and no minimum fee is documented (question for 1Click). |
| `POST /v0/deposit/submit` HTTP 500 on all three shields | `SubmitDepositTxRequest`: `txHash`, `depositAddress` required; `nearSenderAccount` "used only for NEAR blockchain"; `memo` "use if deposit was submitted with one". Responses 200, 400, 401; the call is "Optionally" made. | None. The body matches field by field (`txHash` is the EVM hash or the Solana signature, `memo` only with a memo; NEAR is not a source chain). The 500 is undocumented; every shield was credited. Known issue in the CHANGELOG, question for 1Click. |
| `GET /v0/status` 404 for confidential quotes | Only `depositAddress` and `depositMemo`, partner auth, 404 "Deposit address not found". History is `User-Session` and invite-only. The docs' other status page is the Agent API. | None at the time (11.16 stood). Corrected on fix/status-session: the harness probe showed that status answers with the owner's session, and the module now sends it (next section). |
| T7: HTTP 400 `Signed intent simulation failed` reported as "may have executed" | submit-intent 400: "Bad Request - Invalid signature or intent data". Nothing says a refused intent cannot execute. | Fail safe: still `INTENT_OUTCOME_UNKNOWN`, with an accurate message for HTTP 400 or 422 (refused, execution unlikely, not documented as impossible). 5xx, timeouts and network errors unchanged. |
| A spend that throws cannot be confirmed | `waitForConfidentialSettlement` needs the quote and the balance before. | Both errors after the signature carry `quoteResponse` and `confidentialBalanceBefore`; `ConfidentialSettlementTarget` includes `IntentErrorDetails`. The withdraw example uses `waitForConfidentialSettlement(error)`. |

Checks: 30 of the submission tests fail on the code before the fix and pass after it. `npm run test:coverage`: 1326 passed (1319 before), 99.46% lines, 97.76% branches (thresholds 99 / 94). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. No skill pass by independent reviewers has been run on this branch yet. No live call; the only network reads were the public OpenAPI and docs pages.

## Mainnet finding: status needs the owner session (2026-12-17, read-only probe)

For reviewers. Branch fix/status-session. A read-only harness probe (no quote, no signature, no send) asked `GET /v0/status?depositAddress=<confidential deposit address>` with each header set. It got 404 "Deposit address ... not found" with no auth, with the partner key as `X-API-Key`, and with the partner key as Bearer. It got 401 "Invalid token" with the owner session as Bearer alone, and **200** with `X-API-Key` (partner key) plus `Authorization: Bearer` (the owner's User-Session). With that pair, 13 settled shields and spends of both owners (T2, T4, T6, T9, T11, T12, T14, T15, T16, T18, T22, T23, T24) answered `SUCCESS`. T7, the tampered-signature spend that submit-intent refused with HTTP 400, answered `PENDING_DEPOSIT` (not executed at the time). `GET /v0/account/history` stays 403. This is not in the OpenAPI. The earlier "no status for confidential quotes" finding, and the API-SPEC 11.17 conclusion that the session is not accepted on status, were caused by not sending the session. Both are corrected.

| Change | Where |
|---|---|
| `getSwidgeStatus` sends the account's valid cached session as Bearer next to `X-API-Key` for confidential ids (registry or `confidential: true`). It is never sent for public swaps, a status read never signs a new session, and the token is a request secret. | `src/near-intents-swidge-protocol.js` (`getSwidgeStatus`, `_confidentialStatusError`), `src/one-click-client.js` (`getExecutionStatus`) |
| The status maps like a public swap, and `waitForCompletion` polls it. Without a session, a 404 is `ConfidentialStatusUnavailableError` `sessionSent: false` ("sign the owner in, or `waitForConfidentialSettlement`"). With the session, a 404 or 403 gives `sessionSent: true`; a 401 drops the session and gives the same error. Any other error passes through. | same; `src/errors.js`, `types/src/errors.d.ts` |
| `waitForConfidentialSettlement` is unchanged, so status and balance stay independent checks. The settlement wait does not use the status as a first signal: the status is undocumented for these quotes, a `SUCCESS` only shortens a wait the balance ends anyway, and a `PENDING_DEPOSIT` (T7) does not prove that the intent never executes (API-SPEC 12). | `API-SPEC.md` 11.16, 12 |
| The spend error messages point to the balance first, with `getSwidgeStatus` (owner signed in) as a second check. `INTENT_OUTCOME_UNKNOWN` for a 400 refusal is unchanged until 1Click confirms that a refused intent can never execute. | `src/confidential-spend.js` |

Checks: the new status tests assert the Bearer header on `/v0/status`, which the code before the fix never sent. `npm run test:coverage`: 1342 passed (1326 before), 99.47% lines, 97.68% branches (thresholds 99 / 94). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. No independent skill pass has been run on this branch. No live call.

## Rejected spends, tracking audit, support path (branch fix/tracking-errors, 2026-12-18)

For reviewers. Approved by Tyler 2026-12-18. Supersedes the T7 row of "Mainnet findings" above and the last row of "status needs the owner session": Tyler overruled the rule "a `PENDING_DEPOSIT` after a refused spend is not a never executes: keep `INTENT_OUTCOME_UNKNOWN`".

| Change | Where |
|---|---|
| HTTP 400, 401 or 422 from submit-intent, any message, is `ConfidentialSwapError` `CONFIDENTIAL_SUBMIT_REJECTED`, `outcome: 'rejected'` (not executed, will not execute, nothing spent, new quote safe), with the 1Click `status`, `apiMessage`, `correlationId` and the `IntentErrorDetails`. Replaces `CONFIDENTIAL_SIGNATURE_REJECTED` (removed; renamed in the CHANGELOG). 5xx, other statuses, timeouts, network errors and malformed answers stay `INTENT_OUTCOME_UNKNOWN`, `outcome: 'unknown'`. | `src/confidential-spend.js` (`mapSubmitError`), `src/errors.js`, `types/src/errors.d.ts` |
| `waitForConfidentialSettlement(rejected error)`: one read, `NOT_EXECUTED` if nothing moved, else `unexpectedAfterRejection` plus the support path and the usual wait. `NOT_EXECUTED` is a value of `status`, the only outcome field (a `state` copy added here was removed in the follow-ups below). | `src/near-intents-swidge-protocol.js`, `types/src/near-intents-swidge-protocol.d.ts` |
| Support path: `support` and non-enumerable `supportText()` on every uncertain outcome; `NEAR_INTENTS_SUPPORT_URL` exported. Public ids only. | `src/support.js`, `types/src/support.d.ts`, `src/status.js`, `src/wallet-errors.js` |
| Tracking: the wait's `signal` reaches the status and balance reads and the retry backoff; a `cacheSession: false` settlement wait signs once, not per poll. | `src/one-click-client.js` (`linkSignals`), `src/confidential-balance.js` (`openReadSession`) |

WDK rules checked on every changed file:

- Errors (E1 to E5): no new error class. `waitForCompletion` still throws `TimeoutError` (declared), with extra fields. `swidge` throws the same classes (`ConfidentialSwapError` and `ProviderError` are declared `ProviderError`s); a wallet `ProviderError` of the send passes through as the same instance, with `outcome` and `support` added (it was already given `id` and `depositAddress`). The client's new "aborted by the caller" `OneClickApiError` is reachable only from the waits, which turn it into `WaitAbortedError`. The `cacheSession: false` session of a settlement wait throws only the sign-in errors its `@throws` already lists.
- JSDoc (R1 to R35): every new function and private method has a description, `@param`, `@returns`, `@throws` where it throws; aliases instead of inline `import(...)` (R11); `supportText` is documented as not enumerable.
- `.d.ts` (TD1 to TD9): hand-edited with the JSDoc; new `types/src/support.d.ts`; `NEAR_INTENTS_SUPPORT_URL` exported from `index.js`, `bare.js` (via `export *`) and `types/index.d.ts`; `npm run check:types` compiles `tests/types/usage.ts`, which uses every new type.
- Tests (R1 to R11): public API only, `fetch` and the wallet mocked; each new rule has a test that fails on the code before the change (verified by running the new tests against the previous commit's `src/` in an ignored scratch copy: 62 failures, every new rule test among them; the rest are existing tests whose messages changed). The REFUNDED and INCOMPLETE-then-REFUNDED tests pass before and after: that mapping already worked; they guard it.

Checks: `npm run test:coverage` 1474 passed, 99.48% lines, 97.68% branches (thresholds 99 / 94). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. No independent skill pass by other reviewers yet. No live 1Click call; network reads were near.com and docs.near-intents.org pages only (support URL search).

## Keeping the user signed in: refresh token, ensureConfidentialSession, reauth (branch fix/tracking-errors, 2026-12-18)

For reviewers. Approved by Tyler 2026-12-18: status without a session gives a clear "sign in" error plus a helper the app calls at a moment it controls, which signs in at most once. Supersedes the "No refresh token is kept" rule.

| Change | Where |
|---|---|
| The refresh token of `POST /v0/auth/authenticate` is kept in the session closure (never on the instance, in results, errors, logs or JSON; a request secret; dropped with the session; not kept with `cacheSession: false`). The sign-in answer must have every field of `AuthenticateResponseDto` (fail closed). | `src/one-click-client.js` (`authenticate`), `src/confidential-session.js` (`saveSession`), `src/confidential-balance.js` (`openConfidentialSession`) |
| Silent renewal at `POST /v0/auth/refresh` (`refreshSession`): within 5 minutes of expiry (spends: 10), and once after a 401 on a balance read, status read or dry confidential quote, then the request once more. One renewal in flight per session (`renewSession`). One retry on 5xx, timeout or network error, never on a 4xx; a 4xx or an expired refresh token ends the session. A live quote is never sent twice. `RefreshResponseDto` checked strictly. | `src/one-click-client.js`, `src/confidential-session.js`, `src/confidential-balance.js` (`liveSession`, `withSession`, `optionalSession`), `src/near-intents-swidge-protocol.js` (`_readStatus`, `_requestQuote`, `_runSpend`) |
| `ensureConfidentialSession({ minValidityMs })`: cached, refreshed (no signature) or one sign-in (shared by concurrent callers, `shareSignIn`). Non-owner instances renew through the owner-id index, never sign, else `CONFIDENTIAL_NOT_OWNER` naming the owner. | `src/near-intents-swidge-protocol.js`, `src/confidential-session.js` |
| One re-login signal: `CONFIDENTIAL_SESSION_REQUIRED` / `CONFIDENTIAL_SESSION_EXPIRED` (or `ConfidentialStatusUnavailableError` for status) with `reauth: { ownerId, family, accountIndex? }`; waits add `progress` and `resume`. A spend re-checks the session before generate-intent and stops with nothing signed. | `src/errors.js`, `src/confidential-balance.js` (`signInError`), `src/confidential-shield.js` (`sessionDemand`), `types/src/errors.d.ts` |

WDK rules checked on every changed file:

- Errors (E1 to E5): no new error class; new fields only. `ensureConfidentialSession` has no base definition: its own `@throws` is its contract (`ValueError`, `DisposalError`, `ConfidentialSwapError`, `OneClickApiError`, and the sign-in errors). Base-contract methods throw what they threw before: `getSwidgeStatus` and `waitForCompletion` keep `ConfidentialStatusUnavailableError` (a `NoSuchElementError`) and `OneClickApiError` (a `ProviderError`) for a transient renewal failure; `quoteSwidge` and `swidge` keep `ConfidentialSwapError` (a `ProviderError`). Every refresh failure is matched selectively (4xx ends the session; transient passes through as the client's `OneClickApiError`); `NoSuchElementError` from a session dropped mid-renewal becomes `CONFIDENTIAL_SESSION_REQUIRED`.
- JSDoc (R1 to R35): every new function has a description, `@param`, `@returns`, `@throws`; the public methods' docs no longer point to `authenticateConfidentialBalance` for recovery.
- `.d.ts` (TD1 to TD9): hand-edited; `ensureConfidentialSession`, `EnsureConfidentialSessionOptions`, `EnsuredConfidentialSession`, `ConfidentialReauth`, `WaitResume` and the new error fields declared and exported from `types/index.d.ts`; `tests/types/usage.ts` uses each.
- Tests (R1 to R11): public API only, `fetch` and the wallet mocked, no network. New `tests/session-renewal.test.js` plus updated balance, shield, spend, owner and README tests. Each new rule fails on the code before the change: the new and changed tests were run against 7f7d5a9's `src/` in an ignored scratch copy (91 failures, every rule test among them; the rest are existing tests whose messages changed).
- Safety: signature fail-closed unchanged; one quote one send unchanged (a live quote is never retried, also not after a 401); API key private; no POST retried except the refresh (it signs nothing and opens no deposit address); no live call.

Checks: `npm run test:coverage` 1532 passed, 99.51% lines, 97.63% branches. `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. The OpenAPI shapes come from `../spec/openapi.yaml` (the public spec could not be fetched in this session).

## Module follow-ups (branch fix/tracking-errors, 2026-12-18)

For reviewers. Decided by Tyler on 2026-12-18.

| Change | Where |
|---|---|
| Settlement outcomes: `status` is the only field (`NOT_EXECUTED` is a value); the `state` copy is removed. | `src/near-intents-swidge-protocol.js`, `types/src/near-intents-swidge-protocol.d.ts` |
| HTTP 401 from submit-intent stays `CONFIDENTIAL_SUBMIT_REJECTED`, with `rejectedBy: 'auth'` (400 and 422: `'intent'`) and a message that says the API key or session was refused: fix it before a new quote. New type `SubmitRejectedBy`. | `src/confidential-spend.js` (`mapSubmitError`), `src/errors.js`, `types/src/errors.d.ts`, `types/index.d.ts` |
| Config `supportUrl` (https, no credentials, `parseServiceUrl` like `baseUrl` and `nearRpcUrl`; default `https://near.com/support`): every `support.url`, support message and `supportText()` (new line `Support page: <url>`). | `src/support.js` (`resolveSupportUrl`), `src/status.js`, `src/wallet-errors.js`, `src/confidential-spend.js`, `src/near-intents-swidge-protocol.js` |
| A status answer naming another deposit address (0x hex compared without case) or, when one was sent, another deposit memo is `INVALID_RESPONSE`: read again within the GET retries, then thrown; never mapped, never final. The fake 1Click answers the recorded status for the asked deposit address and memo. | `src/one-click-client.js` (`check` option, `foreignStatusProblem`), `tests/support.js` |
| README waiver for M18 ("Live tests on mainnet (waiver of WDK M18)"), live-test status from the facts, known limitations and stale "experimental" or "no live spend" lines rewritten in README, API-SPEC (10, 11, 11.3, 11.9) and here. | `README.md`, `API-SPEC.md`, `examples/` |

WDK rules checked on every changed file:

- Errors (E1 to E5): no new error class. `rejectedBy` is a field. The constructor's new `ValueError`s are documented on all three overloads. The foreign status answer is the client's `OneClickApiError` (a `ProviderError`, declared by `getSwidgeStatus` and `waitForCompletion`); both now list it with `@throws`.
- JSDoc (R1 to R35) and `.d.ts` (TD1 to TD9): hand-edited together; `supportUrl`, `rejectedBy`, `SubmitRejectedBy` declared; `tests/types/usage.ts` uses them; the `state` field is gone from both.
- Tests (R1 to R11): public API only, `fetch` and the wallet mocked. New tests: `supportUrl` validation (4 cases) and its use in a failed status, a `waitForCompletion` timeout, `INTENT_OUTCOME_UNKNOWN`, `DEPOSIT_OUTCOME_UNKNOWN` and a settlement `TIMEOUT`; `rejectedBy` for 400, 422 and 401; six foreign-status tests (every answer foreign, recovery on a retry, 0x case, memo mismatch, no memo check without a memo, `waitForCompletion` never final). Every rejection asserts class, reason and message. The new tests were not rerun against the previous commit's `src/`.

Checks: `npm run test:coverage` 1548 passed, 99.52% lines, 97.61% branches (thresholds 99 / 94). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. No live call.

## Independent review pass rc10 (branch review/rc10, 2026-12-18)

Scope: every file changed in `dc92a3a..653ce02` (49 files: rejected spends, tracking audit, support path, silent session refresh, `ensureConfidentialSession`, module follow-ups, token lifetime, owner guide). Method: three independent reviewers read the six skills in full and reviewed the range (errors and module; jsdocs and dts; tests and code-of-conduct), against the installed `@tetherto/wdk-wallet` 1.0.0-beta.28, which is the latest release (`npm view`, below). Fixes in small commits on `review/rc10`, then fresh reviewers reran all six skills on everything the pass changed until no finding was left (passes 2 to 6; passes 4 to 6 covered only the test commits after pass 3, the only changes left). Test fixes were made by two fixers on disjoint files; every commit ran the full suite.

| Skill | Pass 1 | Pass 2 | Pass 3 | Passes 4, 5, 6 (the test commits after pass 3 only) | Now |
|---|---|---|---|---|---|
| wdk-review-module | 1 (M6: four public types missing from `index.js`) | 1 (M17: the split `cacheSession: false` tags of `waitForConfidentialSettlement` had no test) | 0 | n/a (no src change) | 0 FAIL; M13, M16 PASS (below); M18 Cannot comply |
| wdk-review-errors | 1 (E4: `ensureConfidentialSession` did not declare the `OneClickApiError` of a sign-in that fails after the signature) | 0 | 0 | n/a (no src change) | 0 |
| wdk-review-dts | 1 (TD3, same site as M6) | 0 | 0 | n/a (no types change) | 0 |
| wdk-review-jsdocs | 14 (R32 dates, "measured" and "observed live" notes and test labels in JSDoc and `types/` x9 sites; R32 error-class description; R13/R23 `progress` and `WaitResume.args` typed `unknown`; R13 repeated family union; R17 merged `cacheSession: false` tags x2; R28 `reauth` promised where unset, `expiresAt` "1Click renews", `DepositErrorDetails.outcome`, sign-in failure; R28 tautologies x7; R2 `@template {object}`; R11 inline imports; R25 inline types x2; R34 `[supportUrl]`), plus R32 in the shipped CHANGELOG (a person's name, harness ids, `API-SPEC` and `DESIGN-OWNER` references) | 2 (R28 the sign-in failure tag named only `INVALID_RESPONSE`; R32 harness ids in the shipped README waiver) | 1, not taken (see below) | n/a (no src or docs change) | 0 |
| wdk-review-tests | 13 findings, about 150 sites (R1 x4, R2 x1, R3 x3, R5 28 sites, R6 25 sites, naming, constants placement, Bare smoke) | 13 (R1 x2, R2 x3, R3 x4, R4 x1 not taken, R5 x2, R6 x2, naming) | 3 (R2 unasserted entropy mock, R2 request lists, naming) | 4 (R2 x2, entropy stub fixed in the module factory, constants placement), then 2 (R2 call lists, comma spacing), then 0 | 0 |
| code-of-conduct | 2 in `src/` (C001 parameter copies in `storedSession`, fixed; C001 two retry policies, see Cannot comply 2), about 25 C001 sites in tests (duplicated constants, magic numbers, dead `test.each` columns, orphaned JSDoc) | 0 separate (T001, T003 counted under tests) | 2 (C001 helpers duplicated from `tests/support.js`, T001 constants built after the act) | 2 (T004, C001; same sites as tests), then 1 (C001 literal nonce length), then 0 | 0. P001 noted as before; P002 waiting on Tether |

What changed, by commit:

- `419a7e5` jsdoc, types: `index.js` declares `EnsureConfidentialSessionOptions`, `EnsuredConfidentialSession`, `ConfidentialReauth`, `WaitResume`; `WaitResume` is the union `CompletionWaitResume | SettlementWaitResume` with typed `args` (new public types, exported from `index.js` and `types/index.d.ts`, used in `tests/types/usage.ts`); `progress` typed; `ConfidentialReauth.family` is `ConfidentialOwnerFamily`.
- `c05c536` jsdoc, types: E4, R17, R28, R32, R2, R25, R34 fixes in `src/near-intents-swidge-protocol.js`, `confidential-balance.js`, `confidential-session.js`, `confidential-spend.js`, `one-click-client.js`, `support.js` and their declarations (TD1, by hand).
- `f116d07`, `c80d615`, `122e5e3` docs: the shipped CHANGELOG and README without names, harness ids or references to unshipped notes; the M18 waiver with the 2026-12-18 runs; AGENTS.md allows the entropy mock.
- `4573aa7`, `31c158f`, `538efca`, `d842615`, `509da13`, `c1ffea6` tests: exact values, one act per test, no SUT output fed into another method (hand-built settlement targets; the public status option `confidential: true` instead of the process registry, plus one registry test each for shields and spends), exact sign-in payloads (`randomBytes` of `@noble/hashes` mocked over the real module, as `confidential-balance.test.js` already did), every rejection with class, reason and message, and five new M17 tests (`ensureConfidentialSession` sign-in without a refresh token and with a 5xx; `getConfidentialBalances` and `waitForConfidentialSettlement` with `cacheSession: false`: session refused, sign failure, salt read failure).

Reviewer disagreements and how they were settled:

- Pass 2, tests R4 (exact `JSON.stringify(protocol)` strings list private field names): not changed. The test reads no `_` member; serialising the instance is what a caller can do, and the exact string is the strongest proof that no token or API key leaks (R1 forbids the weaker `not.toContain`). Same decision as the s7 pass.
- Pass 3, jsdocs R32 (the shipped CHANGELOG names files in `examples/`, which `files` does not ship): not changed. The examples are public files of the GitHub repository and the shipped README names them throughout; they make sense outside the organization. Internal notes (API-SPEC, DESIGN-OWNER, REVIEW-WDK, PLAN-AUDIT, AGENTS) are no longer named in shipped docs.
- Pass 1, code-of-conduct C001 (`refreshSession` has its own one-retry loop next to the GET retries of `_request`): see Cannot comply 2.

Tests fail first (wdk-review-tests): each commit's new and changed tests (and README and examples, which the README test compares) were run against the `src/`, `index.js` and `bare.js` of the commit before it, in detached worktrees under the ignored `tmp/ff/` (removed after). Each commit's own tests passed on its own code first.

| Commit | Change | Tests run | Fail on the code before |
|---|---|---|---|
| `237b03b` | settlement `status` is the only outcome field | shield, spend, README examples (481) | 6 (every outcome that still had `state`) |
| `935a25d` | 401 from submit-intent: `rejectedBy: 'auth'` | spend, README examples (369) | 9 (every `rejectedBy` and 401 message test) |
| `24d37b8` | `supportUrl` option | balance, shield, spend, constructor, status, swidge, README examples (883) | 14 |
| `54c6bd1` | status answer for another swap fails closed | status, README examples (154) | 4 of the 6 foreign-status tests; the other 2 (no memo check without a memo, recovery on a retry) guard behaviour that already held |
| `fe9ba8f` | `minValidityMs` capped at 10 minutes | shield, spend, session renewal (490) | 4 (every cap test); the new shield and spend tests of short renewed tokens pass before too: they document behaviour that already held, as the commit message says |

M13 and M16 (`npm view`, 2026-12-18): `npm view @defuse-protocol/wdk-protocol-swidge-near-intents` answers 404, so the name is free (no maintainers to confirm). Latest releases: `@tetherto/wdk` 1.0.0-beta.24, `@tetherto/wdk-wallet` 1.0.0-beta.28, `@tetherto/wdk-wallet-evm` 1.0.0-beta.29, `@tetherto/wdk-wallet-solana` 1.0.0-beta.24, `@tetherto/wdk-wallet-tron` 1.0.0-beta.21, `bare-wdk-runtime` 3.0.2. Each equals what `package.json` pins or ranges over and what is installed, so there was nothing newer to test against and `package.json` is unchanged; the full suite ran on these versions. `@tetherto/wdk-wallet-evm` also has an `rc` tag, 2.0.0-rc.1, which depends on `@tetherto/wdk-wallet` from a GitHub fork branch (`claudiovb/wdk-wallet#poc-signer`), not a release: not tested. M16 as the skill writes it (in the ignored `tmp/m16`, `npm install --prefix` instead of `cd`): the packed tarball with `@tetherto/wdk@latest` and `@tetherto/wdk-wallet-evm@latest` from the registry installs, and `npm ls` shows one `@tetherto/wdk-wallet` 1.0.0-beta.28, deduped. PASS.

Package contents (`npm pack --dry-run`): 45 files, 234.1 kB: `package.json`, `README.md`, `LICENSE`, `NOTICE`, `CHANGELOG.md`, `SECURITY.md`, `index.js`, `bare.js`, 30 files in `src/`, and `types/index.d.ts` plus 6 declarations in `types/src/`. None of the internal notes ships (`PLAN-AUDIT.md`, `DESIGN-OWNER.md`, `REVIEW-WDK.md`, `AGENTS.md`, `API-SPEC.md`, `CLAUDE.md`), nor `examples/`, `tests/` or `scripts/`: the `files` list allows only code, types, NOTICE, CHANGELOG and SECURITY, and `.npmignore` lists each note as well. No change needed. The WDK skills do not ask for any of these notes to ship.

Checks at the end of the pass: `npm run test:coverage` 1599 passed (1548 at main), 99.52% lines, 97.61% branches, 98.94% statements, 99.03% functions (thresholds 99 / 94). `npm run lint`, `npm run check:types`, `npm run test:bare` and `npm run test:bare-packed` pass. No live 1Click call; network reads were the npm registry only.

## Cannot comply

These rules cannot be met without breaking a hard safety rule. The safety rule is kept; each item goes to Tether as a question.

1. **wdk-review-module M18, and the wdk-review-tests integration conventions.**
   - Skill text (M18): "A test runs the main flow through `@tetherto/wdk` and a real wallet package, with no mocks or sender stubs, on a fork at a known block, or on an automated live testnet if the chain or provider can't run on a fork, never mainnet (`wdk-review-tests` integration conventions). Give the block height, or the network and transaction hash, for the review request."
   - Skill text (tests, Environment): "Run on a local fork at a known block number (hardhat or an equivalent tool). Only when the chain or provider cannot be forked, run on a live testnet in a fully automated environment, with no manual steps (e.g., a faucet sends the needed tokens when the tests start). Never run against mainnet."
   - Code reference: `tests/core-evm.test.js` runs the flow through the real `@tetherto/wdk` and `@tetherto/wdk-wallet-evm` with an in-process EIP-1193 stub and an injected `fetch`; `tests/bare/packed-flow.js` runs it from the packed Bare entry.
   - Reason: 1Click exists only on mainnet. There is no 1Click testnet, and a chain fork does not include the 1Click solvers, so a deposit on a fork is never swapped. The only real main flow is a mainnet live quote plus a deposit, which the skill forbids ("never mainnet") and which breaks the hard rules "no live sends in tests" and "never send a live quote (dry:false) or any transaction". Question for Tether: is an approved waiver with the stubbed Core path and the packed Bare flow acceptable, as M19 allows for Bare?
   - Waiver (2026-12-18): written in README "Live tests on mainnet (waiver of WDK M18)", where M19 expects a waiver. NEAR Intents and 1Click have no testnet and a fork cannot run the 1Click relay, so live tests run on mainnet with small amounts, from a separate harness outside the package: runs T0 to T25 on 2026-12-17 and C1 to C17 on 2026-12-18. Safety rules: spending caps, one quote one send, a live quote is never retried. The package tests use fakes only. Still open for Tether's approval.
   - Runs of 2026-12-18 added in this pass (rc10), facts from the harness README and the 1Click question list (`../questions-for-1click.md`), each run started only after the one before it passed or was accepted: C8 and C10 funded the Solana and EVM owners (shields from Solana and Base; `POST /v0/deposit/submit` HTTP 500 for C8, C10 and C13a, each still credited); C9 restore discovery (funds only under the non-default Solana owner); C11 and C12 two funded owners, the merge by private send (`mergeIntoOwner`) and discovery after it; C13 a Tron owner (shield into it from Solana, withdraw of all of it by the Tron owner instance, no Tron transaction); C14 a rejected spend (altered signature, submit-intent HTTP 400 `Signed intent simulation failed`, nothing moved, status `PENDING_DEPOSIT` through a 15 minute watch); C16 clean up (EVM owner withdrew its USDT to Solana and its USDC to Base); C15 run last, an underpaid shield (0.5 USDT for a 1 USDT quote) whose refund is pending until its deposit deadline 2026-12-21T22:16:24.993Z (10 minutes were asked for); C17 session renewal, read only (access token 900 s on sign-in and renewal, refresh token 604800 s, refresh HTTP 201 with exactly `{ accessToken, expiresIn }`, refresh token not rotated and reusable, old access token still valid after a renewal). Per-run results beyond these are in the harness ledger, not in this repository.

2. **code-of-conduct C001 (duplicated code), raised in pass 1 of rc10: two retry policies in the 1Click client.**
   - Skill text: "Write cleaner, more readable, more maintainable code by avoiding every code smell ... Common offenders: magic numbers, duplicated code, long methods, large classes, and feature envy."
   - Code reference: `src/one-click-client.js` `_request` retries only GET requests (`const maxAttempts = method === 'GET' ? this.retries + 1 : 1`); `refreshSession` has its own loop that retries `POST /v0/auth/refresh` once on a 5xx, a timeout or a network error.
   - The reviewer's fix: a retry-policy option on `_request` (POST, once). Not done: it would make a POST retry reachable through the shared request path that also sends `POST /v0/quote`, `POST /v0/submit-intent` and `POST /v0/auth/authenticate`. Today "never retry `POST /v0/quote`" (each live quote creates a deposit address) and "never retry `POST /v0/auth/authenticate`" hold by construction, because `_request` cannot retry a POST at all. The refresh signs nothing and opens no deposit address, so its one retry is kept apart, where no other POST can reach it. Question for Tether: is the separate, single-purpose retry acceptable?

Nothing else is left as FAIL.

### Open with Tether (after rc10)

- M18 waiver (Cannot comply 1): approval of the mainnet harness in place of a fork or testnet run. One live run is still pending: the refund of the underpaid shield (C15), due at its deposit deadline 2026-12-21T22:16:24.993Z.
- C001 separate refresh retry (Cannot comply 2).
- P002: consensus on `API-SPEC.md`, the public API spec (includes the API changes since: `ensureConfidentialSession`, `reauth`, `resume`, `rejectedBy`, `supportUrl`, and this pass's `CompletionWaitResume` and `SettlementWaitResume`).
- M13: the name `@defuse-protocol/wdk-protocol-swidge-near-intents` is free on npm (404); who publishes it is for Defuse Labs and Tether to agree.
- Not WDK rules, for 1Click (asked separately in `../questions-for-1click.md`): the owner session on `GET /v0/status` for confidential quotes is undocumented; `POST /v0/deposit/submit` HTTP 500 on every shield; whether a submit-intent HTTP 400 or 422 can never execute; the 72 hour deadline on shield quotes.

M13 and M16 are closed: checked against the registry in rc10 (see "Independent review pass rc10").

## Safety rules checked in this pass

- POST /v0/quote is never retried: the client retries GET only (`OneClickClient._request`, test quote-swidge > should throw a 1Click api error for a server error, without a retry).
- One quote, one send: `markDepositUsed` right before the send, across instances (`QuoteAlreadyUsedError`); a deposit address is never reused in the process.
- `swidge` and a max. send check that the balance covers amount plus gas before the live quote (`precheckBalance`) and with the real fee estimate after it (`checkBalances`), and throw `SwidgeError` `INSUFFICIENT_BALANCE` / `INSUFFICIENT_TOKEN_BALANCE`. A max. send requotes once from a fresh max.
- `quoteSwidge` stays dry and returns without a balance (`networkFeeEstimate.available: false` for a failed simulation).
- The signature check fails closed; Bitcoin is not special-cased.
- The API key lives only in the client's private field (test constructor > should not expose the api key in the serialised protocol).
- shield/s1: the NEAR Confidential Balance access token lives only in a closure in the per-account `WeakMap`, and is never in results, errors or `JSON.stringify(protocol)` (test confidential-balance > should keep the access token out of the result and the serialised protocol).
- shield/s2: a shield is one quote and one send with the same balance checks; `createShieldDeposit` sends nothing; Bitcoin stays fail-closed (see "NEAR Confidential Balance slice 2").
- shield/s3: a spend reads the balance fresh before its one live quote, marks the deposit address used before generate-intent, signs only a payload the verifier passed, and calls generate-intent and submit-intent once each; a submission without a clear refusal is `INTENT_OUTCOME_UNKNOWN` with `id` (see "NEAR Confidential Balance slice 3").
- shield/s4: spend variants keep the intent check (signed amount = `amountIn`, receiver = deposit address); exact-out checks the balance against the quoted input before generate-intent; a mix of amount options and a recipient that is not an owner id are refused before any request; moving to the public NEAR Intents balance is refused (see "NEAR Confidential Balance slices 4, 5 and 6").
- shield/s5: the red-team fixes keep the signature fail-closed (the intent check refuses more, never less), one quote one send, the API key private (its fingerprint never leaves the client module), and no POST retried; the session token is scoped to its base url and API key (see "NEAR Confidential Balance red-team fixes").
- shield/s6: a Tron `T...` recipient is accepted only with a valid base58check checksum, and the burn id check runs on the decoded owner id (the Tron zero address is refused); the signed intent still goes to the quote's deposit address.
- confidential-confirm: `waitForConfidentialSettlement` only reads the balance; no quote, intent, sign-in or deposit on any path, and nothing resent on `TIMEOUT` or abort (tests assert the request list).
- status-session: the owner's session goes to `/v0/status` only for shield and spend ids, only from the same scope (base url and API key), never for public swaps or to a `quoteProvider`. No new sign-in for a status read. The token never appears in errors (test: a 401 that echoes it). A 401 renews the session once; a second 401 drops it.
- refresh: the refresh token is a closure value and a request secret, never in output (tests: refresh 401 echoing it, `JSON.stringify` of protocol, results and errors). Only `authenticateConfidentialBalance` and `ensureConfidentialSession` (and `cacheSession: false` reads) ever sign in; waits, reads, quotes and spends never prompt (tests assert `sign` is not called).
- No network in unit tests; no push.
