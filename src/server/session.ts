import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface ActiveCoopSession {
  pid: number;
  port: number;
  localUrl: string;
  networkUrls: Array<{ label: string; url: string }>;
  title?: string;
  startedAt: string;
}

export const DEFAULT_SESSION_FILE = path.join(
  os.tmpdir(),
  'harness-input',
  'coop-session.json',
);

export async function writeSessionFile(
  session: ActiveCoopSession,
  sessionFile = DEFAULT_SESSION_FILE,
): Promise<void> {
  await fs.mkdir(path.dirname(sessionFile), { recursive: true });
  await fs.writeFile(sessionFile, JSON.stringify(session, null, 2), 'utf8');
}

export async function removeSessionFile(
  sessionFile = DEFAULT_SESSION_FILE,
): Promise<void> {
  try {
    await fs.unlink(sessionFile);
  } catch {
    // Already removed
  }
}

export async function getActiveSession(
  sessionFile = DEFAULT_SESSION_FILE,
): Promise<ActiveCoopSession | null> {
  let parsed: ActiveCoopSession;
  try {
    const raw = await fs.readFile(sessionFile, 'utf8');
    parsed = JSON.parse(raw) as ActiveCoopSession;
  } catch {
    return null;
  }

  try {
    const res = await fetch(`${parsed.localUrl}/api/info`, {
      signal: AbortSignal.timeout(1500),
    });
    if (res.ok) {
      return parsed;
    }
  } catch {
    // Stale session file
  }

  await removeSessionFile(sessionFile);
  return null;
}
