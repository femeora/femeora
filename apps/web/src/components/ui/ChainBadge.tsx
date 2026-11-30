
import { site } from '@/content/landing';
import { cn } from '@/lib/cn';

import { RobinhoodLogo } from './icons';

interface ChainBadgeProps {
  network?: 'testnet' | 'mainnet';
  /** Chain display name; omitted means Robinhood Chain with its mark. */
  chainName?: string;
  className?: string;
}

/** Robinhood mark + chain name, the single way the network is shown across the product. */
export function ChainBadge({ network, chainName, className }: ChainBadgeProps) {
  const robinhood = !chainName || /robinhood/i.test(chainName);
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}>
      {robinhood ? <RobinhoodLogo className="size-3.5 shrink-0 text-fg" /> : null}
      {robinhood ? site.chain : chainName}
      {network ? (
        <span className={cn('uppercase', network === 'testnet' ? 'text-signal' : 'text-up')}>
          · {network}
        </span>
      ) : null}
    </span>
  );
}
