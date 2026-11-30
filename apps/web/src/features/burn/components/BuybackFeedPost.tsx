import type { ApiFemBurn } from '@fomeora/types';
import Link from 'next/link';
import { formatUnits } from 'viem';

import { ArrowRight } from '@/components/ui/icons';

type Execution = ApiFemBurn['executions'][number];

const display = (raw: string, decimals: number) =>
  Number(formatUnits(BigInt(raw), decimals)).toLocaleString(undefined, {
    maximumSignificantDigits: 7,
  });

export function BuybackFeedPost({ execution }: { execution: Execution }) {
  return (
    <article className="border-b border-line p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="t-label text-signal">Femeora protocol · verified on-chain</p>
          <p className="mt-1 text-sm text-muted">
            {new Date(execution.timestamp).toLocaleString()}
          </p>
        </div>
        <span className="t-label border border-up/40 px-2 py-1 text-up">FEM burned</span>
      </div>
      <div className="glass mt-4 p-4">
        <p className="text-lg">
          Bought back{' '}
          <strong className="font-mono text-up">{display(execution.femOutRaw, 18)} FEM</strong> with{' '}
          {display(execution.amountInRaw, execution.tokenDecimals)} {execution.tokenSymbol} and
          burned it.
        </p>
        <div className="t-label mt-4 flex flex-wrap gap-x-5 gap-y-2 text-muted">
          <span>90% after caller rewards</span>
          <span>Permanent burn</span>
          <a
            href={`https://robin.etherscan.io/tx/${execution.transactionHash}`}
            target="_blank"
            rel="noreferrer"
            className="text-signal underline underline-offset-4"
          >
            View proof
          </a>
        </div>
      </div>
      <Link href="/burn" className="t-label mt-3 inline-flex items-center gap-2 text-signal hover:underline">
        Open burn ledger <ArrowRight aria-hidden="true" className="size-4" />
      </Link>
    </article>
  );
}
