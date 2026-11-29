'use client';

import { ApiFemBurnPreparationSchema, ApiFemBurnSchema } from '@fomeora/types';
import { formatUnits } from 'viem';

import { useApiResource } from '@/lib/api/useApiResource';
import { browserApiRequest } from '@/lib/api/client';
import { TxButton } from '@/features/pool/components/TxButton';
import { sendPreparedTransaction, waitForWalletReceipt } from '@/features/wallet/adapter';
import { useWallet } from '@/features/wallet/store';
import { TransactionExecutionError } from '@/features/wallet/transactionError';

const compact = new Intl.NumberFormat('en-US', { maximumFractionDigits: 4 });
const amount = (raw: string, decimals: number) =>
  compact.format(Number(formatUnits(BigInt(raw), decimals)));
const short = (value: string) => `${value.slice(0, 8)}…${value.slice(-6)}`;

export function BurnScreen() {
  const { data, error, isLoading, mutate } = useApiResource('/v1/fem/burn', ApiFemBurnSchema);
  const account = useWallet(state => state.account);
  const explorer = 'https://robin.etherscan.io/tx/';

  return (
    <main className="mx-auto w-full max-w-[72rem] px-gutter py-8 md:py-12">
      <header className="border-b border-line pb-7">
        <p className="t-label text-signal">Protocol fee sink · Robinhood Chain mainnet</p>
        <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h1 className="text-h2 font-medium">FEM buyback &amp; burn</h1>
            <p className="mt-3 max-w-[46rem] text-muted">
              After caller rewards, 90% of protocol fees are reserved to buy FEM and burn it. The
              remaining 10% goes to protocol treasury. Every execution is verifiable on-chain.
            </p>
          </div>
          <span className="t-label w-fit border border-line px-3 py-2 text-muted">
            {data?.status === 'active' ? 'On-chain active' : 'Awaiting governance activation'}
          </span>
        </div>
      </header>

      {isLoading ? <p className="py-16 text-center text-muted">Loading burn ledger…</p> : null}
      {error ? (
        <div className="py-16 text-center" role="alert">
          <p className="text-down">Burn data is temporarily unavailable.</p>
          <button className="mt-3 underline underline-offset-4" onClick={() => void mutate()}>
            Retry
          </button>
        </div>
      ) : null}

      {data ? (
        <>
          <section className="mt-7 grid gap-3 sm:grid-cols-3">
            <Metric
              label="Total FEM burned"
              value={amount(data.burned.allTimeRaw, data.fem.decimals)}
              primary
            />
            <Metric
              label="Burned · 7d"
              value={amount(data.burned.sevenDaysRaw, data.fem.decimals)}
            />
            <Metric
              label="Burned · 24h"
              value={amount(data.burned.twentyFourHoursRaw, data.fem.decimals)}
            />
          </section>

          <BurnHistory history={data.burnHistory} decimals={data.fem.decimals} />

          <section className="mt-10">
            <div className="flex items-end justify-between border-b border-line pb-3">
              <div>
                <p className="t-label text-signal">Execution queue</p>
                <h2 className="mt-1 text-xl font-medium">Fees waiting for buyback</h2>
              </div>
              <span className="t-label text-faint">Permissionless execution</span>
            </div>
            <div className="mt-4 grid gap-3 md:grid-cols-2">
              {data.pending.length === 0 ? (
                <div className="glass col-span-full px-5 py-10 text-center text-muted">
                  No indexed protocol fees are waiting for buyback.
                </div>
              ) : (
                data.pending.map(row => (
                  <article key={row.token} className="glass p-5">
                    <div className="flex items-start justify-between gap-4">
                      <div>
                        <p className="t-label text-faint">Pending · {row.symbol}</p>
                        <p className="mt-2 font-mono text-2xl tabular-nums">
                          {amount(row.amountRaw, row.decimals)}
                        </p>
                      </div>
                      <span className="t-label text-muted">
                        Max {amount(row.maximumExecutionRaw, row.decimals)}
                      </span>
                    </div>
                    <p className="t-label mt-5 text-faint">
                      {row.nextEligibleAt
                        ? `Next execution ${new Date(row.nextEligibleAt).toLocaleString()}`
                        : 'Ready after activation and first receipt'}
                    </p>
                    {data.status === 'active' && BigInt(row.amountRaw) > 0n &&
                    BigInt(row.maximumExecutionRaw) > 0n &&
                    (!row.nextEligibleAt || Date.parse(row.nextEligibleAt) <= Date.now()) &&
                    account ? (
                      <div className="mt-4 border-t border-line pt-4">
                        <TxButton
                          label="Execute buyback"
                          pendingLabel="Executing buyback…"
                          error={null}
                          onExecute={async () => {
                            const executable =
                              BigInt(row.maximumExecutionRaw) < BigInt(row.amountRaw)
                                ? row.maximumExecutionRaw
                                : row.amountRaw;
                            const prepared = await browserApiRequest(
                              '/v1/fem/burn/execute-prepare',
                              ApiFemBurnPreparationSchema,
                              {
                                method: 'POST',
                                body: {
                                  walletAddress: account,
                                  token: row.token,
                                  amountInRaw: executable,
                                },
                              }
                            );
                            const hash = await sendPreparedTransaction(
                              prepared.transaction,
                              account
                            );
                            const receipt = await waitForWalletReceipt(hash);
                            if (receipt.status !== 'success') {
                              throw new TransactionExecutionError(
                                'BUYBACK_EXECUTION_REVERTED',
                                hash
                              );
                            }
                            void mutate();
                            window.setTimeout(() => void mutate(), 5_000);
                            return hash;
                          }}
                        />
                      </div>
                    ) : null}
                  </article>
                ))
              )}
            </div>
          </section>

          <section className="mt-10">
            <div className="border-b border-line pb-3">
              <p className="t-label text-signal">Canonical history</p>
              <h2 className="mt-1 text-xl font-medium">Buybacks and burns</h2>
            </div>
            <div className="mobile-scroll mt-4 glass px-4">
              {data.executions.length === 0 ? (
                <p className="py-12 text-center text-muted">
                  The first confirmed buyback will appear here after governance activation.
                </p>
              ) : (
                <table className="w-full min-w-[44rem] text-left">
                  <thead className="t-label text-faint">
                    <tr>
                      <th className="py-3 font-normal">Time</th>
                      <th className="py-3 font-normal">Spent</th>
                      <th className="py-3 font-normal">FEM burned</th>
                      <th className="py-3 font-normal">Executor</th>
                      <th className="py-3 text-right font-normal">Proof</th>
                    </tr>
                  </thead>
                  <tbody className="font-mono text-sm tabular-nums">
                    {data.executions.map(row => (
                      <tr key={row.transactionHash} className="border-t border-line">
                        <td className="py-4 pr-4">{new Date(row.timestamp).toLocaleString()}</td>
                        <td className="py-4 pr-4">
                          {amount(row.amountInRaw, row.tokenDecimals)} {row.tokenSymbol}
                        </td>
                        <td className="py-4 pr-4 text-up">
                          {amount(row.femOutRaw, data.fem.decimals)} FEM
                        </td>
                        <td className="py-4 pr-4">{short(row.executor)}</td>
                        <td className="py-4 text-right">
                          <a
                            className="text-signal underline underline-offset-4"
                            href={`${explorer}${row.transactionHash}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {short(row.transactionHash)}
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </section>

          <p className="t-label mt-7 max-w-[70em] text-faint">
            Historical on-chain activity only. Buyback execution is protected by approved routes,
            execution limits, cooldowns and a price-deviation guard. This page does not promise
            token value.
          </p>
        </>
      ) : null}
    </main>
  );
}

function BurnHistory({
  history,
  decimals,
}: {
  history: readonly { date: string; amountRaw: string; cumulativeRaw: string }[];
  decimals: number;
}) {
  const values = history.map(row => Number(formatUnits(BigInt(row.cumulativeRaw), decimals)));
  const maximum = Math.max(...values, 0);
  const points = values.map((value, index) => {
    const x = values.length <= 1 ? 50 : (index / (values.length - 1)) * 100;
    const y = maximum > 0 ? 92 - (value / maximum) * 80 : 92;
    return `${x},${y}`;
  }).join(' ');
  return (
    <section className="mt-10">
      <div className="flex items-end justify-between border-b border-line pb-3">
        <div>
          <p className="t-label text-signal">Burn history</p>
          <h2 className="mt-1 text-xl font-medium">Cumulative FEM burned</h2>
        </div>
        <span className="t-label text-faint">Confirmed on-chain</span>
      </div>
      <div className="glass mt-4 p-5">
        {history.length === 0 ? (
          <div className="grid h-52 place-items-center text-center text-muted">
            Burn history will appear after the first confirmed execution.
          </div>
        ) : (
          <>
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="h-52 w-full overflow-visible"
              role="img"
              aria-label={`Cumulative FEM burned from ${history[0]?.date} to ${history.at(-1)?.date}`}
            >
              <defs>
                <linearGradient id="burn-area" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0" stopColor="rgb(var(--up))" stopOpacity="0.28" />
                  <stop offset="1" stopColor="rgb(var(--up))" stopOpacity="0" />
                </linearGradient>
              </defs>
              <path d={`M ${points} L 100,100 L 0,100 Z`} fill="url(#burn-area)" />
              <polyline
                points={points}
                fill="none"
                stroke="rgb(var(--up))"
                strokeWidth="1.2"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <div className="t-label mt-3 flex justify-between text-faint">
              <span>{history[0]?.date}</span>
              <span>{history.at(-1)?.date}</span>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function Metric({
  label,
  value,
  primary = false,
}: {
  label: string;
  value: string;
  primary?: boolean;
}) {
  return (
    <div className="glass p-5">
      <p className="t-label text-faint">{label}</p>
      <p className={`mt-3 font-mono text-3xl tabular-nums ${primary ? 'text-up' : ''}`}>{value}</p>
      <p className="t-label mt-1 text-muted">FEM</p>
    </div>
  );
}
