# Linux helper installation

## Prerequisites

* Firefox 153 or later.
* An installed, signed-in Claude Code CLI. Run `claude --version` to check the installation and `claude` to sign in if needed.
* Node.js or Bun.
* The Tab Autopilot source files from the same release as your Firefox extension.

Download and extract the source archive for your release from the [Tab Autopilot releases page](https://github.com/chtisgit/firefox-tab-autopilot/releases), or use a checkout of the matching release tag.

## Install

Open a terminal in the extracted source directory and run either command:

```sh
node installer/linux/install.js
# Or:
bun installer/linux/install.js
```

The installer runs for your current user and creates:

* Helper files under `~/.config/firefox-tab-autopilot/`.
* Firefox native messaging registration at `~/.mozilla/native-messaging-hosts/tab_autopilot_helper.json`.

Once installed, the helper runs independently of the source directory.

Load the matching Firefox extension and open its sidebar as described in the [main README](../../README.md). Look for **Helper connected**. If the sidebar was already open, click **Try again**.

## Update or troubleshoot

Close the sidebar before updating. Obtain the source files for the new extension release and rerun the installer. Existing conversations are preserved. The installer checks the existing installation and refuses to overwrite a different registration or locally modified installed files.

Firefox starts the helper through the generated executable launcher `~/.config/firefox-tab-autopilot/launch-helper.sh`. The launcher records the absolute path of the Node.js or Bun executable that ran the installer, including runtimes installed through a version manager. Rerun the installer if that path changes or you switch runtimes.

The helper looks for Claude Code at `~/.local/bin/claude` and then on Firefox's PATH. If the sidebar reports that Claude Code is missing, verify that one of these locations contains the executable.

If the sidebar reports a protocol mismatch, install the helper from the same release as the extension, then click **Try again**. If the helper is newer, update the extension or install its matching helper.

## Uninstall

Close the sidebar, then run:

```sh
node ~/.config/firefox-tab-autopilot/uninstall.js
# Or:
bun ~/.config/firefox-tab-autopilot/uninstall.js
```

The uninstaller checks its installed files and registration before removing them. Firefox, Claude Code, unrelated files and saved conversations are preserved. Conversation workspaces are stored under `~/.local/share/firefox-tab-autopilot/conversations/`.

If you installed an earlier development version named Claude Firefox Sidebar, its old registration and conversation files are separate. The new add-on uses a different ID, so its sidebar cannot restore conversations from that earlier version. To remove that helper, run its own installed uninstaller, if present:

```sh
node ~/.config/claude-firefox-sidebar/uninstall.js
```
