'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const linux = require('../src/platform/linux');
const windows = require('../src/platform/windows');

const both = { apache: true, mysql: true };

test('Linux starts Apache and MySQL with the lampp script, in a terminal for the password', () => {
  assert.deepEqual(linux.startPlan('/opt/lampp', both), {
    shell: '/bin/bash',
    command: 'sudo /opt/lampp/lampp startapache && sudo /opt/lampp/lampp startmysql',
  });
});

test('Linux starts only the server that is down', () => {
  const { command } = linux.startPlan('/opt/lampp', { apache: false, mysql: true });
  assert.equal(command, 'sudo /opt/lampp/lampp startmysql');
});

test('Linux quotes a XAMPP path with special characters', () => {
  const { command } = linux.startPlan("/opt/my $lampp's", { apache: true, mysql: false });
  assert.equal(command, `sudo '/opt/my $lampp'\\''s/lampp' startapache`);
});

test('Windows starts both servers hidden, like the XAMPP Control Panel does', () => {
  const { file, args } = windows.startPlan('C:\\xampp', both);
  assert.equal(file, 'powershell.exe');
  assert.deepEqual(args.slice(0, -1), ['-NoProfile', '-NonInteractive', '-Command']);
  assert.deepEqual(args.at(-1).split('; '), [
    "$ErrorActionPreference = 'Stop'",
    "Start-Process -WindowStyle Hidden -WorkingDirectory 'C:\\xampp' -FilePath 'C:\\xampp\\apache\\bin\\httpd.exe'",
    "Start-Process -WindowStyle Hidden -WorkingDirectory 'C:\\xampp' -FilePath 'C:\\xampp\\mysql\\bin\\mysqld.exe'" +
      ` -ArgumentList '--defaults-file="C:\\xampp\\mysql\\bin\\my.ini"','--standalone'`,
  ]);
});

test('Windows starts only the server that is down', () => {
  const script = windows.startPlan('C:\\xampp', { apache: true, mysql: false }).args.at(-1);
  assert.match(script, /httpd\.exe/);
  assert.doesNotMatch(script, /mysqld\.exe/);
});

test("Windows escapes an apostrophe in the XAMPP path", () => {
  const script = windows.startPlan("D:\\Ann's xampp", { apache: true, mysql: false }).args.at(-1);
  assert.match(script, /-FilePath 'D:\\Ann''s xampp\\apache\\bin\\httpd\.exe'/);
});

test('each system knows where XAMPP keeps PHP', () => {
  assert.equal(linux.phpPath(linux.xamppPath), '/opt/lampp/bin/php');
  assert.equal(windows.phpPath(windows.xamppPath), 'C:\\xampp\\php\\php.exe');
});

test('a package made for another system is recognised instead of crashing', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'live-server-php-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  fs.copyFileSync(require.resolve('../src/platform'), path.join(folder, 'index.js'));
  assert.equal(require(folder), null);
});
