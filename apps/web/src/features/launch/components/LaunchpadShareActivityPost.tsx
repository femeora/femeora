import type { ApiLaunchpadShareActivity } from '@fomeora/types';
import Link from 'next/link';
import { formatUnits } from 'viem';

import { Avatar } from '@/components/ui/Avatar';

type Activity = ApiLaunchpadShareActivity['data'][number];

function short(address: string) {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function LaunchpadShareActivityPost({ activity }: { activity: Activity }) {
  const bought = activity.type === 'purchase';
  const created = activity.type === 'vault_created';
  const identity = activity.user?.handle ?? activity.account;
  return (
    <article className="border-b border-line p-4 sm:p-5">
      <div className="flex gap-3">
        <Avatar seed={identity} src={activity.user?.avatarUrl} alt="" size="lg" />
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            <span className="font-medium">
              {activity.user?.name ?? activity.user?.handle ?? short(activity.account)}
            </span>
            {activity.user ? (
              <span className="ml-1 text-muted">@{activity.user.handle}</span>
            ) : null}
          </p>
          <p className="mt-2 text-sm">
            {created
              ? 'Opened launchpad revenue shares'
              : bought
                ? 'Bought launchpad revenue shares'
                : 'Claimed launchpad revenue'}
          </p>
          <Link
            href={`/lp/${activity.launchpadSlug}`}
            className="glass mt-3 block p-4 hover:border-line-strong"
          >
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="t-label text-signal">Launchpad shares</p>
                <p className="mt-1 text-lg font-medium">{activity.launchpadName}</p>
                <p className="mt-1 text-sm text-muted">
                  Revenue from new launches flows to share holders.
                </p>
              </div>
              <div className="text-right font-mono">
                {bought && activity.sharesRaw ? (
                  <p>
                    {Number(formatUnits(BigInt(activity.sharesRaw), 18)).toLocaleString()} shares
                  </p>
                ) : null}
                {!created ? (
                  <p className="mt-1 text-up">
                    {formatUnits(BigInt(activity.quoteAmountRaw), activity.quoteDecimals)}{' '}
                    {activity.quoteSymbol}
                  </p>
                ) : null}
              </div>
            </div>
          </Link>
          <a
            className="t-label mt-3 inline-flex text-faint hover:text-fg"
            href={`https://robin.etherscan.io/tx/${activity.transactionHash}`}
            target="_blank"
            rel="noreferrer"
          >
            View on-chain proof
          </a>
        </div>
      </div>
    </article>
  );
}
