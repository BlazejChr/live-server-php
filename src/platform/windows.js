'use strict';

const { win32: path } = require('node:path');

function quote(text) {
  return `'${text.replaceAll("'", "''")}'`;
}

function startHidden(xampp, file, args = []) {
  const command = `Start-Process -WindowStyle Hidden -WorkingDirectory ${quote(xampp)} -FilePath ${quote(path.join(xampp, file))}`;
  return args.length ? `${command} -ArgumentList ${args.map(quote).join(',')}` : command;
}

// The same programs the XAMPP Control Panel runs. No admin rights are needed, and because
// PowerShell launches them, they keep running after VS Code closes.
function startPlan(xampp, { apache, mysql }) {
  const script = ["$ErrorActionPreference = 'Stop'"];
  if (apache) script.push(startHidden(xampp, 'apache\\bin\\httpd.exe'));
  if (mysql) {
    const config = path.join(xampp, 'mysql\\bin\\my.ini');
    script.push(
      startHidden(xampp, 'mysql\\bin\\mysqld.exe', [`--defaults-file="${config}"`, '--standalone'])
    );
  }
  return {
    file: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', script.join('; ')],
  };
}

module.exports = {
  xamppPath: 'C:\\xampp',
  phpPath: (xampp) => path.join(xampp, 'php', 'php.exe'),
  startPlan,
};
