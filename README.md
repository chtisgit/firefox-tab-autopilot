# Tab Autopilot

### Bring Claude into the browser. Give it a view of the page. Stay in control.

Tab Autopilot brings a Claude Code conversation alongside the page you're browsing. Ask questions, explore a page, and let Claude run JavaScript when a task calls for it—all from a Firefox sidebar connected to your local Claude CLI.

The extension uses your existing Claude Code sign-in through a small JavaScript helper running on Node.js or Bun. Its browser tools ask for your approval by default, and each tool call leaves a record in the chat.

---

## What you can do

- **Chat while you browse.** Responses stream into the sidebar with Markdown formatting. Choose a model and effort before your first message, and press **Ctrl+Enter** to send.
- **Get the lay of the land.** Claude can request a page overview with important regions, headings, links, text previews, and CSS selectors.
- **Work with the page.** Claude can run JavaScript in the selected page and receive its return value and console output. Scripts can read and modify the page.
- **Choose when to grant access.** Approve each browser operation or enable **Don't ask for permission** to skip confirmation prompts. Tool calls appear in the chat with details you can open.
- **Pick up where you left off.** Each Firefox window has its own saved conversation, model, and effort. Reopening its sidebar restores the transcript and resumes the Claude Code session.
- **Start fresh.** **New chat** clears that window's conversation, unlocks model and effort selection, and gives the helper a fresh session and working directory.

## Get started

### Prerequisites

- **Firefox 153 or later.** Running page scripts also requires Firefox's optional user-scripts permission.
- An installed, signed-in **Claude Code CLI**. On Linux, the helper also requires **Node.js or Bun**; the experimental Windows installer supplies its own Bun.
- **Python 3, Node.js and npm** to build the extension ZIP.
- **Linux** for the standard native helper installer. Experimental Windows installer sources are in `installer/windows/`.

### 1. Register the helper and build the extension

From the project directory, register the helper using either Node.js or Bun:

```sh
node installer/linux/install.js
# Or: bun installer/linux/install.js
```

Then build the extension:

```sh
npm ci
./build.sh
```

`npm ci` installs the build dependencies; after that, run `./build.sh` again whenever you need a new ZIP.

This copies the helper into `~/.config/firefox-tab-autopilot`, registers it with Firefox, and creates `tab-autopilot-test.zip`. The installed helper does not depend on the checkout.

### Experimental Windows helper

Install Claude Code separately in PowerShell with `irm https://claude.ai/install.ps1 | iex`, then sign in with `claude`. The Claude desktop app alone does not provide the CLI. Once this branch is published and the repository is publicly accessible, install the experimental helper in PowerShell with:

```powershell
irm https://raw.githubusercontent.com/chtisgit/firefox-tab-autopilot/windows/installer/windows/install.ps1 | iex
```

The installer downloads a single snapshot of the Windows branch and a pinned Bun Windows x64 release, verifies Bun's SHA-256 checksum, and installs for the current user under `%LOCALAPPDATA%\TabAutopilot`. It registers the helper with Firefox without changing the system PATH. The extension must use the same protocol version as the helper. This preview only supports a fresh install; to replace an existing test installation, first run `%LOCALAPPDATA%\TabAutopilot\uninstall.ps1` from PowerShell as `& "$env:LOCALAPPDATA\TabAutopilot\uninstall.ps1"`, then rerun the installer. The uninstaller leaves conversations and Claude Code in place.

For an offline Windows test bundle, build the extension and run `python3 installer/windows/build-test-bundle.py --bun-archive /path/to/bun-windows-x64.zip` with the pinned Bun archive. The bundle contains the extension and helper from the current checkout.

### 2. Load it in Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on**.
3. Select `tab-autopilot-test.zip` or the project's `manifest.json`.
4. Open the Tab Autopilot sidebar and look for **Helper connected**.

Temporary add-ons need to be loaded again after Firefox exits. If the sidebar was open before the helper was registered, use **Try again**.

### 3. Start a conversation

Select a model and effort, type your message, and send it. Those settings remain fixed after the first message to keep the conversation consistent. Use **New chat** when you want to change them or start over.

The sidebar shows the automation tab, initially chosen from the active tab when you send the first message in a conversation. You can browse other tabs while Claude works; use **Automate current tab** and confirm to change the target, or **Go to automated tab** to return to it. Switching targets is disabled during a response. If the target closes or moves to another window, choose a new one. The target is remembered per window when the sidebar is reopened. A new chat chooses its target when its first message is sent.

