// @ts-nocheck — Deno runtime (Supabase Edge Functions)
import { withSupabase } from 'npm:@supabase/server';

/**
 * send-email — the only place the Resend API key is used.
 *
 * Requires a signed-in user. Recipients are always resolved here on the server:
 *  - kind "invite": the email on a pending invitation from the caller's family
 *  - kind "family": members of the caller's own family (optionally one member)
 * The HTML is built here from plain text, so callers can't send arbitrary content.
 */

const FROM = Deno.env.get('RESEND_FROM') ?? 'FamilyHub <onboarding@resend.dev>';
const APP_URL = (Deno.env.get('APP_URL') ?? 'https://familyhub.aashisrijal.com.np').replace(/\/$/, '');

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ACCENTS: Record<string, string> = {
  alert: '#ef4444',
  info: '#2563eb',
  success: '#16a34a',
  neutral: '#64748b',
};

function layout(title: string, bodyHtml: string, accent: string) {
  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;padding:28px;background:#f8fafc;border-radius:14px;border:1px solid #e2e8f0;">
    <h1 style="margin:0 0 16px;font-size:21px;color:${accent};">${esc(title)}</h1>
    <div style="background:#ffffff;border-radius:10px;padding:20px;border-left:4px solid ${accent};color:#334155;font-size:15px;line-height:22px;">
      ${bodyHtml}
    </div>
    <p style="color:#94a3b8;font-size:12px;margin-top:22px;border-top:1px solid #e2e8f0;padding-top:14px;">
      Sent by FamilyHub because you're a member of a family on FamilyHub.
    </p>
  </div>`;
}

async function sendViaResend(to: string[], subject: string, html: string, text: string) {
  const apiKey = Deno.env.get('RESEND_API_KEY');
  if (!apiKey) return { ok: false, status: 503, code: 'email_not_configured', message: 'Email is not configured on the server.' };

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: FROM, to, subject, html, text }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.ok) return { ok: true, status: 200, id: data.id };

  const message = String(data?.message ?? 'Resend rejected the email.');
  const testMode = /testing emails|verify a domain/i.test(message);
  return {
    ok: false,
    status: 502,
    code: testMode ? 'resend_test_mode' : 'resend_error',
    message: testMode
      ? 'Resend is in test mode and can only email the account owner. Verify a domain in Resend to email anyone.'
      : message,
  };
}

export default {
  fetch: withSupabase({ auth: 'user' }, async (req, ctx) => {
    if (req.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405 });

    const userId = ctx.userClaims?.id;
    if (!userId) return Response.json({ error: 'Not signed in' }, { status: 401 });

    let body: any;
    try {
      body = await req.json();
    } catch {
      return Response.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const admin = ctx.supabaseAdmin;
    const { data: me } = await admin.from('profiles').select('id, display_name, family_id').eq('id', userId).maybeSingle();
    if (!me) return Response.json({ error: 'Profile not found' }, { status: 404 });

    // ---------------- Invitation email ----------------
    if (body?.kind === 'invite') {
      const { data: inv } = await admin
        .from('family_invitations')
        .select('id, family_id, family_name, invited_email, inviter_name, status')
        .eq('id', body.invitationId)
        .maybeSingle();
      if (!inv || inv.family_id !== me.family_id) {
        return Response.json({ error: 'Invitation not found' }, { status: 404 });
      }
      if (inv.status !== 'pending') {
        return Response.json({ error: 'This invitation is no longer pending' }, { status: 409 });
      }
      const { data: fam } = await admin.from('families').select('code').eq('id', inv.family_id).maybeSingle();

      const title = `You're invited to join ${inv.family_name}`;
      const html = layout(
        title,
        `<p style="margin:0 0 16px;"><strong>${esc(inv.inviter_name)}</strong> invited you to their family on FamilyHub to share expenses, plan family tasks and keep in touch.</p>
         <p style="margin:0 0 6px;color:#64748b;font-size:13px;text-align:center;">Your family code</p>
         <p style="margin:0 0 16px;font-size:30px;letter-spacing:6px;font-weight:700;color:#1a6bb0;text-align:center;">${esc(fam?.code ?? '')}</p>
         <p style="margin:0 0 18px;text-align:center;">
           <a href="${APP_URL}" style="display:inline-block;background:#1a6bb0;color:#ffffff;text-decoration:none;font-weight:700;padding:12px 26px;border-radius:10px;">Open FamilyHub</a>
         </p>
         <ol style="margin:0;padding-left:20px;">
           <li>Open <a href="${APP_URL}" style="color:#1a6bb0;">${esc(APP_URL.replace(/^https?:\/\//, ''))}</a> and sign in (or sign up) with <strong>${esc(inv.invited_email)}</strong>.</li>
           <li>Go to the <strong>Family</strong> tab and tap <strong>Accept</strong> on the invitation.</li>
           <li>Or choose <strong>Join with code</strong> and enter the code above.</li>
         </ol>`,
        ACCENTS.info
      );
      const result = await sendViaResend(
        [inv.invited_email],
        `${inv.inviter_name} invited you to join ${inv.family_name} on FamilyHub`,
        html,
        `${inv.inviter_name} invited you to join ${inv.family_name} on FamilyHub. Sign in with ${inv.invited_email} and accept in the Family tab, or join with code ${fam?.code ?? ''}.\n\nOpen FamilyHub: ${APP_URL}`
      );
      return Response.json(result);
    }

    // ---------------- Family notification email ----------------
    if (body?.kind === 'family') {
      if (!me.family_id) return Response.json({ error: 'You are not in a family' }, { status: 400 });
      const title = String(body.title ?? '').slice(0, 120).trim();
      const message = String(body.message ?? '').slice(0, 1000).trim();
      if (!title || !message) return Response.json({ error: 'title and message are required' }, { status: 400 });

      const { data: members } = await admin.from('profiles').select('id, email').eq('family_id', me.family_id);
      let targets = (members ?? []).filter((m) => m.email && m.email.includes('@'));
      if (body.targetId) targets = targets.filter((m) => m.id === body.targetId);
      else if (!body.includeSelf) targets = targets.filter((m) => m.id !== userId);
      if (targets.length === 0) return Response.json({ ok: true, status: 200, skipped: 'no recipients' });

      const accent = ACCENTS[body.tone] ?? ACCENTS.info;
      const html = layout(
        title,
        `<p style="margin:0 0 8px;color:#64748b;font-size:13px;">From ${esc(me.display_name)}</p><p style="margin:0 0 14px;">${esc(message)}</p><p style="margin:0;"><a href="${APP_URL}" style="color:#1a6bb0;font-weight:600;">Open FamilyHub →</a></p>`,
        accent
      );
      const result = await sendViaResend(
        targets.map((m) => m.email),
        `FamilyHub: ${title}`,
        html,
        `${title}\n\n${message}\n\nFrom ${me.display_name}\n\nOpen FamilyHub: ${APP_URL}`
      );
      return Response.json(result);
    }

    return Response.json({ error: 'Unknown kind' }, { status: 400 });
  }),
};
