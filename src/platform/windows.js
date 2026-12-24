'use strict';

const { win32: path } = require('node:path');

const APACHE = 'apache\\bin\\httpd.exe';
const MYSQL = 'mysql\\bin\\mysqld.exe --defaults-file=mysql\\bin\\my.ini --standalone';

// Runs the same commands as apache_start.bat and mysql_start.bat from XAMPP. No admin rights
// are needed. Each part of the detour through PowerShell and cmd has a reason:
// - Start-Process makes the servers independent of VS Code: they keep running after it closes
//   and do not lock its files.
// - "<nul >nul 2>&1" disconnects them from the hidden window. MySQL closes that window while
//   starting, and when still connected to it, it often crashed.
function startPlan(xampp, { apache, mysql }) {
  const programs = [apache && APACHE, mysql && MYSQL].filter(Boolean);
  const command = programs.map((program) => `start /b ${program} <nul >nul 2>&1`).join(' & ');
  const folder = `'${xampp.replaceAll("'", "''")}'`;
  const script =
    "$ErrorActionPreference = 'Stop'; " +
    `Start-Process cmd.exe -WindowStyle Hidden -WorkingDirectory ${folder} -ArgumentList '/d /c ${command}'`;
  return { file: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', script] };
}

module.exports = {
  xamppPath: 'C:\\xampp',
  phpPath: (xampp) => path.join(xampp, 'php', 'php.exe'),
  startPlan,
};
