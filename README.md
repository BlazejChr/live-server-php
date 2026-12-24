# Live Server - PHP

**One click from the file you are editing to the right page in the browser.** For VS Code and XAMPP, on Windows and Linux.

[![CI](https://github.com/BlazejChr/live-server-php/actions/workflows/ci.yml/badge.svg)](https://github.com/BlazejChr/live-server-php/actions/workflows/ci.yml) · [Polska wersja](README.pl.md)

![The Go Live PHP button next to Go Live in the VS Code status bar](images/status-bar.png)

## The problem it solves

I built it while practising for **INF.03**, the Polish vocational exam in web development (HTML, CSS, JavaScript, PHP and MySQL).
Practising means dozens of small projects, each in its own folder, and with XAMPP every one of them starts the same way: open `localhost`, click through the folder list, find the right page, and press F5 after every change.

This extension removes that. Click **Go Live PHP** in any project file and the page opens.
It is a good fit for INF.03 practice, and for any small PHP project that runs on XAMPP.

## What it does

- **Starts XAMPP** (Apache and MySQL) if it is not running.
- **Opens the right page from any file.** From a CSS or JS file it opens the page that links to it, not a folder list.
- **Refreshes the page when you save.** CSS changes appear without a reload.
- **Handles details pages.** `film.php` needs `?id=3` to work, so it opens the last address you viewed, or the page that links to it.
- **Stops with one click, like Live Server.** While it runs, the button shows the port. Click it to stop the preview together with XAMPP.
- **Works in any folder,** not only in `htdocs`.
- **Leaves nothing behind.** It creates no files, folders or links.

## Installation

You need [VS Code](https://code.visualstudio.com/) and [XAMPP](https://www.apachefriends.org/). It was tested with XAMPP 8.2.

1. Download the file for your system from [Releases](https://github.com/BlazejChr/live-server-php/releases):
   - Windows: `live-server-php-win32-x64.vsix`
   - Linux: `live-server-php-linux-x64.vsix`
2. In VS Code open **Extensions**, click **...** and choose **Install from VSIX...**

Then open a project file and click **Go Live PHP** in the status bar, or right-click a file and choose **Open with Live Server - PHP**.
The button changes to **PHP Port : 5580**, and clicking it stops the live preview and XAMPP. To open another page in the meantime, use the right-click menu.
If XAMPP cannot be stopped, for example after a wrong password, the preview stays on and you can click again.

| | Windows | Linux |
|---|---|---|
| How XAMPP starts | In the background, like from the XAMPP Control Panel | In a terminal, because `sudo` asks for your password |
| What is run | `httpd.exe` and `mysqld.exe` | `lampp startapache` and `lampp startmysql` |
| How XAMPP stops | Apache and MySQL are asked to end by themselves, so the database is closed properly | `lampp stopapache` and `lampp stopmysql` in the same terminal |

### Settings

| Setting | Default | Meaning |
|---|---|---|
| `liveServerPhp.xamppPath` | `C:\xampp` or `/opt/lampp` | XAMPP folder |
| `liveServerPhp.apachePort` | `80` | Apache port |
| `liveServerPhp.mysqlPort` | `3306` | MySQL port |

## How it works

```
browser  →  localhost:5580       →  Apache or PHP server  →  MySQL
            adds live refresh       runs your PHP
```

1. XAMPP cannot refresh a page by itself, so a small proxy inside the extension sits in front of it. It adds a short script to each page on its way to the browser. Your files are not changed.
2. The script keeps a WebSocket connection open. When you save a file, the extension sends a message and the page refreshes.
3. Projects in `htdocs` are served by Apache. Any other folder is served by the PHP that comes with XAMPP, so nothing has to be copied or linked.

The proxy listens only on your own computer. Your PHP code does not need to know about port 5580: `mysqli_connect('localhost', ...)` works as usual.

**Good to know:** the result of a submitted `POST` form is not reloaded automatically, because that would send the form again and could add the same row to the database twice.

**Closing VS Code** stops only the preview. XAMPP keeps running until you stop it with the button, the XAMPP Control Panel (Windows) or `sudo /opt/lampp/lampp stop` (Linux).

**If another program uses port 80** (on Windows it is often IIS), the extension tells you which one instead of opening a wrong page. Stop that program, or change the Apache port in XAMPP and in the settings.

## How I built it with AI

The code was written by an AI agent, Claude Code. I would rather show how I worked with it than hide it, because getting a reliable result took more than one prompt.

| My part | The agent's part |
|---|---|
| The problem, the scope and the requirements | Code and tests |
| Decisions about how it should behave | Research and technical options |
| Using each version and sending it back with corrections | Fixes and checks |
| The decision to publish, after a review | Documentation drafts |

What that looked like in this project:

- **Plan before code.** My first request was for a plan only. After reading it I shelved that idea and asked for something smaller, before any code existed.
- **A narrow goal.** The first version had to do two things: start XAMPP and open the page. Everything else came from using it.
- **Short feedback loops.** I tried each version and sent back specific corrections: the button is in the wrong place, it must work from any file and folder, it must feel seamless, stopping it must also stop XAMPP.
- **Clear limits.** I required that the extension leaves nothing behind in the system. An earlier version linked project folders into `htdocs`; the current one does not.
- **Understanding what I ship.** I asked why the page uses another port, whether forms still work, how MySQL is reached and how the whole thing works. "How it works" above answers those questions.
- **Evidence instead of promises.** My agent is set up to write a failing test first and the code second. The finished extension was also run in separate VS Code windows with a real browser. This caught real bugs, such as broken addresses for folders with `#` in the name.
- **Measuring instead of guessing.** Before the release I asked for every check to be run, also on clean computers with a real XAMPP. On Windows, MySQL sometimes failed to start. The agent's first explanation turned out to be wrong once it was measured. The old way of starting MySQL worked 66 times out of 90, the current one 120 times out of 120.
- **Checking what already exists.** Before publishing I asked for similar projects. They are listed below.
- **Private and public kept apart.** My own version relies on a personal shell alias. For this repository it was replaced with standard XAMPP commands and settings.
- **Review before publishing.** Nothing was pushed until I had the finished repository to review.

## Development

There are no dependencies to install. You need Node.js 22 or newer.

```bash
npm test          # tests
npm run package   # builds both VSIX files into dist/ (needs bash and zip)
```

| File | Role |
|---|---|
| [`src/extension.js`](src/extension.js) | Button, messages and settings in VS Code |
| [`src/xampp.js`](src/xampp.js) | Finds the page, its address and a PHP server for it |
| [`src/live.js`](src/live.js) | Proxy and live refresh |
| [`src/platform/`](src/platform) | The only code that differs between Windows and Linux |

The tests run on Windows and Linux after every push. A [separate check](.github/workflows/xampp.yml) installs the finished packages in VS Code on clean Windows and Linux machines with a real XAMPP. The extension has to start XAMPP, open a page that reads from MySQL, refresh it in the browser after a change, then stop and start everything again three times.

## Similar projects

- [PHP XAMPP Runner](https://marketplace.visualstudio.com/items?itemName=DaryoushAlipourtirotir.php-xampp-runner): a much larger XAMPP toolkit for VS Code
- [Five Server](https://github.com/yandeu/five-server-vscode): a successor to Live Server with some PHP support
- [Browsersync](https://github.com/BrowserSync/browser-sync): a command-line tool that also works as a proxy
- [Live Server Web Extension](https://github.com/ritwickdey/live-server-web-extension): a browser add-on that brings Live Server to PHP pages

This project is not affiliated with XAMPP or Live Server.

## License

[MIT](LICENSE)
