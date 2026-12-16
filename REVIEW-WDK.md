# WDK review (phase 13, 2026-12-16)

The WDK review skills (saved copies in `../contributing/skills/`) run against this repository, as each SKILL.md describes. Not published: `.npmignore` and the `files` list in `package.json` keep it out of the package. Installed `@tetherto/wdk-wallet` 1.0.0-beta.28. The latest release was not checked (`npm view` needs the network).

Results: PASS, FAIL, N/A, NOT RUN. "Before" means the start of phase 13 (commit 920da10). "After" means this commit. Counts marked `~` come from one manual read and are estimates.

## Summary: violation counts per skill

| Skill | Before | After | Notes |
|---|---|---|---|
| wdk-review-module (M1 to M25) | 9 FAIL | 3 FAIL (M3, M14, M18) | All three need a decision (see below) |
| wdk-review-errors | 12 | 7 | 6 x E1, 1 x E8, all need a decision |
| wdk-review-dts | 32 | 12 | TD1 1, TD3 2, TD5 1, TD6 8 |
| wdk-review-jsdocs | 293 | ~321 (~200 like for like) | R28 was recounted more strictly (54 to ~121). Without R28: 239 to ~200 |
| wdk-review-tests | ~720 sites | ~620 sites | R1 ~80, R2 ~35, R3 ~95, R5 ~190, R6 ~70, R11 ~25. Details below |
| code-of-conduct | C004 32, C003 4 groups, T001 to T005 as tests | C004 ~30, C003 2 groups | P001 and P002: see below |

## wdk-review-module

| Rule | Before | After | Evidence |
|---|---|---|---|
| M1 Run on Bare | PASS | PASS | `package.json` `exports["."].bare` = `./bare.js`, which imports `bare-wdk-runtime/global` (bare.js:17). `npm run test:bare` passes (Bare v1.40.0). |
| M2 One wdk-wallet | PASS | PASS | `"@tetherto/wdk-wallet": "^1.0.0-beta.28"`. `npm ls @tetherto/wdk-wallet`: one 1.0.0-beta.28, deduped. |
| M3 Distinct failures | FAIL | FAIL | Fixed: `quoteSwidge` with `useMaxAmount` and `getMaxSwidgeAmount` threw `AccountRequiredError`, which is outside the `quoteSwidge` contract; they now throw `ReadOnlyAccountRequiredError`. A raw `getNetwork()` error and a raw paymaster balance error could escape; both are now `ProviderError`. Open: see wdk-review-errors E1 (needs a decision). |
| M4 Never lose a transaction | FAIL | PASS | A WDK error from the deposit send passed through without the deposit address. It now gets `id` and `depositAddress` (`_wrapSendError`; test error-contract > should keep the swidge id ...). Non-WDK send errors are `DEPOSIT_SEND_FAILED` with `id`. A failed deposit report does not throw and keeps the hash. |
| M5 Add, don't redefine | PASS | PASS | Extends `SwidgeProtocol` and implements `quoteSwidge`, `swidge`, `getSwidgeStatus`, `getSupportedChains` and `getSupportedTokens` with the base return shapes. |
| M6 Export what callers need | FAIL | FAIL (covered by M14/TD) | TD5 fixed: the WDK errors in `@throws` and their reason enums are re-exported. TD3 is still open (protected members reference internal types; needs a decision). |
| M7 Secrets and logs | FAIL | PASS | `grep -rnE "console\.[a-z]+\(" src index.js bare.js`: 0 hits. README "Network requests and telemetry" lists every endpoint and says there is no telemetry. |
| M8 Host's account | PASS | PASS | Signing goes only through `this._account` (`_sendDeposit`). No seed or key input. |
| M9 Honest status | PASS | PASS | Unknown status maps to `pending` (`getSwidgeStatus` default branch). Invalid id is `ValueError`, 404 is `NoSuchElementError`, failures are `ProviderError`. |
| M10 Fee caps | PASS | PASS | `_checkFeeCaps` throws `MaximumFeeExceededError` (tests in near-intents-swidge-protocol, v1-features). |
| M11 / M12 | N/A | N/A | Protocol module, not a wallet. |
| M13 Name | PASS (maintainers NOT RUN) | same | `wdk-protocol-swidge-near-intents` matches `wdk-protocol-swidge-<name>`. `npm view` was not run (no network). |
| M14 Lint and types | FAIL | FAIL | `npm run lint`: clean. `types/` was regenerated with `npm run build:types`, which TD1 forbids (project decision, see below). R23 type gaps remain (`QuoteProvider` and `quoteResponse` are `any`; needs a decision). |
| M15 Dependencies | PASS | PASS | `@noble/curves`, `@noble/hashes`, `@scure/base` (src/quote-signature.js, src/addresses.js), `@tetherto/wdk-wallet` (src), `bare-wdk-runtime` (bare.js). Nothing in `src/` imports a devDependency. |
| M16 Packed install | NOT RUN | PASS | `npm run test:bare-packed`: tarball plus `@tetherto/wdk@1.0.0-beta.24` installed offline into `tmp/bare-packed`, "one @tetherto/wdk-wallet (1.0.0-beta.28)". Not checked against the latest `@tetherto/wdk` (no network). |
| M17 Tests | PASS | PASS | `npm test`: 729 passed. `grep -rnE "(test\|it)\.todo" tests`: 0 hits. Every declared error and reason has a test (spot check of the 20 error classes and reasons in tests/). Coverage 97.99% statements. |
| M18 Main flow on a fork or testnet | FAIL | FAIL | 1Click has no testnet and cannot run on a fork. Listed as a known limitation in the README. Needs a decision with Tether. |
| M19 Bare runtime, packed | FAIL | PASS | `npm run test:bare-packed` runs `tests/bare/packed-flow.js` (quote, swidge, status) from the installed tarball under `bare`: "bare packed flow passed (Bare v1.40.0)". |
| M20 Disposal | N/A | N/A | No per-account state. The used-deposit registry and the token cache are process-wide on purpose (README "Disposal and state"). `swidge` on a disposed account throws `DisposalError` (core-evm test). |
| M21 Companion skills | done | done | This file. |
| M22 README | FAIL | PASS | Install, runnable example, configuration, chains and operations, errors with actions, fees, known limitations, supported WDK versions, support and security. "Migration" was missing and has been added. |
| M23 Caveats | FAIL | PASS | README "Development and tests": Bare, bundler, credential and real-funds caveats next to the commands. |
| M24 Credentials | PASS | PASS | No real credentials in the repo. `.env.example` lists `NEAR_INTENTS_API_KEY` and `APP_NAME`, the only variables examples and tests read. |
| M25 Example assets | FAIL | PASS | Examples use Ethereum USDT and Arbitrum USDT0 (examples/first-swap.js, flex-input.js, pay-in-usdt.js, max-send.js). The README copies match (readme-examples test). |

