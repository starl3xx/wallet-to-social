/**
 * The Unstoppable Domains profile harvests stay off until UD agrees in writing.
 *
 * UD's terms (https://unstoppabledomains.com/terms, read 2026-12-21) forbid
 * retrieving data systematically to build a database without their written
 * permission. We asked on 2026-09-24 and have no answer on record (Linear
 * STA-13). That the endpoint needs no key, and answers from a home network, is
 * not permission.
 *
 * It lives in the scripts because the stop lived only in prose, and the prose
 * disagreed: `docs/OPERATIONS.md` went on saying "running from Jake's Mac", the
 * agents ran again from 2026-10-03 to 2026-10-14, and on 2026-12-21 a session
 * came within one command of installing them once more.
 *
 * When UD agrees, record the date and where the reply is kept in
 * `docs/OPERATIONS.md`, and set `UD_WRITTEN_PERMISSION` to that date: in the
 * shell for the Mac installer, which stores it for the agents, and as a GitHub
 * repository variable for the workflows.
 */
export function requireUdPermission(): void {
  const granted = process.env.UD_WRITTEN_PERMISSION ?? '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(granted)) return;
  console.error(
    'Refused: Unstoppable Domains has not agreed to this harvest. Its terms ' +
      'forbid systematic retrieval without written permission (Linear STA-13). ' +
      'See scripts/ud-permission.ts.'
  );
  process.exit(1);
}
