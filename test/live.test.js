'use strict';

const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startProxy } = require('../src/live');

let backend, proxy;

function backendAnswer(req, res) {
  const url = new URL(req.url, 'http://backend');
  if (url.pathname === '/login.php') {
    res.writeHead(302, { location: '/home.php', 'set-cookie': ['a=1', 'b=2'] });
    return res.end();
  }
  if (url.pathname === '/broken.php') {
    res.writeHead(500, { 'content-type': 'text/html' });
    return res.end();
  }
  if (url.pathname === '/styl.css') {
    res.writeHead(200, { 'content-type': 'text/css' });
    return res.end('body{}');
  }
  let body = '';
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    const page = `<h1>${req.method} ${req.headers.host} ${body}</h1>`;
    res.writeHead(200, { 'content-type': 'text/html', 'content-length': Buffer.byteLength(page) });
    res.end(page);
  });
}

function request(path, { method = 'GET', dest = 'document', body, headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(proxy.origin + path, {
      method,
      headers: { 'sec-fetch-dest': dest, ...headers },
      agent: false, // tests reuse the port, so never reuse a connection
    });
    req.on('error', reject);
    req.on('response', (res) => {
      let text = '';
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.end(body);
  });
}

function connect() {
  return new Promise((resolve, reject) => {
    const messages = [];
    const socket = new WebSocket(proxy.origin.replace('http', 'ws') + '/__live-server-php');
    socket.onopen = () => resolve({ socket, messages });
    socket.onerror = () => reject(new Error('WebSocket refused'));
    socket.onmessage = ({ data }) => messages.push(data);
  });
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(async () => {
  backend = http.createServer(backendAnswer);
  await new Promise((resolve) => backend.listen(0, '127.0.0.1', resolve));
  proxy = await startProxy({ targetPort: backend.address().port, firstPort: 15580 });
});

afterEach(() => {
  proxy.close();
  backend.close();
  backend.closeAllConnections();
});

test('adds the refresh script to a page', async () => {
  const { status, text } = await request('/index.php');
  assert.equal(status, 200);
  assert.match(text, /^<h1>GET localhost:\d+ <\/h1><script>/);
});

test('adds the refresh script to an error page, so a fix shows up by itself', async () => {
  const { status, text } = await request('/broken.php');
  assert.equal(status, 500);
  assert.match(text, /<script>/);
});

test('leaves data loaded by JavaScript untouched', async () => {
  const { text } = await request('/api.php', { dest: 'empty' });
  assert.match(text, /^<h1>GET localhost:\d+ <\/h1>$/);
});

test('forwards a submitted form and never reloads its result', async () => {
  const { text } = await request('/index.php', { method: 'POST', body: 'name=Ann' });
  assert.match(text, /^<h1>POST localhost:\d+ name=Ann<\/h1><script>/);
  assert.doesNotMatch(text, /location\.reload/);
  assert.match((await request('/index.php')).text, /location\.reload/);
});

test('passes redirects and cookies through', async () => {
  const { status, headers } = await request('/login.php');
  assert.equal(status, 302);
  assert.equal(headers.location, '/home.php');
  assert.deepEqual(headers['set-cookie'], ['a=1', 'b=2']);
});

test('makes the browser check for a newer stylesheet', async () => {
  const { headers, text } = await request('/styl.css', { dest: 'style' });
  assert.equal(headers['cache-control'], 'no-cache');
  assert.equal(text, 'body{}');
});

test('explains when XAMPP is down', async () => {
  backend.close();
  backend.closeAllConnections();
  const { status, text } = await request('/index.php');
  assert.equal(status, 502);
  assert.match(text, /XAMPP is not responding/);
});

test('refreshes only styles when only CSS changed', async () => {
  const { socket, messages } = await connect();
  proxy.notify('/p/styl.css');
  await pause(250);
  assert.deepEqual(messages, ['css']);
  socket.close();
});

test('merges a burst of changes into one full reload', async () => {
  const { socket, messages } = await connect();
  proxy.notify('/p/styl.css');
  proxy.notify('/p/index.php');
  proxy.notify('/p/index.php');
  await pause(250);
  assert.deepEqual(messages, ['reload']);
  socket.close();
});

test('refuses a connection from another website', async () => {
  const outcome = await new Promise((resolve) => {
    const req = http.request(proxy.origin + '/__live-server-php', {
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        origin: 'http://evil.example',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        'sec-websocket-version': '13',
      },
    });
    req.on('upgrade', (_res, socket) => (socket.destroy(), resolve('accepted')));
    req.on('error', () => resolve('refused'));
    req.end();
  });
  assert.equal(outcome, 'refused');
});

test('remembers the last address of a page that needs a query', async () => {
  await request('/kino/film.php?id=3');
  await request('/kino/film.php?id=9', { dest: 'empty' });
  await request('/broken.php?id=1');
  assert.equal(proxy.lastUrl('/kino/film.php'), '/kino/film.php?id=3');
  assert.equal(proxy.lastUrl('/broken.php'), undefined);
});

test('takes the next port when the first is busy', async () => {
  const second = await startProxy({ targetPort: 1, firstPort: 15580 });
  assert.notEqual(second.origin, proxy.origin);
  second.close();
});

test('refuses an address that only pretends to be local', async () => {
  const { status, text } = await request('/index.php', { headers: { host: 'evil.example:15580' } });
  assert.equal(status, 403);
  assert.doesNotMatch(text, /<h1>/);
});

test('refuses a form sent by another website', async () => {
  const fromBrowser = { 'sec-fetch-site': 'cross-site', origin: 'http://evil.example' };
  const post = { method: 'POST', body: 'name=Ann' };
  assert.equal((await request('/index.php', { ...post, headers: fromBrowser })).status, 403);
  // An older browser sends only Origin.
  assert.equal((await request('/index.php', { ...post, headers: { origin: 'http://evil.example' } })).status, 403);
});

test('refuses a page loaded in the background by another website', async () => {
  const headers = { 'sec-fetch-site': 'cross-site' };
  assert.equal((await request('/index.php', { dest: 'image', headers })).status, 403);
  assert.equal((await request('/index.php', { dest: 'iframe', headers })).status, 403);
});

test('accepts forms of the project itself and links from other pages', async () => {
  const own = { 'sec-fetch-site': 'same-origin', origin: proxy.origin };
  assert.equal((await request('/index.php', { method: 'POST', body: 'a=1', headers: own })).status, 200);
  assert.equal((await request('/index.php', { headers: { 'sec-fetch-site': 'cross-site' } })).status, 200);
  assert.equal((await request('/index.php', { headers: { 'sec-fetch-site': 'none' } })).status, 200);
});
