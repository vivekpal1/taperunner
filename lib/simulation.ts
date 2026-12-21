import { clamp } from "@/lib/utils";

export const ROUND_MS = 60_000;
export const TICK_MS = 220;

export type AgentId = "momentum" | "meanrev" | "chaos";
export type PositionSide = "LONG" | "SHORT";

export interface AgentDefinition {
  id: AgentId;
  name: string;
  desk: string;
  style: string;
  leverage: number;
  color: string;
  risk: string;
}

export interface AgentState extends AgentDefinition {
  cash: number;
  position: number;
  entryPrice: number;
  side: PositionSide | null;
  realizedPnl: number;
  unrealizedPnl: number;
  trades: number;
  wins: number;
  liquidated: boolean;
  lastDecision: string;
  lastTradeTick: number;
  peakEquity: number;
}

export interface PriceTick {
  index: number;
  price: number;
  change: number;
  volume: number;
}

export interface Execution {
  id: string;
  tick: number;
  at: number;
  agentId: AgentId;
  agentName: string;
  action: "OPEN_LONG" | "OPEN_SHORT" | "CLOSE" | "FLIP_LONG" | "FLIP_SHORT" | "LIQUIDATED";
  side?: PositionSide;
  price: number;
  size: number;
  leverage: number;
  pnl: number;
  rationale: string;
  latencyMs: number;
  proof?: string;
  proofPayload?: string;
  signer?: string;
  settlementTx?: string;
  ephemeralTx?: string;
}

export interface ArenaState {
  round: number;
  tick: number;
  elapsedMs: number;
  price: number;
  startPrice: number;
  priceHistory: PriceTick[];
  agents: AgentState[];
  executions: Execution[];
  pool: number;
  status: "LIVE" | "SETTLING";
}

export const agentDefinitions: AgentDefinition[] = [
  {
    id: "momentum",
    name: "MOMENTUM-7",
    desk: "Trend Desk",
    style: "Breakout continuation with tight invalidation",
    leverage: 4,
    color: "#10b981",
    risk: "SYSTEMATIC",
  },
  {
    id: "meanrev",
    name: "MEANREV-22",
    desk: "Liquidity Desk",
    style: "Fades stretched ticks back to rolling fair value",
    leverage: 3,
    color: "#38bdf8",
    risk: "MARKET NEUTRAL",
  },
  {
    id: "chaos",
    name: "CHAOS-99",
    desk: "Volatility Desk",
    style: "Fast inventory flips and cross-venue noise harvesting",
    leverage: 8,
    color: "#f59e0b",
    risk: "DEGEN VAR",
  },
];

export function createAgent(definition: AgentDefinition): AgentState {
  return {
    ...definition,
    cash: 10_000,
    position: 0,
    entryPrice: 0,
    side: null,
    realizedPnl: 0,
    unrealizedPnl: 0,
    trades: 0,
    wins: 0,
    liquidated: false,
    lastDecision: "SCANNING MICROSTRUCTURE",
    lastTradeTick: -20,
    peakEquity: 10_000,
  };
}

export function createArena(round = 1, startPrice = 171.42): ArenaState {
  const firstTick = { index: 0, price: startPrice, change: 0, volume: 72 };
  return {
    round,
    tick: 0,
    elapsedMs: 0,
    price: startPrice,
    startPrice,
    priceHistory: [firstTick],
    agents: agentDefinitions.map(createAgent),
    executions: [],
    pool: 52_400,
    status: "LIVE",
  };
}

function marketNoise(index: number) {
  return (
    Math.sin(index * 0.37) * 0.00046 +
    Math.sin(index * 0.071 + 2.4) * 0.00072 +
    (Math.random() - 0.5) * 0.0025
  );
}

