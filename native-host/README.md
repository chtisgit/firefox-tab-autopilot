# Firefox native helper

The helper connects the sidebar to the local Claude Code CLI. It sends prompts in ordered chunks to the helper, pipes them to the CLI on standard input, streams text responses, and resumes the conversation while the sidebar connection remains open. Prompts are limited to 16 MiB of UTF-8 text; Claude’s context limits may be lower. Claude can request a page overview and page-script execution through a private local MCP bridge; the sidebar asks for approval for each operation unless its “Don't ask for permission” toggle is enabled.

On Linux, register the helper for the current user from the project directory:

```sh
node native-host/install.js
```

Firefox 153 or later is required for the script execution API. The installer creates `~/.mozilla/native-messaging-hosts/claude_firefox_helper.json`, authorizing the add-on ID `claude-firefox-port@local.invalid` and pointing to a launcher in this checkout. Keep the checkout at the same path, or run the installer again after moving it (first remove the old manifest). It will not overwrite a different existing registration. The installer records the absolute path of the Node.js executable in `native-host/launch-helper.sh`, so Firefox can launch Node even if it was installed with NVM. Re-run the installer after changing your Node installation.

In Firefox, open `about:debugging#/runtime/this-firefox`, choose **Load Temporary Add-on**, and select `claude-firefox-test.zip` or the root `manifest.json`. Open the Claude sidebar. It should show the chat interface with a **Helper connected** indicator. Enter a message, select a model and effort, and send it. The settings are locked after the first message; **New chat** clears the conversation and unlocks them. Claude Code must be installed and signed in; the helper looks for `~/.local/bin/claude` and then `claude` on Firefox’s PATH. Each conversation gets a temporary working directory, which is removed when starting a new chat or on normal helper shutdown. Each turn uses `--tools ""` to disable built-in tools, loads only the Firefox MCP server via `--strict-mcp-config`, and disables ordinary hooks. Script execution additionally requires the optional Firefox user-scripts permission. Closing or reconnecting the sidebar starts a new conversation; the CLI may still store its own session history. If registration happens after opening the sidebar, use **Try again**. Temporary add-ons need to be loaded again after Firefox exits.

To unregister the helper, remove `~/.mozilla/native-messaging-hosts/claude_firefox_helper.json`. The installed manifest points to the checkout, so removing or moving the checkout breaks the connection.

Browser tools operate on the HTTP or HTTPS tab active when the message is sent. They check that its URL has not changed before executing. When approval is enabled, the dialog shows the target URL and the complete script; deny returns an error to Claude. The toggle resets to off when the sidebar is reopened. Scripts execute in the page context and can return JSON-serializable values and ordinary `console` output. Tool output is bounded and marked when truncated. Browser-restricted pages and site restrictions may prevent injection.
