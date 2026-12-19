# Firefox port plan

## Assessment

A Firefox port is feasible, but full browser automation requires substantial rewriting. The old approach of signing in inside the extension is obsolete: Anthropic's existing OAuth client rejects the Firefox redirect. The new approach is to connect the sidebar to a local native helper that runs the user's authenticated Claude Code CLI and relays browser tool calls to Firefox. The Chrome debugger automation backend still needs a Firefox replacement.

The working extension lives directly in the project root. `chrome-src/1.0.102_0/` remains the reference copy. The root initially contained a formatted copy of the reference files; unused copied files have since been removed. The reference copy remains available for inspection.

## Port progress

The root manifest now loads a minimal Firefox background script and sidebar. The sidebar reuses the original CSS, fonts, and artwork, and connects through the background to a Node.js native-messaging helper. A ping/pong handshake confirms the connection and opens a chat interface; failures return to a retry screen. The helper launches Claude Code with the selected model and effort, receives chunked prompts from the sidebar, pipes them to CLI standard input, relays streamed text, and resumes the session while the connection remains open. Built-in tools remain disabled; the helper exposes two browser tools through a private local MCP bridge. DOM inspection and page scripts request per-call approval by default; the sidebar offers an opt-in toggle to skip those confirmations. Firefox user-scripts permission is still required for scripts. The Linux installer registers the helper for the current user. A fresh Firefox 153 ESR test confirmed the sidebar-to-helper handshake. The old compiled bundles have been removed from the working tree; the unchanged Chrome reference retains them.

The extension OAuth experiment reached Claude's authorization screen, but a manual test failed after authorization: `Redirect URI https://5015d6d21f7e28ced4c70fdd359b7e7a21b5e192.extensions.allizom.org/ is not supported by client.` This is a server-side client configuration restriction; changing the local redirect does not register it with Anthropic. Direct extension login is no longer the planned authentication path. The experimental OAuth code was removed from the working tree with the unused Chrome-derived bundles.

The manifest now targets Firefox 153 or later for userScripts.execute. Chat, DOM inspection, script execution and result relay have been verified in Firefox 153 on a local test page. The initial per-request approval, denial and navigation-rejection paths have been tested; wider browser automation remains incomplete. Event-page recovery and interactive sidebar behavior still require testing. The Chrome source remains the untouched reference.

## Native helper architecture

```text
Firefox sidebar <-> background script <-> native helper <-> Claude Code CLI
                           ^                    |
                           |<-- browser tools --|  (for example, via MCP)
```

The helper is a separately installed local program, registered with Firefox as a native-messaging host. Its manifest must authorize the Firefox add-on ID with `allowed_extensions`. The extension connects using the `nativeMessaging` permission and exchanges framed JSON messages with the helper. The helper launches the locally installed `claude` command, which uses the user's existing Claude Code sign-in and eligible subscription; it should not extract or relay OAuth credentials.

Use Claude Code's documented programmatic JSON streaming interface for chat and session events. Expose browser operations to Claude Code through a local MCP server or another supported tool interface, forward requests to the extension, and return results and errors to the CLI. Define explicit request IDs, cancellation, session and tab boundaries, disconnect recovery, and permission/approval handling. Verify the actual CLI protocol, authentication and subscription behavior, MCP permissions, streaming, and process lifecycle in a proof of concept before relying on them. The helper may need separate native-messaging and MCP processes or a local bridge; their arrangement is an implementation decision to validate.

Adapt the sidebar's login and chat flow to connect to the helper and show actionable installation, sign-in, and connection errors. The existing compiled bundles include Claude Code/native messaging and tool request/response code; inspect them for reusable pieces, but do not assume their protocol or sidebar chat integration already works in Firefox. The helper/CLI path does not require the extension's rejected OAuth redirect, though it may have different features and conversation history from Claude's hosted extension service.

## Required changes

| Area | Required work |
| --- | --- |
| Background process | Replace the extension service worker with Firefox background scripts, preserving ES module imports. Review lifecycle handling and state restoration. |
| Sidebar | Replace `chrome.sidePanel` calls with `browser.sidebarAction` and add `sidebar_action` to the manifest. Adapt per-tab panel behavior and user-gesture requirements. |
| Browser automation | Replace the `chrome.debugger` backend and its Chrome DevTools Protocol commands. |
| Website messaging | If website integration remains necessary, replace `externally_connectable` with a content-script bridge that validates origin, sender, message schema, and permitted operations. |
| Authentication | Replace extension OAuth with the local Claude Code CLI sign-in. Surface missing CLI and authentication errors; do not copy or expose CLI credentials. |
| Audio, GIF generation, and keepalive | Replace `chrome.offscreen` with a suitable Firefox extension document. Rework the background connection lifecycle rather than assuming Chrome's keepalive mechanism transfers unchanged. |
| Native helper and Claude Code | Implement and install a Firefox native-messaging host; authorize the add-on ID, launch Claude Code, relay chat and tool calls, and handle Firefox startup arguments. |
| Other browser APIs | Check tab grouping, request-header rules, API return values, permissions, script injection, and hardcoded `chrome-extension://` checks against the chosen Firefox version. |
| Manifest and packaging | Define a stable Firefox add-on ID and supported minimum version. Remove or adapt Chrome-specific manifest fields and permissions. Validate the resulting package with Firefox tooling. The copied Chrome integrity metadata no longer matches the formatted JavaScript and is not Firefox package signing. |

Firefox supports ES modules; the imports in the existing bundles do not themselves require conversion to classic scripts.

## Automation backend

