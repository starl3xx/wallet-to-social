import { Resend } from 'resend';
import { createHmac, timingSafeEqual } from 'crypto';
import { getSiteUrl, MAILING_ADDRESS } from '@/lib/site-url';

// Initialize Resend with API key
const resendApiKey = process.env.RESEND_API_KEY;
const resend = resendApiKey ? new Resend(resendApiKey) : null;

const FROM_EMAIL = 'walletlink.social <noreply@walletlink.social>';

/**
 * Where operator alerts go: the shared inbox, which reaches the owner. Not a
 * customer address, so nothing sent there is lifecycle mail.
 */
export const OPS_ALERT_TO = 'help@walletlink.social';

/**
 * How long an operator alert may take before it counts as failed. The mail
 * client has no timeout of its own, and a send that hangs would otherwise hold
 * the cron that called it until the platform kills it, with the alert's claim
 * taken and nothing sent.
 */
export const OPS_ALERT_TIMEOUT_MS = 10_000;

/**
 * `work`, or `onTimeout` once `ms` have passed, whichever comes first. The
 * work is not cancelled, only no longer waited for.
 */
export async function withTimeout<T>(
  work: Promise<T>,
  ms: number,
  onTimeout: T
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(onTimeout), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send one operator alert: plain text to `OPS_ALERT_TO`, from the same sender
 * and the same Resend client as every other message here.
 *
 * No unsubscribe link and no opt-out check, because it goes to our own inbox;
 * those rules protect customers and there is none on the other end. Callers
 * decide when to send and how often (lib/ops-alerts.ts dedupes in the
 * database). Never throws, and never waits more than `OPS_ALERT_TIMEOUT_MS`:
 * an alert that fails or times out is reported in the result, and the caller
 * logs it and carries on.
 */
export async function sendOpsAlert(
  subject: string,
  text: string
): Promise<{ success: boolean; error?: string }> {
  if (!resend) {
    return { success: false, error: 'Email service not configured' };
  }
  try {
    const { error } = await withTimeout(
      resend.emails.send({
        from: FROM_EMAIL,
        to: OPS_ALERT_TO,
        subject,
        text,
      }),
      OPS_ALERT_TIMEOUT_MS,
      {
        data: null,
        error: { message: 'timed out', name: 'application_error' },
      } as Awaited<ReturnType<typeof resend.emails.send>>
    );
    if (error) return { success: false, error: error.message };
    return { success: true };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * The words around the sign-in button, which differ by why the link was sent.
 *
 * A link someone asked for says "you asked for this, ignore it otherwise". A
 * link sent because a purchase just landed on the address must say the
 * opposite: most buyers are signed out at checkout, this mail is their only
 * way into the credited account, and "ignore this if you didn't request it"
 * invites them to throw away the thing they paid for.
 */
interface MagicLinkCopy {
  subject: string;
  intro: string;
  button: string;
  footnote: string;
}

const SIGN_IN_COPY: MagicLinkCopy = {
  subject: 'Sign in to walletlink.social',
  intro:
    'Click the button below to sign in to your account. This link will expire in 15 minutes.',
  button: 'Sign in',
  footnote: 'If you didn’t request this email, you can safely ignore it.',
};

function purchaseCopy(packName: string, matches: number): MagicLinkCopy {
  return {
    subject: `Your ${packName} pack is ready on walletlink.social`,
    intro: `Thanks for your purchase. ${matches.toLocaleString()} matches are on the account for this email address. Sign in to use them. This link will expire in 15 minutes, and you can request another from the site at any time.`,
    button: 'Sign in to use your credits',
    footnote:
      'You’re receiving this because a pack was bought for this address. If that wasn’t you, write to help@walletlink.social.',
  };
}

/**
 * Send a magic link email for authentication
 */
export async function sendMagicLink(
  email: string,
  token: string,
  returnPath?: string
): Promise<{ success: boolean; error?: string }> {
  return sendLinkEmail(email, token, SIGN_IN_COPY, returnPath);
}

/**
 * The sign-in link that follows a pack purchase. Same token, same route,
 * different words: see MagicLinkCopy.
 */
export async function sendPurchaseSignInLink(
  email: string,
  token: string,
  pack: { name: string; matches: number }
): Promise<{ success: boolean; error?: string }> {
  return sendLinkEmail(email, token, purchaseCopy(pack.name, pack.matches));
}

const LINK_NOT_SENT =
  'We could not send a sign-in link to that address. Check it and try again.';

async function sendLinkEmail(
  email: string,
  token: string,
  copy: MagicLinkCopy,
  returnPath?: string
): Promise<{ success: boolean; error?: string }> {
  if (!resend) {
    console.error('Resend not configured - RESEND_API_KEY missing');
    return { success: false, error: 'Email service not configured' };
  }

  // Resolved per call rather than at module load: a module-level constant is
  // captured when the lambda cold-starts, which hides any later env change.
  //
  // `next` is present only when a caller passed a path that
  // `isAllowedReturnPath` accepted, and `/api/auth/verify` checks it again
  // before acting on it. Two checks rather than one because the value survives
  // a round trip through a mailbox, and only the check on the way back is the
  // one an attacker has to get past.
  const next = returnPath ? `&next=${encodeURIComponent(returnPath)}` : '';
  const magicLink = `${getSiteUrl()}/api/auth/verify?token=${token}${next}`;

  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: email,
      subject: copy.subject,
      html: getMagicLinkEmailHtml(magicLink, copy),
      text: getMagicLinkEmailText(magicLink, copy),
    });

    // The provider's own message stays in the log. `/api/auth/send-magic-link`
    // shows `error` to the person signing in, and Resend's text ("Invalid `to`
    // field...") is written for a developer, with backticks the modal renders
    // as stray accents.
    if (error) {
      console.error('Resend error:', error);
      return { success: false, error: LINK_NOT_SENT };
    }

    return { success: true };
  } catch (error) {
    console.error('Failed to send magic link:', error);
    return { success: false, error: LINK_NOT_SENT };
  }
}

