# net-ip-watch

[中文文档](./README.zh-CN.md)

`net-ip-watch` is a zero-dependency, CLI-first Node.js tool for watching IP changes. By default it monitors your public IP, and it can also switch to local interface mode when you want to watch specific network adapters.

Typical use cases:

- confirm whether your public IP changed after switching Wi-Fi, hotspot, VPN, or proxy
- watch a specific local interface and ignore unrelated virtual or tunnel adapters
- keep a terminal session running and get an immediate alert when the address changes

When a change is detected, the tool:

- prints the diff in the terminal
- triggers a terminal bell
- tries to send a macOS system notification

## Installation

Requires Node.js 18 or newer.

Install globally:

```bash
npm install -g net-ip-watch
```

Run without installing:

```bash
npx net-ip-watch --once
```

## CLI Usage

Monitor the current public IP continuously:

```bash
net-ip-watch
```

Print the current public IP once:

```bash
net-ip-watch --once
```

Use a custom polling interval in seconds:

```bash
net-ip-watch --interval 2
```

Switch to local interface mode:

```bash
net-ip-watch --target local
```

Limit monitoring to specific interfaces. You can repeat `--interface` or pass a comma-separated list:

```bash
net-ip-watch --target local --interface en0
net-ip-watch --target local --interface en0,utun0
```

Show help:

```bash
net-ip-watch --help
```

## Notes

- the default target is your public egress IP, the address seen by external services
- public IP lookup uses multiple providers and automatically falls back when one fails
- `--target local` filters loopback addresses and IPv6 `fe80::` link-local addresses
- if your machine has VPN, virtual, or tunnel adapters, use `--interface` to narrow the watch scope
- on non-macOS platforms the tool will skip system notifications without failing

## MCP Server

`net-ip-watch` can also run as an MCP server for agent and tool integrations.

If the package is already installed:

```bash
net-ip-watch-mcp
```

If you want to launch it through `npx`:

```bash
npx -y -p net-ip-watch net-ip-watch-mcp
```

Example MCP client configuration:

```json
{
  "mcpServers": {
    "net-ip-watch": {
      "command": "npx",
      "args": ["-y", "-p", "net-ip-watch", "net-ip-watch-mcp"]
    }
  }
}
```

Exposed tools:

- `get_public_ip`: returns the current public egress IP, with optional `timeoutMs`
- `get_local_ips`: returns current local IP addresses, with optional `interfaces`

Example structured result:

```json
{
  "ok": true,
  "target": "public",
  "entries": [
    {
      "name": "public",
      "family": "IPv4",
      "address": "154.84.135.10",
      "cidr": null,
      "source": "ipify"
    }
  ],
  "code": null,
  "message": null
}
```

On tool errors, the server still returns structured output with `ok: false` and a stable `code`, such as `INVALID_ARGUMENT`, `PUBLIC_IP_LOOKUP_FAILED`, `FETCH_UNAVAILABLE`, or `INTERNAL_ERROR`.

## Library Usage

The package also exports the monitoring functions if you want to use them in a script:

```js
const {
  alertIpChange,
  collectLocalIPs,
  collectPublicIPs,
  startMonitoring
} = require("net-ip-watch");
```

Example: fetch the current public IP once.

```js
const { collectPublicIPs } = require("net-ip-watch");

async function main() {
  const entries = await collectPublicIPs();
  console.log(entries);
}

main().catch(console.error);
```
