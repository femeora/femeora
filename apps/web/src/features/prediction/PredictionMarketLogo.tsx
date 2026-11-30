import { CandlestickChart } from '@/components/ui/icons';
import { cn } from '@/lib/cn';

export function PredictionMarketLogo({
  logoUrl,
  question,
  className,
}: {
  logoUrl: string | null;
  question: string;
  className?: string;
}) {
  return (
    <span className={cn('grid size-10 shrink-0 place-items-center overflow-hidden rounded-full border border-line bg-panel-2', className)}>
      {logoUrl ? (
        <img src={logoUrl} alt={`${question} logo`} className="size-full object-cover" />
      ) : (
        <CandlestickChart className="size-5 text-muted" aria-hidden="true" />
      )}
    </span>
  );
}
