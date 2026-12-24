'use strict';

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

module.exports = {
  xamppPath: '/opt/lampp',
  phpPath: (xampp) => path.join(xampp, 'bin', 'php'),
  startPlan,
};
