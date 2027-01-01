import React, { Suspense } from 'react';
import type { Metadata } from 'next';
import WaitlistView from '@/components/waitlist/WaitlistView';
import { PholloLoader } from '@/components/ui';

export const metadata: Metadata = {
  title: 'Join the Waitlist | Phollo',
  description:
    'Reserve early access to Phollo — automatic MT5 copy trading where your money always stays with your own broker.',
  openGraph: {
    title: 'Join the Phollo Waitlist',
    description:
      'Copy verified MT5 traders automatically with your own lot size and equity stop limits, or publish your strategy and keep 90% of subscriber fees.',
    type: 'website',
  },
};

export default function WaitlistPage() {
  return (
    <Suspense fallback={<PholloLoader label="Loading Phollo waitlist..." />}>
      <WaitlistView />
    </Suspense>
  );
}
