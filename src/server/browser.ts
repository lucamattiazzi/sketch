import { spawn } from 'node:child_process';
import fs from 'node:fs';

const MAC_CHROMIUM_BINARIES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Arc.app/Contents/MacOS/Arc',
];

const LINUX_CHROMIUM_BINARIES = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/brave-browser',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
  '/usr/bin/microsoft-edge',
];

function findChromiumBinary(): string | null {
  const candidates =
    process.platform === 'darwin'
      ? MAC_CHROMIUM_BINARIES
      : process.platform === 'linux'
        ? LINUX_CHROMIUM_BINARIES
        : [];

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

/**
 * Opens the canvas in a standalone chromeless window (`--app` mode) when a
 * Chromium-based browser is available, falling back to the OS default browser.
 */
export function openCanvasWindow(url: string): void {
  const chromium = findChromiumBinary();

  try {
    if (chromium) {
      const child = spawn(chromium, [`--app=${url}`, '--window-size=1200,820'], {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();
      return;
    }

    const platform = process.platform;
    const cmd = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open';
    const cmdArgs = platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const child = spawn(cmd, cmdArgs, {
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch {
    // Non-fatal: URL is still printed to stderr
  }
}
