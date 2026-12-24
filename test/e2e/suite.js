'use strict';

// Runs inside VS Code. The pages report every load and colour change to visits.txt,
// so the test sees what the real browser did.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vscode = require('vscode');

const INDEX = `<?php
$row = mysqli_fetch_row(mysqli_query(mysqli_connect('localhost', 'root', ''), "SELECT CONCAT('mysql', ' ok')"));
file_put_contents(__DIR__ . '/visits.txt', "index v1 $row[0]\\n", FILE_APPEND);
?>
<!doctype html>
<link rel="stylesheet" href="css/style.css">
<body><script>
  let last;
  setInterval(() => {
    const { color } = getComputedStyle(document.body);
    if (color !== last) fetch('visit.php?color=' + encodeURIComponent((last = color)));
  }, 50);
</script></body>`;
const VISIT = `<?php file_put_contents(__DIR__ . '/visits.txt', "color $_GET[color]\\n", FILE_APPEND);`;

function createProject(root) {
  const write = (name, text) => fs.writeFileSync(path.join(root, name), text);
  fs.mkdirSync(path.join(root, 'css'), { recursive: true });
  write('index.php', INDEX);
  write('visit.php', VISIT);
  write('css/style.css', 'body { color: rgb(1, 1, 1); }\n');
  write('visits.txt', '');
  fs.chmodSync(path.join(root, 'visits.txt'), 0o666); // on Linux Apache runs as another user
}

exports.run = async () => {
  assert.ok(vscode.extensions.getExtension('blazejchr.live-server-php'), 'the extension is not installed');
  const root = vscode.workspace.workspaceFolders[0].uri.fsPath;
  createProject(root);
  console.log(root);
  const visits = () => fs.readFileSync(path.join(root, 'visits.txt'), 'utf8').split('\n').filter(Boolean);
  const waitFor = async (line, timeoutMs) => {
    const deadline = Date.now() + timeoutMs;
    while (!visits().includes(line)) {
      assert.ok(Date.now() < deadline, `"${line}" did not happen. Visits: ${JSON.stringify(visits())}`);
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };
  const loads = () => visits().filter((line) => line.startsWith('index')).length;

  const css = await vscode.window.showTextDocument(vscode.Uri.file(path.join(root, 'css', 'style.css')));
  await vscode.commands.executeCommand('liveServerPhp.open');
  await waitFor('index v1 mysql ok', 150_000); // includes starting XAMPP
  await waitFor('color rgb(1, 1, 1)', 30_000);
  console.log('  opened from a CSS file, with data from MySQL');

  const loadsBefore = loads();
  await css.edit((edit) => edit.replace(new vscode.Range(0, 0, 1, 0), 'body { color: rgb(2, 2, 2); }\n'));
  await css.document.save();
  await waitFor('color rgb(2, 2, 2)', 15_000);
  assert.equal(loads(), loadsBefore, 'a CSS change must not reload the page');
  console.log('  CSS refreshed without a reload');

  fs.writeFileSync(path.join(root, 'index.php'), INDEX.replace('index v1', 'index v2'));
  await waitFor('index v2 mysql ok', 15_000);
  console.log('  PHP change reloaded the page');
};
