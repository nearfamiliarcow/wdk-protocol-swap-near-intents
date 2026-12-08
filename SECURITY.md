# Security Policy

## Reporting a vulnerability

Please do not report security vulnerabilities through public issues, pull requests, or discussions.

<!-- TODO(security-contact): placeholder. The Defuse security contact is not decided yet. Replace before the first release. -->
Report vulnerabilities privately to: **security contact TBD (placeholder, to be set before the first release)**

Include the affected versions, the steps to reproduce, and the impact you expect. We will acknowledge your report and keep you updated until it is resolved.

## Scope notes

- The module sends funds only to deposit addresses returned by the 1Click API for a quote it requested.
- API keys are optional. A key configured in a client app can be extracted from that app; use the `baseUrl` proxy or `quoteProvider` modes to keep a key on a server.
- Never commit a real `.env`. Only `.env.example` (empty values) is tracked.

## Supported versions

Security fixes are released for the latest published version of `@defuse-protocol/wdk-protocol-swidge-near-intents`.
