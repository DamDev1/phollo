import { NextRequest, NextResponse } from 'next/server';
import mongoose from 'mongoose';
import { withAudit } from '@/lib/audit';
import connectToDatabase from '@/lib/mongodb';
import WaitlistEntry from '@/models/WaitlistEntry';
import User from '@/models/User';
import PlatformSettings, { getPlatformSettings } from '@/models/PlatformSettings';
import { verifyToken } from '@/lib/auth';
import { sendWaitlistInviteEmail } from '@/lib/email';

function requireAdmin(req: NextRequest) {
  const cookieToken = req.cookies.get('token')?.value;
  const authHeader = req.headers.get('authorization');
  const token =
    cookieToken || (authHeader?.startsWith('Bearer ') ? authHeader.slice(7) : null);
  if (!token) return null;
  const user = verifyToken(token);
  if (!user || user.role !== 'ADMIN') return null;
  return user;
}

async function handleGET(req: NextRequest) {
  try {
    const admin = requireAdmin(req);
    if (!admin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await connectToDatabase();

    const [entries, settings] = await Promise.all([
      WaitlistEntry.find({}).sort({ position: 1 }).limit(500).lean(),
      getPlatformSettings(),
    ]);

    // Check which waitlisted emails have already registered a real User account
    const emails = entries.map((e) => e.email);
    const registeredUsers =
      emails.length > 0
        ? await User.find({ email: { $in: emails } }).select('email').lean()
        : [];
    const registeredSet = new Set(
      registeredUsers.map((u) => String(u.email || '').toLowerCase().trim())
    );

    const formatted = entries.map((e) => {
      const effectiveStatus = registeredSet.has(e.email) ? 'JOINED' : e.status;
      return {
        id: String(e._id),
        name: e.name,
        email: e.email,
        role: e.role,
        contactHandle: e.contactHandle || '',
        status: effectiveStatus,
        referralCode: e.referralCode,
        referredBy: e.referredBy || '',
        referralsCount: e.referralsCount || 0,
        position: e.position,
        invitedAt: e.invitedAt ? new Date(e.invitedAt).toISOString() : null,
        createdAt: e.createdAt ? new Date(e.createdAt).toISOString() : '',
      };
    });

    const counts = {
      total: formatted.length,
      waiting: formatted.filter((e) => e.status === 'WAITING').length,
      invited: formatted.filter((e) => e.status === 'INVITED').length,
      joined: formatted.filter((e) => e.status === 'JOINED').length,
      copiers: formatted.filter((e) => e.role === 'COPIER').length,
      traders: formatted.filter((e) => e.role === 'TRADER').length,
    };

    return NextResponse.json({
      entries: formatted,
      counts,
      waitlistModeEnabled: Boolean(settings.waitlistModeEnabled),
      signupsDisabled: Boolean(settings.signupsDisabled),
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Failed to load waitlist';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

async function handlePOST(req: NextRequest) {
  try {
    const admin = requireAdmin(req);
    if (!admin) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    await connectToDatabase();
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || '').toUpperCase().trim();

    if (action === 'TOGGLE_SIGNUPS_DISABLED') {
      const disabled = Boolean(body.disabled);
      const updated = await PlatformSettings.findOneAndUpdate(
        { key: 'GLOBAL' },
        { $set: { key: 'GLOBAL', signupsDisabled: disabled } },
        { upsert: true, new: true }
      );
      return NextResponse.json({
        success: true,
        signupsDisabled: Boolean(updated.signupsDisabled),
        message: disabled
          ? 'Public signups are now PAUSED. Only existing users (log in) and people you explicitly Invite from Waitlist can register.'
          : 'Public signups are now OPEN again.',
      });
    }

    if (action === 'TOGGLE_WAITLIST_MODE') {
      const enabled = Boolean(body.enabled);
      const updated = await PlatformSettings.findOneAndUpdate(
        { key: 'GLOBAL' },
        { $set: { key: 'GLOBAL', waitlistModeEnabled: enabled } },
        { upsert: true, new: true }
      );
      return NextResponse.json({
        success: true,
        waitlistModeEnabled: Boolean(updated.waitlistModeEnabled),
        message: enabled
          ? 'Waitlist Mode turned ON — homepage CTAs now point to /waitlist (testers can still log in and invited users can still sign up).'
          : 'Waitlist Mode turned OFF — homepage CTAs point directly to open signup.',
      });
    }

    if (action === 'INVITE_ONE') {
      const entryId = String(body.entryId || '').trim();
      if (!entryId || !mongoose.Types.ObjectId.isValid(entryId)) {
        return NextResponse.json(
          { error: 'Valid waitlist entry ID is required.' },
          { status: 400 }
        );
      }
      const entry = await WaitlistEntry.findById(entryId);
      if (!entry) {
        return NextResponse.json(
          { error: 'Waitlist entry not found.' },
          { status: 404 }
        );
      }

      const emailRes = await sendWaitlistInviteEmail({
        to: entry.email,
        name: entry.name,
        role: entry.role,
      });

      entry.status = 'INVITED';
      entry.invitedAt = new Date();
      await entry.save();

      return NextResponse.json({
        success: true,
        delivered: emailRes.delivered,
        message: emailRes.delivered
          ? `Invite email sent to ${entry.name} (${entry.email}).`
          : `Marked ${entry.name} as invited (email warning: ${emailRes.error || 'not delivered'}).`,
      });
    }

    if (action === 'INVITE_BATCH') {
      const countRaw = Number(body.count ?? 10);
      const count = Math.min(50, Math.max(1, Math.round(Number.isFinite(countRaw) ? countRaw : 10)));
      const roleFilter = String(body.role || 'ALL').toUpperCase();

      const query: Record<string, unknown> = { status: 'WAITING' };
      if (roleFilter === 'COPIER' || roleFilter === 'TRADER') {
        query.role = roleFilter;
      }

      // Prioritize users with the most referrals, then earliest waitlist position
      const batch = await WaitlistEntry.find(query)
        .sort({ referralsCount: -1, position: 1 })
        .limit(count);

      if (batch.length === 0) {
        return NextResponse.json({
          success: true,
          invitedCount: 0,
          message: 'No waiting users match this filter.',
        });
      }

      let deliveredCount = 0;
      const now = new Date();
      for (const entry of batch) {
        const res = await sendWaitlistInviteEmail({
          to: entry.email,
          name: entry.name,
          role: entry.role,
        }).catch(() => ({ delivered: false }));
        if (res.delivered) deliveredCount++;
        entry.status = 'INVITED';
        entry.invitedAt = now;
        await entry.save();
      }

      return NextResponse.json({
        success: true,
        invitedCount: batch.length,
        deliveredCount,
        message: `Invited ${batch.length} ${batch.length === 1 ? 'person' : 'people'} (${deliveredCount} emails delivered).`,
      });
    }

    if (action === 'DELETE') {
      const entryId = String(body.entryId || '').trim();
      if (!entryId || !mongoose.Types.ObjectId.isValid(entryId)) {
        return NextResponse.json(
          { error: 'Valid waitlist entry ID is required.' },
          { status: 400 }
        );
      }
      await WaitlistEntry.findByIdAndDelete(entryId);
      return NextResponse.json({
        success: true,
        message: 'Removed entry from waitlist.',
      });
    }

    return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Waitlist admin action failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const GET = withAudit(handleGET);
export const POST = withAudit(handlePOST);