Count before: 18 PASS, 9 FAIL (M3, M4, M6, M7, M14, M18, M19, M22, M23, M25; M6 is counted with M14), 3 N/A, 1 NOT RUN (M16). After: 22 PASS, 3 FAIL (M3, M14, M18), 3 N/A.

## wdk-review-errors

Contract: `SwidgeProtocol` in `@tetherto/wdk-wallet` 1.0.0-beta.28 (`src/protocols/swidge-protocol.js`).

| Rule | Before | After | Sites |
|---|---|---|---|
| E1 | 7 | 6 | Fixed: `quoteSwidge` threw `AccountRequiredError` (now `ReadOnlyAccountRequiredError`). Open: `quoteSwidge` passes `DisposalError` and `PolicyViolationError` through (2 sites), and so does `swidge` for `PolicyViolationError` (1); `getSupportedTokens` throws `ValueError` and `InvalidTokenError`, which the base declares for neither (2); `waitForCompletion` declares `@throws {Error}`, the signal's abort reason (1). |
| E2 | 2 | 0 | `_resolveSourceChain` `provider.getNetwork()` and `_checkBalances` `getPaymasterTokenBalance()` let raw errors escape; both are now `ProviderError` with `cause`. |
| E3 | 0 | 0 | |
| E4 | 1 | 0 | `swidge` `@throws {MaximumFeeExceededError}` now says it is thrown only when a cap is set, with a separate tag for an unpriced fee. |
| E5 | 0 | 0 | |
| E6 | 1 | 0 | `@throws {AssertionError}` removed from `_sendDeposit`. |
| E7 | 0 | 0 | |
| E8 | 1 | 1 | `_sendDeposit` asserts amount and deposit address against the quote, an invariant the surrounding code already guarantees. Kept because plan item M1 asks for it (needs a decision). |

