"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import {
  Activity,
  BadgeCheck,
  Bot,
  CircleDollarSign,
  Clock3,
  Coins,
  Cpu,
  ExternalLink,
  Eye,
  Gauge,
  Landmark,
  Radio,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  Waves,
  Zap,
} from "lucide-react";

import {
  CandlestickChart,
  CandlestickChartLegend,
  CandlestickChartPlot,
  type Candle,
} from "@/components/charts/candlestick-chart";
import {
  OrderBook,
  OrderBookBalance,
  OrderBookDepthSummary,
  OrderBookHeader,
  type OrderBookLevel,
  OrderBookSide,
  OrderBookSpread,
} from "@/components/charts/order-book";
import { AnimatedBadge } from "@/components/motion/animated-badge";
import { AnimatedNumber } from "@/components/motion/animated-number";
import { Button } from "@/components/motion/button/base";
import { MagneticButton } from "@/components/motion/button/magnetic";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/motion/card";
import { MuteToggle } from "@/components/motion/mute-toggle";
import { Table, type TableColumn } from "@/components/motion/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs";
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
  ROUND_MS,
  winner,
  type AgentId,
  type ArenaState,
  type Execution,
  type MarketTrade,
} from "@/lib/simulation";
import { cn, clamp, formatSigned, formatUsd } from "@/lib/utils";

const WalletMultiButton = dynamic(
  async () => (await import("@solana/wallet-adapter-react-ui")).WalletMultiButton,
  { ssr: false },
);

const MARKET_STREAM = "wss://ws.okx.com:443/ws/v5/public";
const CANDLE_MS = 5_000;

const createRoundId = () => Math.floor(100_000_000 + Math.random() * 800_000_000);

