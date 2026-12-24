'use strict';

const { spawnSync } = require('node:child_process');
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const platform = require('../src/platform');
const {
  relativeInside,
  toUrlPath,
  findPage,
  findReferrer,
  findWatchRoot,
  startPhpServer,
  findForeignServer,
  arePortsOpen,
  arePortsClosed,
  waitForPorts,
} = require('../src/xampp');

// PHP from XAMPP if it is installed, otherwise the one on PATH (as on GitHub's machines).
const xamppPhp = platform.phpPath(platform.xamppPath);
const php = fs.existsSync(xamppPhp) ? xamppPhp : 'php';
const isPhpMissing = Boolean(spawnSync(php, ['--version']).error);
const needsPhp = { skip: isPhpMissing && !process.env.CI && 'PHP is not installed' };

let tmp, htdocs, projects;
let servers = [];

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  return file;
}

function touch(...segments) {
  return write(path.join(...segments), '<?php');
}

// A junction is what Windows allows without admin rights; other systems ignore the type.
function link(target, ...segments) {
  fs.symlinkSync(target, path.join(...segments), 'junction');
}

function listen(port = 0) {
  return new Promise((resolve) => {
    const server = net.createServer((socket) => socket.destroy());
    servers.push(server);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}

async function listenAs(name) {
  const server = http.createServer((_req, res) => {
    if (name) res.setHeader('server', name);
    res.writeHead(404).end();
  });
  servers.push(server);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

function close(server) {
  return new Promise((resolve) => server.close(resolve));
}

async function closedPort() {
  const server = await listen();
  const { port } = server.address();
  await close(server);
  return port;
}

beforeEach(() => {
  tmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'live-server-php-')));
  htdocs = path.join(tmp, 'htdocs');
  projects = path.join(tmp, 'projects');
  fs.mkdirSync(htdocs);
  fs.mkdirSync(projects);
});

