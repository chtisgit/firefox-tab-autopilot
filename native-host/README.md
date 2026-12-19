# Firefox native helper

The helper connects the sidebar to the local Claude Code CLI. It sends prompts in ordered chunks to the helper, pipes them to the CLI on standard input, streams text responses, and resumes each window's saved conversation after reopening the sidebar. Prompts are limited to 16 MiB of UTF-8 text; Claude’s context limits may be lower. Claude can request a page overview, page-script execution, navigation and screenshots through a private local MCP bridge; the sidebar asks for approval for each operation unless its “Don't ask for permission” toggle is enabled.

## Installation and troubleshooting

Follow the [Linux installation guide](../installer/linux/README.md) or the [Windows installation guide](../installer/windows/README.md) for registration, updates and removal. Firefox 153 or later is required. The installed helper and extension must use the same protocol version.

## Claude Code sessions

The helper looks for the native Claude Code executable in `.local/bin/` in the user's home directory, then on Firefox's PATH. On Windows it looks for `claude.exe`. Claude Code must already be installed and signed in.

Conversation workspaces and Claude session IDs persist under `.local/share/firefox-tab-autopilot/conversations/` in the user's home directory. Each Firefox window has its own conversation. Starting a new chat removes the previous workspace after the new state is saved. Each turn uses `--tools ""` to disable built-in tools, loads only the Firefox MCP server via `--strict-mcp-config`, and disables ordinary hooks. Script execution requires Firefox's optional user-scripts permission.

The shared `protocol-version.json` is copied into each installation. Increment it whenever the sidebar–helper protocol changes, independently of the extension's release version.

Browser tools operate on the window's selected automation tab, using its current HTTP or HTTPS page for each tool request. Changing targets requires confirmation and is disabled during a response. When approval is enabled, the dialog shows the target URL and the complete script; the extension checks that the URL has not changed between the request and execution. Deny returns an error to Claude. The toggle resets to off when the sidebar is reopened. Scripts execute in the page context and can return JSON-serializable values and ordinary `console` output. Tool output is bounded and marked when truncated. Browser-restricted pages and site restrictions may prevent injection.
