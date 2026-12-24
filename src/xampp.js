'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const path = require('node:path');

// Path of the file relative to root, or null if it is outside. On Windows a file on another
// drive has no relative path, so path.relative() returns an absolute one.
function relativeInside(root, file, { relative: getRelative, isAbsolute, sep } = path) {
  const relative = getRelative(root, file);
  const isOutside = relative === '..' || relative.startsWith('..' + sep) || isAbsolute(relative);
  return isOutside ? null : relative;
}

// Folders Apache can serve: htdocs itself plus everything symlinked into it.
function servedFolders(htdocs) {
  const folders = [{ root: fs.realpathSync(htdocs), prefix: '' }];
  for (const entry of fs.readdirSync(htdocs, { withFileTypes: true })) {
    if (!entry.isSymbolicLink()) continue;
    try {
      folders.push({ root: fs.realpathSync(path.join(htdocs, entry.name)), prefix: entry.name });
    } catch {
      // Broken symlink: nothing to serve.
    }
  }
  return folders;
}

// Path of the file on the server, e.g. /school/shop/index.php, or null if it is not served.
function toUrlPath(file, htdocs) {
  const realFile = fs.realpathSync(file);
  for (const { root, prefix } of servedFolders(htdocs)) {
    const relative = relativeInside(root, realFile);
    if (relative === null) continue;
    const segments = path.join(prefix, relative).split(path.sep);
    return '/' + segments.map(encodeURIComponent).join('/');
  }
  return null;
}

const PAGE_EXTENSIONS = ['.php', '.html', '.htm'];

function isPage(file) {
  return PAGE_EXTENSIONS.includes(path.extname(file).toLowerCase());
}

// index.* first, then PHP before HTML, then by name.
function comparePages(a, b) {
  const rank = (name) => [
    path.parse(name).name.toLowerCase() === 'index' ? 0 : 1,
    PAGE_EXTENSIONS.indexOf(path.extname(name).toLowerCase()),
  ];
  const [indexA, extA] = rank(a);
  const [indexB, extB] = rank(b);
  return indexA - indexB || extA - extB || a.localeCompare(b);
}

function pagesIn(folder) {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isPage(entry.name))
    .map((entry) => entry.name)
    .sort(comparePages)
    .map((name) => path.join(folder, name));
}

function linksTo(page, file) {
  const tags = /<(?:link|script)\b[^>]*?\b(?:href|src)\s*=\s*["']([^"']+)/gi;
  for (const [, link] of fs.readFileSync(page, 'utf8').matchAll(tags)) {
    let relative = link.split(/[?#]/)[0];
    try {
      relative = decodeURIComponent(relative);
    } catch {
      // A stray "%" in the link: use it as written.
    }
    if (path.resolve(path.dirname(page), relative) === file) return true;
  }
  return false;
}

// Page to show for any file: the file itself, a page linking it, or the nearest index.
// Searches from the file's folder up to root, never above it.
function findPage(file, root) {
  const isFolder = fs.statSync(file).isDirectory();
  if (!isFolder && isPage(file)) return file;

  const pages = [];
  let folder = isFolder ? file : path.dirname(file);
  while (relativeInside(root, folder) !== null) {
    pages.push(...pagesIn(folder));
    if (folder === path.dirname(folder)) break;
    folder = path.dirname(folder);
  }
  return pages.find((page) => linksTo(page, file)) ?? pages[0] ?? null;
}

// A details page (film.php?id=3) shows an error when opened without its query.
// Returns the page that links to it, or null if the page works on its own.
function findReferrer(page) {
  const { base, name, dir } = path.parse(page);
  if (name.toLowerCase() === 'index' || !fs.readFileSync(page, 'utf8').includes('$_GET')) return null;
  const isReferrer = (other) => other !== page && fs.readFileSync(other, 'utf8').includes(`${base}?`);
  return pagesIn(dir).find(isReferrer) ?? null;
}

// File watching does not follow symlinks, so a page stored elsewhere is watched where it really is.
function findWatchRoot(folder, page) {
  const root = fs.realpathSync(folder);
  const pageFolder = path.dirname(fs.realpathSync(page));
  return relativeInside(root, pageFolder) === null ? pageFolder : root;
}

// PHP's own server, run as the current user: works in any folder, also a private one.
function startPhpServer(folder, phpPath) {
  return new Promise((resolve, reject) => {
    // Paths in XAMPP's php.ini on Windows have no drive letter, so PHP has to run on XAMPP's drive.
    const options = { cwd: path.dirname(phpPath), windowsHide: true };
    const php = spawn(phpPath, ['-S', '127.0.0.1:0', '-t', folder], options);
    let output = '';
    let isStarted = false;
    const onOutput = (chunk) => {
      if (isStarted) return;
      output += chunk;
      const port = output.match(/\(http:\/\/127\.0\.0\.1:(\d+)\) started/)?.[1];
      if (!port) return;
      isStarted = true;
      resolve({ port: Number(port), stop: () => php.kill(), onExit: (handler) => php.once('exit', handler) });
    };
    php.stdout.on('data', onOutput);
    php.stderr.on('data', onOutput);
    php.once('error', reject);
    php.once('close', () => reject(new Error(output.trim() || 'PHP did not start.')));
  });
}

function isPortOpen(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1', timeout: 1000 });
    const finish = (isOpen) => {
      socket.destroy();
      resolve(isOpen);
    };
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
  });
}

// Name of a web server other than Apache on this port (IIS is common on Windows), or null.
function findForeignServer(port) {
  return new Promise((resolve) => {
    const options = { host: '127.0.0.1', port, method: 'HEAD', path: '/live-server-php', agent: false, timeout: 3000 };
    const request = http.request(options, (response) => {
      response.resume();
      const name = response.headers.server;
      resolve(name && !/apache/i.test(name) ? name : null);
    });
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(null));
    request.end();
  });
}

async function arePortsOpen(ports) {
  return (await Promise.all(ports.map(isPortOpen))).every(Boolean);
}

async function arePortsClosed(ports) {
  return !(await Promise.all(ports.map(isPortOpen))).some(Boolean);
}

async function waitForPorts(
  ports,
  { until = arePortsOpen, timeoutMs, intervalMs = 500, shouldStop = () => false }
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline && !shouldStop()) {
    if (await until(ports)) return true;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  return false;
}

module.exports = {
  relativeInside,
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
};
