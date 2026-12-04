#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openCanvasWindow } from '../server/browser.js';
import { startSketchServer } from '../server/server.js';
import {
  DEFAULT_SESSION_FILE,
  getActiveSession,
  removeSessionFile,
  writeSessionFile,
} from '../server/session.js';
import { loadInitialExcalidraw } from '../server/storage.js';

interface ParsedArgs {
  command: string;
  title?: string;
  from?: string;
  port: number;
  openBrowser: boolean;
  outputDir?: string;
  skillDir?: string;
  ops?: string;
  file?: string;
  note?: string;
  sessionFile: string;
}

function parseArgs(argv: string[]): ParsedArgs {
  const args = argv.slice(2);
  let command = 'sketch';
  let idx = 0;

  if (args[0] && !args[0].startsWith('-')) {
    command = args[0];
    idx = 1;
  }

  let title: string | undefined;
  let from: string | undefined;
  let port = 4343;
  let openBrowser = true;
  let outputDir: string | undefined;
  let skillDir: string | undefined;
  let ops: string | undefined;
  let file: string | undefined;
  let note: string | undefined;
  let sessionFile = DEFAULT_SESSION_FILE;

  for (; idx < args.length; idx++) {
    const arg = args[idx];
    if (arg === '--title' && args[idx + 1]) {
      title = args[++idx];
    } else if (arg === '--from' && args[idx + 1]) {
      from = args[++idx];
    } else if (arg === '--port' && args[idx + 1]) {
      const parsed = Number(args[++idx]);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535) {
        port = parsed;
      }
    } else if (arg === '--output-dir' && args[idx + 1]) {
      outputDir = args[++idx];
    } else if (arg === '--skill-dir' && args[idx + 1]) {
      skillDir = args[++idx];
    } else if (arg === '--ops' && args[idx + 1]) {
      ops = args[++idx];
    } else if (arg === '--file' && args[idx + 1]) {
      file = args[++idx];
    } else if (arg === '--note' && args[idx + 1]) {
      note = args[++idx];
    } else if (arg === '--session-file' && args[idx + 1]) {
      sessionFile = args[++idx]!;
    } else if (arg === '--no-open') {
      openBrowser = false;
    } else if (arg === '--help' || arg === '-h') {
      command = 'help';
    }
  }

  return {
    command,
    title,
    from,
    port,
    openBrowser,
    outputDir,
    skillDir,
    ops,
    file,
    note,
    sessionFile,
  };
}

function printHelp(): void {
  process.stderr.write(`sketch-input — Excalidraw & live tablet input for AI coding agents

Usage:
  sketch-input sketch [options]         One-shot blocking canvas (Cmd+Enter to send)
  sketch-input open [options]           Start persistent co-op canvas (stays open)
  sketch-input read                     Capture live PNG + scene summary from co-op canvas
  sketch-input mutate --ops '<json>'    Draw/update/remove elements live on co-op canvas
  sketch-input close                    Close active co-op canvas session
  sketch-input install-skill            Install /sketch and /sketch-coop skills

Options (sketch / open):
  --title <text>        Optional title shown in the canvas header
  --from <file>         Load an existing .excalidraw file to iterate on
  --port <number>       Preferred port (default: 4343, falls back to free port if busy)
  --output-dir <path>   Directory for saved PNG/.excalidraw files (default: /tmp/harness-input)
  --no-open             Do not automatically open the standalone window

Options (mutate):
  --ops <json>          JSON array of CoopOp objects (addBox, addArrow, addText, update, remove, clear)
  --file <path>         Read ops JSON array from file (or pipe JSON via stdin)
  --note <text>         Optional note to update in the canvas bottom bar
`);
}

