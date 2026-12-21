import {
  ConnectionMagicRouter,
  DELEGATION_PROGRAM_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
  delegateBufferPdaFromDelegatedAccountAndOwnerProgram,
  delegationMetadataPdaFromDelegatedAccount,
  delegationRecordPdaFromDelegatedAccount,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  type ConfirmOptions,
} from "@solana/web3.js";
import { Buffer } from "buffer";
import bs58 from "bs58";
import nacl from "tweetnacl";

export const MAGIC_ROUTER_ENDPOINT =
  process.env.NEXT_PUBLIC_MAGICBLOCK_ROUTER ?? "https://devnet-router.magicblock.app";
export const MAGIC_ROUTER_WS = process.env.NEXT_PUBLIC_MAGICBLOCK_ROUTER_WS ?? "wss://devnet-router.magicblock.app";
export const SOLANA_DEVNET_ENDPOINT = process.env.NEXT_PUBLIC_SOLANA_RPC ?? "https://api.devnet.solana.com";
export const TAPERUNNER_PROGRAM_ID = new PublicKey(
  process.env.NEXT_PUBLIC_TAPERUNNER_PROGRAM_ID ?? "5ARYUe5Vjhs4QQ7wgZ23ymc2XWf7AUWNvnpSWQdyPkjv",
);
export const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

const encoder = new TextEncoder();
const INITIALIZE_ROUND_DISCRIMINATOR = [43, 135, 19, 93, 14, 225, 131, 188];
const DELEGATE_ROUND_DISCRIMINATOR = [4, 60, 37, 224, 19, 130, 106, 111];
const RECORD_EXECUTION_DISCRIMINATOR = [231, 245, 144, 129, 178, 195, 89, 160];
const COMMIT_UNDELEGATE_ROUND_DISCRIMINATOR = [2, 213, 182, 108, 167, 137, 114, 161];

export interface EphemeralSession {
  keypair: Keypair;
  round: number;
  sessionPublicKey: string;
  stateAccount: string;
  validator?: string;
  delegated: boolean;
}

export interface ActionProof {
  payload: string;
  signature: string;
  signer: string;
  mode: "ephemeral-session-proof";
}

function u64le(value: number | bigint) {
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(BigInt(value));
  return buffer;
}

function i64le(value: number | bigint) {
  const buffer = Buffer.alloc(8);
  buffer.writeBigInt64LE(BigInt(value));
  return buffer;
}

export function roundIdBytes(round: number) {
  return u64le(round);
}

export function roundStatePda(round: number) {
  return PublicKey.findProgramAddressSync([Buffer.from("round"), roundIdBytes(round)], TAPERUNNER_PROGRAM_ID)[0];
}

export function createEphemeralSession(round = 1): EphemeralSession {
  const keypair = Keypair.generate();
  const stateAccount = roundStatePda(round);

  return {
    keypair,
    round,
    sessionPublicKey: keypair.publicKey.toBase58(),
    stateAccount: stateAccount.toBase58(),
    delegated: false,
  };
}

export function signActionProof(session: EphemeralSession, fields: Record<string, string | number>): ActionProof {
  const payload = `TAPERUNNER:v1:${Object.entries(fields)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join("|")}`;
  const signature = nacl.sign.detached(encoder.encode(payload), session.keypair.secretKey);

  return {
    payload,
    signature: bs58.encode(signature),
    signer: session.sessionPublicKey,
    mode: "ephemeral-session-proof",
  };
}

export function verifyActionProof(proof: ActionProof) {
  return nacl.sign.detached.verify(
    encoder.encode(proof.payload),
    bs58.decode(proof.signature),
    bs58.decode(proof.signer),
  );
}

export function magicRouterConnection() {
  return new ConnectionMagicRouter(MAGIC_ROUTER_ENDPOINT, {
    commitment: "confirmed",
    wsEndpoint: MAGIC_ROUTER_WS,
  } as ConfirmOptions);
}