const short = (value?: string, left = 5, right = 4) => (value ? `${value.slice(0, left)}…${value.slice(-right)}` : "—");
const money = (value: number) => formatUsd(value, Math.abs(value) > 1000 ? 0 : 2);
const priceFormat = (value: number) => `$${value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function useAudio(enabled: boolean) {
  const context = useRef<AudioContext | null>(null);

  useEffect(() => {
    if (!enabled) return;
    context.current ??= new AudioContext();
    void context.current.resume();
  }, [enabled]);

  return useCallback(
    (frequency = 660, duration = 0.045) => {
      if (!enabled || typeof window === "undefined") return;
      context.current ??= new AudioContext();
      const ctx = context.current;
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      oscillator.frequency.value = frequency;
      oscillator.type = "sine";
      gain.gain.setValueAtTime(0.012, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start();
      oscillator.stop(ctx.currentTime + duration);
    },
    [enabled],
  );
}

function updateCandles(candles: Candle[], trade: MarketTrade): Candle[] {
  const bucket = Math.floor(trade.at / CANDLE_MS) * CANDLE_MS;
  const id = String(bucket);
  const label = new Date(bucket).toLocaleTimeString("en-US", { hour12: false, minute: "2-digit", second: "2-digit" });
  const next = [...candles];
  const last = next[next.length - 1];

  if (last?.id === id) {
    next[next.length - 1] = {
      ...last,
      high: Math.max(last.high, trade.price),
      low: Math.min(last.low, trade.price),
      close: trade.price,
      volume: last.volume + trade.quantity,
    };
  } else {
    next.push({
      id,
      label,
      open: trade.price,
      high: trade.price,
      low: trade.price,
      close: trade.price,
      volume: trade.quantity,
    });
  }

  return next.slice(-90);
}

function AgentIcon({ id }: { id: AgentId }) {
  if (id === "momentum") return <TrendingUp className="h-4 w-4" />;
  if (id === "meanrev") return <Waves className="h-4 w-4" />;
  return <Zap className="h-4 w-4" />;
}

function PanelCard({ children, className }: { children: React.ReactNode; className?: string }) {
  return <Card size="compact" className={cn("border-slate-200 bg-white shadow-none ring-1 ring-slate-200", className)}>{children}</Card>;
}

function AgentCard({ agent, hot }: { agent: ArenaState["agents"][number]; hot: boolean }) {
  const net = equity(agent);
  const pnl = net - 10_000;
  const profitable = pnl >= 0;

  return (
    <Card
      size="compact"
      className={cn(
        "border-slate-200 bg-white shadow-none ring-1 ring-slate-200 transition-colors",
        hot && "border-primary/60 ring-primary/20",
        agent.liquidated && "border-destructive/50 ring-destructive/15",
      )}
    >
      <CardHeader>
        <div className="flex min-w-0 items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-slate-700">
            <AgentIcon id={agent.id} />
          </div>
          <div className="min-w-0">
            <CardTitle className="truncate font-sans text-sm font-semibold tracking-tight text-slate-900">{agent.name}</CardTitle>
            <CardDescription className="truncate text-xs text-slate-500">{agent.desk} · {agent.risk}</CardDescription>
          </div>
        </div>
        <CardAction>
          <AnimatedBadge size="sm" status={agent.liquidated ? "danger" : profitable ? "success" : "warning"}>
            {agent.liquidated ? "Liquidated" : profitable ? "Gain" : "Loss"}
          </AnimatedBadge>
        </CardAction>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 font-mono">
          <div>
            <div className="font-sans text-[11px] font-medium uppercase tracking-wide text-slate-500">Equity</div>
            <div className={cn("mt-1 text-lg font-semibold tabular-nums", profitable ? "text-profit" : "text-liquidation")}>
              <AnimatedNumber value={net} duration={0.3} format={(value) => money(value)} />
            </div>
          </div>
          <div>
            <div className="font-sans text-[11px] font-medium uppercase tracking-wide text-slate-500">PnL</div>
            <div className={cn("mt-1 text-lg font-semibold tabular-nums", profitable ? "text-profit" : "text-liquidation")}>
              <AnimatedNumber value={pnl} duration={0.3} format={(value) => formatSigned(value)} />
            </div>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Leverage</div>
            <div className="mt-1 font-mono font-semibold text-slate-900">{agent.leverage}×</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Position</div>
            <div className={cn("mt-1 truncate font-mono font-semibold", agent.side === "LONG" && "text-profit", agent.side === "SHORT" && "text-liquidation", !agent.side && "text-slate-900")}>
              {agent.side ? `${agent.side} ${agent.position.toFixed(2)} SOL` : "FLAT"}
            </div>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
          <Cpu className="h-3.5 w-3.5 text-slate-400" />
          <span className="truncate">{agent.lastDecision.toLowerCase()}</span>
        </div>
      </CardContent>
    </Card>
  );
}

export default function TapeRunnerApp() {
  const [arena, setArena] = useState<ArenaState>(() => createArena());
  const [displayRound, setDisplayRound] = useState(1);
  const [session, setSession] = useState<EphemeralSession | null>(null);
  const [sound, setSound] = useState(false);
  const [selectedAgent, setSelectedAgent] = useState<AgentId>("momentum");
  const [stake, setStake] = useState(250);
  const [backing, setBacking] = useState<Record<AgentId, number>>({ momentum: 0, meanrev: 0, chaos: 0 });
  const [backingTx, setBackingTx] = useState<string>();
  const [settlementTx, setSettlementTx] = useState<string>();
  const [opsMessage, setOpsMessage] = useState("Ephemeral session initializing");
  const [opsBusy, setOpsBusy] = useState(false);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [depth, setDepth] = useState<{ bids: OrderBookLevel[]; asks: OrderBookLevel[] }>({ bids: [], asks: [] });
  const [feedConnected, setFeedConnected] = useState(false);
  const [lastTradeAt, setLastTradeAt] = useState<number>();
  const sessionRef = useRef<EphemeralSession | null>(null);
  const lastPriceRef = useRef(0);
  const ephemeralDispatches = useRef(new Set<string>());
  const { publicKey, signTransaction, sendTransaction, connected } = useWallet();
  const play = useAudio(sound);

  useEffect(() => {
    const round = createRoundId();
    setDisplayRound(1);
    setArena(createArena(round));
    const ephemeral = createEphemeralSession(round);
    sessionRef.current = ephemeral;
    setSession({ ...ephemeral });
    setOpsMessage("Round-scoped session key generated");
  }, []);

  const ingestTrade = useCallback((trade: MarketTrade) => {
    lastPriceRef.current = trade.price;
    setLastTradeAt(trade.at);
    setCandles((current) => updateCandles(current, trade));
    setArena((current) => {
      if (current.status === "SETTLING") return current;
      const next = advanceArena(current, trade);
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
  }, []);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let reconnectTimer = 0;
    let lastIngestedAt = 0;

    const connect = () => {
      socket = new WebSocket(MARKET_STREAM);
      socket.onopen = () => {
        setFeedConnected(true);
        socket?.send(JSON.stringify({
          op: "subscribe",
          args: [
            { channel: "trades", instId: "SOL-USDT" },
            { channel: "books5", instId: "SOL-USDT" },
            { channel: "tickers", instId: "SOL-USDT" },
          ],
        }));
      };
      socket.onclose = () => {
        setFeedConnected(false);
        if (!stopped) reconnectTimer = window.setTimeout(connect, 1_500);
      };
      socket.onerror = () => setFeedConnected(false);
      socket.onmessage = (event) => {
        try {
          const message = JSON.parse(event.data as string) as {
            arg?: { channel?: string };
            data?: Array<Record<string, unknown>>;
          };
          const channel = message.arg?.channel;
            const frame = message.data?.[0];
            if (!channel || !frame) return;

          if (channel === "trades") {
            const trades = (message.data ?? [])
              .map((item) => ({
                price: Number(item.px),
                quantity: Number(item.sz),
                at: Number(item.ts),
                takerBuy: item.side === "buy",
              }))
              .filter((trade) => Number.isFinite(trade.price) && Number.isFinite(trade.quantity) && Number.isFinite(trade.at))
              .sort((a, b) => a.at - b.at);
            for (const trade of trades) {
              if (trade.at - lastIngestedAt < 40) continue;
              lastIngestedAt = trade.at;
              ingestTrade(trade);
            }
            return;
          }

          if (channel === "tickers") {
            const price = Number(frame.last);
            const at = Number(frame.ts);
            if (!Number.isFinite(price) || !Number.isFinite(at) || at - lastIngestedAt < 180) return;
            lastIngestedAt = at;
            ingestTrade({ price, quantity: 0, at });
            return;
          }

          if (channel === "books5") {
            const parseLevels = (levels: unknown) =>
              Array.isArray(levels)
                ? levels
                    .map((level) => {
                      const [price, size] = level as [string, string];
                      return { price: Number(price), size: Number(size) };
                    })
                    .filter((level) => Number.isFinite(level.price) && Number.isFinite(level.size) && level.size > 0)
                : [];
            setDepth({
              bids: parseLevels(frame.bids),
              asks: parseLevels(frame.asks),
            });
          }
        } catch {
          // Malformed socket frames are ignored; the stream continues.
        }
      };
    };

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(reconnectTimer);
      socket?.close();
    };
  }, [ingestTrade]);

  const rotateRound = useCallback((round: number) => {
    setDisplayRound((current) => current + 1);
    setArena(createArena(round, lastPriceRef.current));
    setSettlementTx(undefined);
    setBackingTx(undefined);
    setBacking({ momentum: 0, meanrev: 0, chaos: 0 });
    ephemeralDispatches.current.clear();
    const rotated = createEphemeralSession(round);
    sessionRef.current = rotated;
    setSession({ ...rotated });
    setOpsMessage(`Round ${round} session key generated; delegation required`);
  }, []);

  useEffect(() => {
    if (arena.status !== "SETTLING" || session?.delegated) return;
    const timeout = window.setTimeout(() => rotateRound(createRoundId()), 8_000);
    return () => window.clearTimeout(timeout);
  }, [arena.round, arena.status, rotateRound, session?.delegated]);

  const newestExecution = arena.executions[0];
  useEffect(() => {
    if (!newestExecution) return;
    play(newestExecution.action.includes("SHORT") || newestExecution.action === "LIQUIDATED" ? 260 : 720);
  }, [newestExecution?.id, play]);

  useEffect(() => {
    const activeSession = sessionRef.current;
    if (!newestExecution?.side || !activeSession?.delegated || ephemeralDispatches.current.has(newestExecution.id)) return;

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
    for (const execution of arena.executions.slice(0, 24)) {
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
  const timeLeft = arena.startedAt ? Math.max(0, ROUND_MS - arena.elapsedMs) : ROUND_MS;
  const roundProgress = arena.startedAt ? clamp((arena.elapsedMs / ROUND_MS) * 100, 0, 100) : 0;
  const priceChange = arena.startPrice ? ((arena.price - arena.startPrice) / arena.startPrice) * 100 : 0;
  const totalBacking = Object.values(backing).reduce((sum, amount) => sum + amount, 0);

  const executionColumns = useMemo<TableColumn<Execution>[]>(
    () => [
      {
        key: "action",
        header: "Action",
        width: "88px",
        cell: (execution) => (
          <span className={cn("font-medium", execution.action.includes("LONG") && "text-profit", (execution.action.includes("SHORT") || execution.action === "LIQUIDATED") && "text-liquidation")}>
            {execution.action.replaceAll("_", " ")}
          </span>
        ),
      },
      { key: "agentName", header: "Agent", width: "1fr" },
      {
        key: "price",
        header: "Price",
        align: "right",
        width: "74px",
        sortable: true,
        cell: (execution) => <span className="font-mono tabular-nums">{execution.price.toFixed(2)}</span>,
      },
      {
        key: "proof",
        header: "Proof",
        align: "right",
        width: "68px",
        cell: (execution) =>
          execution.ephemeralTx ? (
            <a href={explorerTxUrl(execution.ephemeralTx)} target="_blank" className="font-mono text-primary hover:underline">
              {short(execution.ephemeralTx, 4, 4)}
            </a>
          ) : (
            <span className={cn("font-mono", verifiedProofs.has(execution.id) ? "text-profit" : "text-slate-400")}>{short(execution.proof, 3, 3)}</span>
          ),
      },
    ],
    [verifiedProofs],
  );

  const publishBacking = async () => {
    if (!publicKey) {
      setOpsMessage("Connect a devnet wallet to publish backing");
      return;
    }

    setOpsBusy(true);
    try {
      const connection = devnetConnection();
      const blockhash = await connection.getLatestBlockhash("confirmed");
      const memo = [
        "TAPERUNNER_BACKING",
        `round=${arena.round}`,
        `agent=${selectedAgent}`,
        `notional_usd=${stake}`,
        `price=${arena.price.toFixed(4)}`,
        `session=${session?.sessionPublicKey ?? "uninitialized"}`,
      ].join("|");
      const transaction = buildSettlementMemoTransaction(publicKey, memo, blockhash.blockhash);
      const signature = await sendTransaction(transaction, connection);
      await connection.confirmTransaction({ signature, ...blockhash }, "confirmed");
      setBackingTx(signature);
      setBacking((current) => ({ ...current, [selectedAgent]: current[selectedAgent] + stake }));
      setArena((current) => ({ ...current, pool: current.pool + stake }));
      setOpsMessage(`Backing attestation confirmed on devnet: ${short(signature)}`);
    } catch (error) {
      setOpsMessage(error instanceof Error ? `Backing failed: ${error.message}` : "Backing failed");
    } finally {
      setOpsBusy(false);
    }
  };

  const prepareDelegation = async () => {
    if (!sessionRef.current) return;
    if (!publicKey || !signTransaction) {
      setOpsMessage("Connect a devnet wallet to delegate round state");
      return;
    }
    if (!arena.price) {
      setOpsMessage("Waiting for the first live SOL/USDT trade");
      return;
    }

    setOpsBusy(true);
    try {
      const { transaction, router } = await buildDelegationTransaction(publicKey, sessionRef.current, arena.price);
      setSession({ ...sessionRef.current });
      const signed = await signTransaction(transaction);
      const signature = await router.sendRawTransaction(signed.serialize());
      await router.confirmTransaction(signature, "confirmed");
      sessionRef.current.delegated = true;
      setSession({ ...sessionRef.current });
      setOpsMessage(`Round state delegated to ephemeral validator: ${short(signature)}`);
    } catch (error) {
      setOpsMessage(error instanceof Error ? `Delegation failed: ${error.message}` : "Delegation failed");
    } finally {
      setOpsBusy(false);
    }
  };

  const settleRound = async () => {
    const activeSession = sessionRef.current;
    if (!activeSession?.delegated) {
      setOpsMessage("Delegate the round before committing ephemeral state");
      return;
    }

    setOpsBusy(true);
    try {
      const winnerIndex = arena.agents.findIndex((agent) => agent.id === leader.id);
      const stateHash = await sha256Bytes(
        JSON.stringify({
          round: arena.round,
          close: arena.price.toFixed(4),
          winner: leader.id,
          equities: arena.agents.map((agent) => [agent.id, equity(agent).toFixed(4)]),
          proofs: arena.executions.map((execution) => execution.proof).filter(Boolean),
        }),
      );
      const { transaction, router } = await buildEphemeralCommitTransaction(activeSession, arena.price, winnerIndex, stateHash);
      const signature = await router.sendRawTransaction(transaction.serialize());
      await router.confirmTransaction(signature, "confirmed");
      setSettlementTx(signature);
      setOpsMessage(`Round committed and undelegated on Solana devnet: ${short(signature)}`);
      window.setTimeout(() => rotateRound(createRoundId()), 2_000);
    } catch (error) {
      setOpsMessage(error instanceof Error ? `Settlement failed: ${error.message}` : "Settlement failed");
    } finally {
      setOpsBusy(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#fafafa] font-sans text-slate-900">
      <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
        <div className="flex h-16 items-center gap-4 px-4 lg:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-primary">
              <Activity className="h-4 w-4" />
            </div>
            <div>
              <div className="text-sm font-semibold tracking-tight text-slate-900">TapeRunner</div>
              <div className="hidden text-xs text-slate-500 sm:block">MagicBlock flash trading arena</div>
            </div>
          </div>

          <div className="hidden items-center gap-2 md:flex">
            <AnimatedBadge size="sm" status="neutral">Solana Blitz v11</AnimatedBadge>
            <AnimatedBadge size="sm" status="info">Devnet</AnimatedBadge>
            <AnimatedBadge size="sm" status={feedConnected ? "success" : "warning"} pulse={!feedConnected}>
              {feedConnected ? "Live OKX WSS" : "Connecting feed"}
            </AnimatedBadge>
          </div>

          <div className="ml-auto flex items-center gap-3">
            <div className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs lg:flex">
              <Clock3 className="h-4 w-4 text-slate-400" />
              <span className="text-slate-500">Round {displayRound}</span>
              <span className="w-12 text-right font-mono font-semibold tabular-nums text-slate-900">{(timeLeft / 1000).toFixed(1)}s</span>
            </div>
            <div className="hidden items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs md:flex">
              <CircleDollarSign className="h-4 w-4 text-slate-400" />
              <span className="text-slate-500">Pool</span>
              <span className="font-mono font-semibold tabular-nums text-slate-900">{money(arena.pool)}</span>
            </div>
            <MuteToggle muted={!sound} onMutedChange={(muted) => setSound(!muted)} className="border-slate-200 text-slate-600 hover:bg-slate-100" />
            <WalletMultiButton />
          </div>
        </div>
        <div className="h-px bg-slate-100">
          <div className={cn("h-px transition-[width] duration-200", arena.status === "LIVE" ? "bg-primary" : "bg-destructive")} style={{ width: `${roundProgress}%` }} />
        </div>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[300px_minmax(0,1fr)] lg:px-6 min-[1500px]:grid-cols-[330px_minmax(0,1fr)_430px]">
        <section className="space-y-4">
          <PanelCard>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Activity className="h-4 w-4 text-primary" /> SOL/USDT market</CardTitle>
                <CardDescription className="mt-1 text-xs text-slate-500">Real trades and depth from the OKX public websocket</CardDescription>
              </div>
              <CardAction>
                <AnimatedBadge size="sm" status={priceChange >= 0 ? "success" : "danger"}>{formatSigned(priceChange, 2)}%</AnimatedBadge>
              </CardAction>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-end justify-between border-t border-slate-100 pt-4">
                <div>
                  <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">Last price</div>
                  <div className={cn("mt-1 font-mono text-3xl font-semibold tabular-nums tracking-tight", priceChange >= 0 ? "text-profit" : "text-liquidation")}>
                    {arena.price ? <AnimatedNumber value={arena.price} duration={0.25} format={priceFormat} /> : "—"}
                  </div>
                </div>
                <div className="text-right text-xs text-slate-500">
                  <div>trades <span className="font-mono tabular-nums text-slate-900">{arena.tick}</span></div>
                  <div>{lastTradeAt ? new Date(lastTradeAt).toLocaleTimeString("en-US", { hour12: false }) : "waiting"}</div>
                </div>
              </div>

              {candles.length > 1 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-3">
                  <CandlestickChart candles={candles} lastPrice={arena.price || undefined} label="SOL USDT live candles" formatPrice={(value) => value.toFixed(2)}>
                    <CandlestickChartLegend />
                    <CandlestickChartPlot height={250} className="mt-3" />
                  </CandlestickChart>
                </div>
              ) : (
                <div className="flex h-64 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-500">
                  Waiting for live trades…
                </div>
              )}

              <div className="grid grid-cols-2 gap-2 font-mono text-xs">
                {arena.priceHistory.slice(-6).reverse().map((tick) => (
                  <div key={`${tick.index}-${tick.at}`} className="flex justify-between rounded-md border border-slate-200 bg-slate-50 px-2 py-1.5">
                    <span className="text-slate-400">#{tick.index}</span>
                    <span className={cn("tabular-nums", tick.change >= 0 ? "text-profit" : "text-liquidation")}>{tick.price.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            </CardContent>
          </PanelCard>

          <PanelCard>
            <CardHeader>
              <div>
                <CardTitle className="text-sm font-semibold text-slate-900">Order book</CardTitle>
                <CardDescription className="mt-1 text-xs text-slate-500">Live SOL/USDT depth, 100ms snapshots</CardDescription>
              </div>
              <CardAction><AnimatedBadge size="sm" status={depth.bids.length ? "success" : "warning"}>{depth.bids.length ? "Live" : "Waiting"}</AnimatedBadge></CardAction>
            </CardHeader>
            <CardContent>
              <div className="overflow-hidden rounded-xl border border-slate-200 bg-white text-xs">
                <OrderBook bids={depth.bids} asks={depth.asks} levels={7} lastPrice={arena.price || undefined} baseSymbol="SOL" quoteSymbol="USD">
                  <OrderBookHeader />
                  <OrderBookSide side="ask" />
                  <OrderBookSpread />
                  <OrderBookSide side="bid" />
                  <OrderBookDepthSummary />
                  <OrderBookBalance />
                </OrderBook>
              </div>
            </CardContent>
          </PanelCard>
        </section>

        <section className="space-y-4">
          <PanelCard>
            <CardHeader>
              <div>
                <CardTitle className="text-base font-semibold tracking-tight text-slate-900">Round {displayRound} agent arena</CardTitle>
                <CardDescription className="mt-1 text-xs text-slate-500">Three autonomous strategies reacting to real order flow</CardDescription>
              </div>
              <CardAction>
                <div className="flex items-center gap-2">
                  <AnimatedBadge size="sm" status={arena.status === "LIVE" ? "success" : "warning"} pulse={arena.status === "LIVE"}>
                    <Radio className="mr-1 h-3 w-3" /> {arena.status}
                  </AnimatedBadge>
                  <AnimatedBadge size="sm" status="neutral"><Gauge className="mr-1 h-3 w-3" /> 60s round</AnimatedBadge>
                </div>
              </CardAction>
            </CardHeader>
            <CardContent className="grid gap-4 border-t border-slate-100 pt-4 grid-cols-[repeat(auto-fit,minmax(220px,1fr))]">
              {arena.agents.map((agent) => (
                <AgentCard key={agent.id} agent={agent} hot={arena.executions[0]?.agentId === agent.id && arena.tick - arena.executions[0].tick < 4} />
              ))}
            </CardContent>
          </PanelCard>

          <div className="grid gap-4 grid-cols-[repeat(auto-fit,minmax(300px,1fr))]">
            <PanelCard>
              <CardHeader>
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Landmark className="h-4 w-4 text-primary" /> Leaderboard</CardTitle>
                  <CardDescription className="mt-1 text-xs text-slate-500">Ranked by live mark-to-market equity</CardDescription>
                </div>
                <CardAction><AnimatedBadge size="sm" status="neutral">Live equity</AnimatedBadge></CardAction>
              </CardHeader>
              <CardContent className="space-y-3 border-t border-slate-100 pt-4">
                {[...arena.agents].sort((a, b) => equity(b) - equity(a)).map((agent, index) => {
                  const net = equity(agent);
                  const width = clamp(((net - 6500) / 4500) * 100, 2, 100);
                  return (
                    <div key={agent.id} className="rounded-xl border border-slate-200 bg-white p-3 ring-1 ring-slate-100">
                      <div className="flex items-center justify-between text-sm">
                        <span className="flex items-center gap-2 font-medium text-slate-900">
                          <span className="font-mono text-xs text-slate-400">#{index + 1}</span> {agent.name}
                        </span>
                        <span className={cn("font-mono font-semibold tabular-nums", net >= 10_000 ? "text-profit" : "text-liquidation")}>{money(net)}</span>
                      </div>
                      <div className="mt-3 h-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${width}%`, background: agent.color }} />
                      </div>
                      <div className="mt-2 flex justify-between text-[11px] text-slate-500">
                        <span>{agent.trades} trades · {agent.wins} wins</span>
                        <span className="font-mono tabular-nums">realized {formatSigned(agent.realizedPnl)}</span>
                      </div>
                    </div>
                  );
                })}
              </CardContent>
            </PanelCard>

            <PanelCard>
              <CardHeader>
                <div>
                  <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Coins className="h-4 w-4 text-primary" /> Back an agent</CardTitle>
                  <CardDescription className="mt-1 text-xs text-slate-500">Publish a signed devnet backing attestation</CardDescription>
                </div>
                <CardAction><AnimatedBadge size="sm" status="info">On-chain memo</AnimatedBadge></CardAction>
              </CardHeader>
              <CardContent className="space-y-4 border-t border-slate-100 pt-4">
                <Tabs value={selectedAgent} onValueChange={(value) => setSelectedAgent(value as AgentId)} variant="segment" className="w-full">
                  <TabsList className="w-full">
                    {arena.agents.map((agent) => (
                      <TabsTrigger key={agent.id} value={agent.id} className="flex-1">{agent.id}</TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
                <div className="grid grid-cols-4 gap-2">
                  {[100, 250, 500, 1000].map((amount) => (
                    <Button key={amount} variant={stake === amount ? "primary" : "secondary"} size="sm" onClick={() => setStake(amount)} className="border-slate-200">
                      ${amount}
                    </Button>
                  ))}
                </div>
                <MagneticButton className="w-full" onClick={publishBacking} disabled={opsBusy || !connected || !arena.price} strength={0.16}>
                  Publish {formatUsd(stake, 0)} backing memo
                </MagneticButton>
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div className="flex justify-between"><span className="text-slate-500">Confirmed backing</span><span className="font-mono tabular-nums text-slate-900">{formatUsd(totalBacking, 0)}</span></div>
                  <div className="mt-1 flex justify-between"><span className="text-slate-500">Leader exposure</span><span className="font-medium text-slate-900">{leader.name}</span></div>
                  <div className="mt-1 flex justify-between"><span className="text-slate-500">Wallet</span><span className="font-mono text-slate-900">{publicKey ? short(publicKey.toBase58()) : "not connected"}</span></div>
                </div>
                {backingTx && (
                  <a href={explorerTxUrl(backingTx)} target="_blank" className="flex items-center justify-between rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-xs text-primary hover:bg-primary/10">
                    <span>Backing transaction</span>
                    <span className="flex items-center gap-1 font-mono">{short(backingTx)} <ExternalLink className="h-3 w-3" /></span>
                  </a>
                )}
              </CardContent>
            </PanelCard>
          </div>
        </section>

        <section className="grid gap-4 lg:col-span-2 lg:grid-cols-2 min-[1500px]:col-span-1 min-[1500px]:grid-cols-1">
          <PanelCard>
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900"><ShieldCheck className="h-4 w-4 text-primary" /> MagicBlock lane</CardTitle>
                <CardDescription className="mt-1 text-xs text-slate-500">Session-key delegation, ephemeral fills, base-layer commit</CardDescription>
              </div>
              <CardAction><AnimatedBadge size="sm" status={session?.delegated ? "success" : "warning"}>{session?.delegated ? "Delegated" : "Undelegated"}</AnimatedBadge></CardAction>
            </CardHeader>
            <CardContent className="space-y-3 border-t border-slate-100 pt-4 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 font-mono">
                <div className="flex justify-between gap-2"><span className="font-sans text-slate-500">Session key</span><a href={session ? explorerAddressUrl(session.sessionPublicKey) : "#"} target="_blank" className="text-primary hover:underline">{short(session?.sessionPublicKey)}</a></div>
                <div className="mt-2 flex justify-between gap-2"><span className="font-sans text-slate-500">State PDA</span><a href={session ? explorerAddressUrl(session.stateAccount) : "#"} target="_blank" className="text-primary hover:underline">{short(session?.stateAccount)}</a></div>
                <div className="mt-2 flex justify-between gap-2"><span className="font-sans text-slate-500">Router</span><span className="text-slate-700">devnet-router</span></div>
                <div className="mt-2 flex justify-between gap-2"><span className="font-sans text-slate-500">Verified proofs</span><span className="text-profit">{verifiedProofs.size}</span></div>
              </div>
              <p className="text-xs leading-5 text-slate-500">
                The wallet signs one initialize-and-delegate transaction per round. Subsequent fills are signed by the round-scoped session key and routed through Magic Router.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="outline" size="sm" disabled={opsBusy || !connected || !arena.price || session?.delegated} onClick={prepareDelegation} className="border-slate-200">
                  Delegate
                </Button>
                <Button size="sm" disabled={opsBusy || !session?.delegated || arena.status !== "SETTLING"} onClick={settleRound}>
                  Commit round
                </Button>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs leading-5 text-slate-600">
                {opsMessage}
              </div>
              {settlementTx && (
                <a href={explorerTxUrl(settlementTx)} target="_blank" className="flex items-center justify-between rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-primary hover:bg-primary/10">
                  <span>Ephemeral commit tx</span>
                  <span className="flex items-center gap-1 font-mono">{short(settlementTx)} <ExternalLink className="h-3 w-3" /></span>
                </a>
              )}
            </CardContent>
          </PanelCard>

          <PanelCard className="overflow-hidden">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Bot className="h-4 w-4 text-primary" /> Execution tape</CardTitle>
                <CardDescription className="mt-1 text-xs text-slate-500">Session-signed fills and ephemeral transaction hashes</CardDescription>
              </div>
              <CardAction><AnimatedBadge size="sm" status="neutral">{arena.executions.length} fills</AnimatedBadge></CardAction>
            </CardHeader>
            <CardContent className="border-t border-slate-100 pt-4">
              <Table
                data={arena.executions}
                columns={executionColumns}
                getRowId={(execution) => execution.id}
                height={520}
                rowHeight={46}
                className="rounded-xl border-slate-200"
                emptyState={<span className="text-sm text-slate-500">Waiting for agent decisions…</span>}
              />
            </CardContent>
          </PanelCard>

          <PanelCard className="lg:col-span-2 min-[1500px]:col-span-1">
            <CardHeader>
              <div>
                <CardTitle className="flex items-center gap-2 text-sm font-semibold text-slate-900"><Eye className="h-4 w-4 text-primary" /> Telemetry</CardTitle>
                <CardDescription className="mt-1 text-xs text-slate-500">Execution integrity checks</CardDescription>
              </div>
              <CardAction><BadgeCheck className="h-4 w-4 text-primary" /></CardAction>
            </CardHeader>
            <CardContent className="space-y-2 border-t border-slate-100 pt-4 text-xs text-slate-600">
              <div className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> ed25519 session proof on every fill</div>
              <div className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> Magic Router targets closest devnet validator</div>
              <div className="flex items-center gap-2"><ShieldCheck className="h-3.5 w-3.5 text-primary" /> commit and undelegate returns state to devnet</div>
              <div className="flex items-center gap-2"><TrendingDown className="h-3.5 w-3.5 text-liquidation" /> margin liquidation isolated per agent</div>
            </CardContent>
          </PanelCard>
        </section>
      </div>
    </main>
  );
}
