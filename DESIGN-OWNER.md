# Design: one canonical owner of the NEAR Confidential Balance

Not published (`.npmignore`). Approved by Tyler on 2026-12-17.

## Problem

The owner of a NEAR Confidential Balance used to be the account a protocol instance is bound to. WDK registers a protocol per chain, so a wallet on EVM and Solana had two private balances, and a shield from the Solana account went into a Solana-owned balance. The goal is one private balance per user, owned by one canonical key, used from every chain of the wallet.

## What WDK allows

- WDK core builds every protocol as `new Protocol(account, ...config)` (`@tetherto/wdk` `src/wdk.js`, `_buildProtocol`). The protocol gets its own account and its config. It cannot reach the WDK instance, the wallet managers or sibling accounts.
- WDK rule M8: signing and submission go only through the constructor's account. There is no seed or key input and no second signer.

So a protocol bound to the Solana account cannot ask core for the EVM account, and it must not sign with it. Option "resolve the owner account through WDK core" is therefore not possible from inside the protocol.

## Choice

Two parts:

1. **`resolveConfidentialOwner(wdk, { blockchains, owner })`**, a module function the app calls once, after it registers its wallets. It uses WDK's public `getAccount(blockchain, index)` and `getAddress()`. It signs nothing and reads no key. It applies the fixed rule and returns a public, JSON-safe owner reference: `{ accountId, family, index, blockchain }`.
   - Default rule: EVM account 0 if the wallet has an EVM wallet, else Solana account 0, else Tron account 0.
   - Override `owner: { family, index = 0, blockchain }`.
   - Refused as owner, with no silent fallback to another family: ERC-4337 or Safe smart accounts, gasless and gas-free accounts (Solana gasless, TON gasless, Tron gas-free), and wallets with no signing standard (Bitcoin, TON, Aptos, unknown). If the EVM wallet of a wallet is a smart account, the rule throws and asks for an explicit `owner`. It does not fall back to Solana, which would change the owner silently when the EVM wallet changes.
   - Two plain wallets of the chosen family with different ids (custom derivation paths) are ambiguous: the rule throws and asks for `owner.blockchain`.
2. **`confidentialBalance.owner`** in the protocol config: the reference from step 1. Each instance compares it with its own bound account:
   - **Owner instance** (the bound account's owner id and family match): works as before. It signs sessions and spends.
   - **Other instance** (any other account, a Bitcoin or smart account, or no account): shields deliver into the owner's balance (`toConfidentialBalance` and `createShieldDeposit`; the deposit is a normal chain send from the bound account). `getConfidentialAccountId` returns the owner id. `getConfidentialBalances` and `waitForConfidentialSettlement` read the owner's balance with the owner's session, if the owner instance opened one in this process for the same base url and API key. `getSwidgeStatus` and `waitForCompletion` of a shield or spend send that same session on `GET /v0/status` (1Click shows these statuses only to the owner, API-SPEC 11.16), under the same rule (not with `cacheSession: false`); a status read never signs, and a 401 drops the owner's session. Sign-in, spends, swaps, withdraws and private sends throw `ConfidentialSwapError` `CONFIDENTIAL_NOT_OWNER` before any request, naming the owner account to use.
   - Without `owner`, nothing changes: the bound account is the owner (backward compatible).

## Why

- It is the only option that keeps M8: the owner account signs, and only through its own protocol instance. No instance holds a second signer.
- The owner reference is public data (the owner id is a public address). Putting it in config is safe and survives restarts. With the same seed and the same rule, the same owner id comes back (seed recovery).
- The rule is in one function, run once. The protocol does not guess from its own account, so all instances agree.
- Sessions: the owner's session is found by owner id and session scope (base url plus API key fingerprint). The token still goes only to clients of the scope that opened it. A disposed owner account drops it.

## Limits

- The owner never changes on its own, but the default rule depends on the wallets the app registers. An app that adds an EVM wallet to a Solana-only wallet gets a new default owner. Apps should store the reference after the first run, or pin `owner`. The old balance stays with the old owner; move it with a private send.
- The constructor checks the owner id's format and refuses burn ids, but cannot know whether the app controls it. Pass only what `resolveConfidentialOwner` returned.
- Confidential is not anonymous: the owner id is the public address of the owner account, and the legs in (shields) and out (withdraws) are public chain transfers.
