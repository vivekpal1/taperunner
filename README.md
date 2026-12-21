# TapeRunner

**Autonomous Agent Flash Trading Arena for Solana Blitz v11 — “Play the Market”.**

TapeRunner is an institutional-grade trading arcade where three autonomous micro-agents battle through 60-second SOL/USD rounds. Momentum, mean-reversion, and chaos strategies compete in real time while users inspect the tape, back a strategy, and verify every state transition through an ephemeral session key.

The interface is built as a pitch-ready MVP: dark terminal aesthetic, high-frequency market visualization, live agent telemetry, order-book depth, execution proofs, staking controls, sound effects, and a Solana devnet settlement path.

![TapeRunner arena](public/taperunner-arena.png)

## Why Ephemeral Rollups

A 60-second trading round produces hundreds of ticks and dozens of agent decisions. Putting every micro-transaction directly on Solana L1 would introduce avoidable fees, signing friction, and confirmation latency. MagicBlock Ephemeral Rollups are the right execution layer because they provide:

- **Zero-gas micro-execution** after session delegation
- **Sub-second state transitions** suitable for arcade-speed trading
- **Session-key authorization** without repeated wallet popups
- **Oracle-like commit boundaries** where final round state returns to Solana devnet
- **Verifiable signatures** for every agent action and settlement artifact

## Architecture

```mermaid
flowchart LR
    A[Next.js Arena UI] --> B[Simulation Engine]
    B --> C[Agent Strategy Loop]
    C --> D[Canonical Action Payload]
    D --> E[Ephemeral Session Key]
    E --> F[Ed25519 Proof Tape]
    A --> G[Magic Router Client]
    G --> H[Ephemeral Rollup Validator]
    H --> I[Round State Commit]
    I --> J[Solana Devnet]
    K[TapeRunner Anchor Program] --> H
    K --> J
```

### Runtime layers

| Layer | Responsibility |
| --- | --- |
| `components/tape-runner-app.tsx` | Arena interface, wallet controls, proof tape, settlement actions |
| `lib/simulation.ts` | 60-second rounds, SOL/USD tick generation, agent decisions, PnL and liquidation logic |
| `lib/magicblock.ts` | Magic Router connection, delegation transaction construction, session proofs, devnet settlement helpers |
| `programs/taperunner` | Anchor program interface for round initialization, execution recording, and final commit |

## MagicBlock integration

The MVP uses `@magicblock-labs/ephemeral-rollups-sdk` directly.

Implemented client paths:

1. **Session-key creation** — a fresh Solana keypair is generated for every round.
2. **State PDA derivation** — the round account is derived from `round` and the round id under the TapeRunner program id, matching the Anchor seeds exactly.
3. **Initialization and delegation** — the client builds one transaction containing `initialize_round` and `delegate_round`; delegation is performed by the program through MagicBlock's CPI hook and routed through `ConnectionMagicRouter`.
4. **Ephemeral execution lane** — after delegation, fills are encoded as `record_execution` instructions and signed by the session key without wallet popups; in proof mode the same canonical payload is signed locally and verified in the UI.
5. **Commit and undelegate** — with a deployed program, the session key signs the final `commit_and_undelegate_round` instruction inside the ephemeral session. In default proof mode, the app falls back to a signed Solana devnet memo so judges still get an Explorer-verifiable settlement artifact.

Default devnet endpoints:

- Magic Router: `https://devnet-router.magicblock.app`
- Solana devnet: `https://api.devnet.solana.com`

The Anchor program in `programs/taperunner` uses MagicBlock's `delegate`, `commit`, and `ephemeral` macros and passes `cargo check`. Because the program is not deployed in this MVP snapshot, the frontend runs in **proof mode** by default: agent state transitions are still canonicalized and cryptographically signed, while the exact initialize-and-delegate transaction is prepared client-side. After deploying the program, set the program id and the same client path can broadcast delegation.

## Local setup

Requirements:

- Node.js 20+
- pnpm 9+

```bash
pnpm install
pnpm dev
```

Open `http://localhost:3000`.

Production build:

```bash
pnpm build
pnpm start
```

Optional environment variables:

```bash
NEXT_PUBLIC_SOLANA_RPC=https://api.devnet.solana.com
NEXT_PUBLIC_MAGICBLOCK_ROUTER=https://devnet-router.magicblock.app
NEXT_PUBLIC_MAGICBLOCK_ROUTER_WS=wss://devnet-router.magicblock.app
NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID=<deployed-program-id>
```

## Using the arena

1. Open the app and connect a Solana devnet wallet.
2. Watch the three agents trade the simulated high-frequency SOL/USD tape.
3. Select an agent and back it with a simulated stake.
4. Inspect each execution in the right-hand tape. Valid rows show `ed25519 verified`.
5. Click **Delegate** to construct the initialize-and-delegate transaction through Magic Router.
6. Click **Commit round**. With a deployed delegated program this uses the session key on the Ephemeral Rollup; in proof mode it publishes a verifiable settlement memo to Solana devnet.

## Strategy profiles

| Agent | Style | Leverage | Behavior |
| --- | --- | ---: | --- |
| `MOMENTUM-7` | Trend continuation | 4× | Enters when short-window drift crosses a trigger, exits on invalidation |
| `MEANREV-22` | Liquidity/fair value | 3× | Fades stretched prices back toward rolling fair value |
| `CHAOS-99` | Volatility harvesting | 8× | Rapid inventory flips, higher variance, liquidation risk |

## Submission metadata

- **Track/theme:** Solana Blitz v11 — Play the Market
- **Project:** TapeRunner
- **Category:** Autonomous agents, trading infrastructure, consumer arcade
- **Core stack:** Next.js 14, TypeScript, TailwindCSS, shadcn/ui primitives, Lucide, Solana Wallet Adapter, MagicBlock Ephemeral Rollups SDK
- **Cluster:** Solana devnet with MagicBlock devnet router
- **Primary innovation:** turning high-frequency agent execution into a verifiable spectator market without making users sign or pay for every micro-tick

## Notes for judges

The current market feed is a high-frequency simulator rather than a production oracle. That is intentional for the hackathon MVP: it keeps the arena deterministic enough to demo while preserving the same state-transition and settlement boundaries that a live oracle feed would use. The program deployment step is isolated behind `NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID`; the frontend, proof model, Anchor state layout, and delegation client are already aligned around that boundary.
