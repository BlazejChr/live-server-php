'use strict';

const fs = require('node:fs');
const path = require('node:path');

// Each package contains only the file for its own system, so null means the wrong package:
// VS Code does not stop anyone from installing the Windows VSIX on Linux.
const file = path.join(__dirname, process.platform === 'win32' ? 'windows.js' : 'linux.js');
module.exports = fs.existsSync(file) ? require(file) : null;