The current implementation uses debugger attachment and Chrome DevTools Protocol commands for:

- Mouse clicks, keyboard events, and text insertion.
- Screenshots and focus emulation.
- JavaScript execution in page contexts.
- Console and network event collection.
- JavaScript dialog handling and navigation events.

Firefox does not provide the Chrome extension debugger backend needed by this implementation. Current Firefox has also removed its former CDP support, so forwarding the existing commands to Firefox is not a solution.

Two approaches need evaluation:

### Extension-only implementation

Use content scripts for DOM reading and form interactions, alongside Firefox extension APIs for navigation and screenshots. This avoids a separate installed program, but would have limitations around trusted input, browser dialogs, page execution contexts, and some network inspection features. Synthetic DOM events are not equivalent to debugger-generated input.

### Native helper with WebDriver BiDi

Introduce a local helper that translates automation requests into Firefox WebDriver BiDi operations. This requires a separate program, Firefox automation setup, and a secure communication channel. It is a larger deployment change and must be proven against the intended browser session before committing to the approach.

Choose the backend after a small proof of concept demonstrates the required interactions and preserves permission checks, site restrictions, and session isolation. Do not silently treat unavailable automation operations as successful.

## Windows support

The sidebar and most helper logic are cross-platform. A first experimental Windows PowerShell installer and offline test bundle are under `installer/windows/`; the Linux installer remains separate. The offline bundle includes the tracked [Windows installation guide](installer/windows/README.md). A graphical installer, upgrade flow, and production Windows support require further implementation and testing:

1. **Native host installation:** Generate a Windows launcher and native messaging manifest, and register the manifest under the current user's `Software\Mozilla\NativeMessagingHosts\tab_autopilot_helper` registry key. Preserve the extension ID in `allowed_extensions`, handle existing registrations safely, and document installation and removal. Firefox supports a batch launcher for native hosts; quote paths carefully, including paths with spaces and non-ASCII characters.
2. **Private MCP bridge:** Test the existing filesystem Unix-domain socket approach with Bun on Windows using the included two-process probe. Windows supports Unix-domain sockets, but this runtime path is unverified. If it does not work reliably, evaluate unique Windows named pipes. Retain the per-helper authentication token, review access permissions, and test concurrent helpers and cleanup.
3. **Claude Code discovery and launch:** Find the Windows Claude Code installation and handle its executable or launcher form. A `.cmd` or `.bat` launcher needs an appropriate Windows process invocation; handle quoting safely and continue sending prompts through standard input.
4. **Process lifecycle and temporary directories:** Verify how Firefox's Windows Job object, sidebar closure, helper crashes, and Claude termination affect child processes. Normal cleanup should remove conversation directories; consider how to safely handle leftovers after forced termination, when cleanup handlers may not run.
5. **Windows validation:** Test installation, registration, connection and reconnect, sign-in, streaming and session resumption, model and effort settings, new-chat cleanup, tool approvals and results, multiple windows, and uninstallation. Check paths with spaces and non-ASCII characters, as well as the existing Python ZIP builder.

References: [Mozilla native messaging and Windows setup](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging), [Node.js named pipes](https://nodejs.org/api/net.html#ipc-support), and [Node.js child processes on Windows](https://nodejs.org/api/child_process.html#spawning-bat-and-cmd-files-on-windows).

## Implementation order

1. Completed: replace the extension login screen with helper connection status, register a Linux native host, and verify a Firefox-to-helper handshake.
2. Completed initial CLI integration: launch `claude -p`, stream responses, resume the conversation while connected, and report CLI errors. Validate further recovery and process shutdown cases.
3. Completed an initial MCP bridge for DOM inspection and JavaScript execution, including approval and result relay. Prototype form interactions and screenshots; document capabilities and limitations.
4. Choose and implement the Firefox automation backend, retaining approval gates, blocked-site handling, account boundaries, and tab/session isolation. Return explicit errors for unsupported operations.
5. Integrate the sidebar chat and tool display, connection recovery, and relevant options/storage. Evaluate which hosted-service features, website messaging, desktop integration, audio, GIF generation, and scheduling are still needed.
6. Validate navigation, frames, multiple tabs and windows, account and session changes, background suspension, reconnects, cancellation, and rejection paths.
7. Package the extension and helper and establish installation, native-host registration, and signing workflows.

## Open questions

- How should the helper and MCP server communicate while keeping sessions and browser targets isolated?
- Which existing Claude Code bridge and sidebar components can be reused without relying on the rejected OAuth flow?
- Is extension-only automation sufficient, or is WebDriver BiDi needed for some operations?
- Which Firefox versions must be supported, and which Claude Code versions and subscription types work with the selected integration?
- Which hosted extension features and conversation history should be replaced or omitted?
- Can the compiled bundles be maintained through targeted patches, or should the relevant modules be reconstructed before larger changes?

## References

- [Firefox background scripts and service-worker differences](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/background)
- [Firefox sidebars](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/user_interface/Sidebars)
- [User-action requirements](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/User_actions)
- [Website messaging and externally_connectable](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/externally_connectable)
- [OAuth identity and redirect setup](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/API/identity)
- [Native messaging differences](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging)
- [Firefox remote protocols and CDP removal](https://firefox-source-docs.mozilla.org/remote/Prefs.html)
- [Chrome extension compatibility differences](https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Chrome_incompatibilities)
- [Run Claude Code programmatically](https://code.claude.com/docs/en/headless)
- [Connect Claude Code to tools via MCP](https://code.claude.com/docs/en/mcp)
