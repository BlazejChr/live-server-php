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
  arePortsOpen,
  arePortsClosed,
  waitForPorts,
} = require('./xampp');

const XAMPP_TIMEOUT_MS = 2 * 60 * 1000; // includes typing the sudo password on Linux
const FAILED_AFTER_CHECKS = 8; // about 4 seconds: Apache ends shortly after its command
const WATCHED_FILES = '**/*.{php,html,htm,css,js}';

const sites = new Map(); // served folder -> Promise<{ proxy, close }>
const watchers = new Map(); // watched folder -> FileSystemWatcher
const openPorts = new Set(); // ports of the running sites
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

const runHidden = ({ file, args }) => promisify(execFile)(file, args, { windowsHide: true });

// Uses one terminal, where sudo remembers the password for a while.
async function runInTerminal({ shell, command }) {
  if (terminal?.exitStatus !== undefined || !platform.isShellIdle(await terminal?.processId)) {
    terminal?.dispose();
    terminal = vscode.window.createTerminal({ name: 'XAMPP', shellPath: shell });
  }
  terminal.show();
  terminal.sendText(command);
}

async function waitForXampp(ports, { title, usesTerminal, until, hasFailed = () => false }) {
  const isDone = await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: usesTerminal ? `${title} If the terminal asks for a password, type it there.` : title,
      cancellable: true,
    },
    (_progress, token) =>
      waitForPorts(ports, {
        until,
        timeoutMs: XAMPP_TIMEOUT_MS,
        shouldStop: () =>
          token.isCancellationRequested ||
          (usesTerminal && terminal.exitStatus !== undefined) ||
          hasFailed(),
      })
  );
  if (isDone && usesTerminal) terminal.hide();
  return isDone;
}

// Starts whatever is not running yet: in a terminal (Linux, for the sudo password)
// or hidden in the background (Windows).
async function ensureXampp({ xampp, apachePort, mysqlPort }) {
  const ports = [apachePort, mysqlPort];
  const [isApacheUp, isMysqlUp] = await Promise.all(ports.map(isPortOpen));
  if (isApacheUp && isMysqlUp) return true;

  const plan = platform.startPlan(xampp, { apache: !isApacheUp, mysql: !isMysqlUp });
  const usesTerminal = Boolean(plan.command);
  await (usesTerminal ? runInTerminal(plan) : runHidden(plan));

  const isUp = await waitForXampp(ports, { title: 'Starting XAMPP.', usesTerminal, until: arePortsOpen });
  if (!isUp) {
    const hint = usesTerminal ? 'the "XAMPP" terminal' : 'the XAMPP Control Panel';
    vscode.window.showWarningMessage(`XAMPP did not start. See ${hint} for details.`);
  }
  return isUp;
}

async function stopXampp({ xampp, apachePort, mysqlPort }) {
  // Another program may use the Apache port, e.g. IIS on Windows. It has to stay as it is.
  const ports = (await findForeignServer(apachePort)) ? [mysqlPort] : [apachePort, mysqlPort];
  if (await arePortsClosed(ports)) return true;

  const plan = platform.stopPlan(xampp);
  const usesTerminal = Boolean(plan.command);
  let isCommandDone;
  if (usesTerminal) {
    await runInTerminal(plan);
    const pid = await terminal.processId;
    isCommandDone = () => platform.isShellIdle(pid);
  } else {
    let isDone = false;
    const finish = () => (isDone = true); // the ports show whether it worked
    runHidden(plan).then(finish, finish);
    isCommandDone = () => isDone;
  }

  let checksAfterCommand = 0;
  const isDown = await waitForXampp(ports, {
    title: 'Stopping XAMPP.',
    usesTerminal,
    // MySQL closes its port before it ends, and starting it in between would fail,
    // so this waits for the whole command.
    until: async () => {
      const isDone = isCommandDone();
      checksAfterCommand = isDone ? checksAfterCommand + 1 : 0;
      return isDone && arePortsClosed(ports);
    },
    // The command has ended but XAMPP still runs, e.g. after a wrong password.
    hasFailed: () => checksAfterCommand > FAILED_AFTER_CHECKS,
  });
  if (!isDown && usesTerminal && !isCommandDone()) terminal.dispose(); // closes the password prompt
  return isDown;
}

// Apache serves htdocs; any other folder gets its own PHP server.
async function createSite(root, { htdocs, php: phpPath, apachePort }) {
  const php = root === htdocs ? null : await startPhpServer(root, phpPath);
  try {
    const proxy = await startProxy({ targetPort: php?.port ?? apachePort });
    const { port } = new URL(proxy.origin);
    let isClosed = false;
    const close = () => {
      isClosed = true;
      openPorts.delete(port);
      proxy.close();
      php?.stop();
    };
    php?.onExit(() => {
      if (isClosed) return; // a new site may already use this folder and port
      close();
      sites.delete(root);
      updateButton();
    });
    openPorts.add(port);
    return { proxy, close };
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

// Works like Live Server: while a site runs, the button shows its port and stops it,
// together with XAMPP.
function updateButton() {
  const isRunning = openPorts.size > 0;
  if (isRunning && !isBusy) {
    button.text = `$(circle-slash) PHP Port : ${[...openPorts].join(', ')}`;
    button.tooltip = 'Click to stop the live preview and XAMPP';
    button.command = 'liveServerPhp.stop';
  } else {
    button.text = `$(${isBusy ? 'sync~spin' : 'broadcast'}) Go Live PHP`;
    button.tooltip = 'Start XAMPP and open the page in the browser';
    button.command = 'liveServerPhp.open';
  }
  vscode.commands.executeCommand('setContext', 'liveServerPhp.isRunning', isRunning);
}

async function open(uri) {
  if (isBusy) {
    terminal?.show(); // most likely still waiting for the password
    return;
  }
  isBusy = true;
  updateButton();
  try {
    await openPage(uri);
  } catch (error) {
    vscode.window.showErrorMessage(`Live Server - PHP: ${error.message}`);
  } finally {
    isBusy = false;
    updateButton();
  }
}

async function closeSites() {
  for (const watcher of watchers.values()) watcher.dispose();
  watchers.clear();
  const closing = [...sites.values()];
  sites.clear();
  const results = await Promise.allSettled(closing);
  for (const { value } of results) value?.close();
}

async function stop() {
  if (isBusy) {
    terminal?.show(); // most likely still waiting for the password
    return;
  }
  isBusy = true;
  updateButton();
  let isStopped = false;
  try {
    isStopped = await stopXampp(readSettings());
    if (isStopped) await closeSites();
  } catch (error) {
    vscode.window.showErrorMessage(`Live Server - PHP: ${error.message}`);
  } finally {
    isBusy = false;
    updateButton();
  }
  if (!isStopped) offerToStopPreview();
}

async function offerToStopPreview() {
  const stopPreview = 'Stop Only the Preview';
  const choice = await vscode.window.showWarningMessage(
    'XAMPP is still running, so the preview stays on too. Click the button to try again.',
    stopPreview
  );
  if (choice !== stopPreview || isBusy) return;
  await closeSites();
  updateButton();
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
  updateButton();
  button.show();

  context.subscriptions.push(
    button,
    vscode.commands.registerCommand('liveServerPhp.open', open),
    vscode.commands.registerCommand('liveServerPhp.stop', stop)
  );
}

module.exports = { activate, deactivate: closeSites };
