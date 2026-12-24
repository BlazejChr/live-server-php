'use strict';

const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const vscode = require('vscode');
const { startProxy } = require('./live');
const platform = require('./platform');
const {
  toUrlPath,
  findPage,
  findReferrer,
  findWatchRoot,
  startPhpServer,
  findForeignServer,
  isPortOpen,
  waitForPorts,
} = require('./xampp');

const START_TIMEOUT_MS = 2 * 60 * 1000; // includes typing the sudo password on Linux
const WATCHED_FILES = '**/*.{php,html,htm,css,js}';

const sites = new Map(); // served folder -> Promise<{ proxy, close }>
const watchers = new Map(); // watched folder -> FileSystemWatcher
let button;
let terminal;
let isBusy = false;

function readSettings() {
  const settings = vscode.workspace.getConfiguration('liveServerPhp');
  const xampp = settings.get('xamppPath') || platform.xamppPath;
  return {
    xampp,
    htdocs: path.join(xampp, 'htdocs'),
    php: platform.phpPath(xampp),
    apachePort: settings.get('apachePort'),
    mysqlPort: settings.get('mysqlPort'),
  };
}

async function reportMissingXampp(xampp) {
  const openSettings = 'Open Settings';
  const choice = await vscode.window.showErrorMessage(
    `XAMPP was not found in "${xampp}". Install it or set its folder in the settings.`,
    openSettings
  );
  if (choice === openSettings) {
    vscode.commands.executeCommand('workbench.action.openSettings', 'liveServerPhp.xamppPath');
  }
}

function runInTerminal({ shell, command }) {
  terminal?.dispose();
  terminal = vscode.window.createTerminal({ name: 'XAMPP', shellPath: shell });
  terminal.show();
  terminal.sendText(command);
}

// Starts whatever is not running yet: in a terminal (Linux, for the sudo password)
// or hidden in the background (Windows).
async function ensureXampp({ xampp, apachePort, mysqlPort }) {
  const [isApacheUp, isMysqlUp] = await Promise.all([apachePort, mysqlPort].map(isPortOpen));
  if (isApacheUp && isMysqlUp) return true;

  const plan = platform.startPlan(xampp, { apache: !isApacheUp, mysql: !isMysqlUp });
  const usesTerminal = Boolean(plan.command);
  if (usesTerminal) runInTerminal(plan);
  else await promisify(execFile)(plan.file, plan.args, { windowsHide: true });

  const isUp = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: usesTerminal
        ? 'Starting XAMPP. If the terminal asks for a password, type it there.'
        : 'Starting XAMPP...',
      cancellable: true,
    },
    (_progress, token) =>
      waitForPorts([apachePort, mysqlPort], {
        timeoutMs: START_TIMEOUT_MS,
        shouldStop: () =>
          token.isCancellationRequested || (usesTerminal && terminal.exitStatus !== undefined),
      })
  );
  if (!isUp) {
    const hint = usesTerminal ? 'the "XAMPP" terminal' : 'the XAMPP Control Panel';
    vscode.window.showWarningMessage(`XAMPP did not start. See ${hint} for details.`);
  } else if (usesTerminal) {
    terminal.hide();
  }
  return isUp;
}

// Apache serves htdocs; any other folder gets its own PHP server.
async function createSite(root, { htdocs, php: phpPath, apachePort }) {
  const php = root === htdocs ? null : await startPhpServer(root, phpPath);
  try {
    const proxy = await startProxy({ targetPort: php?.port ?? apachePort });
    php?.onExit(() => {
      proxy.close();
      sites.delete(root);
    });
    return {
      proxy,
      close() {
        proxy.close();
        php?.stop();
      },
    };
  } catch (error) {
    php?.stop();
    throw error;
  }
}

function getSite(root, settings) {
  if (!sites.has(root)) {
    const site = createSite(root, settings);
    sites.set(root, site);
    site.catch(() => sites.delete(root));
  }
  return sites.get(root);
}

function watch(folder) {
  if (watchers.has(folder)) return;
  const pattern = new vscode.RelativePattern(vscode.Uri.file(folder), WATCHED_FILES);
  const watcher = vscode.workspace.createFileSystemWatcher(pattern);
  const refresh = async (uri) => {
    for (const site of sites.values()) (await site).proxy.notify(uri.fsPath);
  };
  watcher.onDidChange(refresh);
  watcher.onDidCreate(refresh);
  watcher.onDidDelete(refresh);
  watchers.set(folder, watcher);
}

async function openPage(uri) {
  const target =
    uri ??
    vscode.window.activeTextEditor?.document.uri ??
    vscode.workspace.workspaceFolders?.[0].uri;
  if (target?.scheme !== 'file') {
    vscode.window.showInformationMessage('Open a folder or a project file first.');
    return;
  }

  await vscode.workspace.saveAll(false);

  const file = target.fsPath;
  const folder = vscode.workspace.getWorkspaceFolder(target)?.uri.fsPath ?? path.dirname(file);
  const page = findPage(file, folder);
  if (!page) {
    vscode.window.showErrorMessage(`No PHP or HTML page found for "${path.basename(file)}".`);
    return;
  }

  const settings = readSettings();
  if (!fs.existsSync(settings.htdocs)) return reportMissingXampp(settings.xampp);
  if (!(await ensureXampp(settings))) return;

  const root = toUrlPath(page, settings.htdocs) ? settings.htdocs : folder;
  const foreignServer = root === settings.htdocs && (await findForeignServer(settings.apachePort));
  if (foreignServer) {
    vscode.window.showErrorMessage(
      `Port ${settings.apachePort} is used by ${foreignServer}, so Apache from XAMPP cannot start. Stop that program, or change the port in XAMPP and in the liveServerPhp.apachePort setting.`
    );
    return;
  }

  const { proxy } = await getSite(root, settings);
  watch(findWatchRoot(folder, page));

  let urlPath = toUrlPath(page, root);
  const referrer = findReferrer(page);
  if (referrer) urlPath = proxy.lastUrl(urlPath) ?? toUrlPath(referrer, root);

  // Pass a string, not a Uri: VS Code double-encodes "#" in a Uri (%23 -> %2523).
  await vscode.env.openExternal(proxy.origin + urlPath);
}

async function open(uri) {
  if (isBusy) {
    terminal?.show(); // most likely still waiting for the password
    return;
  }
  isBusy = true;
  button.text = '$(sync~spin) Go Live PHP';
  try {
    await openPage(uri);
  } catch (error) {
    vscode.window.showErrorMessage(`Live Server - PHP: ${error.message}`);
  } finally {
    isBusy = false;
    button.text = '$(broadcast) Go Live PHP';
  }
}

function activate(context) {
  if (!platform) {
    vscode.window.showErrorMessage(
      'Live Server - PHP: this package is for another system. Install the one for yours (win32-x64 or linux-x64).'
    );
    return;
  }

  // Live Server uses 100 and VS Code's own items 100.1-100.5, so this lands right beside "Go Live".
  button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100.05);
  button.text = '$(broadcast) Go Live PHP';
  button.tooltip = 'Start XAMPP and open the page in the browser';
  button.command = 'liveServerPhp.open';
  button.show();

  context.subscriptions.push(
    button,
    vscode.commands.registerCommand('liveServerPhp.open', open)
  );
}

async function deactivate() {
  for (const watcher of watchers.values()) watcher.dispose();
  const results = await Promise.allSettled(sites.values());
  for (const { value } of results) value?.close();
}

module.exports = { activate, deactivate };