/**
 * Check if Resend is configured
 */
export function isEmailConfigured(): boolean {
  return !!process.env.RESEND_API_KEY;
}

// ============================================================================
// Lifecycle mail (marketing/announcement, distinct from transactional above)
// ============================================================================

/**
 * The unsubscribe link is stateless: the address plus an HMAC over it, so the
 * endpoint can verify without a token table. The secret is its own env var
 * rather than a reuse, so rotating it invalidates only unsubscribe links.
 */
function unsubscribeSecret(): string | null {
  return process.env.EMAIL_UNSUBSCRIBE_SECRET || null;
}

function signEmail(email: string, secret: string): string {
  return createHmac('sha256', secret).update(email.toLowerCase()).digest('hex');
}

export function unsubscribeUrl(email: string): string | null {
  const secret = unsubscribeSecret();
  if (!secret) return null;
  const e = Buffer.from(email.toLowerCase()).toString('base64url');
  return `${getSiteUrl()}/api/email/unsubscribe?e=${e}&t=${signEmail(email, secret)}`;
}

/** Verify an unsubscribe link's pair; returns the email or null. */
export function verifyUnsubscribeToken(
  encodedEmail: string,
  token: string
): string | null {
  const secret = unsubscribeSecret();
  if (!secret) return null;
  let email: string;
  try {
    email = Buffer.from(encodedEmail, 'base64url').toString('utf8');
  } catch {
    return null;
  }
  if (!email.includes('@')) return null;
  const expected = signEmail(email, secret);
  const a = Buffer.from(expected);
  const b = Buffer.from(token);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return email.toLowerCase();
}

export interface LifecycleEmailContent {
  subject: string;
  /** Paragraphs of plain text; rendered as the email body in order. */
  paragraphs: string[];
  button: { label: string; url: string };
  /** One muted line under the button, e.g. why they are receiving this. */
  footnote: string;
}

/**
 * Send one lifecycle email. Refuses to send without the unsubscribe secret:
 * lifecycle mail with no working unsubscribe is not a degraded send, it is a
 * send we must not make. Callers check `users.email_opt_out` before calling;
 * this function adds the link and the List-Unsubscribe headers.
 */