## wdk-review-dts

| Rule | Before | After | Sites |
|---|---|---|---|
| TD1 Do not run build:types | 1 | 1 | The project regenerates `types/` with `tsc` (CLAUDE.md, AGENTS.md, the brief). Needs a decision. |
| TD2 Public typedefs in index.d.ts | 5 | 0 | `NetworkFeeEstimate`, `NearIntentsSwidgeQuoteExtras`, `NearIntentsSwidgeResultExtras`, `NearIntentsSwidgeStatusExtras` and `OneClickErrorDetails` added to index.js. |
| TD3 Whole public API exported | 2 | 2 | Protected `_client: OneClickClient` and `_paysNetworkFeeInNative(context: QuoteContext)` reference internal types. Needs a decision. |
| TD4 Parent types re-exported | 0 | 0 | The `Swidge*`, `Swap*` and `Bridge*` typedefs are re-exported in index.js. |
| TD5 Errors exported | 14 | 1 | 13 WDK errors and 4 reason enums re-exported (test error-contract > should re-export ...). Open: `PolicyViolationError` is not a class in any installed WDK package, so it cannot be re-exported. |
| TD6 No internal types in types/ | 10 files | 8 files | `@internal` with `stripInternal` removes the helpers of `errors.js` and the protocol file. Still emitted: account-types, addresses (besides `isValidAddress`), chains, deposit-registry, one-click-client helpers, quote-signature helpers, referral, token-registry. The package `exports` map makes them unreachable for consumers. |
| TD7 / TD8 | N/A | N/A | No `@interface` or `@abstract` classes. |

## wdk-review-jsdocs

| Rule | Before | After | Examples (after) |
|---|---|---|---|
| R1 | 97 | 59 | src/one-click-client.js:25, src/token-registry.js:81 |
| R8 | 3 | 1 | src/near-intents-swidge-protocol.js `getSupportedTokens` |
| R11 | 1 | 1 | protocol file, inline `import('./account-types.js').AccountFeeProfile` |
| R13 | 7 | 9 | `QuoteProvider` `{Object}`, `quoteResponse {Object}`, src/chains.js:168 |
| R14 | 1 | ~1 | `NetworkFeeMode` defined twice |
| R17 | 11 | 7 | src/referral.js:53 |
| R18 | 2 | ~2 | src/quote-signature.js:75 |
| R20 | 1 | 1 | `NetworkFeeEstimate` |
| R22 | 7 | 7 | src/one-click-client.js:63 |
| R23 | 5 | ~5 | `QuoteProvider` is `any` in types/ |
| R25 | 17 | 14 | src/errors.js:63 |
| R26 | 3 | 5 | src/token-registry.js:191, :201 |
| R28 | 54 | ~121 | Recounted more strictly (every name-only description), so the counts do not compare |
| R31 | 6 | 8 | `Partial<QuoteContext>` |
| R32 | 73 | ~74 | Plan codes and dates in JSDoc (about 30 lines), rationale sentences (about 44) |
| R33 | 1 | ~1 | `AppFee.fee` is `{number}` |
| R34 | 4 | 5 | `{AbortSignal \| undefined} signal` |
| Others | 0 | 0 | R2 to R7, R9, R10, R12, R15, R16, R19, R21, R24, R27, R29, R30, R35 |

Why so much is left: a background pass that was fixing these mechanically was cut off by a usage limit partway through. Its edits that landed are kept (R1, R8, R17 and R25 went down). The rest are doc-only fixes that can be done in a follow-up pass, apart from the type-shape items listed under "Needs a decision".

## wdk-review-tests