async function runInstallSkill(customDir?: string): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, '..', '..');
  const skillsRoot = customDir ?? path.join(os.homedir(), '.agents', 'skills');

  for (const name of ['sketch', 'sketch-coop']) {
    const sourceSkill = path.join(repoRoot, 'skills', name, 'SKILL.md');
    const targetDir = path.join(skillsRoot, name);
    const targetSkill = path.join(targetDir, 'SKILL.md');
    const content = await fs.readFile(sourceSkill, 'utf8');
    await fs.mkdir(targetDir, { recursive: true });
    await fs.writeFile(targetSkill, content, 'utf8');
    process.stdout.write(`Installed /${name} skill to ${targetSkill}\n`);
  }
}

async function runSketch(opts: ParsedArgs): Promise<void> {
  let initialElements = undefined;
  let initialFiles = undefined;

  if (opts.from) {
    const loaded = await loadInitialExcalidraw(opts.from);
    initialElements = loaded.elements;
    initialFiles = loaded.files;
  }

  const running = await startSketchServer({
    mode: 'oneshot',
    port: opts.port,
    title: opts.title,
    outputDir: opts.outputDir,
    initialElements,
    initialFiles,
  });

  process.stderr.write(`[sketch-input] Canvas ready: ${running.localUrl}\n`);
  for (const net of running.networkUrls) {
    process.stderr.write(`[sketch-input] ${net.label} (iPad/Boox): ${net.url}\n`);
  }
  process.stderr.write(`[sketch-input] Waiting for submission (Cmd+Enter in window)...\n`);

  if (opts.openBrowser) {
    openCanvasWindow(running.localUrl);
  }

  const onSignal = async () => {
    await running.close();
    process.exit(130);
  };

  process.once('SIGINT', () => void onSignal());
  process.once('SIGTERM', () => void onSignal());

  const outcome = await running.waitForOutcome();
  await new Promise((r) => setTimeout(r, 150));
  await running.close();

  if (outcome.status !== 'submitted') {
    process.stdout.write(JSON.stringify({ status: outcome.status }) + '\n');
    process.exit(1);
  }

  process.stdout.write(
    JSON.stringify(
      {
        status: 'submitted',
        pngPath: outcome.result.pngPath,
        excalidrawPath: outcome.result.excalidrawPath,
        note: outcome.result.note,
        textLabels: outcome.result.textLabels,
      },
      null,
      2,
    ) + '\n',
  );
  process.exit(0);
}

async function runCoopDaemon(opts: ParsedArgs): Promise<void> {
  let initialElements = undefined;
  let initialFiles = undefined;

  if (opts.from) {
    const loaded = await loadInitialExcalidraw(opts.from);
    initialElements = loaded.elements;
    initialFiles = loaded.files;
  }

  const running = await startSketchServer({
    mode: 'coop',
    port: opts.port,
    title: opts.title,
    outputDir: opts.outputDir,
    initialElements,
    initialFiles,
  });

  await writeSessionFile(
    {
      pid: process.pid,
      port: running.port,
      localUrl: running.localUrl,
      networkUrls: running.networkUrls.map(({ label, url }) => ({ label, url })),
      title: opts.title,
      startedAt: new Date().toISOString(),
    },
    opts.sessionFile,
  );

  const cleanup = async () => {
    await removeSessionFile(opts.sessionFile);
    await running.close();
    process.exit(0);
  };

  process.once('SIGINT', () => void cleanup());
  process.once('SIGTERM', () => void cleanup());

  await running.waitForOutcome();
  await new Promise((r) => setTimeout(r, 150));
  await cleanup();
}

