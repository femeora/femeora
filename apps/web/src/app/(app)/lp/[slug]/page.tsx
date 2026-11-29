import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { loadWebEnvironment } from '@fomeora/env';

import { LaunchpadSurface } from '@/features/launch/components/LaunchpadSurface';
import { getLaunchpad } from '@/lib/api/server';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: { slug: string };
}): Promise<Metadata> {
  const launchpad = await getLaunchpad(params.slug).catch(() => null);
  const { WEB_BASE_URL } = loadWebEnvironment();
  const canonical = new URL(`/lp/${params.slug}`, WEB_BASE_URL);
  const image = new URL(`/lp/${params.slug}/opengraph-image`, WEB_BASE_URL);
  return launchpad
    ? {
        title: `${launchpad.name} · Femeora`,
        description: `Launches and curve activity from ${launchpad.name}.`,
        alternates: { canonical },
        openGraph: {
          title: `${launchpad.name} · Femeora`,
          description: `Historical launchpad volume, revenue, launches and graduations on Femeora.`,
          url: canonical,
          images: [{ url: image, width: 1200, height: 630 }],
        },
        twitter: {
          card: 'summary_large_image',
          title: `${launchpad.name} · Femeora`,
          description: `Historical launchpad activity on Femeora.`,
          images: [image],
        },
      }
    : { title: 'Launchpad · Femeora' };
}

export default async function LaunchpadPage({ params }: { params: { slug: string } }) {
  const pad = await getLaunchpad(params.slug).catch(() => null);
  if (!pad) notFound();
  return <LaunchpadSurface initial={pad} />;
}
