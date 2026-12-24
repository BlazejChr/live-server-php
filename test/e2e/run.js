'use strict';

// Installs the packaged extension in a separate VS Code and runs suite.js inside it.
// Usage: node test/e2e/run.js <VS Code folder> <project folder>
// Replaces index.php, visit.php, visits.txt and css/style.css in the project folder.
// Needs a real XAMPP. E2E_BROWSER can be a path to a browser other than the default one.

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const [vscodeFolder, project] = process.argv.slice(2);
const isWindows = process.platform === 'win32';
const editor = path.join(vscodeFolder, isWindows ? 'Code.exe' : 'code');
const cli = path.join(vscodeFolder, 'bin', isWindows ? 'code.cmd' : 'code');
const vsix = path.resolve(__dirname, `../../dist/live-server-php-${process.platform}-x64.vsix`);

fs.mkdirSync(project, { recursive: true });
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'live-server-php-e2e-'));
const profile = [`--user-data-dir=${path.join(work, 'user')}`, `--extensions-dir=${path.join(work, 'extensions')}`];
const settings = path.join(work, 'user', 'User', 'settings.json');
fs.mkdirSync(path.dirname(settings), { recursive: true });
fs.writeFileSync(
  settings,
  JSON.stringify({
    'telemetry.telemetryLevel': 'off',
    'update.mode': 'none',
    'chat.disableAIFeatures': true,
    ...(process.env.E2E_BROWSER && { 'workbench.externalBrowser': path.resolve(process.env.E2E_BROWSER) }),
  })
);

function run(file, args, options) {
  const { status, error } = spawnSync(file, args, { stdio: 'inherit', timeout: 5 * 60_000, ...options });
  if (error) throw error;
  if (status !== 0) throw new Error(`${path.basename(file)} ended with code ${status}`);
}

try {
  const quote = (text) => (isWindows ? `"${text}"` : text); // .cmd files need a shell
  run(quote(cli), [...profile, '--install-extension', vsix].map(quote), { shell: isWindows });
  run(editor, [
    project,
    ...profile,
    '--no-sandbox',
    '--disable-gpu',
    '--disable-workspace-trust',
    '--skip-welcome',
    '--skip-release-notes',
    `--extensionDevelopmentPath=${path.join(__dirname, 'driver')}`,
    `--extensionTestsPath=${path.join(__dirname, 'suite.js')}`,
  ]);
} finally {
  // On Windows this also proves that the servers left running do not lock any file of VS Code.
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
}
