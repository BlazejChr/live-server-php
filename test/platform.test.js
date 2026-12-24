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

test('Windows starts both servers like the start scripts from XAMPP do, but hidden', () => {
  const { file, args } = windows.startPlan('C:\\xampp', both);
  assert.equal(file, 'powershell.exe');
  assert.deepEqual(args, [
    '-NoProfile',
    '-NonInteractive',
    '-Command',
    "$ErrorActionPreference = 'Stop'; " +
      "Start-Process cmd.exe -WindowStyle Hidden -WorkingDirectory 'C:\\xampp' -ArgumentList '/d /c " +
      'start /b apache\\bin\\httpd.exe <nul >nul 2>&1 & ' +
      "start /b mysql\\bin\\mysqld.exe --defaults-file=mysql\\bin\\my.ini --standalone <nul >nul 2>&1'",
  ]);
});

test('Windows starts only the server that is down', () => {
  const script = windows.startPlan('C:\\xampp', { apache: false, mysql: true }).args.at(-1);
  assert.match(script, /\/d \/c start \/b mysql\\bin\\mysqld\.exe/);
  assert.doesNotMatch(script, /httpd\.exe/);
});

test('Windows escapes an apostrophe in the XAMPP path', () => {
  const script = windows.startPlan("D:\\Ann's xampp", both).args.at(-1);
  assert.match(script, /-WorkingDirectory 'D:\\Ann''s xampp' /);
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
