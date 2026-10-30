# Claude Automation Sidebar

### Bring Claude into the browser. Give it a view of the page. Stay in control.

Claude Automation Sidebar brings a Claude Code conversation alongside the page you're browsing. Ask questions, explore a page, and let Claude run JavaScript when a task calls for it—all from a Firefox sidebar connected to your local Claude CLI.

The extension uses your existing Claude Code sign-in through a small Node.js helper. Its browser tools ask for your approval by default, and each tool call leaves a record in the chat.

---

## What you can do

- **Chat while you browse.** Responses stream into the sidebar with Markdown formatting. Choose a model and effort before your first message, and press **Ctrl+Enter** to send.
- **Get the lay of the land.** Claude can request a page overview with important regions, headings, links, text previews, and CSS selectors.
- **Work with the page.** Claude can run JavaScript in the selected page and receive its return value and console output. Scripts can read and modify the page.
- **Choose when to grant access.** Approve each browser operation or enable **Don't ask for permission** to skip confirmation prompts. Tool calls appear in the chat with details you can open.
- **Start fresh.** **New chat** clears the conversation, unlocks model and effort selection, and gives the helper a fresh session and temporary working directory.

## Get started

### Prerequisites

- **Firefox 153 or later.** Running page scripts also requires Firefox's optional user-scripts permission.
- **Node.js** and an installed, signed-in **Claude Code CLI**.
- **Python 3** to build the extension ZIP.
- **Linux** for the included native helper installer.

### 1. Register the helper and build the extension

From the project directory, run:

```sh
node native-host/install.js
python3 build-firefox-zip.py
```

This registers the local helper with Firefox and creates `claude-firefox-test.zip`. Keep the checkout in place: Firefox's registration points to a launcher inside it.

### 2. Load it in Firefox

1. Open `about:debugging#/runtime/this-firefox`.
2. Choose **Load Temporary Add-on**.
3. Select `claude-firefox-test.zip` or the project's `manifest.json`.
4. Open the Claude sidebar and look for **Helper connected**.

Temporary add-ons need to be loaded again after Firefox exits. If the sidebar was open before the helper was registered, use **Try again**.

### 3. Start a conversation

Select a model and effort, type your message, and send it. Those settings remain fixed after the first message to keep the conversation consistent. Use **New chat** when you want to change them or start over.

Browser tools use the HTTP or HTTPS tab that was active when you sent the message. Before executing, they check that its URL has not changed. Firefox-restricted pages and site restrictions can prevent access.

## Behind the sidebar

```text
Firefox sidebar  ── native messaging ──>  Node.js helper  ── stdin ──>  Claude Code
       ▲                                      │                              │
       └────────── responses and browser tool calls ◀────────────────────────┘
                                              │
                                    private MCP bridge
```

The helper streams Claude's replies to Firefox and resumes the CLI session for subsequent messages. Claude Code's built-in tools are disabled; the private MCP bridge exposes the page overview and script tools. Prompts are sent over standard input, with a 16 MiB UTF-8 limit; Claude's own context limits may be lower.

Each conversation uses a temporary working directory. The helper removes it when you start a new chat or when it shuts down normally. The Claude CLI may retain its own session history.

### The generated launcher

`native-host/launch-helper.sh` is created by `node native-host/install.js`. It is intentionally left out of the repository because it contains absolute paths specific to your machine and checkout. The installer makes it executable and registers it with Firefox. Its contents look like this, with the actual paths substituted:

```sh
#!/bin/sh
exec '/absolute/path/to/node' '/absolute/path/to/firefox-claude-extension/native-host/claude-firefox-helper.js' "$@"
```

The absolute Node.js path lets Firefox start the helper even when Node was installed with NVM and is not on Firefox's `PATH`. Re-run the installer if the Node.js path changes. If you move the checkout, remove the old native-messaging manifest first, then run the installer from the new location.

For registration details, troubleshooting, and uninstall instructions, see the [native helper README](native-host/README.md).

## Project map

| Path | Purpose |
| --- | --- |
| `sidepanel.html`, `sidebar.js`, `sidebar.css` | Sidebar interface, chat, approvals, and browser tool handling |
| `page-overview.js` | Page outline injected into the selected tab |
| `background.js` | Firefox background script and native messaging connection |
| `native-host/` | Node.js helper, MCP bridge, and Linux installer |
| `build-firefox-zip.py` | Builds the temporary Firefox add-on ZIP |
| `vendor/` | Bundled markdown-it and DOMPurify browser builds and licenses |
| `PLAN.md` | Project history and development notes |
