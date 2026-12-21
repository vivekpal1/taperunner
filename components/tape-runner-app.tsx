"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import {
  Activity,
  BadgeCheck,
  Bot,
  ChevronRight,
  CircleDollarSign,
  Clock3,
  Coins,
  Cpu,
  ExternalLink,
  Eye,
  Flame,
  Gauge,
  Landmark,
  Radio,
  ShieldCheck,
  Siren,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  Waves,
  Zap,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  buildDelegationTransaction,
  buildEphemeralCommitTransaction,
  buildSettlementMemoTransaction,
  createEphemeralSession,
  devnetConnection,
  explorerAddressUrl,
  explorerTxUrl,
  signActionProof,
  sendEphemeralExecution,
  sha256Bytes,
  verifyActionProof,
  type EphemeralSession,
} from "@/lib/magicblock";
import {
  advanceArena,
  createArena,
  equity,
  orderBook,
  ROUND_MS,
  TICK_MS,
  winner,
  type AgentId,
  type ArenaState,
  type Execution,
} from "@/lib/simulation";
import { cn, clamp, formatSigned, formatUsd } from "@/lib/utils";

const WalletMultiButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false },
);

const short = (value?: string, left = 5, right = 4) => (value ? `${value.slice(0, left)}…${value.slice(-right)}` : "—");
const money = (value: number) => formatUsd(value, value > 1000 ? 0 : 2);

function useAudio(enabled: boolean) {
  const context = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!enabled) return;
    context.current ??= new AudioContext();
    void context.current.resume();
  }, [enabled]);

  return useCallback(
    (frequency = 660, duration = 0.055) => {
      if (!enabled || typeof window === "undefined") return;
      context.current ??= new AudioContext();
      const ctx = context.current;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.frequency.value = frequency;
      oscillator.type = "square";
      gain.gain.setValueAtTime(0.018, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start();
      oscillator.stop(ctx.currentTime + duration);
    },
    [enabled],
  );
}

