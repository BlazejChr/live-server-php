'use strict';

// Runs the extension against a small imitation of VS Code, with real servers behind it.

const childProcess = require('node:child_process');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');

const platform = require('../src/platform');
const xamppPhp = platform.phpPath(platform.xamppPath);
const php = fs.existsSync(xamppPhp) ? xamppPhp : 'php';
const isPhpMissing = Boolean(childProcess.spawnSync(php, ['--version']).error);
const needsPhp = { skip: isPhpMissing && !process.env.CI && 'PHP is not installed' };
platform.phpPath = () => php;

// The commands are fake, so these tests never touch a real XAMPP. Both ways of running them
// (in a terminal and hidden) are tested on every system.
let usesTerminal, commandsRun, onCommand, isCommandRunning;
const plan = (command) => (usesTerminal ? { shell: 'sh', command } : { file: command, args: [] });
platform.startPlan = () => plan('start');
platform.stopPlan = () => plan('stop');
platform.isShellIdle = (pid) => pid !== undefined && !isCommandRunning;
childProcess.execFile = (command, _args, _options, done) => {
  runCommand(command);
  const timer = setInterval(() => {
    if (isCommandRunning) return;
    clearInterval(timer);
    done(null);
  }, 10);
};

function runCommand(command) {
  commandsRun.push(command);
  onCommand(command);
}

let phpServer;
const { spawn } = childProcess;
childProcess.spawn = (...args) => (phpServer = spawn(...args));

let settings, button, commands, context, opened, activeWatchers, terminals, warnings, answer, isCancelled;
const vscode = {
  StatusBarAlignment: { Right: 2 },
  ProgressLocation: { Notification: 15 },
  RelativePattern: class {},
  Uri: { file: (fsPath) => ({ scheme: 'file', fsPath }) },
  window: {
    createStatusBarItem: () => (button = { show() {}, dispose() {} }),
    showErrorMessage: (message) => assert.fail(message),
    async showWarningMessage(message) {
      warnings.push(message);
      return answer;
    },
    createTerminal() {
      const terminal = {
        processId: Promise.resolve(1),
        show() {},
        hide() {},
        dispose: () => (terminal.exitStatus = {}),
        sendText: runCommand,
      };
      terminals.push(terminal);
      return terminal;
    },
    withProgress: (_options, task) =>
      task({}, { get isCancellationRequested() { return isCancelled; } }),
  },
  workspace: {
    getConfiguration: () => ({ get: (name) => settings[name] }),
    getWorkspaceFolder: () => undefined,
    saveAll: async () => {},
    createFileSystemWatcher() {
      activeWatchers++;
      return { onDidChange() {}, onDidCreate() {}, onDidDelete() {}, dispose: () => activeWatchers-- };
    },
  },
  commands: {
    registerCommand: (name, handler) => (commands[name] = handler),
    executeCommand: (_name, key, value) => (context[key] = value),
  },
  env: { openExternal: async (url) => opened.push(url) },
};
const load = Module._load;
Module._load = (name, ...rest) => (name === 'vscode' ? vscode : load(name, ...rest));
// The same waiting, only with more frequent checks, so the tests are quick.
const serversModule = require('../src/xampp');
const { waitForPorts } = serversModule;
serversModule.waitForPorts = (ports, options) => waitForPorts(ports, { ...options, intervalMs: 50 });
const extension = require('../src/extension');

let tmp, inHtdocs, elsewhere;
let servers = []; // stand-ins for Apache and MySQL

async function startServers() {
  for (const name of ['apachePort', 'mysqlPort']) {
    const server = http.createServer((_req, res) => res.end('page'));
    await new Promise((resolve) => server.listen(settings[name] ?? 0, '127.0.0.1', resolve));
    settings[name] = server.address().port;
    servers.push(server);
  }
}

function stopServers() {
  for (const server of servers) {
    server.close();
    server.closeAllConnections();
  }
  servers = [];
}