function initializeRoundInstruction(payer: PublicKey, session: EphemeralSession, startingPrice: number) {
  const stateAccount = new PublicKey(session.stateAccount);
  const startsAt = Math.floor(Date.now() / 1000);
  const priceUnits = Math.round(startingPrice * 10_000);

  return new TransactionInstruction({
    programId: TAPERUNNER_PROGRAM_ID,
    keys: [
      { pubkey: stateAccount, isSigner: false, isWritable: true },
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: Buffer.concat([
      Buffer.from(INITIALIZE_ROUND_DISCRIMINATOR),
      roundIdBytes(session.round),
      i64le(startsAt),
      u64le(priceUnits),
      Buffer.from(session.keypair.publicKey.toBytes()),
    ]),
  });
}

function delegateRoundInstruction(payer: PublicKey, session: EphemeralSession, validator?: PublicKey) {
  const stateAccount = new PublicKey(session.stateAccount);
  const keys = [
    { pubkey: payer, isSigner: true, isWritable: true },
    {
      pubkey: delegateBufferPdaFromDelegatedAccountAndOwnerProgram(stateAccount, TAPERUNNER_PROGRAM_ID),
      isSigner: false,
      isWritable: true,
    },
    { pubkey: delegationRecordPdaFromDelegatedAccount(stateAccount), isSigner: false, isWritable: true },
    { pubkey: delegationMetadataPdaFromDelegatedAccount(stateAccount), isSigner: false, isWritable: true },
    { pubkey: stateAccount, isSigner: false, isWritable: true },
    { pubkey: TAPERUNNER_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: DELEGATION_PROGRAM_ID, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ];

  if (validator) keys.push({ pubkey: validator, isSigner: false, isWritable: false });

  return new TransactionInstruction({
    programId: TAPERUNNER_PROGRAM_ID,
    keys,
    data: Buffer.concat([Buffer.from(DELEGATE_ROUND_DISCRIMINATOR), roundIdBytes(session.round)]),
  });
}

export async function buildDelegationTransaction(payer: PublicKey, session: EphemeralSession, startingPrice: number) {
  const router = magicRouterConnection();
  let validator: PublicKey | undefined;

  try {
    const closest = await router.getClosestValidator();
    validator = new PublicKey(closest.identity);
    session.validator = closest.identity;
  } catch {
    // The program uses the SDK default validator when no remaining account is supplied.
  }

  const transaction = new Transaction().add(
    initializeRoundInstruction(payer, session, startingPrice),
    delegateRoundInstruction(payer, session, validator),
  );
  transaction.feePayer = payer;
  await router.prepareTransaction(transaction);

  return { transaction, router };
}

export async function sha256Bytes(value: string) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
}

export interface EphemeralExecutionInput {
  agentId: number;
  side: "LONG" | "SHORT";
  price: number;
  size: number;
  leverage: number;
  pnl: number;
}

export async function sendEphemeralExecution(session: EphemeralSession, execution: EphemeralExecutionInput) {
  const router = magicRouterConnection();
  const stateAccount = new PublicKey(session.stateAccount);
  const transaction = new Transaction();
  transaction.feePayer = session.keypair.publicKey;
  transaction.add(
    new TransactionInstruction({
      programId: TAPERUNNER_PROGRAM_ID,
      keys: [
        { pubkey: stateAccount, isSigner: false, isWritable: true },
        { pubkey: session.keypair.publicKey, isSigner: true, isWritable: false },
      ],
      data: Buffer.concat([
        Buffer.from(RECORD_EXECUTION_DISCRIMINATOR),
        Buffer.from([execution.agentId]),
        Buffer.from([execution.side === "LONG" ? 0 : 1]),
        u64le(Math.round(execution.price * 10_000)),
        u64le(Math.round(execution.size * 1_000_000)),
        Buffer.from([execution.leverage]),
        i64le(Math.round(execution.pnl * 10_000)),
      ]),
    }),
  );
  await router.prepareTransaction(transaction);
  transaction.sign(session.keypair);
  return router.sendRawTransaction(transaction.serialize());
}

export async function buildEphemeralCommitTransaction(
  session: EphemeralSession,
  finalPrice: number,
  winnerIndex: number,
  stateHash: Uint8Array,
) {
  const router = magicRouterConnection();
  const stateAccount = new PublicKey(session.stateAccount);
  const transaction = new Transaction();
  transaction.feePayer = session.keypair.publicKey;
  transaction.add(
    new TransactionInstruction({
      programId: TAPERUNNER_PROGRAM_ID,
      keys: [
        { pubkey: session.keypair.publicKey, isSigner: true, isWritable: true },
        { pubkey: stateAccount, isSigner: false, isWritable: true },
        { pubkey: MAGIC_PROGRAM_ID, isSigner: false, isWritable: false },
        { pubkey: MAGIC_CONTEXT_ID, isSigner: false, isWritable: true },
      ],
      data: Buffer.concat([
        Buffer.from(COMMIT_UNDELEGATE_ROUND_DISCRIMINATOR),
        u64le(Math.round(finalPrice * 10_000)),
        Buffer.from([winnerIndex]),
        Buffer.from(stateHash),
      ]),
    }),
  );
  await router.prepareTransaction(transaction);
  transaction.sign(session.keypair);

  return { transaction, router };
}

export function buildSettlementMemoTransaction(payer: PublicKey, memo: string, recentBlockhash: string) {
  const transaction = new Transaction();
  transaction.feePayer = payer;
  transaction.recentBlockhash = recentBlockhash;
  transaction.add(
    new TransactionInstruction({
      programId: MEMO_PROGRAM_ID,
      keys: [],
      data: Buffer.from(encoder.encode(memo)),
    }),
  );
  return transaction;
}

export function devnetConnection() {
  return new Connection(SOLANA_DEVNET_ENDPOINT, "confirmed");
}

export function explorerTxUrl(signature: string) {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}

export function explorerAddressUrl(address: string) {
  return `https://explorer.solana.com/address/${address}?cluster=devnet`;
}
