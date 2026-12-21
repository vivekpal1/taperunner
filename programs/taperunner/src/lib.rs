use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder};

declare_id!("5ARYUe5Vjhs4QQ7wgZ23ymc2XWf7AUWNvnpSWQdyPkjv");

pub const ROUND_SEED: &[u8] = b"round";

#[ephemeral]
#[program]
pub mod taperunner {
    use super::*;

    pub fn initialize_round(
        ctx: Context<InitializeRound>,
        round_id: u64,
        starts_at: i64,
        starting_price: u64,
        session_key: Pubkey,
    ) -> Result<()> {
        require!(starting_price > 0, TapeRunnerError::InvalidPrice);

        let round = &mut ctx.accounts.round_state;
        round.authority = ctx.accounts.authority.key();
        round.session_key = session_key;
        round.round_id = round_id;
        round.starts_at = starts_at;
        round.starting_price = starting_price;
        round.final_price = 0;
        round.winner = u8::MAX;
        round.executions = 0;
        round.proof_count = 0;
        round.total_volume = 0;
        round.realized_pnl = 0;
        round.status = RoundStatus::Open as u8;
        round.bump = ctx.bumps.round_state;
        round.state_hash = [0; 32];
        Ok(())
    }

    /// Delegate the round PDA to an Ephemeral Rollup validator.
    /// The validator can be overridden by passing it as the first remaining account.
    pub fn delegate_round(ctx: Context<DelegateRound>, round_id: u64) -> Result<()> {
        let round_id_bytes = round_id.to_le_bytes();
        ctx.accounts.delegate_pda(
            &ctx.accounts.payer,
            &[ROUND_SEED, round_id_bytes.as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|account| account.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// Record one agent execution inside the delegated ephemeral session.
    pub fn record_execution(
        ctx: Context<RecordExecution>,
        agent_id: u8,
        side: Side,
        price: u64,
        size: u64,
        leverage: u8,
        pnl: i64,
    ) -> Result<()> {
        require!(price > 0, TapeRunnerError::InvalidPrice);
        require!(leverage > 0 && leverage <= 20, TapeRunnerError::InvalidLeverage);

        let round = &mut ctx.accounts.round_state;
        require!(round.status == RoundStatus::Open as u8, TapeRunnerError::RoundClosed);
        require_keys_eq!(
            round.session_key,
            ctx.accounts.session_key.key(),
            TapeRunnerError::UnauthorizedSession
        );

        round.executions = round.executions.checked_add(1).unwrap();
        round.proof_count = round.proof_count.checked_add(1).unwrap();
        round.total_volume = round.total_volume.checked_add(size).unwrap();
        round.realized_pnl = round.realized_pnl.checked_add(pnl).unwrap();

        emit!(ExecutionEvent {
            round: round.round_id,
            agent_id,
            side,
            price,
            size,
            leverage,
            pnl,
            proof_count: round.proof_count,
        });
        Ok(())
    }

    /// Commit the final round state while keeping the account delegated.
    pub fn commit_round(
        ctx: Context<CommitRound>,
        final_price: u64,
        winner: u8,
        state_hash: [u8; 32],
    ) -> Result<()> {
        finalize_round(&mut ctx.accounts.round_state, &ctx.accounts.payer.key(), final_price, winner, state_hash)?;
        commit_round_account(&ctx, false)
    }

    /// Commit final state and return ownership of the round PDA to this program.
    pub fn commit_and_undelegate_round(
        ctx: Context<CommitRound>,
        final_price: u64,
        winner: u8,
        state_hash: [u8; 32],
    ) -> Result<()> {
        finalize_round(&mut ctx.accounts.round_state, &ctx.accounts.payer.key(), final_price, winner, state_hash)?;
        commit_round_account(&ctx, true)
    }
}

fn finalize_round(
    round: &mut RoundState,
    payer: &Pubkey,
    final_price: u64,
    winner: u8,
    state_hash: [u8; 32],
) -> Result<()> {
    require!(final_price > 0, TapeRunnerError::InvalidPrice);
    require!(round.status == RoundStatus::Open as u8, TapeRunnerError::RoundClosed);
    require_keys_eq!(round.session_key, *payer, TapeRunnerError::UnauthorizedSession);

    round.final_price = final_price;
    round.winner = winner;
    round.state_hash = state_hash;
    round.status = RoundStatus::Committed as u8;

    emit!(RoundCommitted {
        round: round.round_id,
        final_price,
        winner,
        executions: round.executions,
        state_hash,
    });
    Ok(())
}

fn commit_round_account(ctx: &Context<CommitRound>, undelegate: bool) -> Result<()> {
    ctx.accounts.round_state.exit(&crate::ID)?;
    let builder = MagicIntentBundleBuilder::new(
        ctx.accounts.payer.to_account_info(),
        ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
    );

    if undelegate {
        builder
            .commit_and_undelegate(&[ctx.accounts.round_state.to_account_info()])
            .build_and_invoke()?;
    } else {
        builder
            .commit(&[ctx.accounts.round_state.to_account_info()])
            .build_and_invoke()?;
    }
    Ok(())
}

#[derive(Accounts)]
#[instruction(round_id: u64)]
pub struct InitializeRound<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + RoundState::LEN,
        seeds = [ROUND_SEED, round_id.to_le_bytes().as_ref()],
        bump
    )]
    pub round_state: Account<'info, RoundState>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateRound<'info> {
    pub payer: Signer<'info>,
    /// CHECK: The round PDA being delegated. Seeds are supplied to `delegate_pda`.
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct RecordExecution<'info> {
    #[account(
        mut,
        seeds = [ROUND_SEED, round_state.round_id.to_le_bytes().as_ref()],
        bump = round_state.bump
    )]
    pub round_state: Account<'info, RoundState>,
    pub session_key: Signer<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct CommitRound<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [ROUND_SEED, round_state.round_id.to_le_bytes().as_ref()],
        bump = round_state.bump
    )]
    pub round_state: Account<'info, RoundState>,
}

#[account]
pub struct RoundState {
    pub authority: Pubkey,
    pub session_key: Pubkey,
    pub round_id: u64,
    pub starts_at: i64,
    pub starting_price: u64,
    pub final_price: u64,
    pub winner: u8,
    pub executions: u32,
    pub proof_count: u32,
    pub total_volume: u64,
    pub realized_pnl: i64,
    pub status: u8,
    pub bump: u8,
    pub state_hash: [u8; 32],
}

impl RoundState {
    pub const LEN: usize = 32 + 32 + 8 + 8 + 8 + 8 + 1 + 4 + 4 + 8 + 8 + 1 + 1 + 32;
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum Side {
    Long,
    Short,
}

pub enum RoundStatus {
    Open,
    Committed,
}

#[event]
pub struct ExecutionEvent {
    pub round: u64,
    pub agent_id: u8,
    pub side: Side,
    pub price: u64,
    pub size: u64,
    pub leverage: u8,
    pub pnl: i64,
    pub proof_count: u32,
}

#[event]
pub struct RoundCommitted {
    pub round: u64,
    pub final_price: u64,
    pub winner: u8,
    pub executions: u32,
    pub state_hash: [u8; 32],
}

#[error_code]
pub enum TapeRunnerError {
    #[msg("round is already closed")]
    RoundClosed,
    #[msg("session key is not authorized for this round")]
    UnauthorizedSession,
    #[msg("price must be positive")]
    InvalidPrice,
    #[msg("leverage must be between 1 and 20")]
    InvalidLeverage,
}