afterEach(async () => {
  await Promise.all(servers.map(close));
  servers = [];
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('maps a file placed directly in htdocs', () => {
  const file = touch(htdocs, 'shop', 'index.php');
  assert.equal(toUrlPath(file, htdocs), '/shop/index.php');
});

test('maps a file reached through a folder symlinked into htdocs', () => {
  const file = touch(projects, 'PHP', 'index.php');
  link(projects, htdocs, 'school');
  assert.equal(toUrlPath(file, htdocs), '/school/PHP/index.php');
});

test('maps a file opened by its path inside the symlink', () => {
  touch(projects, 'PHP', 'index.php');
  link(projects, htdocs, 'school');
  const file = path.join(htdocs, 'school', 'PHP', 'index.php');
  assert.equal(toUrlPath(file, htdocs), '/school/PHP/index.php');
});

test('encodes spaces, Polish letters and # in folder names', () => {
  const file = touch(htdocs, 'Łowcy wodospadów #2', 'index.php');
  assert.equal(
    toUrlPath(file, htdocs),
    '/%C5%81owcy%20wodospad%C3%B3w%20%232/index.php'
  );
});

test('returns null for a file XAMPP cannot serve', () => {
  const file = touch(projects, 'index.php');
  assert.equal(toUrlPath(file, htdocs), null);
});

test('does not confuse folders that share a name prefix', () => {
  const file = touch(tmp, 'projects-old', 'index.php');
  link(projects, htdocs, 'school');
  assert.equal(toUrlPath(file, htdocs), null);
});

test('ignores broken symlinks in htdocs', () => {
  const file = touch(projects, 'index.php');
  link(path.join(tmp, 'missing'), htdocs, 'a-broken');
  link(projects, htdocs, 'b-good');
  assert.equal(toUrlPath(file, htdocs), '/b-good/index.php');
});

test('arePortsOpen is true only when every port accepts connections', async () => {
  const [a, b] = [await listen(), await listen()];
  const ports = [a.address().port, b.address().port];
  assert.equal(await arePortsOpen(ports), true);
  await close(b);
  assert.equal(await arePortsOpen(ports), false);
});

test('waitForPorts resolves true once the server comes up', async () => {
  const port = await closedPort();
  const waiting = waitForPorts([port], { timeoutMs: 3000, intervalMs: 20 });
  await new Promise((resolve) => setTimeout(resolve, 100));
  await listen(port);
  assert.equal(await waiting, true);
});

test('arePortsClosed is true only when no port accepts connections', async () => {
  const [a, b] = [await listen(), await listen()];
  const ports = [a.address().port, b.address().port];
  await close(a);
  assert.equal(await arePortsClosed(ports), false);
  await close(b);
  assert.equal(await arePortsClosed(ports), true);
});

test('waitForPorts can wait until the servers are down', async () => {
  const server = await listen();
  const waiting = waitForPorts([server.address().port], { until: arePortsClosed, timeoutMs: 3000, intervalMs: 20 });
  setTimeout(() => server.close(), 100);
  assert.equal(await waiting, true);
  assert.equal(server.listening, false);
});

test('waitForPorts gives up after the timeout', async () => {
  const port = await closedPort();
  assert.equal(await waitForPorts([port], { timeoutMs: 100, intervalMs: 20 }), false);
});

test('waitForPorts stops early when told to', async () => {
  const port = await closedPort();
  const started = Date.now();
  const result = await waitForPorts([port], {
    timeoutMs: 5000,
    intervalMs: 20,
    shouldStop: () => true,
  });
  assert.equal(result, false);
  assert.ok(Date.now() - started < 1000);
});

test('findPage returns a page itself', () => {
  const php = touch(projects, 'film.php');
  const html = touch(projects, 'about.html');
  assert.equal(findPage(php, projects), php);
  assert.equal(findPage(html, projects), html);
});

test('findPage opens the page that links a stylesheet', () => {
  touch(projects, 'index.php');
  const css = touch(projects, 'styl.css');
  const page = write(path.join(projects, 'medica.php'), '<link rel="stylesheet" href="styl.css">');
  assert.equal(findPage(css, projects), page);
});

test('findPage resolves links from a parent folder', () => {
  touch(projects, 'index.php');
  const js = touch(projects, 'js', 'my app.js');
  const page = write(path.join(projects, 'shop.php'), "<script src='./js/my%20app.js?v=2'></script>");
  assert.equal(findPage(js, projects), page);
});

test('findPage prefers index.php when several pages link the file', () => {
  const css = touch(projects, 'styl.css');
  const link = '<link rel="stylesheet" href="styl.css">';
  write(path.join(projects, 'film.php'), link);
  const index = write(path.join(projects, 'index.php'), link);
  assert.equal(findPage(css, projects), index);
});

test('findPage falls back to index.php when nothing links the file', () => {
  touch(projects, 'a.php');
  const index = touch(projects, 'index.php');
  const sql = touch(projects, 'db', 'baza.sql');
  assert.equal(findPage(sql, projects), index);
});

test('findPage never looks above the opened folder', () => {
  touch(tmp, 'index.php');
  const css = touch(projects, 'styl.css');
  assert.equal(findPage(css, projects), null);
});



test('findPage accepts a folder', () => {
  const index = touch(projects, 'index.php');
  assert.equal(findPage(projects, projects), index);
});

test('findReferrer returns the page that links to a details page', () => {
  const film = write(path.join(projects, 'film.php'), "<?php $id = $_GET['id'];");
  const index = write(path.join(projects, 'index.php'), '<a href="film.php?id=<?= $id ?>">');
  assert.equal(findReferrer(film), index);
});

test('findReferrer leaves pages that work on their own', () => {
  const plain = touch(projects, 'about.php');
  write(path.join(projects, 'menu.php'), '<a href="about.php?from=menu">');
  const search = write(path.join(projects, 'search.php'), "<?php $q = $_GET['q'] ?? '';");
  assert.equal(findReferrer(plain), null);
  assert.equal(findReferrer(search), null);
});

test('findReferrer never redirects away from index.php', () => {
  const index = write(path.join(projects, 'index.php'), "<?php $id = $_GET['id'] ?? 1;");
  write(path.join(projects, 'film.php'), '<a href="index.php?id=2">');
  assert.equal(findReferrer(index), null);
});

test('startPhpServer runs PHP from a private folder', needsPhp, async (t) => {
  write(path.join(projects, 'my page.php'), '<?php echo 6 * 7;');
  fs.chmodSync(projects, 0o700);
  const server = await startPhpServer(projects, php);
  t.after(() => server.stop());
  const response = await fetch(`http://127.0.0.1:${server.port}/my%20page.php`);
  assert.equal(await response.text(), '42');
});

test('startPhpServer reports a server that cannot start', needsPhp, async () => {
  await assert.rejects(startPhpServer(path.join(tmp, 'missing'), php), /missing/);
});

// On Windows the real PHP is checked by test/e2e.
test('startPhpServer runs PHP in its own folder', { skip: process.platform === 'win32' }, async () => {
  const fakePhp = path.join(projects, 'php');
  fs.writeFileSync(fakePhp, '#!/bin/sh\npwd\n', { mode: 0o755 });
  await assert.rejects(startPhpServer(tmp, fakePhp), { message: fs.realpathSync(projects) });
});

test('findWatchRoot watches the opened folder', () => {
  const page = touch(projects, 'pages', 'index.php');
  assert.equal(findWatchRoot(projects, page), projects);
});

test('findWatchRoot follows a page that is really stored elsewhere', () => {
  touch(projects, 'PHP', 'index.php');
  link(projects, htdocs, 'school');
  const page = path.join(htdocs, 'school', 'PHP', 'index.php');
  assert.equal(findWatchRoot(htdocs, page), path.join(projects, 'PHP'));
});

test('startPhpServer reports a missing PHP', async () => {
  await assert.rejects(startPhpServer(projects, path.join(tmp, 'no-php')), /ENOENT/);
});

test('relativeInside treats another Windows drive as outside', () => {
  const inside = relativeInside('C:\\xampp\\htdocs', 'c:\\xampp\\htdocs\\shop\\index.php', path.win32);
  assert.equal(inside, 'shop\\index.php');
  assert.equal(relativeInside('C:\\xampp\\htdocs', 'D:\\shop\\index.php', path.win32), null);
});

test('findForeignServer names another web server on the Apache port', async () => {
  assert.equal(await findForeignServer(await listenAs('Microsoft-IIS/10.0')), 'Microsoft-IIS/10.0');
});

test('findForeignServer accepts Apache and servers that do not say who they are', async () => {
  assert.equal(await findForeignServer(await listenAs('Apache/2.4.58 (Win64) PHP/8.2.12')), null);
  assert.equal(await findForeignServer(await listenAs(null)), null);
  assert.equal(await findForeignServer(await closedPort()), null);
});
