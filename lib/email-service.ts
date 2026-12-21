import { supabase } from '@/lib/supabase';

/**
 * Email is sent by the `send-email` Supabase Edge Function, which holds the
 * Resend API key as a server secret. The app never sees the key, and the
 * server decides who receives each email.
 */

export interface EmailResult {
  ok: boolean;
  id?: string;
  /** e.g. 'resend_test_mode', 'email_not_configured', 'resend_error' */
  code?: string;
  message?: string;
  skipped?: string;
}

async function invoke(body: Record<string, unknown>): Promise<EmailResult> {
  try {
    const { data, error } = await supabase.functions.invoke('send-email', { body });
    if (error) {
      let message = error.message;
      try {
        const ctx = (error as { context?: Response }).context;
        if (ctx && typeof ctx.json === 'function') {
          const payload = await ctx.json();
          message = payload?.error ?? payload?.message ?? message;
        }
      } catch {
        // keep original message
      }
      return { ok: false, code: 'request_failed', message };
    }
    return (data as EmailResult) ?? { ok: false, message: 'Empty response' };
  } catch (err) {
    return { ok: false, code: 'network_error', message: String(err) };
  }
}

/** Email the person on a pending invitation from your family. */
export function sendFamilyInviteEmail(invitationId: string) {
  return invoke({ kind: 'invite', invitationId });
}

/** Email members of your family (everyone else, or one member). Plain text only. */
export function sendFamilyEmail(params: {
  title: string;
  message: string;
  tone?: 'alert' | 'info' | 'success' | 'neutral';
  targetId?: string | null;
  includeSelf?: boolean;
}) {
  return invoke({ kind: 'family', ...params });
}

// ---- Helpers kept with their old names so existing callers keep working ----

export function sendEmergencyEmailToFamily(
  _familyId: string,
  _senderId: string,
  senderName: string,
  alertTitle: string,
  alertBody: string
) {
  return sendFamilyEmail({ title: `🚨 ${alertTitle} from ${senderName}`, message: alertBody, tone: 'alert' });
}

export function sendRingUserEmail(_familyId: string, _senderId: string, senderName: string, targetId?: string | null) {
  return sendFamilyEmail({
    title: `🔔 ${senderName} is ringing you`,
    message: `${senderName} sent a ring alert. Open FamilyHub to respond.`,
    tone: 'info',
    targetId: targetId ?? null,
  });
}

export function sendMotorEmail(
  _familyId: string,
  senderName: string,
  action: 'start' | 'stop' | 'expire',
  tank: 'top' | 'down',
  durationMinutes?: number
) {
  const tankTitle = tank === 'top' ? 'Top Tank' : 'Down Tank';
  const map = {
    start: { title: `💧 ${tankTitle} motor started`, message: `${senderName} turned ON the ${tankTitle} motor for ${durationMinutes ?? 30} minutes.`, tone: 'info' as const },
    stop: { title: `⏹️ ${tankTitle} motor stopped`, message: `${senderName} turned OFF the ${tankTitle} motor.`, tone: 'neutral' as const },
    expire: { title: `⚠️ ${tankTitle} motor timer expired`, message: `The ${tankTitle} motor timer finished. Please turn off the motor.`, tone: 'alert' as const },
  };
  return sendFamilyEmail({ ...map[action], includeSelf: action === 'expire' });
}

export function sendTimerAlarmEmail(_familyId: string, alarmTitle: string, senderName: string) {
  return sendFamilyEmail({
    title: `⏰ "${alarmTitle}" timer completed`,
    message: `The timer for "${alarmTitle}" set by ${senderName} has completed.`,
    tone: 'info',
    includeSelf: true,
  });
}
