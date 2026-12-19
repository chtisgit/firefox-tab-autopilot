# Tab Autopilot

### Bring Claude into the browser. Give it a view of the page. Stay in control.

Tab Autopilot brings a Claude Code conversation alongside the page you're browsing. Ask questions, explore a page, and let Claude run JavaScript when a task calls for it—all from a Firefox sidebar connected to your local Claude CLI.

The extension uses your existing Claude Code sign-in through a small JavaScript helper running on Node.js or Bun. Its browser tools ask for your approval by default, and each tool call leaves a record in the chat.

---

## What you can do

- **Chat while you browse.** Responses stream into the sidebar with Markdown formatting. Choose a model and effort before your first message, and press **Ctrl+Enter** to send.
- **Get the lay of the land.** Claude can request a page overview with important regions, headings, links, text previews, and CSS selectors.
- **Work with the page.** Claude can run JavaScript in the selected page and receive its return value and console output. Scripts can read and modify the page. Claude can capture screenshots of the viewport or a selected element for visual inspection. Claude can also navigate the selected tab, reload it, and move through its history using a dedicated navigation tool.
- **Choose when to grant access.** Approve each browser operation or enable **Don't ask for permission** to skip confirmation prompts. Tool calls appear in the chat with details you can open. An amber border indicates when Claude is working on the automation tab, and Claude can highlight elements involved in its scripts.
- **Pick up where you left off.** Each Firefox window has its own saved conversation, model, and effort. Reopening its sidebar restores the transcript and resumes the Claude Code session.
- **Start fresh.** **New chat** clears that window's conversation, unlocks model and effort selection, and gives the helper a fresh session and working directory.

## Get started

### Prerequisites

- **Firefox 153 or later.** Running page scripts also requires Firefox's optional user-scripts permission.
- An installed, signed-in **Claude Code CLI**.
- A local Tab Autopilot helper installed for your operating system.

### 1. Install the helper and obtain the extension

Follow the installation guide for your operating system:

- [Linux](installer/linux/README.md)
- [Windows (x64)](installer/windows/README.md)

Obtain the extension from the [releases page](https://github.com/chtisgit/firefox-tab-autopilot/releases) and use the helper from the same release. If you are building the extension from source, install Python 3, Node.js and npm, then run these commands from the project directory:

```sh
npm ci
./build.sh
```

This creates `tab-autopilot-test.zip`. Run `./build.sh` again whenever you need a new ZIP.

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
   Firefox                      Native helper
┌───────────────┐         ┌────────────────────────┐
│ Sidebar       ◄────────► Main helper            ◄── stdin/stdout ──► Claude Code
└───────────────┘         │      ↕                 │                       ▲
                          │  private local socket  │                       │
                          │      ↕                 │                       │
                          │   MCP server           ◄─────── MCP ───────────┘
                          └────────────────────────┘
```

The helper streams Claude's replies to Firefox and resumes the CLI session for subsequent messages. Claude Code's built-in tools are disabled; the private MCP bridge exposes page overview, script execution, navigation and screenshot tools. Prompts are sent over standard input, with a 16 MiB UTF-8 limit; Claude's own context limits may be lower.

Firefox stores the visible transcript and tool-call details locally, associated with the window. Firefox's window session restoration can restore this association when a closed window is restored; a newly created window starts its own conversation. Claude Code maintains its own session history, so the helper sends only new prompts when resuming. Each conversation has a private working directory under `.local/share/firefox-tab-autopilot/conversations/` in your home directory that survives helper shutdown and is removed when a new chat replaces it. If the sidebar closes during a response, the interrupted turn is marked in the restored chat. Firefox storage and Claude's session history can contain page data and are not encrypted by this extension.

### Helper compatibility

The extension and helper check their protocol versions when connecting. If the helper is missing or incompatible, the sidebar provides a link to the installation instructions for the installed extension version. Follow the instructions, then click **Try again**. Existing conversations are preserved.

The shared protocol version in `native-host/protocol-version.json` is independent of the extension's release version. Increment it whenever the sidebar–helper protocol changes and package matching versions together. See the [native helper README](native-host/README.md) for implementation details.

## Project map

| Path | Purpose |
| --- | --- |
| `sidepanel.html`, `sidebar.js`, `sidebar.css` | Sidebar interface, chat, approvals, and browser tool handling |
| `page-overview.js` | Page outline injected into the selected tab |
| `page-indicator.js` | Isolated visual feedback and element outlines |
| `background.js` | Firefox background script and native messaging connection |
| `native-host/` | JavaScript helper and MCP bridge |
| `installer/linux/` | Linux installer and uninstaller |
| `build.sh` | Runs the extension ZIP build from any working directory |
| `build-firefox-zip.py` | Builds the temporary Firefox add-on ZIP |
| `vendor/` | Bundled markdown-it and DOMPurify browser builds and licenses |
| `PLAN.md` | Project history and development notes |
| `installer/windows/` | Windows installer and offline bundle sources |

### CSS purging

The ZIP build runs PurgeCSS on the project-authored `sidebar.css` and `privacy.css`. The source files remain unchanged; the purged copies are packaged in the ZIP. The already-purged inherited stylesheets in `assets/` are included as-is.

To run the CSS step separately:

```sh
npm ci
npm run purge:css
```

Purged files and lists of rejected selectors are written to `build/purged-css/`. The configuration scans the sidebar and privacy HTML and JavaScript, includes representative Markdown elements, and conservatively keeps font faces, CSS variables, and keyframes. When changing it, verify dynamic chat content, connection and error states, tool approvals and details, and keyboard focus.
