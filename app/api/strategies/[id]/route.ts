import { NextRequest, NextResponse } from 'next/server';
import connectToDatabase from '@/lib/mongodb';
import { verifyToken } from '@/lib/auth';
import {
  ensureStrategyHandle,
  findStrategyByHandleOrId,
  formatStrategyDto,
  promoteOverdueVerifiedStrategies,
} from '@/lib/strategyVerification';

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params;
    if (!id || !id.trim()) {
      return NextResponse.json({ error: 'Invalid strategy identifier' }, { status: 400 });
    }

    const token = req.cookies.get('token')?.value;
    const authHeader = req.headers.get('authorization');
    const actualToken = token || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null);
    const user = actualToken ? verifyToken(actualToken) : null;

    await connectToDatabase();
    await promoteOverdueVerifiedStrategies();

    const s = await findStrategyByHandleOrId(id);
    if (!s) {
      return NextResponse.json({ error: 'Strategy not found' }, { status: 404 });
    }

    const handle = await ensureStrategyHandle(
      String(s._id),
      s.traderName || 'leader',
      s.handle
    );

    const canViewPrivateFields = Boolean(
      user && (user.role === 'ADMIN' || String(s.userId) === user.userId)
    );

    return NextResponse.json({
      strategy: formatStrategyDto({ ...s, handle }, canViewPrivateFields),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Failed to fetch strategy';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
