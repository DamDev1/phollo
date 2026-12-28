import React from 'react';
import type { Metadata } from 'next';
import connectToDatabase from '@/lib/mongodb';
import {
  ensureStrategyHandle,
  findStrategyByHandleOrId,
  formatStrategyDto,
  promoteOverdueVerifiedStrategies,
} from '@/lib/strategyVerification';
import PublicLeaderShareView from '@/components/traders/PublicLeaderShareView';
import { TraderStrategy } from '@/types';

interface PageProps {
  params: Promise<{ handle: string }>;
}

async function loadPublicVerifiedStrategy(
  handle: string
): Promise<TraderStrategy | null> {
  try {
    await connectToDatabase();
    await promoteOverdueVerifiedStrategies();
    const doc = await findStrategyByHandleOrId(handle);
    if (!doc || doc.verifiedStatus !== 'VERIFIED') {
      return null;
    }
    const persistedHandle = await ensureStrategyHandle(
      String(doc._id),
      doc.traderName || 'leader',
      doc.handle
    );
    const dto = formatStrategyDto({ ...doc, handle: persistedHandle }, false);
    return dto as unknown as TraderStrategy;
  } catch {
    return null;
  }
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { handle } = await params;
  const strategy = await loadPublicVerifiedStrategy(handle);

  if (!strategy) {
    return {
      title: 'Strategy Unavailable — Phollo',
      description:
        'Follow verified forex traders automatically on Phollo. Your trading money always stays with your broker.',
    };
  }

  const gain = Number(strategy.gainPercent || 0);
  const dd = Number(strategy.drawdownPercent || 0);
  const gainStr = `${gain >= 0 ? '+' : ''}${gain.toFixed(1)}%`;
  const title = `Copy ${strategy.traderName} on Phollo (${gainStr} · ${dd.toFixed(1)}% drawdown)`;
  const description =
    strategy.description?.trim() ||
    `Copy ${strategy.traderName}'s verified strategy "${strategy.strategyTitle}" automatically on your own MT5 account. $${strategy.monthlyPrice}/mo. Trading has risk.`;

  return {
    title,
    description,
    openGraph: {
      title,
      description,
      type: 'profile',
      siteName: 'Phollo',
    },
    twitter: {
      card: 'summary',
      title,
      description,
    },
  };
}

export default async function PublicTraderHandlePage({ params }: PageProps) {
  const { handle } = await params;
  const strategy = await loadPublicVerifiedStrategy(handle);

  return <PublicLeaderShareView trader={strategy} />;
}
