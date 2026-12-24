'use strict';

const fs = require('node:fs');
const { posix: path } = require('node:path');

function quote(text) {
  return /^[\w./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}

// XAMPP needs root on Linux, so it starts in a terminal where sudo can ask for the password.
function startPlan(xampp, { apache, mysql }) {
  const lampp = `sudo ${quote(path.join(xampp, 'lampp'))}`;
  const commands = [];
  if (apache) commands.push(`${lampp} startapache`);
  if (mysql) commands.push(`${lampp} startmysql`);
  return { shell: '/bin/bash', command: commands.join(' && ') };
}

function stopPlan(xampp) {
  const lampp = `sudo ${quote(path.join(xampp, 'lampp'))}`;
  return { shell: '/bin/bash', command: `${lampp} stopapache && ${lampp} stopmysql` };
}

// A shell waiting for a command is itself the foreground process of its terminal.
function isShellIdle(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const [, , group, , , foregroundGroup] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    return group === foregroundGroup;
  } catch {
    return false; // the shell has ended
  }
}

module.exports = {
  xamppPath: '/opt/lampp',
  phpPath: (xampp) => path.join(xampp, 'bin', 'php'),
  startPlan,
  stopPlan,
  isShellIdle,
};