function MarketChart({ arena }: { arena: ArenaState }) {
  const width = 640;
  const height = 250;
  const pad = 18;
  const prices = arena.priceHistory.map((tick) => tick.price);
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  const span = Math.max(0.01, max - min);
  const points = arena.priceHistory.map((tick, index) => {
    const x = pad + (index / Math.max(1, arena.priceHistory.length - 1)) * (width - pad * 2);
    const y = height - pad - ((tick.price - min) / span) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = points.map(([x, y]) => `${x},${y}`).join(" ");
  const area = points.length
    ? `M ${points[0][0]} ${height - pad} L ${points.map(([x, y]) => `${x} ${y}`).join(" L ")} L ${points[points.length - 1][0]} ${height - pad} Z`
    : "";
  const positive = arena.price >= arena.startPrice;

  return (
    <div className="relative overflow-hidden rounded-lg border border-line bg-black/50">
      <div className="absolute inset-0 grid-noise opacity-40" />
      <svg viewBox={`0 0 ${width} ${height}`} className="relative h-64 w-full">
        <defs>
          <linearGradient id="tape-area" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor={positive ? "#10b981" : "#ef4444"} stopOpacity="0.28" />
            <stop offset="100%" stopColor={positive ? "#10b981" : "#ef4444"} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((ratio) => (
          <line
            key={ratio}
            x1={pad}
            x2={width - pad}
            y1={height * ratio}
            y2={height * ratio}
            stroke="#24282d"
            strokeDasharray="4 7"
          />
        ))}
        {area && <path d={area} fill="url(#tape-area)" />}
        <polyline
          points={line}
          fill="none"
          stroke={positive ? "#10b981" : "#ef4444"}
          strokeWidth="2.4"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        {points.length > 0 && (
          <circle
            cx={points[points.length - 1][0]}
            cy={points[points.length - 1][1]}
            r="4"
            fill={positive ? "#10b981" : "#ef4444"}
            className="animate-pulse"
          />
        )}
      </svg>
      <div className="absolute left-3 top-3 font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">
        SOL/USD high-frequency tape
      </div>
    </div>
  );
}

function AgentIcon({ id }: { id: AgentId }) {
  if (id === "momentum") return <TrendingUp className="h-5 w-5" />;
  if (id === "meanrev") return <Waves className="h-5 w-5" />;
  return <Zap className="h-5 w-5" />;
}

function AgentCard({ agent, hot }: { agent: ArenaState["agents"][number]; hot: boolean }) {
  const net = equity(agent);
  const pnl = net - 10_000;
  const profitable = pnl >= 0;

  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-xl border bg-black/45 p-4 transition-all duration-300",
        hot ? "animate-pulseBorder shadow-glow" : "border-line",
        agent.liquidated && "border-liquidation/70 shadow-danger",
      )}
      style={{ borderColor: hot ? `${agent.color}88` : undefined }}
    >
      <div className="absolute inset-x-0 top-0 h-0.5" style={{ background: agent.color }} />
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div
            className="flex h-11 w-11 items-center justify-center rounded-lg border font-black"
            style={{ borderColor: `${agent.color}66`, color: agent.color, background: `${agent.color}10` }}
          >
            <AgentIcon id={agent.id} />
          </div>
          <div>
            <div className="font-mono text-sm font-black tracking-wide text-white">{agent.name}</div>
            <div className="text-xs text-zinc-500">{agent.desk} · {agent.risk}</div>
          </div>
        </div>
        <Badge variant={agent.liquidated ? "destructive" : profitable ? "default" : "secondary"}>
          {agent.liquidated ? "liquidated" : profitable ? "gain" : "loss"}
        </Badge>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 font-mono">
        <div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">Equity</div>
          <div className={cn("whitespace-nowrap text-base font-black", profitable ? "text-profit" : "text-liquidation")}>{money(net)}</div>
        </div>
        <div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-500">PnL</div>
          <div className={cn("whitespace-nowrap text-base font-black", profitable ? "text-profit" : "text-liquidation")}>{formatSigned(pnl)}</div>
        </div>
      </div>
      <div className="mt-2 flex items-center justify-between font-mono text-[11px] uppercase tracking-wider text-zinc-500">
        <span>Leverage</span>
        <span className="font-black text-zinc-100">{agent.leverage}×</span>
      </div>

      <div className="mt-4 rounded-lg border border-line bg-zinc-950/70 px-3 py-2 font-mono text-xs">
        <div className="text-[10px] uppercase tracking-wider text-zinc-500">Position</div>
        <div className={cn("mt-1 whitespace-nowrap font-black", agent.side === "LONG" && "text-profit", agent.side === "SHORT" && "text-liquidation")}>
          {agent.side ? `${agent.side} ${agent.position.toFixed(2)} SOL` : "FLAT"}
        </div>
      </div>

      <div className="mt-3 flex items-center gap-2 text-[11px] text-zinc-500">
        <Cpu className="h-3.5 w-3.5" style={{ color: agent.color }} />
        <span className="truncate font-mono uppercase tracking-wide">{agent.lastDecision}</span>
      </div>
    </div>
  );
}

function ExecutionRow({ execution, verified }: { execution: Execution; verified: boolean }) {
  const positive = execution.action.includes("LONG");
  const negative = execution.action.includes("SHORT") || execution.action === "LIQUIDATED";
  const transactionHash = execution.ephemeralTx ?? execution.settlementTx;

  return (
    <div className="group border-b border-line/70 px-3 py-2 transition-colors hover:bg-zinc-900/70">
      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
        <span className={cn("font-black", positive && "text-profit", negative && "text-liquidation", !positive && !negative && "text-zinc-300")}>
          {execution.action.replaceAll("_", " ")}
        </span>
        <span className="text-zinc-500">{execution.latencyMs.toFixed(1)}ms</span>
      </div>
      <div className="mt-1 flex items-center justify-between gap-2">
        <span className="truncate text-xs text-zinc-300">{execution.agentName}</span>
        <span className="font-mono text-xs text-zinc-400">${execution.price.toFixed(2)}</span>
      </div>
      <div className="mt-1 truncate text-[11px] text-zinc-600">{execution.rationale}</div>
      <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px]">
        <span className="flex items-center gap-1 text-zinc-500">
          {verified ? <ShieldCheck className="h-3 w-3 text-profit" /> : <Siren className="h-3 w-3 text-amber" />}
          {verified ? "ed25519 verified" : "proof pending"} · {short(execution.proof, 4, 4)}
        </span>
        {transactionHash ? (
          <a className="flex items-center gap-1 text-profit hover:underline" href={explorerTxUrl(transactionHash)} target="_blank">
            tx <ExternalLink className="h-3 w-3" />
          </a>
        ) : (
          <span className="text-zinc-700">ER proof</span>
        )}
      </div>
    </div>
  );
}