export async function sendLifecycleEmail(
  email: string,
  content: LifecycleEmailContent
): Promise<{ success: boolean; error?: string }> {
  if (!resend) {
    console.error('Resend not configured - RESEND_API_KEY missing');
    return { success: false, error: 'Email service not configured' };
  }
  const unsub = unsubscribeUrl(email);
  if (!unsub) {
    console.error('EMAIL_UNSUBSCRIBE_SECRET missing: lifecycle send refused');
    return { success: false, error: 'Unsubscribe secret not configured' };
  }

  try {
    const { error } = await resend.emails.send({
      from: FROM_EMAIL,
      to: email,
      replyTo: 'help@walletlink.social',
      subject: content.subject,
      html: getLifecycleEmailHtml(content, unsub),
      text: getLifecycleEmailText(content, unsub),
      headers: {
        'List-Unsubscribe': `<${unsub}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    if (error) {
      console.error('Resend error:', error);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (error) {
    console.error('Failed to send lifecycle email:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Send one plain-text lifecycle email, with no template around it.
 *
 * `sendLifecycleEmail` above renders the branded HTML: a heading, a button, a
 * footnote, a signature block. That is right for a campaign and wrong for a
 * note from a person, which is what this is for. A "I wanted to check in on
 * your experience" message arriving inside marketing chrome answers its own
 * question before the reader gets to it.
 *
 * ## Still lifecycle mail, so still every lifecycle rule
 *
 * Plain does not mean exempt. It refuses without the unsubscribe secret for
 * the same reason the templated sender does: lifecycle mail with no working
 * unsubscribe is not a degraded send, it is a send we must not make. Callers
 * check `users.email_opt_out` first, as they do for the templated one.
 *
 * The visible opt-out is one line rather than a footer, and the
 * `List-Unsubscribe` headers do the real work: they are what a mail client
 * offers as one-click, and they cost the message none of its tone.
 *
 * `bcc` is how a sent message survives. Mail sent by a script exists in
 * nobody's Sent folder, so without a copy there is no record a person can
 * audit later, only a ledger row saying it happened.
 */
export async function sendPlainEmail(options: {
  to: string;
  from: string;
  replyTo: string;
  subject: string;
  /** The message, exactly as written. No markup, no template. */
  text: string;
  bcc?: string;
}): Promise<{ success: boolean; error?: string }> {
  if (!resend) {
    console.error('Resend not configured - RESEND_API_KEY missing');
    return { success: false, error: 'Email service not configured' };
  }
  const unsub = unsubscribeUrl(options.to);
  if (!unsub) {
    console.error('EMAIL_UNSUBSCRIBE_SECRET missing: plain send refused');
    return { success: false, error: 'Unsubscribe secret not configured' };
  }

  try {
    const { error } = await resend.emails.send({
      from: options.from,
      to: options.to,
      bcc: options.bcc,
      replyTo: options.replyTo,
      subject: options.subject,
      // Text only. Passing no `html` is what keeps this a plain message in
      // every client rather than one that quietly renders as a styled one.
      text: `${options.text}\n\nNo more emails like this: ${unsub}\n\n${MAILING_ADDRESS}`,
      headers: {
        'List-Unsubscribe': `<${unsub}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    if (error) {
      console.error('Resend error:', error);
      return { success: false, error: error.message };
    }
    return { success: true };
  } catch (error) {
    console.error('Failed to send plain email:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/** Keep caller text and query strings intact when rendered in HTML. */
function escapeEmail(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function inlineMarkup(p: string): string {
  return escapeEmail(p)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>');
}

function stripMarkup(p: string): string {
  return p.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1');
}

// Keep the essential styles inline. The media rules are enhancements for
// clients that retain a head. The PNG is decorative, so blocking remote
// images never removes the name or the action.
function emailLayout(
  content: LifecycleEmailContent,
  footer: { unsubscribe: string } | { fallback: string }
) {
  const subject = escapeEmail(content.subject);
  const paragraphs = content.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:16px;line-height:1.55;">${inlineMarkup(p)}</p>`
    )
    .join('\n');
  const linkStyle = 'color:inherit;text-decoration:underline;';
  const details =
    'unsubscribe' in footer
      ? `<a href="${escapeEmail(footer.unsubscribe)}" style="${linkStyle}">Unsubscribe from emails like this</a>`
      : `If the button doesn’t work, copy and paste this link into your browser:<br>
       <a href="${escapeEmail(footer.fallback)}" style="${linkStyle}word-break:break-all;">${escapeEmail(footer.fallback)}</a>`;
  return `
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light dark">
  <title>${subject}</title>
  <style>
    @media (max-width: 480px) {
      .frame { padding:16px 10px !important; }
      .letter { padding:22px 16px !important; }
    }
    @media (prefers-color-scheme: dark) {
      .frame { background-color:#0a0a0c !important; }
      .letter { background-color:#0a0a0c !important; color:#f9fafd !important; border-color:#68696c !important; }
      .brand { color:#8585ff !important; }
      .quiet { color:#a0a0a4 !important; border-color:#68696c !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;">
  <div class="frame" style="padding:32px 16px;background-color:#f6f6fa;">
    <!--[if mso]><table role="presentation" align="center" width="560"><tr><td><![endif]-->
    <div class="letter" style="box-sizing:border-box;max-width:560px;margin:0 auto;padding:36px;background-color:#ffffff;color:#0a0a0c;border:1px solid #e4e5e9;border-radius:14px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;overflow-wrap:anywhere;">
      <table role="presentation" border="0" cellpadding="0" cellspacing="0">
        <tr>
          <td width="40" valign="middle"><img src="https://walletlink.social/favicon-32.png" alt="" width="32" height="32" style="display:block;border:0;"></td>
          <td valign="middle" style="font-size:21px;font-weight:600;letter-spacing:-0.5px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;"><span class="brand" style="color:#4131b0;">walletlink</span><span class="quiet" style="color:#68696c;">.social</span></td>
        </tr>
      </table>
      <h1 style="margin:24px 0 16px;font-size:24px;line-height:1.2;font-weight:600;letter-spacing:-0.5px;">${subject}</h1>
      ${paragraphs}
      <table role="presentation" border="0" cellpadding="0" cellspacing="0">
        <tr><td bgcolor="#4131b0" style="border-radius:999px;mso-padding-alt:13px 22px;">
          <a href="${escapeEmail(content.button.url)}" style="display:inline-block;padding:13px 22px;border-radius:999px;background-color:#4131b0;color:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Arial,sans-serif;font-weight:600;font-size:16px;line-height:20px;text-decoration:none;">${escapeEmail(content.button.label)}</a>
        </td></tr>
      </table>
      <div class="quiet" style="margin-top:24px;padding-top:16px;border-top:1px solid #e4e5e9;font-size:14px;line-height:1.5;color:#68696c;">
        <p style="margin:0 0 8px;">${escapeEmail(content.footnote)}</p>
        ${details}
        <p style="margin:12px 0 0;">${escapeEmail(MAILING_ADDRESS)}</p>
      </div>
    </div>
    <!--[if mso]></td></tr></table><![endif]-->
  </div>
</body>
</html>`.trim();
}

export function getLifecycleEmailHtml(
  content: LifecycleEmailContent,
  unsub: string
) {
  return emailLayout(content, { unsubscribe: unsub });
}

function getLifecycleEmailText(
  content: LifecycleEmailContent,
  unsub: string
): string {
  return `
${content.subject}

${content.paragraphs.map(stripMarkup).join('\n\n')}

${content.button.label}: ${content.button.url}

${content.footnote}

---
walletlink.social: turn your wallet list into Twitter handles and Farcaster profiles
${MAILING_ADDRESS}
Unsubscribe from emails like this: ${unsub}
`.trim();
}

export function getMagicLinkEmailHtml(
  magicLink: string,
  copy: MagicLinkCopy = SIGN_IN_COPY
) {
  return emailLayout(
    {
      subject: copy.subject,
      paragraphs: [copy.intro],
      button: { label: copy.button, url: magicLink },
      footnote: copy.footnote,
    },
    { fallback: magicLink }
  );
}

/**
 * Plain text email template for magic link
 */
function getMagicLinkEmailText(magicLink: string, copy: MagicLinkCopy): string {
  return `
${copy.subject}

${copy.intro}

${magicLink}

${copy.footnote}

---
walletlink.social: turn your wallet list into Twitter handles and Farcaster profiles
${MAILING_ADDRESS}
`.trim();
}
