# @defuse-protocol/wdk-protocol-swidge-near-intents

WDK swidge module for NEAR Intents (1Click API).

> Work in progress, not published. The full README is written last, from the finished and tested code (plan R0, D16).

## Install

```bash
npm install @defuse-protocol/wdk-protocol-swidge-near-intents
```

## Register

```javascript
import NearIntentsSwidgeProtocol from '@defuse-protocol/wdk-protocol-swidge-near-intents'

wdk.registerProtocol('base', 'near-intents', NearIntentsSwidgeProtocol, {
  apiKey: process.env.NEAR_INTENTS_API_KEY, // optional; keyless quotes carry an extra 1Click fee
  appName: process.env.APP_NAME             // optional; sets the referral to '<appname>-tether-wdk'
})

const account = await wdk.getAccount('base', 0)
const nearIntents = account.getSwidgeProtocol('near-intents')
```

## License

Apache-2.0. Copyright 2026 Defuse. See `LICENSE` and `NOTICE`.
