'use strict';

// Not part of `npm test`: needs a real XAMPP on Windows. See .github/workflows/windows-xampp.yml.

const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { startProxy } = require('../../src/live');
const platform = require('../../src/platform');
const { isPortOpen, startPhpServer, toUrlPath, waitForPorts } = require('../../src/xampp');

const XAMPP = platform.xamppPath;
const HTDOCS = path.join(XAMPP, 'htdocs');
const PAGE = `<?php
$db = mysqli_connect('localhost', 'root', '');
echo mysqli_fetch_row(mysqli_query($db, "SELECT CONCAT('mysql', ' ok')"))[0];`;

async function start() {
  // Otherwise another server could pass for XAMPP.
  for (const port of [80, 3306]) assert.equal(await isPortOpen(port), false, `port ${port} is taken`);

  const { file, args } = platform.startPlan(XAMPP, { apache: true, mysql: true });
  execFileSync(file, args, { windowsHide: true });
  assert.ok(await waitForPorts([80, 3306], { timeoutMs: 60_000 }), 'XAMPP did not start');
}

function openLikeBrowser(url) {
  return new Promise((resolve, reject) => {
    http
      .get(url, { headers: { 'sec-fetch-dest': 'document' }, agent: false }, (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      })
      .on('error', reject);
  });
}

async function checkPage(root, targetPort) {
  const page = path.join(root, 'my project', 'index.php');
  fs.mkdirSync(path.dirname(page), { recursive: true });
  fs.writeFileSync(page, PAGE);
  const proxy = await startProxy({ targetPort });
  try {
    const url = proxy.origin + toUrlPath(page, root);
    const answer = await openLikeBrowser(url);
    assert.match(answer.text, /^mysql ok<script>/, `${url}\n${JSON.stringify(answer, null, 2)}`);
  } finally {
    proxy.close();
  }
}

async function check() {
  await checkPage(HTDOCS, 80);
  console.log('Apache: page in htdocs works');

  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'smoke-'));
  const php = await startPhpServer(folder, platform.phpPath(XAMPP));
  try {
    await checkPage(folder, php.port);
    console.log('PHP server: page outside htdocs works');
  } finally {
    php.stop();
  }
}

const steps = { start, check };
steps[process.argv[2]]();