function createPage(...segments) {
  const file = path.join(tmp, ...segments);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'page');
  return vscode.Uri.file(file);
}

const open = (uri) => commands['liveServerPhp.open'](uri);
const stop = () => commands['liveServerPhp.stop']();
const isReachable = (url) => fetch(url).then(() => true, () => false);

function assertRunning() {
  const { port } = new URL(opened.at(-1));
  assert.equal(button.text, `$(circle-slash) PHP Port : ${port}`);
  assert.equal(button.command, 'liveServerPhp.stop');
  assert.equal(context['liveServerPhp.isRunning'], true);
}

function assertStopped() {
  assert.equal(button.text, '$(broadcast) Go Live PHP');
  assert.equal(button.command, 'liveServerPhp.open');
  assert.equal(context['liveServerPhp.isRunning'], false);
}

beforeEach(async () => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'live-server-php-')));
  inHtdocs = createPage('htdocs', 'shop', 'index.php');
  elsewhere = createPage('projects', 'index.php');
  settings = { xamppPath: tmp };
  await startServers();
  usesTerminal = true;
  commandsRun = [];
  isCommandRunning = false;
  onCommand = (command) => setTimeout(command === 'stop' ? stopServers : startServers, 50);
  terminals = [];
  warnings = [];
  answer = undefined;
  isCancelled = false;
  commands = {};
  context = {};
  opened = [];
  activeWatchers = 0;
  extension.activate({ subscriptions: [] });
});

afterEach(async () => {
  await extension.deactivate();
  stopServers();
  for (const terminal of terminals) terminal.exitStatus = {}; // closed, so the next test gets its own
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the button shows the port while the server runs and then stops it', async () => {
  assertStopped();
  await open(inHtdocs);
  assertRunning();
  assert.equal(await isReachable(opened[0]), true);

  await commands[button.command]();
  assertStopped();
  assert.equal(await isReachable(opened[0]), false);
  assert.equal(activeWatchers, 0);
});

test('opening another page keeps the server running', async () => {
  const other = createPage('htdocs', 'shop', 'cart.php');
  await open(inHtdocs);
  await open(other);
  assertRunning();
  assert.deepEqual(opened.map((url) => new URL(url).pathname), ['/shop/index.php', '/shop/cart.php']);
  assert.equal(new URL(opened[0]).port, new URL(opened[1]).port);
});

test('the server starts again on the same address, so an open tab works again', async () => {
  await open(inHtdocs);
  await stop();
  await open(inHtdocs);
  assertRunning();
  assert.equal(opened[1], opened[0]);
  assert.equal(await isReachable(opened[0]), true);
});

test('stopping also ends the PHP server of a project outside htdocs', needsPhp, async () => {
  await open(elsewhere);
  assertRunning();
  const ended = new Promise((resolve) => phpServer.once('exit', resolve));
  await stop();
  await ended;
  assertStopped();
});

test('a quick restart is not undone by the end of the previous PHP server', needsPhp, async () => {
  await open(elsewhere);
  const ended = new Promise((resolve) => phpServer.once('exit', resolve));
  await stop();
  await open(elsewhere);
  await ended;
  assertRunning();
  await stop();
  assertStopped();
  assert.equal(await isReachable(opened[1]), false);
});

test('the button goes back when the PHP server ends by itself', needsPhp, async () => {
  await open(elsewhere);
  const ended = new Promise((resolve) => phpServer.once('exit', resolve));
  phpServer.kill();
  await ended;
  assertStopped();
});

