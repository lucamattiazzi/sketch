#!/usr/bin/env node
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSketchServer } from '../server/server.js';
import { loadInitialExcalidraw } from '../server/storage.js';

interface ParsedArgs {
  command: string;
  title?: string;
  from?: string;
  port: number;
  openBrowser: boolean;
  outputDir?: string;
  skillDir?: string;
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
    } else if (arg === '--no-open') {
      openBrowser = false;
    } else if (arg === '--help' || arg === '-h') {
      command = 'help';
    }
  }

  return { command, title, from, port, openBrowser, outputDir, skillDir };
}

function openUrlInBrowser(url: string): void {
  const platform = process.platform;
  const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open';
  const cmdArgs = platform === 'win32' ? ['/c', 'start', '', url] : [url];

  try {
    const child = spawn(cmd, cmdArgs, {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch {
    // Non-fatal: URL is still printed to stderr
  }
}

function printHelp(): void {
  process.stderr.write(`harness-input — Excalidraw visual & pen input for AI coding agents

Usage:
  harness-input sketch [options]        Open Excalidraw canvas and wait for submission
  harness-input install-skill [options] Install /sketch skill into ~/.agents/skills/sketch

Options (sketch):
  --title <text>        Optional title shown in the canvas header
  --from <file>         Load an existing .excalidraw file to iterate on
  --port <number>       Preferred port (default: 4343, falls back to free port if busy)
  --output-dir <path>   Directory for saved PNG/.excalidraw files (default: /tmp/harness-input)
  --no-open             Do not automatically open the browser

Options (install-skill):
  --skill-dir <path>    Target skill directory (default: ~/.agents/skills/sketch)
`);
}

async function runInstallSkill(customDir?: string): Promise<void> {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(here, '..', '..');
  const sourceSkill = path.join(repoRoot, 'skills', 'sketch', 'SKILL.md');

  const targetDir = customDir ?? path.join(os.homedir(), '.agents', 'skills', 'sketch');
  const targetSkill = path.join(targetDir, 'SKILL.md');

  const content = await fs.readFile(sourceSkill, 'utf8');

  await fs.mkdir(targetDir, { recursive: true });
  await fs.writeFile(targetSkill, content, 'utf8');

  process.stdout.write(`Installed /sketch skill to ${targetSkill}\n`);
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
    port: opts.port,
    title: opts.title,
    outputDir: opts.outputDir,
    initialElements,
    initialFiles,
  });

  process.stderr.write(`[harness-input] Canvas ready: ${running.localUrl}\n`);
  for (const net of running.networkUrls) {
    process.stderr.write(`[harness-input] ${net.label} (iPad/Boox): ${net.url}\n`);
  }
  process.stderr.write(`[harness-input] Waiting for submission (Cmd+Enter in browser)...\n`);

  if (opts.openBrowser) {
    openUrlInBrowser(running.localUrl);
  }

  const onSignal = async () => {
    await running.close();
    process.exit(130);
  };

  process.once('SIGINT', () => void onSignal());
  process.once('SIGTERM', () => void onSignal());

  const outcome = await running.waitForOutcome();
  // Brief grace period so the browser receives the HTTP response & WS done message
  await new Promise((r) => setTimeout(r, 150));
  await running.close();

  if (outcome.status === 'cancelled') {
    process.stdout.write(JSON.stringify({ status: 'cancelled' }) + '\n');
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

  process.stderr.write(`Unknown command: ${opts.command}\n`);
  printHelp();
  process.exit(1);
}

main().catch((err) => {
  process.stderr.write(`[harness-input] Error: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