| Rule | Before | After | Examples (after) |
|---|---|---|---|
| R1 concrete values | ~109 | ~80 | near-intents-swidge-protocol.test.js:268, live-quotes.test.js:59 |
| R2 exact mock args | 44 | ~35 | near-intents-swidge-protocol.test.js:227, safety.test.js:188 |
| R3 one unit per test | ~106 | ~95 | safety.test.js:520, v1-features.test.js:537 |
| R4 public API only | 4 files + 2 partial + ~55 | 4 files + 3 partial + ~58 | one-click-client, token-registry, referral and addresses test internal modules; live-quotes uses `_requestQuote` |
| R5 class, reason, message | ~221 | ~190 | near-intents-swidge-protocol.test.js:352, safety.test.js:109 |
| R6 all return fields | ~84 | ~70 | near-intents-swidge-protocol.test.js:307 |
| R7, R8, R10 | 0 | 0 | |
| R9 only mock external | 5 | ~7 | `jest.spyOn(protocol, ...)` in three places, `Date.now` spies |
| R11 beyond the contract | ~32 | ~25 | near-intents-swidge-protocol.test.js:105 |
| Seed phrases | 4 | 2 | registration.test.js:10, core-evm.test.js:12 |
| Naming | ~33 | ~28 | helpers.js:156 |
| Structure | ~25 | ~25 | factory doubles in helpers.js:150, global fetch restore |
| Integration | 1 | 0 | The live harness is no longer in the repo |

Fixed in this phase: one-click-client, referral, token-registry and unfunded were rewritten to the R1, R2, R5 and R6 forms, and the new error-contract tests follow the skill. Most of what is left is in near-intents-swidge-protocol, v1-features and safety. A rewrite of safety.test.js was cut off half done and was reverted to the phase 12 version, so all tests pass.

## code-of-conduct

| Rule | Result | Evidence |
|---|---|---|
| P001 Single-feature PRs | N/A | No PR in this phase (local commits only). The repo is one initial module, not an incremental PR. |
| P002 Design first | PASS | `../update-plan.md` is the agreed spec (D1 to D19). |
| C001 Code smells | PASS with notes | The protocol file is 2,400+ lines (large class). Not split, because that is a structural change. |
| C002 SOLID | PASS | No violation found. The account-family detection reads wallets' private fields (see R4 note). |
| C003 Docs | FAIL (2 groups, was 4) | Fixed: undocumented public types are now exported and documented. Open: protected members reference internal types, and error instance properties have no descriptions. |
| C004 Narrow types | FAIL (~30, was 32) | `any` in `verifyQuoteSignature`, `QuoteProvider` and `OneClickClient` returns. Changing them changes public types. |
| C005 No defensive programming | FAIL | Runtime type guards on typed options (e.g. `config` must be an object). Removing them changes behaviour, so it needs a decision. |
| T001 to T005 | FAIL | Same sites as wdk-review-tests R3, R4, R1, the factory doubles and R9. |

## Needs a decision

1. **Pass-through of `DisposalError` and `PolicyViolationError` from `quoteSwidge`/`swidge` (E1).** The base contract does not declare them for `quoteSwidge`, and declares `PolicyViolationError` nowhere. Keeping them follows AGENTS.md and the WDK policy package. Wrapping them would break callers that catch them by name. Raise with Tether.
2. **`getSupportedTokens` throws `ValueError` and `InvalidTokenError` (E1).** The base declares only `ProviderRequiredError` and `ProviderError`. The alternative is to ignore bad filters or return `[]`, which E5 also forbids. Ask Tether to add both errors to the base contract.
3. **`waitForCompletion` rethrows the abort reason (E1).** That is the web convention. A typed wrapper would change behaviour.
4. **The M1 assertion in `_sendDeposit` (E8).** It is a never-firing check of an invariant the code already guarantees. The skill says to remove it; plan item M1 asks for it.
5. **TD1: `build:types` vs hand-edited `.d.ts`.** The project generates `types/`; the WDK skill wants hand edits. Ask Tether whether generated types are acceptable.
6. **TD3 and TD6: protected `_client` and `_paysNetworkFeeInNative`.** Making them `@private` (and dropping the unused method) removes the internal types from the public surface, but changes the protected API.
7. **Type-shape fixes (R13, R20, R23, C004):** `QuoteProvider` and `quoteResponse` typed instead of `any`, `NetworkFeeEstimate` as a union, `Error` to `unknown` for `cause`/`depositSubmitError`, the `_config` override declared, and `retryAfterMs` and the `id`/`depositAddress` properties declared on errors. These change public `.d.ts` shapes.
8. **R4 internal-module tests:** one-click-client, token-registry, referral and addresses (plus parts of quote-signature, v1-features and unfunded) test internal modules. The skill says to delete them or move their coverage to the public API. That loses direct coverage of the client and registry.
9. **M18 main-flow evidence:** 1Click has no testnet and cannot run on a fork. Open with Tether.
10. **C005 runtime guards** on typed inputs: removing them changes the errors callers see for bad input.