function closePosition(agent: AgentState, price: number) {
  if (!agent.side || agent.position === 0) return 0;
  const direction = agent.side === "LONG" ? 1 : -1;
  const pnl = (price - agent.entryPrice) * agent.position * direction;
  agent.cash += pnl;
  agent.realizedPnl += pnl;
  if (pnl > 0) agent.wins += 1;
  agent.position = 0;
  agent.entryPrice = 0;
  agent.side = null;
  agent.unrealizedPnl = 0;
  return pnl;
}

function openPosition(agent: AgentState, side: PositionSide, price: number) {
  const margin = Math.max(650, agent.cash * 0.31);
  const notional = Math.min(agent.cash * agent.leverage * 0.72, margin * agent.leverage);
  agent.position = notional / price;
  agent.entryPrice = price;
  agent.side = side;
  agent.trades += 1;
  return notional;
}

function updateUnrealized(agent: AgentState, price: number) {
  if (!agent.side || agent.position === 0) {
    agent.unrealizedPnl = 0;
    return;
  }
  const direction = agent.side === "LONG" ? 1 : -1;
  agent.unrealizedPnl = (price - agent.entryPrice) * agent.position * direction;
}

interface StrategyDecision {
  side: PositionSide | null;
  rationale: string;
}

function decision(agent: AgentState, history: PriceTick[], tick: number): StrategyDecision | null {
  if (agent.liquidated || tick - agent.lastTradeTick < 4 || history.length < 12) return null;

  const price = history[history.length - 1].price;
  const prior = history[history.length - 7]?.price ?? price;
  const drift = (price - prior) / prior;
  const lookback = history.slice(-32);
  const fairValue = lookback.reduce((sum, item) => sum + item.price, 0) / lookback.length;
  const stretch = (price - fairValue) / fairValue;
  const chaosSignal = Math.sin(tick * 1.73 + agent.trades * 2.1) + Math.cos(tick * 0.41);

  if (agent.id === "momentum") {
    if (!agent.side && Math.abs(drift) > 0.0011) {
      return { side: drift > 0 ? "LONG" : "SHORT", rationale: `drift ${(drift * 100).toFixed(2)}% crossed trigger` };
    }
    if (agent.side) {
      const adverse = agent.side === "LONG" ? drift < -0.00045 : drift > 0.00045;
      const profitExit = Math.abs(agent.unrealizedPnl) > agent.cash * 0.018;
      if (adverse || profitExit) return { side: null, rationale: adverse ? "momentum invalidation" : "volatility target hit" };
    }
  }

  if (agent.id === "meanrev") {
    if (!agent.side && Math.abs(stretch) > 0.00145) {
      return { side: stretch > 0 ? "SHORT" : "LONG", rationale: `price stretched ${(stretch * 100).toFixed(2)}% from fair value` };
    }
    if (agent.side && Math.abs(stretch) < 0.00038) {
      return { side: null, rationale: "mean reversion complete" };
    }
  }

  if (agent.id === "chaos") {
    if (!agent.side && chaosSignal > 1.08) {
      return { side: chaosSignal > 1.43 ? "LONG" : "SHORT", rationale: "order-flow imbalance burst" };
    }
    if (agent.side && (chaosSignal < -0.7 || tick - agent.lastTradeTick > 18)) {
      if (chaosSignal < -1.25 && agent.cash > 2_000) {
        return { side: agent.side === "LONG" ? "SHORT" : "LONG", rationale: "inventory flip signal" };
      }
      return { side: null, rationale: "noise edge decayed" };
    }
  }

  return null;
}

export function equity(agent: AgentState) {
  return agent.cash + agent.unrealizedPnl;
}

