#!/usr/bin/env python3
"""Exercise the actual native helper and MCP bridge using a local fake Claude CLI."""
import json
import os
import shutil
import select
import time
import struct
import subprocess
import tempfile
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROTOCOL = json.loads((ROOT / "native-host/protocol-version.json").read_text())["version"]
FAKE_CLI = r'''#!/usr/bin/env node
const fs = require("node:fs");
const { spawn } = require("node:child_process");
const readline = require("node:readline");
const args = process.argv.slice(2);
const systemPrompt = args[args.indexOf("--append-system-prompt") + 1];
if (!systemPrompt.startsWith("You are operating inside Tab Autopilot, a Firefox sidebar") ||
    !systemPrompt.includes("highlightSelectors") ||
    !systemPrompt.includes("Prefer visible page interactions over making API requests in the background.") ||
    !systemPrompt.includes("Perform one visible interaction per tool call.") ||
    !systemPrompt.includes("A visible interaction may be followed by read-only inspection within the same tool call.") ||
    !systemPrompt.includes("Script-generated clicks do not provide trusted user activation.") ||
    !systemPrompt.includes("Only fall back to direct URLs or background API requests if the visible approach fails") ||
    !systemPrompt.includes("Avoid mentioning CSS selectors, HTML tags, specifics about how you use tool calls or other implementation details unless the user specifically asks for them.")) process.exit(3);
const config = JSON.parse(fs.readFileSync(args[args.indexOf("--mcp-config") + 1], "utf8")).mcpServers.firefox;
const request = JSON.parse(fs.readFileSync(0, "utf8"));
if (!args[args.indexOf("--allowedTools") + 1].split(",").includes("mcp__firefox__" + request.name)) process.exit(1);
const server = spawn(config.command, config.args, { env: {...process.env, ...config.env}, stdio: ["pipe", "pipe", "inherit"] });
const send = (method, params, id) => server.stdin.write(JSON.stringify({jsonrpc:"2.0", method, params, id}) + "\n");
send("tools/list", {}, 1);
readline.createInterface({input:server.stdout}).on("line", (line) => {
  const reply=JSON.parse(line);
  if (reply.id === 1) {
    if (!reply.result.tools.some(tool=>tool.name===request.name)) process.exit(2);
    send("tools/call", request, 2);
  } else if (reply.id === 2) {
    console.log(JSON.stringify({type:"result",result:JSON.stringify(reply.result),session_id:"12345678-1234-4234-8234-123456789abc"}));
    server.stdin.end();
  }
});
'''

def write(process, message):
    data = json.dumps(message).encode()
    process.stdin.write(struct.pack("=I", len(data)) + data)
    process.stdin.flush()

def read(process):
    deadline = time.monotonic() + 20
    def exact(size):
        chunks = bytearray()
        while len(chunks) < size:
            remaining = deadline - time.monotonic()
            assert remaining > 0 and select.select([process.stdout], [], [], remaining)[0], "Timed out waiting for helper"
            chunk = os.read(process.stdout.fileno(), size - len(chunks))
            assert chunk, "Helper exited before returning a complete frame"
            chunks.extend(chunk)
        return chunks
    return json.loads(exact(struct.unpack("=I", exact(4))[0]))

def exercise(runtime, home, request, response):
    cli = home / "claude"
    cli.write_text(FAKE_CLI)
    cli.chmod(0o700)
    bootstrap = f'require("node:os").homedir=()=>{json.dumps(str(home))}; require({json.dumps(str(ROOT / "native-host/tab-autopilot-helper.js"))});'
    process = subprocess.Popen([runtime, "-e", bootstrap], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, env={**os.environ, "TAB_AUTOPILOT_CLI": str(cli)})
    try:
        write(process, {"type":"ping","id":"ping","protocolVersion":PROTOCOL})
        assert read(process)["protocolVersion"] == PROTOCOL
        write(process, {"type":"open_chat","id":"open","conversationId":str(uuid.uuid4()),"create":True})
        assert read(process)["type"] == "open_chat_done"
        prompt = json.dumps(request)
        write(process, {"type":"chat_start","id":"turn","model":"sonnet","effort":"medium","bytes":len(prompt.encode())})
        write(process, {"type":"chat_chunk","id":"turn","index":0,"text":prompt})
        write(process, {"type":"chat_end","id":"turn","chunks":1})
        assert read(process)["type"] == "chat_started"
        if response is not None:
            tool = read(process)
            assert tool["type"] == "tool_request" and tool["name"] == request["name"]
            assert tool["arguments"] == request["arguments"]
            write(process, {"type":"tool_response","id":"turn","requestId":tool["requestId"],**response})
        chunks = []
        while True:
            result = read(process)
            if result["type"] == "chat_done":
                break
            assert result["type"] == "chat_delta", result
            chunks.append(result["text"])
        return json.loads("".join(chunks))
    finally:
        process.stdin.close()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

for runtime in filter(None, (shutil.which("node"), shutil.which("bun"))):
    with tempfile.TemporaryDirectory(prefix="tab-autopilot-tools-") as directory:
        response = '{"status":"complete","url":"https://example.com/","title":"Example"}'
        result = exercise(runtime, Path(directory), {"name":"navigate","arguments":{"action":"goto","url":"https://example.com/"}}, {"ok":True,"text":response})
        assert result == {"isError":False,"content":[{"type":"text","text":response}]}
        # A payload larger than the text truncation limit reaches MCP unchanged with typed image content.
        image = {"mimeType":"image/jpeg","data":"/9j/" + "A" * 80000,"width":100,"height":50}
        result = exercise(runtime, Path(directory), {"name":"take_screenshot","arguments":{}}, {"ok":True,"text":"Screenshot","image":image})
        assert result == {"isError":False,"content":[{"type":"text","text":"Screenshot"},{"type":"image","mimeType":"image/jpeg","data":image["data"]}]}
        result = exercise(runtime, Path(directory), {"name":"take_screenshot","arguments":{}}, {"ok":True,"text":"Screenshot","image":{**image,"mimeType":"image/svg+xml"}})
        assert result["isError"] and "Invalid browser tool response" in result["content"][0]["text"]
        result = exercise(runtime, Path(directory), {"name":"execute_script","arguments":{"code":"return 1;","highlightSelectors":["#search",".button"]}}, {"ok":True,"text":"1"})
        assert result["content"] == [{"type":"text","text":"1"}]
        result = exercise(runtime, Path(directory), {"name":"execute_script","arguments":{"code":"return 1;","highlightSelectors":[42]}}, None)
        assert result["isError"] and "Invalid or inactive browser tool request" in result["content"][0]["text"]
        print(f"{runtime}: navigation, screenshot and highlighted script tool discovery, relay and validation passed")
