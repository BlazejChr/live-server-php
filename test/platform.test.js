'use strict';

const { spawn, spawnSync } = require('node:child_process');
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

test('Linux stops Apache and MySQL with the lampp script', () => {
  assert.deepEqual(linux.stopPlan("/opt/lampp"), {
    shell: '/bin/bash',
    // With "&&" a wrong password is not asked for a second time.
    command: 'sudo /opt/lampp/lampp stopapache && sudo /opt/lampp/lampp stopmysql',
  });
});

test('Linux knows when a terminal can take the next command', { skip: process.platform !== 'linux' }, async () => {
  const terminal = spawn('script', ['-qfc', 'bash --norc --noprofile -i', '/dev/null']);
  try {
    let output = '';
    terminal.stdout.on('data', (chunk) => (output += chunk));
    const waitFor = async (check) => {
      const deadline = Date.now() + 5000;
      while (!check()) {
        assert.ok(Date.now() < deadline, output);
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
    };
    terminal.stdin.write('echo "pid=$$"\n');
    await waitFor(() => /pid=\d+/.test(output));
    const pid = Number(output.match(/pid=(\d+)/)[1]);
    await waitFor(() => linux.isShellIdle(pid));
    terminal.stdin.write('sleep 0.3\n');
    await waitFor(() => !linux.isShellIdle(pid));
    await waitFor(() => linux.isShellIdle(pid));
  } finally {
    terminal.kill();
  }
  assert.equal(linux.isShellIdle(undefined), false);
});

test('Windows asks only the servers from this XAMPP to end, without killing them', () => {
  const { file, args } = windows.stopPlan("D:\\Ann's xampp");
  assert.equal(file, 'powershell.exe');
  const script = args.at(-1);
  assert.ok(script.includes("'D:\\Ann''s xampp\\apache\\bin\\httpd.exe', 'D:\\Ann''s xampp\\mysql\\bin\\mysqld.exe'"), script);
  assert.doesNotMatch(script, /Stop-Process|taskkill|\.Kill\(/i);
});

test('Windows has nothing to stop when XAMPP is not running', { skip: process.platform !== 'win32' }, () => {
  const { file, args } = windows.stopPlan('C:\\no xampp here');
  const { status, stderr } = spawnSync(file, args, { encoding: 'utf8' });
  assert.equal(stderr, '');
  assert.equal(status, 0);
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
