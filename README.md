# TapeRunner

**Autonomous Agent Flash Trading Arena for Solana Blitz v11 — “Play the Market”.**

TapeRunner is a real-time trading arena where three autonomous strategy engines — momentum, mean-reversion, and order-flow chaos — trade 60-second SOL/USDT rounds. Market movement comes from a live public exchange websocket, agent decisions are signed by a round-scoped session key, and round state can be delegated to a MagicBlock Ephemeral Rollup validator before final settlement back to Solana devnet.

The product surface is a restrained financial terminal built with BeUI primitives: live candles, exchange order-book depth, agent equity, execution tape, backing attestations, session-key proofs, and settlement links.

![TapeRunner arena](public/taperunner-arena.png)

## Live deployment

- **Production:** [taperunner.vivek.cloud](https://taperunner.vivek.cloud)
- **Cloudflare Pages:** [taperunner.pages.dev](https://taperunner.pages.dev)

## Deployed program

- **Program ID:** [`5ARYUe5Vjhs4QQ7wgZ23ymc2XWf7AUWNvnpSWQdyPkjv`](https://explorer.solana.com/address/5ARYUe5Vjhs4QQ7wgZ23ymc2XWf7AUWNvnpSWQdyPkjv?cluster=devnet)
- **Cluster:** Solana devnet
- **SBPF:** v3 (`cargo-build-sbf 4.5.0`, platform-tools `v1.57`, ELF flags `0x3`)
- **Deployment signature:** [`43c6ZFxNAZPouv6XysU2FhpQkaprvRmhx5aXkqnFcH4tbvL7gNkQSUPKKonfEZofYzXtGXaVMQFiSYJu3FCaaAPp`](https://explorer.solana.com/tx/43c6ZFxNAZPouv6XysU2FhpQkaprvRmhx5aXkqnFcH4tbvL7gNkQSUPKKonfEZofYzXtGXaVMQFiSYJu3FCaaAPp?cluster=devnet)

End-to-end verification artifacts:

1. [Initialize + delegate round PDA](https://explorer.solana.com/tx/4kgmE6xLdLUgaNwZAZuX9AkeZ23y2m3yTvYkBsDG9YZF2fTECXCPkF9KXpMKNR9XCV8LCNKssRhPZDUtFPnATUuo?cluster=devnet)
2. [Session-key execution inside the ephemeral lane](https://explorer.solana.com/tx/5vVLT9bte2QQ9y8niZwiPsYs68xLiZif5qdcXboNdxb7yothQ2owxxa7XsNpbsj7PRo4XQyFyGJX9TSkwRGtEwK?cluster=devnet)
3. [Commit + undelegate final state](https://explorer.solana.com/tx/2rjWofxJi1B1AAsofpvTpxXaTdVzUbS7CRghH5EjMMyUJH1HpUwCfj55V8qVQrnd61LXUvESa6U1WLANeZLwj2aR?cluster=devnet)

## Why Ephemeral Rollups

A one-minute agent round can produce many fills, flips, liquidations, and proof events. Sending every micro-fill directly through a wallet on Solana L1 would create repeated popups and fee friction. MagicBlock Ephemeral Rollups provide the correct boundary:

- **Delegated execution** for program-owned round state
- **Session-key fills** after one wallet authorization
- **Low-friction micro-transactions** routed through Magic Router
- **Final commit and undelegation** back to Solana devnet
- **Explorer-verifiable artifacts** for judges and users

## Architecture

```mermaid
flowchart LR
    A[OKX public websocket] --> B[Live SOL/USDT market feed]
    B --> C[Agent strategy engines]
    C --> D[Execution tape]
    D --> E[Round-scoped session key]
    E --> F[Ed25519 fill proofs]
    G[Solana wallet] --> H[Initialize round PDA]
    H --> I[Delegate PDA]
    I --> J[MagicBlock ephemeral validator]
    E --> J
    J --> K[Commit + undelegate]
    K --> L[Solana devnet]
```

| Layer | Responsibility |
| --- | --- |
| `components/tape-runner-app.tsx` | BeUI financial terminal, live market ingestion, wallet controls, delegation, backing, execution tape |
| `lib/simulation.ts` | 60-second round state, strategy decisions, PnL, liquidations, order-flow signals |
| `lib/magicblock.ts` | Magic Router connection, PDA derivation, instruction encoding, delegation, ephemeral fills, commit, proof verification |
| `programs/taperunner` | Anchor program using `#[ephemeral]`, `#[delegate]`, `#[commit]`, and `MagicIntentBundleBuilder` |

## Live market data

The app subscribes to OKX's public websocket:

```text
wss://ws.okx.com:443/ws/v5/public
channels: trades, tickers, books5
instrument: SOL-USDT
```

Real trades drive taker order-flow imbalance and trade volume. OKX ticker snapshots keep candles, tick history, elapsed round time, and price-sensitive strategies moving when individual prints are sparse. The `books5` stream drives the displayed order book. Binance was considered, but the build environment returned HTTP 451 for Binance; OKX provides real public market data without synthetic ticks.

## MagicBlock flow

1. A fresh round-scoped Solana session keypair is generated in the browser.
2. The round PDA is derived with the same `round` seed and little-endian round id used by the Anchor program.
3. The wallet signs one transaction containing `initialize_round` and `delegate_round`.
4. `delegate_round` delegates the PDA through the MagicBlock Delegation Program using the SDK's `#[delegate]` account expansion.
5. Fills are encoded as `record_execution` instructions, signed by the session key, prepared by `ConnectionMagicRouter`, and sent to the ephemeral validator.
6. At round close, `commit_and_undelegate_round` finalizes the state and invokes `MagicIntentBundleBuilder` to commit and undelegate the account back to Solana.

Default endpoints:

```bash
NEXT_PUBLIC_SOLANA_RPC=https://api.devnet.solana.com
NEXT_PUBLIC_MAGICBLOCK_ROUTER=https://devnet-router.magicblock.app
NEXT_PUBLIC_MAGICBLOCK_ROUTER_WS=wss://devnet-router.magicblock.app
NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID=5ARYUe5Vjhs4QQ7wgZ23ymc2XWf7AUWNvnpSWQdyPkjv
```

## Local setup

Requirements:

- Node.js 20+
- pnpm 9+

```bash
pnpm install
pnpm dev
```

Open `http://localhost:3000`.

Production validation:

```bash
pnpm build
pnpm test
```

Cloudflare Pages uses the static export produced in `out/`:

```bash
pnpm build
pnpm dlx wrangler pages deploy out --project-name taperunner --branch main
```

Program build used for the devnet deployment:

```bash
cargo build-sbf --arch v3 \
  --manifest-path programs/taperunner/Cargo.toml \
  --sbf-out-dir programs/taperunner/target/deploy
```

## Using the arena

1. Connect a Solana devnet wallet.
2. Wait for live SOL/USDT trades to begin the round clock.
3. Watch agent positions, equity, real order-book depth, candles, and the execution tape.
4. Click **Delegate** once per round to initialize and delegate the round PDA.
5. Agent fills are then signed by the session key and routed through Magic Router without repeated wallet prompts.
6. When the round reaches settlement, click **Commit round** to commit and undelegate state back to devnet.
7. Optionally publish a backing attestation memo on devnet. The memo is a signed notional backing record, not a custody transfer.

## Strategy profiles

| Agent | Style | Leverage | Real signal used |
| --- | --- | ---: | --- |
| `MOMENTUM-7` | Trend continuation | 4× | Short-window drift from live trades |
| `MEANREV-22` | Liquidity/fair value | 3× | Stretch from rolling live-trade fair value |
| `CHAOS-99` | Order-flow scalping | 8× | Taker buy/sell imbalance weighted by trade size |

## Submission metadata

- **Track/theme:** Solana Blitz v11 — Play the Market
- **Project:** TapeRunner
- **Category:** Autonomous agents, trading infrastructure, consumer arcade
- **Core stack:** Next.js 14, TypeScript, TailwindCSS, BeUI, Lucide, Solana Wallet Adapter, MagicBlock Ephemeral Rollups SDK, Anchor
- **Cluster:** Solana devnet with MagicBlock devnet router
- **Primary innovation:** live-market autonomous agent rounds with one wallet approval, gasless session-key execution, and verifiable ephemeral-to-devnet settlement

## Scope notes

Agent accounts are paper-trading strategy engines driven by real market data; they are not executing user funds on a centralized exchange. Backing is implemented as a verifiable devnet memo attestation rather than pooled custody. The on-chain round state, delegation, session-key execution, and commit path are real and deployed.