for (const way of ['in a terminal', 'hidden']) {
  const setUp = () => (usesTerminal = way === 'in a terminal');

  test(`stopping also stops XAMPP and opening a page starts it again (${way})`, async () => {
    setUp();
    await open(inHtdocs);
    assert.deepEqual(commandsRun, []);
    await stop();
    assert.deepEqual(commandsRun, ['stop']);
    assert.equal(servers.length, 0);
    assertStopped();
    await open(inHtdocs);
    assert.deepEqual(commandsRun, ['stop', 'start']);
    assertRunning();
    assert.deepEqual(warnings, []);
    assert.equal(terminals.length, usesTerminal ? 1 : 0, 'one terminal, so sudo remembers the password');
  });

  // MySQL closes its port first and ends later; starting it in between would fail.
  test(`stopping lasts until the command has finished (${way})`, async () => {
    setUp();
    await open(inHtdocs);
    onCommand = () => {
      isCommandRunning = true;
      stopServers();
    };
    let isStopped = false;
    const stopping = stop().then(() => (isStopped = true));
    await new Promise((resolve) => setTimeout(resolve, 700));
    assert.equal(isStopped, false);
    assert.match(button.text, /sync~spin/);
    isCommandRunning = false;
    await stopping;
    assertStopped();
  });

  test(`when XAMPP does not stop, the preview stays on and the next click tries again (${way})`, async () => {
    setUp();
    await open(inHtdocs);
    onCommand = () => {};
    await stop();
    assertRunning();
    assert.equal(await isReachable(opened[0]), true);
    assert.equal(warnings.length, 1);

    onCommand = () => setTimeout(stopServers, 50);
    await commands[button.command]();
    assertStopped();
    assert.deepEqual(commandsRun, ['stop', 'stop']);
  });
}

test('cancelling closes the password prompt and keeps the preview on', async () => {
  await open(inHtdocs);
  onCommand = () => {
    isCommandRunning = true; // sudo waits for the password
    setTimeout(() => (isCancelled = true), 50);
  };
  await stop();
  assertRunning();
  assert.equal(await isReachable(opened[0]), true);
  assert.notEqual(terminals[0].exitStatus, undefined);
});

test('the preview can be stopped alone when XAMPP cannot be stopped', async () => {
  await open(inHtdocs);
  onCommand = () => (isCancelled = true);
  answer = 'Stop Only the Preview';
  await stop();
  const deadline = Date.now() + 3000;
  while (button.command !== 'liveServerPhp.open' && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assertStopped();
  assert.equal(await isReachable(opened[0]), false);
  assert.equal(servers.length, 2);
});

test('does not ask for a password when XAMPP is already down', async () => {
  await open(inHtdocs);
  stopServers();
  await stop();
  assert.deepEqual(commandsRun, []);
  assertStopped();
});

test('stops MySQL also when Apache is already down', async () => {
  await open(inHtdocs);
  const apache = servers.shift();
  apache.close();
  apache.closeAllConnections();
  await stop();
  assert.deepEqual(commandsRun, ['stop']);
  assertStopped();
});

test('does not wait for another program that uses the Apache port', needsPhp, async () => {
  servers[0].prependListener('request', (_req, res) => res.setHeader('server', 'Microsoft-IIS/10.0'));
  const [iis, mysql] = servers;
  await open(elsewhere);
  onCommand = () => {
    mysql.close();
    mysql.closeAllConnections();
  };
  await stop();
  assertStopped();
  assert.deepEqual(warnings, []);
  assert.equal(iis.listening, true);
});

test('clicks while XAMPP is stopping change nothing', async () => {
  await open(inHtdocs);
  onCommand = () => (isCommandRunning = true);
  const stopping = stop();
  await new Promise((resolve) => setTimeout(resolve, 200));
  await open(inHtdocs);
  await stop();
  assert.equal(opened.length, 1);
  assert.deepEqual(commandsRun, ['stop']);
  stopServers();
  isCommandRunning = false;
  await stopping;
  assertStopped();
});

test('closing VS Code leaves XAMPP running', async () => {
  await open(inHtdocs);
  await extension.deactivate();
  assert.deepEqual(commandsRun, []);
  assert.equal(servers.length, 2);
});
