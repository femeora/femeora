'use client';

import { DEFAULT_CHAIN_SLUG, chainById } from '@fomeora/types';

import { MiniBins } from '@/components/callout/MiniBins';
import { Chip } from '@/components/ui/Chip';
import { GlowCard } from '@/components/ui/GlowCard';
import { ArrowRight, TriangleAlert } from '@/components/ui/icons';
import { SpanText } from '@/components/ui/SpanText';
import { StatusDot } from '@/components/ui/StatusDot';
import { TokenPair } from '@/components/ui/TokenPair';
import { SHAPE_LABEL } from '@/lib/bins';
import { cn } from '@/lib/cn';

import {
  calloutBins,
  calloutStatus,
  formatCalloutValue,
  heldLabel,
  isStableCallout,
  rangeLabel,
  sideLabel,
  type Callout,
} from '../model/callout';
import { useCallouts } from '../store';

import { ClaimTailRewardsButton, TailPendingRewardLabel } from './ClaimTailRewardsButton';
import { StableCalloutNotes } from './StableCalloutNotes';

const STATUS = {
  'in-range': { label: 'In range', tone: 'up' },
  'out-of-range': { label: 'Out of range', tone: 'neutral' },
  closed: { label: 'Closed', tone: 'neutral' },
} as const;

interface CalloutCardProps {
  callout: Callout;
  /** Read-only rendering (composer preview, Tail sheet): no Tail button. */
  preview?: boolean;
}

function IntegritySignals({ callout }: { callout: Callout }) {
  return (
    <>
      {callout.isDevOrTopHolder ? <Chip tone="down">Dev / top holder</Chip> : null}
      {callout.isFreshWallet ? <Chip tone="down">Fresh wallet</Chip> : null}
      {callout.selfTailDetected ? <Chip tone="down">Self-tail detected</Chip> : null}
      {callout.isDevOrTopHolder === null || callout.isFreshWallet === null ? (
        <Chip>Integrity data incomplete</Chip>
      ) : null}
    </>
  );
}

/**
 * The proof-backed position block of a callout (brief 5.2): token, shape, bins,
 * position and earned, attribute chips, anti-shill badges and the Tail action.
 */
export function CalloutCard({ callout, preview = false }: CalloutCardProps) {
  const openTail = useCallouts(state => state.openTail);
  const chain = chainById(callout.pool.chainId);
  const statusKey = calloutStatus(callout);
  const status = STATUS[statusKey];
  const earned = callout.showSize
    ? `+${formatCalloutValue(callout, callout.earnedUsd)}`
    : callout.sizeUsd > 0
      ? `+${((callout.earnedUsd / callout.sizeUsd) * 100).toFixed(2)}%`
      : '—';

  return (
    <GlowCard>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-3 p-3.5">
        <div className="min-w-0">
          <TokenPair
            tokenX={callout.pool.baseAddress}
            tokenY={callout.pool.quoteAddress}
            tokenXIdentity={{
              symbol: callout.pool.base,
              name: callout.pool.baseName,
              logoUrl: callout.pool.baseLogoUrl,
            }}
            tokenYIdentity={{
              symbol: callout.pool.quote,
              name: callout.pool.quoteName,
              logoUrl: callout.pool.quoteLogoUrl,
            }}
            compact
          />
          <p className="t-label whitespace-nowrap text-muted">
            {SHAPE_LABEL[callout.shape]} · {callout.pool.type}
          </p>
        </div>
        {callout.pool.type === 'DLMM' ? (
          <MiniBins shape={callout.shape} count={14} className="ml-1 hidden h-6 sm:flex" />
        ) : null}
        <dl className="grid w-full grid-cols-2 gap-x-5 sm:ml-auto sm:w-auto sm:text-right">
          <dt className="t-label text-muted">Position</dt>
          <dt className="t-label text-muted">Earned</dt>
          <dd className="font-mono text-sm tabular-nums">
            {callout.showSize
              ? formatCalloutValue(callout, callout.closed ? 0 : callout.sizeUsd)
              : 'Hidden'}
          </dd>
          <dd className="font-mono text-sm tabular-nums text-up">{earned}</dd>
        </dl>
      </div>

      <div className="flex flex-wrap gap-1.5 px-3.5 pb-3">
        {callout.kind === 'launch_lp' ? (
          <Chip tone="up">Launch LP · permanently locked</Chip>
        ) : null}
        {chain && chain.slug !== DEFAULT_CHAIN_SLUG ? <Chip>{chain.name}</Chip> : null}
        <Chip tone="signal">{sideLabel(callout)}</Chip>
        <Chip>
          <SpanText value={rangeLabel(callout)} />
        </Chip>
        {callout.pool.type === 'DLMM' ? <Chip>{calloutBins(callout)} bins</Chip> : null}
        <Chip tone={status.tone}>
          <StatusDot
            tone={status.tone === 'up' ? 'up' : 'faint'}
            className={cn(callout.closed && 'border border-faint bg-transparent')}
          />
          {status.label}
        </Chip>
        {callout.quickExitMinutes !== null ? (
          <Chip tone="down">
            <TriangleAlert aria-hidden="true" className="size-3" strokeWidth={2} />
            Exited {callout.quickExitMinutes}m after call
          </Chip>
        ) : null}
        {callout.oppositeSide ? <Chip tone="down">Also selling above</Chip> : null}
        <IntegritySignals callout={callout} />
      </div>

      {isStableCallout(callout) ? <StableCalloutNotes callout={callout} /> : null}

      <div className="t-label flex items-center justify-between gap-3 border-t border-line px-3.5 py-2 text-muted">
        <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
          <span>{callout.tailers} tails</span>
          <span aria-hidden="true">·</span>
          <span>{formatCalloutValue(callout, callout.tailedValueQuote)} tailed TVL</span>
          {callout.rewardsActive ? (
            <>
              <span aria-hidden="true">·</span>
              <span>
                caller earned{' '}
                {callout.rewards.length === 0
                  ? '0'
                  : callout.rewards
                      .map(
                        reward =>
                          `${reward.amount.toLocaleString(undefined, { maximumSignificantDigits: 6 })} ${reward.symbol}`
                      )
                      .join(' + ')}{' '}
                · historical
              </span>
              <span aria-hidden="true">·</span>
              <TailPendingRewardLabel callout={callout} />
            </>
          ) : null}
          <span aria-hidden="true">·</span>
          <span>
            in range {callout.inRangePct}% of {heldLabel(callout.heldHours)}
          </span>
          {preview ? null : <ClaimTailRewardsButton callout={callout} />}
        </span>
        {preview ? null : (
          <button
            type="button"
            onClick={() => openTail(callout)}
            aria-label={`Tail @${callout.caller.handle}'s range`}
            className="inline-flex min-h-9 items-center gap-1.5 metal rounded-[2px] px-3 transition-[filter] hover:brightness-110"
          >
            Tail <ArrowRight aria-hidden="true" className="size-3.5" strokeWidth={2} />
          </button>
        )}
      </div>
    </GlowCard>
  );
}
