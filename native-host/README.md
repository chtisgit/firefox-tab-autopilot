# Firefox native helper

The helper connects the sidebar to the local Claude Code CLI. It sends prompts in ordered chunks to the helper, pipes them to the CLI on standard input, streams text responses, and resumes each window's saved conversation after reopening the sidebar. Prompts are limited to 16 MiB of UTF-8 text; Claude’s context limits may be lower. Claude can request a page overview and page-script execution through a private local MCP bridge; the sidebar asks for approval for each operation unless its “Don't ask for permission” toggle is enabled.

On Linux, register the helper for the current user from the project directory using Node.js or Bun:

```sh
node native-host/install.js
# Or: bun native-host/install.js
```

Firefox 153 or later is required for the script execution API. The installer copies the helper, MCP bridge, uninstaller, and generated launcher to `~/.config/firefox-tab-autopilot/`. It creates `~/.mozilla/native-messaging-hosts/tab_autopilot_helper.json`, authorizing the add-on ID `tab-autopilot@local.invalid` and pointing to the installed launcher. The checkout is not needed after installation. The installer will not overwrite a different registration or modified installed files. The launcher records the absolute path of the Node.js or Bun executable used to run the installer, so Firefox can start it even if it is not on Firefox's PATH. Re-run the installer if the runtime path changes, to switch runtimes, or to update the helper.

The renamed add-on has a new ID and cannot access the previous add-on's saved sidebar conversations. The old helper registration and files remain untouched; remove the old helper with `node ~/.config/claude-firefox-sidebar/uninstall.js` if no longer needed. Old conversation workspaces remain under `~/.local/share/claude-firefox-sidebar/conversations/`.

In Firefox, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `tab-autopilot-test.zip` or the root `manifest.json`. Open the Tab Autopilot sidebar. It should show the chat interface with a **Helper connected** indicator. Enter a message, select a model and effort, and send it. The settings are locked after the first message; **New chat** clears the conversation and unlocks them. Claude Code must be installed and signed in; the helper looks for `~/.local/bin/claude` and then `claude` on Firefox’s PATH. Conversation workspaces and Claude session IDs persist under `~/.local/share/firefox-tab-autopilot/conversations/`; each Firefox window has its own conversation. Starting a new chat removes the previous workspace after the new state is saved. Each turn uses `--tools ""` to disable built-in tools, loads only the Firefox MCP server via `--strict-mcp-config`, and disables ordinary hooks. Script execution additionally requires the optional Firefox user-scripts permission. If registration happens after opening the sidebar, use **Try again**. Temporary add-ons need to be loaded again after Firefox exits.

To remove the native host registration and installed files, run `node ~/.config/firefox-tab-autopilot/uninstall.js` or `bun ~/.config/firefox-tab-autopilot/uninstall.js`. The uninstaller refuses to remove a different registration or modified installed files, and preserves unrelated files in the installation directory. It leaves Claude Code and the Firefox add-on installed.

Browser tools operate on the tab active when the message is sent, using its current HTTP or HTTPS page for each tool request. When approval is enabled, the dialog shows the target URL and the complete script; the extension checks that the URL has not changed between the request and execution. Deny returns an error to Claude. The toggle resets to off when the sidebar is reopened. Scripts execute in the page context and can return JSON-serializable values and ordinary `console` output. Tool output is bounded and marked when truncated. Browser-restricted pages and site restrictions may prevent injection.