Browser tools use the target tab's current HTTP or HTTPS page for each request and check that its URL has not changed between the request and execution. Firefox-restricted pages and site restrictions can prevent access. The first message in a conversation includes the target tab's ID, title, and URL for Claude; this information is included again after changing targets.

See the [privacy notice](privacy.html) for what the extension sends and stores, and for how to remove local data.
The [attributions page](attribution.html) credits third-party resources and includes their bundled license notices.

## Behind the sidebar

```text
Firefox sidebar  ── native messaging ──>  JavaScript helper  ── stdin ──>  Claude Code
       ▲                                      │                              │
       └────────── responses and browser tool calls ◀────────────────────────┘
                                              │
                                    private MCP bridge
```

The helper streams Claude's replies to Firefox and resumes the CLI session for subsequent messages. Claude Code's built-in tools are disabled; the private MCP bridge exposes the page overview and script tools. Prompts are sent over standard input, with a 16 MiB UTF-8 limit; Claude's own context limits may be lower.

Firefox stores the visible transcript and tool-call details locally, associated with the window. Firefox's window session restoration can restore this association when a closed window is restored; a newly created window starts its own conversation. Claude Code maintains its own session history, so the helper sends only new prompts when resuming. Each conversation has a private working directory under `~/.local/share/firefox-tab-autopilot/conversations/` that survives helper shutdown and is removed when a new chat replaces it. If the sidebar closes during a response, the interrupted turn is marked in the restored chat. Firefox storage and Claude's session history can contain page data and are not encrypted by this extension.

### The generated launcher

`~/.config/firefox-tab-autopilot/launch-helper.sh` is generated by the installer alongside installed copies of the helper, MCP bridge, and uninstaller. It contains machine-specific absolute paths. The installer makes it executable and registers it with Firefox. Its contents look like this, with the actual paths substituted:

```sh
#!/bin/sh
exec '/absolute/path/to/node-or-bun' '/home/example/.config/firefox-tab-autopilot/tab-autopilot-helper.js' "$@"
```

The launcher records the absolute path of whichever runtime ran the installer, so Firefox can start the helper even when that runtime is not on Firefox's `PATH`. Re-run the installer if the runtime path changes, to switch between Node.js and Bun, or to install an updated helper.

The extension and helper check their protocol versions when connecting. If they do not match, run the helper installer from the same release as the extension and retry; if the helper is newer, update the extension or install its matching helper. Existing conversations are preserved.

The shared protocol version is recorded in `native-host/protocol-version.json` and is independent of the Firefox release version. Increment it whenever the protocol between the sidebar and native helper changes; package the matching extension and helper together. Claude Code's separate MCP protocol has its own compatibility requirements.

The rename uses a new Firefox add-on ID and native host. Previous sidebar storage and conversations are not transferred; the old installation and conversation files remain in their original locations. If you no longer need the old helper, its installed uninstaller can remove it: `node ~/.config/claude-firefox-sidebar/uninstall.js`.

To remove the native host registration and installed helper files, run `node ~/.config/firefox-tab-autopilot/uninstall.js` or `bun ~/.config/firefox-tab-autopilot/uninstall.js`. It leaves Claude Code and the Firefox add-on installed.

For registration details, troubleshooting, and uninstall instructions, see the [native helper README](native-host/README.md).

## Project map

| Path | Purpose |
| --- | --- |
| `sidepanel.html`, `sidebar.js`, `sidebar.css` | Sidebar interface, chat, approvals, and browser tool handling |
| `page-overview.js` | Page outline injected into the selected tab |
| `background.js` | Firefox background script and native messaging connection |
| `native-host/` | JavaScript helper and MCP bridge |
| `installer/linux/` | Linux installer and uninstaller |
| `build.sh` | Runs the extension ZIP build from any working directory |
| `build-firefox-zip.py` | Builds the temporary Firefox add-on ZIP |
| `vendor/` | Bundled markdown-it and DOMPurify browser builds and licenses |
| `PLAN.md` | Project history and development notes |
| `installer/windows/` | Experimental Windows installer and test-bundle sources |

### CSS purging

The ZIP build runs PurgeCSS on the project-authored `sidebar.css` and `privacy.css`. The source files remain unchanged; the purged copies are packaged in the ZIP. The already-purged inherited stylesheets in `assets/` are included as-is.

To run the CSS step separately:

```sh
npm ci
npm run purge:css
```

Purged files and lists of rejected selectors are written to `build/purged-css/`. The configuration scans the sidebar and privacy HTML and JavaScript, includes representative Markdown elements, and conservatively keeps font faces, CSS variables, and keyframes. When changing it, verify dynamic chat content, connection and error states, tool approvals and details, and keyboard focus.
