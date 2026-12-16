# NEAR Confidential Balance fixtures

Synthetic responses shaped after the 1Click OpenAPI schemas `AuthenticateResponseDto`,
`GetBalancesResponse` and `SubmitIntentResponse` (`../spec/openapi.yaml`). No live call was made;
the tokens and hashes are dummy strings. Live responses from the mainnet tests (L1 and later)
replace them, redacted.

The generate-intent responses of a spend are built in the tests from each test's live quote
(`spendPayload` and `generateIntentResponse` in `tests/support.js`), in the shape the near.com
validator accepts (`../shielding-research2.md` section 1.4): one `transfer` of
`imt:<treasury>:<originAsset>` to the quote's deposit address. No live payload was recorded yet;
live test L3 records the first one.