async function runOpen(opts: ParsedArgs): Promise<void> {
  const existing = await getActiveSession(opts.sessionFile);
  if (existing) {
    if (opts.openBrowser) {
      openCanvasWindow(existing.localUrl);
    }
    process.stdout.write(
      JSON.stringify({ status: 'open', reused: true, ...existing }, null, 2) + '\n',
    );
    return;
  }

  const cliEntry = fileURLToPath(import.meta.url);
  const childArgs = [cliEntry, '_daemon', '--port', String(opts.port), '--session-file', opts.sessionFile];
  if (opts.title) childArgs.push('--title', opts.title);
  if (opts.from) childArgs.push('--from', opts.from);
  if (opts.outputDir) childArgs.push('--output-dir', opts.outputDir);

  const child = spawn(process.execPath, childArgs, {
    detached: true,
    stdio: 'ignore',
  });
  child.unref();

  // Wait up to 5 seconds for daemon session file to become live
  const deadline = Date.now() + 5000;
  let session = null;
  while (Date.now() < deadline) {
    session = await getActiveSession(opts.sessionFile);
    if (session) break;
    await new Promise((r) => setTimeout(r, 120));
  }

  if (!session) {
    throw new Error('Timed out waiting for co-op canvas daemon to start');
  }

  if (opts.openBrowser) {
    openCanvasWindow(session.localUrl);
  }

  process.stdout.write(
    JSON.stringify({ status: 'open', reused: false, ...session }, null, 2) + '\n',
  );
}

async function runRead(opts: ParsedArgs): Promise<void> {
  const session = await getActiveSession(opts.sessionFile);
  if (!session) {
    throw new Error('No active co-op session. Run "sketch-input open" first.');
  }

  const res = await fetch(`${session.localUrl}/api/snapshot`, { method: 'POST' });
  if (!res.ok) {
    throw new Error(`Snapshot failed with HTTP ${res.status}`);
  }
  const data = await res.json();
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

async function readStdinText(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function runMutate(opts: ParsedArgs): Promise<void> {
  const session = await getActiveSession(opts.sessionFile);
  if (!session) {
    throw new Error('No active co-op session. Run "sketch-input open" first.');
  }

  let rawOps = opts.ops;
  if (!rawOps && opts.file) {
    rawOps = await fs.readFile(opts.file, 'utf8');
  }
  if (!rawOps && !process.stdin.isTTY) {
    rawOps = (await readStdinText()).trim();
  }

  const parsedOps = rawOps ? JSON.parse(rawOps) : [];
  const ops = Array.isArray(parsedOps) ? parsedOps : parsedOps.ops;
  if (!Array.isArray(ops)) {
    throw new Error('Expected a JSON array of operations via --ops, --file, or stdin');
  }

  const res = await fetch(`${session.localUrl}/api/mutate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ops, note: opts.note }),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Mutate failed (HTTP ${res.status}): ${errText}`);
  }

  const data = await res.json();
  process.stdout.write(JSON.stringify(data, null, 2) + '\n');
}

async function runClose(opts: ParsedArgs): Promise<void> {
  const session = await getActiveSession(opts.sessionFile);
  if (!session) {
    process.stdout.write(JSON.stringify({ status: 'closed', alreadyClosed: true }) + '\n');
    return;
  }

  try {
    await fetch(`${session.localUrl}/api/close`, { method: 'POST' });
  } catch {
    // Daemon may have already exited
  }
  await removeSessionFile(opts.sessionFile);
  process.stdout.write(JSON.stringify({ status: 'closed', alreadyClosed: false }) + '\n');
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv);

  if (opts.command === 'help') {
    printHelp();
    return;
  }

  if (opts.command === 'install-skill') {
    await runInstallSkill(opts.skillDir);
    return;
  }

  if (opts.command === 'sketch') {
    await runSketch(opts);
    return;
  }

  if (opts.command === '_daemon') {
    await runCoopDaemon(opts);
    return;
  }

  if (opts.command === 'open') {
    await runOpen(opts);
    return;
  }

  if (opts.command === 'read') {
    await runRead(opts);
    return;
  }

  if (opts.command === 'mutate') {
    await runMutate(opts);
    return;
  }

  if (opts.command === 'close') {
    await runClose(opts);
    return;
  }

  process.stderr.write(`Unknown command: ${opts.command}\n`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  process.stderr.write(
    `[sketch-input] Error: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