export default function TapeRunnerApp() {
  const [arena, setArena] = useState<ArenaState>(() => createArena());
  const [session, setSession] = useState<EphemeralSession | null>(null);
  const [sound, setSound] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<AgentId>("momentum");
  const [stake, setStake] = useState(250);
  const [backing, setBacking] = useState<Record<AgentId, number>>({ momentum: 0, meanrev: 0, chaos: 0 });
  const [settlementTx, setSettlementTx] = useState<string>();
  const [opsMessage, setOpsMessage] = useState("Ephemeral proof session initializing");
  const [opsBusy, setOpsBusy] = useState(false);
  const sessionRef = useRef<EphemeralSession | null>(null);
  const ephemeralDispatches = useRef(new Set<string>());
  const { publicKey, signTransaction, sendTransaction, connected } = useWallet();
  const play = useAudio(sound);

  useEffect(() => {
    const ephemeral = createEphemeralSession(1);
    sessionRef.current = ephemeral;
    setSession({ ...ephemeral });
    setOpsMessage("Session key generated; zero-gas proof lane active");
  }, []);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setArena((current) => {
        if (current.status === "SETTLING") return current;
        const next = advanceArena(current);
        const signer = sessionRef.current;
        if (!signer) return next;

        next.executions = next.executions.map((execution) => {
          if (execution.proof || current.executions.some((old) => old.id === execution.id)) return execution;
          const proof = signActionProof(signer, {
            round: next.round,
            tick: execution.tick,
            agent: execution.agentId,
            action: execution.action,
            price: execution.price.toFixed(4),
            size: execution.size.toFixed(6),
            pnl: execution.pnl.toFixed(4),
          });
          return {
            ...execution,
            proof: proof.signature,
            proofPayload: proof.payload,
            signer: proof.signer,
          };
        });
        return next;
      });
    }, TICK_MS);

    return () => window.clearInterval(interval);
  }, []);

  useEffect(() => {
    if (arena.status !== "SETTLING") return;
    const timeout = window.setTimeout(() => {
      setArena((current) => createArena(current.round + 1, current.price));
      setSettlementTx(undefined);
      setBacking({ momentum: 0, meanrev: 0, chaos: 0 });
      setOpsMessage("New round opened; ephemeral session rotated");
      const rotated = createEphemeralSession(arena.round + 1);
      sessionRef.current = rotated;
      setSession({ ...rotated });
    }, 2_800);
    return () => window.clearTimeout(timeout);
  }, [arena.status, arena.round]);

  const newestExecution = arena.executions[0];
  useEffect(() => {
    if (!newestExecution) return;
    play(newestExecution.action.includes("SHORT") || newestExecution.action === "LIQUIDATED" ? 220 : 740);
  }, [newestExecution?.id, play]);

  useEffect(() => {
    const activeSession = sessionRef.current;
    if (
      !newestExecution?.side ||
      !activeSession?.delegated ||
      !process.env.NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID ||
      ephemeralDispatches.current.has(newestExecution.id)
    ) {
      return;
    }

    ephemeralDispatches.current.add(newestExecution.id);
    const agentIndex = newestExecution.agentId === "momentum" ? 0 : newestExecution.agentId === "meanrev" ? 1 : 2;
    void sendEphemeralExecution(activeSession, {
      agentId: agentIndex,
      side: newestExecution.side,
      price: newestExecution.price,
      size: newestExecution.size,
      leverage: newestExecution.leverage,
      pnl: newestExecution.pnl,
    })
      .then((signature) => {
        setArena((current) => ({
          ...current,
          executions: current.executions.map((execution) =>
            execution.id === newestExecution.id ? { ...execution, ephemeralTx: signature } : execution,
          ),
        }));
      })
      .catch((error) => {
        setOpsMessage(error instanceof Error ? `Ephemeral execution failed: ${error.message}` : "Ephemeral execution failed");
      });
  }, [newestExecution]);

  const verifiedProofs = useMemo(() => {
    const verified = new Set<string>();
    for (const execution of arena.executions.slice(0, 18)) {
      if (!execution.proof || !execution.proofPayload || !execution.signer) continue;
      if (
        verifyActionProof({
          payload: execution.proofPayload,
          signature: execution.proof,
          signer: execution.signer,
          mode: "ephemeral-session-proof",
        })
      ) {
        verified.add(execution.id);
      }
    }
    return verified;
  }, [arena.executions]);

  const leader = winner(arena.agents);
  const timeLeft = Math.max(0, ROUND_MS - arena.elapsedMs);
  const roundProgress = clamp((arena.elapsedMs / ROUND_MS) * 100, 0, 100);
  const priceChange = ((arena.price - arena.startPrice) / arena.startPrice) * 100;
  const book = orderBook(arena.price, arena.tick);
  const totalBacking = Object.values(backing).reduce((sum, amount) => sum + amount, 0);

  const backAgent = () => {
    setBacking((current) => ({ ...current, [selectedAgent]: current[selectedAgent] + stake }));
    setArena((current) => ({ ...current, pool: current.pool + stake }));
  };

  const prepareDelegation = async () => {
    if (!sessionRef.current) return;
    if (!publicKey || !signTransaction) {
      setOpsMessage("Connect a devnet wallet to prepare live delegation");
      return;
    }

    setOpsBusy(true);
    try {
      const { transaction, router } = await buildDelegationTransaction(publicKey, sessionRef.current, arena.price);
      setSession({ ...sessionRef.current });
      if (!process.env.NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID) {
        setOpsMessage(
          `Initialize and delegate transaction built for ${short(sessionRef.current.stateAccount)}; set NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID after Anchor deployment to broadcast`,
        );
        return;
      }
      const signed = await signTransaction(transaction);
      const signature = await router.sendRawTransaction(signed.serialize());
      await router.confirmTransaction(signature, "confirmed");
      sessionRef.current.delegated = true;
      setSession({ ...sessionRef.current });
      setOpsMessage(`Delegation confirmed: ${short(signature)}`);
    } catch (error) {
      setOpsMessage(error instanceof Error ? `Delegation unavailable: ${error.message}` : "Delegation unavailable");
    } finally {
      setOpsBusy(false);
    }
  };

  const settleRound = async () => {
    const activeSession = sessionRef.current;
    const liveProgram = Boolean(process.env.NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID);
    if (!activeSession) return;

    setOpsBusy(true);
    try {
      const winnerIndex = arena.agents.findIndex((agent) => agent.id === leader.id);
      if (liveProgram && activeSession.delegated) {
        const stateHash = await sha256Bytes(
          JSON.stringify({
            round: arena.round,
            close: arena.price.toFixed(4),
            winner: leader.id,
            equities: arena.agents.map((agent) => [agent.id, equity(agent).toFixed(4)]),
            proofs: arena.executions.map((execution) => execution.proof).filter(Boolean),
          }),
        );
        const { transaction, router } = await buildEphemeralCommitTransaction(
          activeSession,
          arena.price,
          winnerIndex,
          stateHash,
        );
        const signature = await router.sendRawTransaction(transaction.serialize());
        await router.confirmTransaction(signature, "confirmed");
        setSettlementTx(signature);
        setOpsMessage(`Ephemeral round committed and undelegated: ${short(signature)}`);
        return;
      }

      if (!publicKey) {
        setOpsMessage("Connect a devnet wallet to publish the settlement memo");
        return;
      }
      const connection = devnetConnection();
      const blockhash = await connection.getLatestBlockhash("confirmed");
      const memo = [
        "TAPERUNNER_SETTLEMENT",
        `round=${arena.round}`,
        `winner=${leader.id}`,
        `equity=${equity(leader).toFixed(2)}`,
        `close=${arena.price.toFixed(4)}`,
        `session=${session?.sessionPublicKey ?? "uninitialized"}`,
        `proofs=${verifiedProofs.size}`,
      ].join("|");
      const transaction = buildSettlementMemoTransaction(publicKey, memo, blockhash.blockhash);
      const signature = await sendTransaction(transaction, connection);
      await connection.confirmTransaction({ signature, ...blockhash }, "confirmed");
      setSettlementTx(signature);
      setOpsMessage(`Settlement memo committed to Solana devnet: ${short(signature)}`);
    } catch (error) {
      setOpsMessage(error instanceof Error ? `Settlement failed: ${error.message}` : "Settlement failed");
    } finally {
      setOpsBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-pit text-zinc-100">
      <header className="sticky top-0 z-40 border-b border-line bg-black/86 backdrop-blur-xl">
        <div className="flex h-16 items-center gap-4 px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-profit/40 bg-profit/10 text-profit shadow-glow">
              <Flame className="h-5 w-5" />
            </div>
            <div>
              <div className="font-mono text-base font-black uppercase tracking-[0.22em] text-white">TapeRunner</div>
              <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-profit">MagicBlock flash arena</div>
            </div>
          </div>

          <div className="hidden items-center gap-2 md:flex">
            <Badge variant="secondary">Solana Blitz v11</Badge>
            <Badge>devnet</Badge>
            <Badge variant="amber">60s rounds</Badge>
          </div>

          <div className="ml-auto flex items-center gap-3">
            <div className="hidden items-center gap-2 rounded-lg border border-line bg-zinc-950 px-3 py-2 font-mono text-xs lg:flex">
              <Clock3 className="h-4 w-4 text-profit" />
              <span className="text-zinc-500">ROUND {arena.round}</span>
              <span className="w-12 text-right font-black text-white">{(timeLeft / 1000).toFixed(1)}s</span>
            </div>
            <div className="hidden items-center gap-2 rounded-lg border border-line bg-zinc-950 px-3 py-2 font-mono text-xs md:flex">
              <CircleDollarSign className="h-4 w-4 text-profit" />
              <span className="text-zinc-500">POOL</span>
              <span className="font-black text-white">{money(arena.pool)}</span>
            </div>
            <Button variant="secondary" size="icon" onClick={() => setSound((value) => !value)} aria-label="Toggle sound effects">
              {sound ? <Volume2 className="h-4 w-4 text-profit" /> : <VolumeX className="h-4 w-4" />}
            </Button>
            <WalletMultiButton />
          </div>
        </div>
        <div className="h-0.5 bg-zinc-900">
          <div
            className={cn("h-full transition-[width] duration-200", arena.status === "LIVE" ? "bg-profit" : "bg-liquidation")}
            style={{ width: `${roundProgress}%` }}
          />
        </div>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[330px_minmax(0,1fr)_370px] lg:px-6">
        <section className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Activity className="h-4 w-4 text-profit" /> Live market</CardTitle>
              <Badge variant={priceChange >= 0 ? "default" : "destructive"}>{formatSigned(priceChange, 2)}%</Badge>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-end justify-between">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.2em] text-zinc-500">SOL/USD</div>
                  <div className={cn("terminal-glow font-mono text-4xl font-black", priceChange >= 0 ? "text-profit" : "text-liquidation")}>
                    ${arena.price.toFixed(2)}
                  </div>
                </div>
                <div className="text-right font-mono text-xs text-zinc-500">
                  <div>TICK {arena.tick}</div>
                  <div>{TICK_MS}MS GRANULARITY</div>
                </div>
              </div>
              <MarketChart arena={arena} />
              <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                {arena.priceHistory.slice(-6).reverse().map((tick) => (
                  <div key={`${tick.index}-${tick.price}`} className="flex justify-between rounded border border-line bg-black/40 px-2 py-1.5">
                    <span className="text-zinc-600">#{tick.index}</span>
                    <span className={tick.change >= 0 ? "text-profit" : "text-liquidation"}>{tick.price.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Order book</CardTitle>
              <Badge variant="secondary">synthetic depth</Badge>
            </CardHeader>
            <CardContent className="space-y-1 font-mono text-[11px]">
              {book.slice().reverse().map((level) => (
                <div key={`ask-${level.level}`} className="grid grid-cols-3 rounded px-2 py-1 text-liquidation/90 hover:bg-liquidation/5">
                  <span>{level.ask.toFixed(3)}</span><span className="text-right">{level.askSize.toFixed(1)}</span><span className="text-right text-zinc-600">ASK</span>
                </div>
              ))}
              <div className="my-2 rounded border border-profit/30 bg-profit/10 px-2 py-1.5 text-center font-black text-profit">
                {arena.price.toFixed(3)} · MID
              </div>
              {book.map((level) => (
                <div key={`bid-${level.level}`} className="grid grid-cols-3 rounded px-2 py-1 text-profit/90 hover:bg-profit/5">
                  <span>{level.bid.toFixed(3)}</span><span className="text-right">{level.bidSize.toFixed(1)}</span><span className="text-right text-zinc-600">BID</span>
                </div>
              ))}
            </CardContent>
          </Card>
        </section>

        <section className="space-y-4">
          <Card className="overflow-hidden">
            <div className="relative border-b border-line bg-black/55 px-4 py-4">
              <div className="absolute inset-0 grid-noise opacity-30" />
              <div className="relative flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-mono text-[10px] uppercase tracking-[0.25em] text-zinc-500">Autonomous battle arena</div>
                  <h1 className="mt-1 font-mono text-2xl font-black uppercase tracking-wide text-white">
                    Round {arena.round} <span className="text-profit">/</span> agent flash trading
                  </h1>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={arena.status === "LIVE" ? "default" : "destructive"} className="px-3 py-1">
                    <Radio className="mr-1 h-3 w-3" /> {arena.status}
                  </Badge>
                  <Badge variant="secondary" className="px-3 py-1"><Gauge className="mr-1 h-3 w-3" /> sub-second execution</Badge>
                </div>
              </div>
            </div>
            <CardContent className="grid gap-4 xl:grid-cols-3">
              {arena.agents.map((agent) => (
                <AgentCard key={agent.id} agent={agent} hot={arena.executions[0]?.agentId === agent.id && arena.tick - arena.executions[0].tick < 3} />
              ))}
            </CardContent>
          </Card>

          <div className="grid gap-4 xl:grid-cols-[1fr_330px]">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Landmark className="h-4 w-4 text-profit" /> Leaderboard</CardTitle>
                <Badge variant="amber">live equity</Badge>
              </CardHeader>
              <CardContent className="space-y-3">
                {[...arena.agents].sort((a, b) => equity(b) - equity(a)).map((agent, index) => {
                  const net = equity(agent);
                  const width = clamp(((net - 6500) / 4500) * 100, 2, 100);
                  return (
                    <div key={agent.id} className="rounded-lg border border-line bg-black/35 p-3">
                      <div className="flex items-center justify-between font-mono text-sm">
                        <span className="flex items-center gap-2 font-black text-white">
                          <span className="text-zinc-600">#{index + 1}</span> {agent.name}
                        </span>
                        <span className={net >= 10_000 ? "text-profit" : "text-liquidation"}>{money(net)}</span>
                      </div>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-zinc-900">
                        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${width}%`, background: agent.color }} />
                      </div>
                      <div className="mt-2 flex justify-between font-mono text-[10px] uppercase text-zinc-500">
                        <span>{agent.trades} trades · {agent.wins} wins</span>
                        <span>realized {formatSigned(agent.realizedPnl)}</span>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2"><Coins className="h-4 w-4 text-profit" /> Back an agent</CardTitle>
                <Badge variant="secondary">simulated stake</Badge>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-3 gap-2">
                  {arena.agents.map((agent) => (
                    <button
                      key={agent.id}
                      onClick={() => setSelectedAgent(agent.id)}
                      className={cn(
                        "rounded-lg border px-2 py-2 font-mono text-xs font-black transition-all",
                        selectedAgent === agent.id ? "border-profit bg-profit/10 text-profit" : "border-line bg-black/30 text-zinc-400 hover:border-zinc-600",
                      )}
                    >
                      {agent.id.toUpperCase()}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-4 gap-2">
                  {[100, 250, 500, 1000].map((amount) => (
                    <Button key={amount} variant={stake === amount ? "default" : "secondary"} size="sm" onClick={() => setStake(amount)}>
                      ${amount}
                    </Button>
                  ))}
                </div>
                <Button className="w-full" onClick={backAgent}>
                  Back {selectedAgent.toUpperCase()} with {formatUsd(stake, 0)}
                </Button>
                <div className="rounded-lg border border-line bg-black/40 p-3 font-mono text-xs">
                  <div className="flex justify-between"><span className="text-zinc-500">Your backing</span><span>{formatUsd(totalBacking, 0)}</span></div>
                  <div className="mt-1 flex justify-between"><span className="text-zinc-500">Leader exposure</span><span className="text-profit">{leader.name}</span></div>
                  <div className="mt-1 flex justify-between"><span className="text-zinc-500">Projected payout</span><span className="text-profit">{formatUsd(totalBacking * 1.74, 0)}</span></div>
                </div>
              </CardContent>
            </Card>
          </div>
        </section>

        <section className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><ShieldCheck className="h-4 w-4 text-profit" /> MagicBlock lane</CardTitle>
              <Badge variant={session?.delegated ? "default" : "amber"}>{session?.delegated ? "delegated" : "proof mode"}</Badge>
            </CardHeader>
            <CardContent className="space-y-3 font-mono text-xs">
              <div className="rounded-lg border border-line bg-black/40 p-3">
                <div className="flex justify-between gap-2"><span className="text-zinc-500">SESSION KEY</span><a href={session ? explorerAddressUrl(session.sessionPublicKey) : "#"} target="_blank" className="text-profit hover:underline">{short(session?.sessionPublicKey)}</a></div>
                <div className="mt-2 flex justify-between gap-2"><span className="text-zinc-500">STATE PDA</span><a href={session ? explorerAddressUrl(session.stateAccount) : "#"} target="_blank" className="text-profit hover:underline">{short(session?.stateAccount)}</a></div>
                <div className="mt-2 flex justify-between gap-2"><span className="text-zinc-500">ROUTER</span><span className="text-zinc-300">devnet-router</span></div>
                <div className="mt-2 flex justify-between gap-2"><span className="text-zinc-500">VERIFIED PROOFS</span><span className="text-profit">{verifiedProofs.size}</span></div>
              </div>
              <p className="text-[11px] leading-5 text-zinc-500">
                Each fill is canonicalized and signed by the ephemeral session key. The initialize-and-delegate transaction is built through the Magic Router SDK; the included Anchor program is required before broadcasting the program-owned state account.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="sm" disabled={opsBusy} onClick={prepareDelegation}>
                  Delegate
                </Button>
                <Button size="sm" disabled={opsBusy || !connected} onClick={settleRound}>
                  Commit round
                </Button>
              </div>
              <div className="rounded-lg border border-amber/30 bg-amber/10 px-3 py-2 text-[11px] leading-5 text-amber">
                {opsMessage}
              </div>
              {settlementTx && (
                <a href={explorerTxUrl(settlementTx)} target="_blank" className="flex items-center justify-between rounded-lg border border-profit/40 bg-profit/10 px-3 py-2 text-profit hover:bg-profit/15">
                  <span>Devnet settlement tx</span>
                  <span className="flex items-center gap-1">{short(settlementTx)} <ExternalLink className="h-3 w-3" /></span>
                </a>
              )}
            </CardContent>
          </Card>

          <Card className="overflow-hidden">
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Bot className="h-4 w-4 text-profit" /> Execution tape</CardTitle>
              <Badge variant="secondary">{arena.executions.length} fills</Badge>
            </CardHeader>
            <div className="tape-mask max-h-[620px] overflow-y-auto">
              {arena.executions.length === 0 ? (
                <div className="p-6 text-center font-mono text-xs text-zinc-600">Waiting for first agent decision…</div>
              ) : (
                arena.executions.map((execution) => (
                  <ExecutionRow key={execution.id} execution={execution} verified={verifiedProofs.has(execution.id)} />
                ))
              )}
            </div>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Eye className="h-4 w-4 text-profit" /> Telemetry</CardTitle>
              <BadgeCheck className="h-4 w-4 text-profit" />
            </CardHeader>
            <CardContent className="space-y-2 font-mono text-[11px] text-zinc-500">
              <div className="flex items-center gap-2"><ChevronRight className="h-3 w-3 text-profit" /> session keys sign every state transition locally</div>
              <div className="flex items-center gap-2"><ChevronRight className="h-3 w-3 text-profit" /> Magic Router targets the closest devnet validator</div>
              <div className="flex items-center gap-2"><ChevronRight className="h-3 w-3 text-profit" /> round summaries commit back as verifiable devnet transactions</div>
              <div className="flex items-center gap-2"><TrendingDown className="h-3 w-3 text-liquidation" /> liquidations are isolated per agent margin account</div>
            </CardContent>
          </Card>
        </section>
      </div>
    </main>
  );
}
