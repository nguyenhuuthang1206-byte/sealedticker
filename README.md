# SealedTicker

**Raise first. Reveal the name at launch.**

Track: Flap, *Privacy-Powered Token Launches* (BNB Privacy Hackathon).

[Live demo](https://nguyenhuuthang1206-byte.github.io/sealedticker/) · [Video](https://youtu.be/njVCIhEOD-Q)

## The problem

A launch page shows the token's name and ticker while the raise is still open. Copies can be created first, and bots know exactly what to watch for.

## What it does

A Flap `lf-v1` launcher factory. The creator publishes a **seal**, `keccak256(chainId, creator, name, symbol, meta, blind)`, together with fixed public terms. Backers contribute BNB. When the raise is full, the opening is revealed and, in that one transaction, the launcher calls `launchTaxTokenV2` on the Flap Pool Launch Portal.

| | |
|---|---|
| Public from the start | target, deadlines, 50/50 supply split, 1% tax to liquidity, seal |
| Sealed until launch | name, ticker, metadata |
| Creator takes | nothing |
| If not filled or not revealed | every backer refunds |

A creator can give the opening file to chosen backers, who verify it against the on-chain seal (selective disclosure).

## Flap integration

- `SealedLauncherFactory` extends `LauncherFactoryBase` and is called through `Portal.newLauncher`.
- `SealedLauncher` extends `LauncherBase` (v1 JSON `description()`), launches with `launchTaxTokenV2` and receives the backers' half through `IStrategy.initializeDistribution`.
- `launcherDataSchema()` describes the four creation fields.

## Run it

Node 20 or newer. The tests fork BSC testnet through a public RPC (set `BSC_TESTNET_RPC_URL` to use your own).

```
npm install --legacy-peer-deps
npm test        # 5 tests against the live Portal on a fork
npm run build && npm run serve   # http://127.0.0.1:8766
```

## Status and limits

- Tested on a local fork only. Not deployed to a public chain, not audited. Mainnet use needs Flap to audit and enable the factory.
- Wallets and amounts are public. Only the token's identity is hidden.
- The reveal is visible in the mempool; a same-name copy can still follow the launch.
- The creator address inside the seal is bound to the wallet that created the launcher; the seal is bound to the chain ID.

`src/flap/` comes from [FlapPoolLaunchVaultExample](https://github.com/flap-sh/FlapPoolLaunchVaultExample) (MIT), with import paths changed to relative ones.

Licence: GPL-3.0-only.
