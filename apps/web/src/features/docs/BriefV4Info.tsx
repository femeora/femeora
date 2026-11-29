import { ButtonLink } from '@/components/ui/ButtonLink';
import {
  BookOpen,
  ExternalLink,
  Repeat2,
  Rocket,
  ShieldCheck,
  TriangleAlert,
} from '@/components/ui/icons';

const workstreams = [
  {
    priority: 'P0',
    title: 'Tail fee migration',
    status: 'Mainnet verified · UX in development',
    body: 'The upgraded contracts and three canonical replacement pools are verified. Legacy positions are now marked for migration while the guided two-transaction flow is completed.',
  },
  {
    priority: 'P1',
    title: 'Tail reward safety',
    status: 'Protection in development',
    body: 'Show pending rewards before a caller closes or transfers the source position. Claiming first remains explicit and wallet-signed.',
  },
  {
    priority: 'P2',
    title: 'Self-tail integrity',
    status: 'Social integrity in development',
    body: 'Wallets with shared funding or the same linked identity remain valid on-chain but do not inflate tail counts, tailed value or rankings.',
  },
  {
    priority: 'P3',
    title: 'FEM buyback and burn',
    status: 'Design confirmed, not active',
    body: 'After caller rewards, the proposed flow allocates 90% of protocol fees to guarded FEM buybacks and burns, with 10% sent to treasury.',
  },
  {
    priority: 'P4',
    title: 'Historical revenue headline',
    status: 'Implemented locally',
    body: 'Launchpad cards, embedded quotes and page headers surface historical volume, launchpad revenue, launched tokens and graduations with consistent labels.',
  },
  {
    priority: 'P5',
    title: 'Protocol polish',
    status: 'Maintenance',
    body: 'Correct public naming, use real token supply for market-cap data and preserve the chart viewport while live data updates.',
  },
] as const;

export function BriefV4Info() {
  return (
    <main className="mx-auto max-w-[90rem] px-gutter py-10 lg:py-14">
      <header className="border-b border-line pb-10">
        <p className="inline-flex items-center gap-2 t-label text-signal">
          <BookOpen aria-hidden="true" className="size-4" /> Protocol roadmap
        </p>
        <h1 className="mt-5 max-w-[18ch] text-4xl font-semibold tracking-tight sm:text-6xl">
          Safer tailing and transparent protocol economics.
        </h1>
        <p className="mt-6 max-w-3xl text-lg leading-relaxed text-muted">
          Brief v4 follows the launchpad reputation and Tail Fee Share release. It documents the
          next verification, safety and fee-routing work without presenting planned behavior as
          already active.
        </p>
        <div className="mt-7 flex flex-wrap gap-3">
          <ButtonLink href="/docs">Public documentation</ButtonLink>
          <a
            className="inline-flex min-h-11 items-center gap-2 border border-line px-5 py-3 text-sm text-muted hover:border-line-strong hover:text-fg"
            href="https://github.com/femeora/femeora"
            target="_blank"
            rel="noreferrer"
          >
            Source code <ExternalLink aria-hidden="true" className="size-4" />
          </a>
        </div>
      </header>

      <section className="border-b border-line py-10">
        <div className="grid gap-3 lg:grid-cols-3">
          <InfoCard
            icon={ShieldCheck}
            label="Governance"
            title="No direct admin execution"
            body="Every contract change is authorized through the Governance Safe and delayed by ProtocolTimelock. User actions remain wallet-signed."
          />
          <InfoCard
            icon={Repeat2}
            label="Tail rewards"
            title="Caller reward comes first"
            body="The existing caller reward reserve is calculated before any proposed protocol-fee buyback and treasury split."
          />
          <InfoCard
            icon={TriangleAlert}
            label="Status labels"
            title="Planned is not live"
            body="Roadmap items remain visibly marked until contracts, indexers and public verification evidence are deployed on mainnet."
          />
        </div>
      </section>

      <section className="py-10">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-4">
          <div>
            <p className="t-label text-signal">Brief v4</p>
            <h2 className="mt-2 text-3xl font-medium tracking-tight">Development workstreams</h2>
          </div>
          <p className="t-label text-faint">Robinhood Chain mainnet · Chain ID 4663</p>
        </div>
        <ol className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {workstreams.map(item => (
            <li key={item.priority} className="glass rounded-[2px] p-5">
              <div className="flex items-center justify-between gap-3">
                <span className="t-label text-signal">{item.priority}</span>
                <span className="t-label text-faint">{item.status}</span>
              </div>
              <h3 className="mt-5 text-xl font-medium">{item.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-muted">{item.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="glass rounded-[2px] p-6 sm:p-8">
        <p className="inline-flex items-center gap-2 t-label text-signal">
          <Rocket aria-hidden="true" className="size-4" /> Proposed FEM fee flow
        </p>
        <h2 className="mt-4 text-2xl font-medium">Caller reward first, then 90/10.</h2>
        <div className="mt-6 grid gap-px bg-line md:grid-cols-4">
          {[
            ['01', 'Protocol fee', 'Canonical protocol fee enters the accounting path.'],
            [
              '02',
              'Tail reserve',
              'Eligible caller reward is reserved before the remaining split.',
            ],
            [
              '03',
              '90% buyback',
              'The proposal buys FEM through guarded canonical routes and burns it.',
            ],
            ['04', '10% treasury', 'The proposal sends the treasury allocation immediately.'],
          ].map(([number, title, body]) => (
            <div key={number} className="bg-bg p-5">
              <p className="t-label text-signal">{number}</p>
              <h3 className="mt-3 font-medium">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted">{body}</p>
            </div>
          ))}
        </div>
        <p className="mt-5 text-sm text-muted">
          Buyback and burn is a proposed protocol mechanism, not a promise of price, demand, yield
          or future value. It is not active until mainnet contracts and verification are published.
        </p>
      </section>
    </main>
  );
}

function InfoCard({
  icon: Icon,
  label,
  title,
  body,
}: {
  icon: typeof ShieldCheck;
  label: string;
  title: string;
  body: string;
}) {
  return (
    <article className="glass rounded-[2px] p-5">
      <Icon aria-hidden="true" className="size-5 text-signal" />
      <p className="mt-5 t-label text-faint">{label}</p>
      <h2 className="mt-2 text-lg font-medium">{title}</h2>
      <p className="mt-3 text-sm leading-relaxed text-muted">{body}</p>
    </article>
  );
}
