export const ROUND_MS = 60_000;

export type AgentId = "momentum" | "meanrev" | "chaos";
export type PositionSide = "LONG" | "SHORT";

export interface MarketTrade {
  price: number;
  quantity: number;
  at: number;
  takerBuy?: boolean;
}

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
  at: number;
  takerBuy?: boolean;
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
  startedAt: number;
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
    color: "#2f6f58",
    risk: "SYSTEMATIC",
  },
  {
    id: "meanrev",
    name: "MEANREV-22",
    desk: "Liquidity Desk",
    style: "Fades stretched ticks back to rolling fair value",
    leverage: 3,
    color: "#64748b",
    risk: "MARKET NEUTRAL",
  },
  {
    id: "chaos",
    name: "CHAOS-99",
    desk: "Volatility Desk",
    style: "Aggressive order-flow scalping with fast inventory flips",
    leverage: 8,
    color: "#9a6a54",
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

export function createArena(round = 1, initialPrice = 0): ArenaState {
  return {
    round,
    tick: 0,
    elapsedMs: 0,
    price: initialPrice,
    startPrice: 0,
    startedAt: 0,
    priceHistory: [],
    agents: agentDefinitions.map(createAgent),
    executions: [],
    pool: 0,
    status: "LIVE",
  };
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
  const flowWindow = history.slice(-18);
  const flowVolume = flowWindow.reduce((sum, item) => sum + item.volume, 0);
  const signedFlow = flowWindow.reduce((sum, item) => sum + (item.takerBuy ? item.volume : -item.volume), 0);
  const flowImbalance = flowVolume > 0 ? signedFlow / flowVolume : 0;

  if (agent.id === "momentum") {
    if (!agent.side && Math.abs(drift) > 0.00035) {
      return { side: drift > 0 ? "LONG" : "SHORT", rationale: `drift ${(drift * 100).toFixed(2)}% crossed trigger` };
    }
    if (agent.side) {
      const adverse = agent.side === "LONG" ? drift < -0.00012 : drift > 0.00012;
      const profitExit = Math.abs(agent.unrealizedPnl) > agent.cash * 0.018;
      if (adverse || profitExit) return { side: null, rationale: adverse ? "momentum invalidation" : "volatility target hit" };
    }
  }

  if (agent.id === "meanrev") {
    if (!agent.side && Math.abs(stretch) > 0.00045) {
      return { side: stretch > 0 ? "SHORT" : "LONG", rationale: `price stretched ${(stretch * 100).toFixed(2)}% from fair value` };
    }
    if (agent.side && Math.abs(stretch) < 0.00012) {
      return { side: null, rationale: "mean reversion complete" };
    }
  }

  if (agent.id === "chaos") {
    if (!agent.side && Math.abs(flowImbalance) > 0.28) {
      return { side: flowImbalance > 0 ? "LONG" : "SHORT", rationale: `taker flow imbalance ${(flowImbalance * 100).toFixed(0)}%` };
    }
    if (agent.side) {
      const adverseFlow = agent.side === "LONG" ? flowImbalance < -0.18 : flowImbalance > 0.18;
      if (adverseFlow && agent.cash > 2_000 && Math.abs(flowImbalance) > 0.34) {
        return { side: agent.side === "LONG" ? "SHORT" : "LONG", rationale: "taker flow inventory flip" };
      }
      if (adverseFlow || tick - agent.lastTradeTick > 18) return { side: null, rationale: "order-flow edge decayed" };
    }
  }

  return null;
}

export function equity(agent: AgentState) {
  return agent.cash + agent.unrealizedPnl;
}

function clockMs() {
  return typeof performance === "undefined" ? Date.now() : performance.now();
}

export function advanceArena(state: ArenaState, trade: MarketTrade): ArenaState {
  const firstTrade = state.price <= 0 || state.startedAt === 0;
  const startedAt = firstTrade ? trade.at : state.startedAt;
  const next: ArenaState = {
    ...state,
    tick: state.tick + 1,
    elapsedMs: Math.max(0, trade.at - startedAt),
    price: trade.price,
    startPrice: firstTrade ? trade.price : state.startPrice,
    startedAt,
    priceHistory: [...state.priceHistory],
    agents: state.agents.map((agent) => ({ ...agent })),
    executions: [...state.executions],
  };

  next.priceHistory.push({
    index: next.tick,
    price: trade.price,
    change: firstTrade || state.price <= 0 ? 0 : (trade.price - state.price) / state.price,
    volume: trade.quantity,
    at: trade.at,
    takerBuy: trade.takerBuy,
  });
  if (next.priceHistory.length > 240) next.priceHistory.shift();

  const created: Execution[] = [];

  for (const agent of next.agents) {
    const decisionStarted = clockMs();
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
        at: trade.at,
        agentId: agent.id,
        agentName: agent.name,
        action: "LIQUIDATED",
        side: closingSide,
        price: next.price,
        size: 0,
        leverage: agent.leverage,
        pnl,
        rationale: "maintenance margin breached",
        latencyMs: Math.max(0.1, clockMs() - decisionStarted),
      });
      continue;
    }

    const order = decision(agent, next.priceHistory, next.tick);
    if (!order) continue;
    const side = order.side;
    const latencyMs = Math.max(0.1, clockMs() - decisionStarted);

    if (side === null) {
      const closingSide = agent.side;
      const pnl = closePosition(agent, next.price);
      agent.lastTradeTick = next.tick;
      agent.lastDecision = order.rationale.toUpperCase();
      created.push({
        id: `${next.round}-${next.tick}-${agent.id}-close`,
        tick: next.tick,
        at: trade.at,
        agentId: agent.id,
        agentName: agent.name,
        action: "CLOSE",
        side: closingSide ?? undefined,
        price: next.price,
        size: 0,
        leverage: agent.leverage,
        pnl,
        rationale: order.rationale,
        latencyMs,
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
        at: trade.at,
        agentId: agent.id,
        agentName: agent.name,
        action: wasOpen ? (side === "LONG" ? "FLIP_LONG" : "FLIP_SHORT") : side === "LONG" ? "OPEN_LONG" : "OPEN_SHORT",
        side,
        price: next.price,
        size: agent.position,
        leverage: agent.leverage,
        pnl: closingPnl,
        rationale: `${order.rationale}; notional $${Math.round(notional).toLocaleString()}`,
        latencyMs,
      });
    }
  }

  if (created.length) {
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

export function winner(agents: AgentState[]) {
  return [...agents].sort((a, b) => equity(b) - equity(a))[0];
}
