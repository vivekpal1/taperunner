import { describe, expect, it } from "vitest";

import { createEphemeralSession, signActionProof, verifyActionProof } from "../lib/magicblock";
import { advanceArena, createArena, equity } from "../lib/simulation";

describe("arena engine", () => {
  it("keeps the round and margin state coherent across high-frequency ticks", () => {
    let arena = createArena();

    for (let index = 0; index < 40; index += 1) {
      arena = advanceArena(arena, {
        price: 170 + Math.sin(index / 5) * 0.8 + index * 0.01,
        quantity: 1 + (index % 5) * 0.2,
        at: 1_000 + index * 200,
        takerBuy: index % 3 !== 0,
      });
    }

    expect(arena.tick).toBe(40);
    expect(arena.price).toBeGreaterThan(0);
    expect(arena.priceHistory.length).toBeGreaterThan(20);
    for (const agent of arena.agents) {
      expect(Number.isFinite(equity(agent))).toBe(true);
      expect(agent.position).toBeGreaterThanOrEqual(0);
    }
  });
});

describe("ephemeral proofs", () => {
  it("verifies a signed action and rejects tampering", () => {
    const session = createEphemeralSession();
    const proof = signActionProof(session, {
      round: 1,
      tick: 12,
      agent: "momentum",
      action: "OPEN_LONG",
      price: "171.4200",
    });

    expect(verifyActionProof(proof)).toBe(true);
    expect(verifyActionProof({ ...proof, payload: `${proof.payload}|tampered=true` })).toBe(false);
  });
});
