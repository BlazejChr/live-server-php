'use strict';

const { win32: path } = require('node:path');

const APACHE = 'apache\\bin\\httpd.exe';
const MYSQL = 'mysql\\bin\\mysqld.exe --defaults-file=mysql\\bin\\my.ini --standalone';

function quote(text) {
  return `'${text.replaceAll("'", "''")}'`;
}

function powershell(script) {
  const args = ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${script}`];
  return { file: 'powershell.exe', args };
}

// Runs the same commands as apache_start.bat and mysql_start.bat from XAMPP. No admin rights
// are needed. Each part of the detour through PowerShell and cmd has a reason:
// - Start-Process makes the servers independent of VS Code: they keep running after it closes
//   and do not lock its files.
// - "<nul >nul 2>&1" disconnects them from the hidden window. MySQL closes that window while
//   starting, and when still connected to it, it often crashed.
function startPlan(xampp, { apache, mysql }) {
  const programs = [apache && APACHE, mysql && MYSQL].filter(Boolean);
  const command = programs.map((program) => `start /b ${program} <nul >nul 2>&1`).join(' & ');
  return powershell(
    `Start-Process cmd.exe -WindowStyle Hidden -WorkingDirectory ${quote(xampp)} -ArgumentList '/d /c ${command}'`
  );
}

// Asks the servers to end by themselves. The stop scripts from XAMPP kill them instead, which can
// damage a database. Both servers wait for a named event: "ap<pid>_shutdown" (Apache) and
// "MySQLShutdown<pid>" (MySQL). Unlike mysqladmin this also works when root has a password.
// Ends with code 1 if a server from this XAMPP folder is still running.
function stopPlan(xampp) {
  const programs = ['apache\\bin\\httpd.exe', 'mysql\\bin\\mysqld.exe'].map((file) => quote(path.join(xampp, file)));
  return powershell(
    [
      `$programs = ${programs.join(', ')}`,
      'function Get-Servers { Get-Process httpd, mysqld -ErrorAction SilentlyContinue | Where-Object { $programs -contains $_.Path } }',
      '$asked = 0',
      '$clock = [Diagnostics.Stopwatch]::StartNew()',
      // Asks again until they end: MySQL opens its port a moment before it listens for the event.
      'while (($servers = @(Get-Servers)) -and $clock.Elapsed.TotalSeconds -lt $(if ($asked) { 60 } else { 5 })) { ' +
        'foreach ($id in $servers.Id) { foreach ($name in "ap${id}_shutdown", "MySQLShutdown$id") { ' +
        'try { [void][Threading.EventWaitHandle]::OpenExisting($name).Set(); $asked++ } catch { } } }; ' +
        'Start-Sleep -Milliseconds 200 }',
      'if (Get-Servers) { exit 1 }',
    ].join('; ')
  );
}

module.exports = {
  xamppPath: 'C:\\xampp',
  phpPath: (xampp) => path.join(xampp, 'php', 'php.exe'),
  startPlan,
  stopPlan,
};
