'use strict';

const crypto = require('node:crypto');
const http = require('node:http');
const path = require('node:path');
const { Transform, pipeline } = require('node:stream');

const SOCKET_PATH = '/__live-server-php';
const PORTS_TO_TRY = 20;
const DEBOUNCE_MS = 100;

// Runs in the page. Reloading the result of a form would submit it again
// (e.g. a second INSERT), so such pages only get their styles refreshed.
function clientScript(canReload) {
  return `<script>(() => {
  const refreshStyles = () => {
    for (const link of document.querySelectorAll('link[rel~="stylesheet"]')) {
      const url = new URL(link.href);
      if (url.host !== location.host) continue;
      url.searchParams.set('_live', Date.now());
      link.href = url;
    }
  };
  const connect = () => {
    const socket = new WebSocket('ws://' + location.host + '${SOCKET_PATH}');
    socket.onmessage = ({ data }) => {
      if (data === 'css') refreshStyles();
      ${canReload ? 'else location.reload();' : ''}
    };
    socket.onclose = () => setTimeout(connect, 1000);
  };
  connect();
})();</script>`;
}

function appendToBody(text) {
  return new Transform({
    transform: (chunk, _encoding, done) => done(null, chunk),
    flush: (done) => done(null, text),
  });
}

function pathnameOf(url) {
  const pathname = url.split('?')[0];
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}

// Any website open in the same browser can send requests to localhost. Only the project's own
// pages get through, plus ordinary links to it. Checking Host stops a foreign domain that
// points at this computer (DNS rebinding).
function isTrusted({ method, headers }, hosts) {
  const { host, origin, 'sec-fetch-site': site, 'sec-fetch-dest': dest } = headers;
  if (!hosts.includes(host)) return false;
  if (site === 'same-origin' || site === 'none') return true;
  if (site) return method === 'GET' && dest === 'document';
  return !origin || hosts.some((trusted) => origin === `http://${trusted}`);
}

async function listen(server, firstPort) {
  for (let port = firstPort; ; port++) {
    try {
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, '127.0.0.1', () => {
          server.off('error', reject);
          resolve();
        });
      });
      return port;
    } catch (error) {
      if (error.code !== 'EADDRINUSE' || port >= firstPort + PORTS_TO_TRY) throw error;
    }
  }
}

// Sits between the browser and the PHP server and adds live refresh, without touching any files.
async function startProxy({ targetPort, firstPort = 5580 }) {
  const sockets = new Set();
  const lastUrls = new Map();
  let hosts = [];
  let timer;
  let pending;

  const server = http.createServer((req, res) => {
    if (!isTrusted(req, hosts)) {
      res.writeHead(403, { 'content-type': 'text/plain' });
      return res.end('Live Server - PHP refused a request from another website.');
    }
    const isDocument = req.headers['sec-fetch-dest'] === 'document';
    const script = clientScript(req.method === 'GET');
    const headers = { ...req.headers, connection: 'close' };
    if (isDocument) headers['accept-encoding'] = 'identity'; // the script cannot join a gzip stream

    const upstream = http.request(
      { host: '127.0.0.1', port: targetPort, method: req.method, path: req.url, headers, agent: false },
      (answer) => {
        const { connection, 'transfer-encoding': _encoding, ...answerHeaders } = answer.headers;
        answerHeaders['cache-control'] ??= 'no-cache';

        const isPage =
          isDocument &&
          /^text\/html/i.test(answer.headers['content-type']) &&
          !answer.headers['content-encoding'] &&
          ![204, 304].includes(answer.statusCode);
        if (isPage) delete answerHeaders['content-length'];
        if (isDocument && req.method === 'GET' && req.url.includes('?') && answer.statusCode < 400) {
          lastUrls.set(pathnameOf(req.url), req.url);
        }

        res.writeHead(answer.statusCode, answerHeaders);
        pipeline([answer, ...(isPage ? [appendToBody(script)] : []), res], () => {});
      }
    );
    upstream.on('error', () => {
      if (res.headersSent) return res.destroy();
      res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<p>XAMPP is not responding. Click “Go Live PHP” in VS Code.</p>${script}`);
    });
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });

  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    const key = req.headers['sec-websocket-key'];
    if (req.url !== SOCKET_PATH || !isTrusted(req, hosts) || !key) return socket.destroy();

    const accept = crypto
      .createHash('sha1')
      .update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11')
      .digest('base64');
    socket.write(
      'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
    );
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', () => socket.end()); // the page never sends anything but "close"
    socket.on('end', () => socket.end());
  });

  const port = await listen(server, firstPort);
  hosts = [`localhost:${port}`, `127.0.0.1:${port}`];

  return {
    origin: `http://localhost:${port}`,

    // Address the page was last opened with, e.g. /kino/film.php?id=3
    lastUrl: (urlPath) => lastUrls.get(pathnameOf(urlPath)),

    // Saving several files at once causes a single refresh.
    notify(file) {
      const isStyle = path.extname(file).toLowerCase() === '.css';
      pending = isStyle && pending !== 'reload' ? 'css' : 'reload';
      clearTimeout(timer);
      timer = setTimeout(() => {
        const text = Buffer.from(pending);
        pending = undefined;
        for (const socket of sockets) {
          socket.write(Buffer.concat([Buffer.from([0x81, text.length]), text]));
        }
      }, DEBOUNCE_MS);
    },

    close() {
      clearTimeout(timer);
      server.close();
      server.closeAllConnections();
      for (const socket of sockets) socket.destroy();
    },
  };
}

module.exports = { startProxy };