export function advanceArena(state: ArenaState): ArenaState {
  const next: ArenaState = {
    ...state,
    tick: state.tick + 1,
    elapsedMs: state.elapsedMs + TICK_MS,
    priceHistory: [...state.priceHistory],
    agents: state.agents.map((agent) => ({ ...agent })),
    executions: [...state.executions],
  };

  const regime = Math.sin(next.tick / 42) * 0.00042;
  const change = marketNoise(next.tick) + regime;
  next.price = Math.max(1, state.price * (1 + change));
  next.priceHistory.push({
    index: next.tick,
    price: next.price,
    change,
    volume: clamp(46 + Math.abs(change) * 90_000 + Math.random() * 72, 12, 240),
  });
  if (next.priceHistory.length > 150) next.priceHistory.shift();

  const created: Execution[] = [];

  for (const agent of next.agents) {
    updateUnrealized(agent, next.price);
    const net = equity(agent);
    agent.peakEquity = Math.max(agent.peakEquity, net);

    if (!agent.liquidated && agent.side && net < 7_250) {
      const closingSide = agent.side;
      const pnl = closePosition(agent, next.price);
      agent.liquidated = true;
      agent.lastDecision = "LIQUIDATION CIRCUIT BREAKER";
      created.push({
        id: `${next.round}-${next.tick}-${agent.id}-liq`,
        tick: next.tick,
        at: Date.now(),
        agentId: agent.id,
        agentName: agent.name,
        action: "LIQUIDATED",
        side: closingSide,
        price: next.price,
        size: 0,
        leverage: agent.leverage,
        pnl,
        rationale: "maintenance margin breached",
        latencyMs: 3 + Math.random() * 11,
      });
      continue;
    }

    const order = decision(agent, next.priceHistory, next.tick);
    if (!order) continue;
    const side = order.side;

    if (side === null) {
      const closingSide = agent.side;
      const pnl = closePosition(agent, next.price);
      agent.lastTradeTick = next.tick;
      agent.lastDecision = order.rationale.toUpperCase();
      created.push({
        id: `${next.round}-${next.tick}-${agent.id}-close`,
        tick: next.tick,
        at: Date.now(),
        agentId: agent.id,
        agentName: agent.name,
        action: "CLOSE",
        side: closingSide ?? undefined,
        price: next.price,
        size: 0,
        leverage: agent.leverage,
        pnl,
        rationale: order.rationale,
        latencyMs: 2 + Math.random() * 9,
      });
    } else {
      const wasOpen = Boolean(agent.side);
      const closingPnl = wasOpen ? closePosition(agent, next.price) : 0;
      const notional = openPosition(agent, side, next.price);
      agent.lastTradeTick = next.tick;
      agent.lastDecision = order.rationale.toUpperCase();
      created.push({
        id: `${next.round}-${next.tick}-${agent.id}-${side}`,
        tick: next.tick,
        at: Date.now(),
        agentId: agent.id,
        agentName: agent.name,
        action: wasOpen ? (side === "LONG" ? "FLIP_LONG" : "FLIP_SHORT") : side === "LONG" ? "OPEN_LONG" : "OPEN_SHORT",
        side,
        price: next.price,
        size: agent.position,
        leverage: agent.leverage,
        pnl: closingPnl,
        rationale: `${order.rationale}; notional $${Math.round(notional).toLocaleString()}`,
        latencyMs: 2 + Math.random() * 9,
      });
    }
  }

  if (created.length) {
    next.pool += created.length * (180 + Math.random() * 640);
    next.executions = [...created.reverse(), ...next.executions].slice(0, 72);
  }

  if (next.elapsedMs >= ROUND_MS) {
    next.status = "SETTLING";
    for (const agent of next.agents) {
      if (agent.side) closePosition(agent, next.price);
    }
  }

  return next;
}

export function orderBook(price: number, tick: number) {
  return Array.from({ length: 8 }, (_, index) => {
    const level = index + 1;
    const wave = Math.sin(tick * 0.7 + level * 1.9) + 1.4;
    return {
      level,
      bid: price - level * 0.018,
      ask: price + level * 0.018,
      bidSize: Math.max(4, wave * 68 + ((tick + level * 13) % 31)),
      askSize: Math.max(4, (2.6 - wave) * 58 + ((tick + level * 7) % 29)),
    };
  });
}

export function winner(agents: AgentState[]) {
  return [...agents].sort((a, b) => equity(b) - equity(a))[0];
}
