# NEAR Intents for WDK (swidge module)

Package `@defuse-protocol/wdk-protocol-swidge-near-intents`. Created from Tether's starter tool (`create-wdk-module@1.0.0-beta.7 swidge near-intents --scope @defuse-protocol`). We port the old module's logic into this scaffold.

## Hard rules
- Never read, print, copy or create a real `.env` anywhere (including ../near-intents/.env). `.env.example` with empty values is fine.
- No git push, no remote add, no npm publish, no gh commands, no PRs or issues. Local commits are fine.
- Unit tests must never touch the network: mock `fetch` / inject a fake client. Never run the old repo's integration tests. Never send a live quote (dry:false) or any transaction.
- Do not modify anything outside this directory. Sibling dirs are read-only references.

## References (read-only)
- `../update-plan.md`: THE SPEC. Every decision D1-D19 and item A/K/S/E/P/T/R is binding. Read it fully first.
- `../near-intents/`: old module (src/one-click-protocol.js, one-click-client.js, asset-registry.js, one-click-pay.js, tests/). Port logic, not structure.
- `../spec/openapi.yaml`: 1Click API spec (quote request/response, status, submit, tokens, confidentiality, swapType, depositMode, referral, appFees).
- `../wdk-wallet/`: base classes (src/protocols/swidge-protocol.js), errors, types, account methods (getBalance, getTokenBalance, quoteSendTransaction, quoteTransfer).
- `../wdk-wallet-evm/`, `../wdk-protocol-swap-velora-evm/` etc.: Tether conventions.
- `../review-code.md`, `../review-conventions.md`, `../architecture.md`: review findings the plan was built from.
- Layerswap swidge module for structure: `~/.hermes/profiles/work-bot/cache/scratch/lschk/package/`.
- 1Click TS SDK (verifyQuoteSignature to port, ISC): `~/.hermes/profiles/work-bot/cache/scratch/sdkchk/x/package/dist/index.mjs`.
- Live sample responses (keyless, no funds): `~/.hermes/profiles/work-bot/cache/scratch/` files `n1_*.json`, `q_true.json.out`/`q_false.json.out` style outputs, `t_*.out` (TON quotes), `tokens.json`, `st.out`, `sub.out`. Use them as fixtures (copy into tests/fixtures).

## Conventions
- JavaScript ESM, `standard` lint, JSDoc types + hand-written `types/` checked by `npm run check:types`, jest. Match the scaffold.
- License header: Apache-2.0, `Copyright 2026 Defuse Labs` on every source file (replace the scaffold's "Your Name").
- Commands: `npm install`, `npm test`, `npm run lint`, `npm run check:types`, `npm run test:bare`, `npm run test:bare-packed`.
- `types/` is hand-written (WDK TD1): never regenerate it with `tsc`; edit the declarations with the JSDoc. Only the public API has declarations.
- Follow the WDK review skills in `../contributing/skills/` (decision 2026-12-16: WDK rules win over earlier plan items). Safety rules stay: signature fail-closed, one quote one send, API key privacy, never retry POST /v0/quote, no live sends in tests.
- Bitcoin quote signatures: known upstream issue, being fixed by 1Click. Do not change the signature logic or add a Bitcoin exception.
- Balance safety: `quoteSwidge` stays dry and returns without a balance; `swidge` and a max. send verify that the balance covers amount plus gas and throw typed `SwidgeError`s otherwise. Never reuse a deposit address.
- Coverage thresholds stay at 99% lines and 94% branches, reached through the public API only (no `src/` imports in tests).
- Layout and error mapping: see `AGENTS.md`. WDK review status and the "Cannot comply" list: `REVIEW-WDK.md`. Plan audit: `PLAN-AUDIT.md`.
- `API-SPEC.md` is the public API spec for Tether (WDK P002). Keep it out of the npm package (`.npmignore`; it is not in `files`).
