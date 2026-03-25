const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");
const { InMemoryTransport } = require("@modelcontextprotocol/sdk/inMemory.js");

const {
  collectLocalIPs,
  collectPublicIPs,
  diffSnapshots,
  formatChanges,
  formatSnapshot,
  normalizePublicIP
} = require("../src/ip-monitor");
const {
  TOOL_NAMES,
  createNetIpWatchMcpServer
} = require("../src/mcp");

const cliPath = path.join(__dirname, "../src/index.js");
const mcpServerPath = path.join(__dirname, "../src/mcp-server.js");

async function connectInMemoryMcpClient(serverOptions = {}) {
  const server = createNetIpWatchMcpServer(serverOptions);
  const client = new Client({
    name: "net-ip-watch-test-client",
    version: "1.0.0"
  });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  await client.listTools();

  return {
    client,
    server
  };
}

async function closeMcpPair(client, server) {
  await Promise.allSettled([client.close(), server.close()]);
}

test("collectLocalIPs filters internal and link-local addresses", () => {
  const snapshot = collectLocalIPs({
    lo0: [
      {
        address: "127.0.0.1",
        family: "IPv4",
        internal: true,
        cidr: "127.0.0.1/8"
      }
    ],
    en0: [
      {
        address: "192.168.0.20",
        family: 4,
        internal: false,
        cidr: "192.168.0.20/24"
      },
      {
        address: "fe80::1",
        family: "IPv6",
        internal: false,
        cidr: "fe80::1/64"
      }
    ],
    utun0: [
      {
        address: "10.8.0.5",
        family: "IPv4",
        internal: false,
        cidr: "10.8.0.5/24"
      }
    ]
  });

  assert.deepEqual(snapshot, [
    {
      name: "en0",
      family: "IPv4",
      address: "192.168.0.20",
      cidr: "192.168.0.20/24"
    },
    {
      name: "utun0",
      family: "IPv4",
      address: "10.8.0.5",
      cidr: "10.8.0.5/24"
    }
  ]);
});

test("collectLocalIPs can limit results to specific interfaces", () => {
  const snapshot = collectLocalIPs(
    {
      en0: [
        {
          address: "192.168.0.20",
          family: 4,
          internal: false,
          cidr: "192.168.0.20/24"
        }
      ],
      utun0: [
        {
          address: "10.8.0.5",
          family: "IPv4",
          internal: false,
          cidr: "10.8.0.5/24"
        }
      ]
    },
    {
      interfaceNames: ["en0"]
    }
  );

  assert.deepEqual(snapshot, [
    {
      name: "en0",
      family: "IPv4",
      address: "192.168.0.20",
      cidr: "192.168.0.20/24"
    }
  ]);
});

test("collectPublicIPs falls back to the next provider", async () => {
  const providers = [
    {
      name: "broken",
      url: "https://broken.example.com"
    },
    {
      name: "working",
      url: "https://working.example.com",
      parseResponse(body) {
        return JSON.parse(body).ip;
      }
    }
  ];
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);

    if (url === "https://broken.example.com") {
      return {
        ok: false,
        status: 503,
        async text() {
          return "";
        }
      };
    }

    return {
      ok: true,
      status: 200,
      async text() {
        return '{"ip":"154.84.135.10"}';
      }
    };
  };

  const snapshot = await collectPublicIPs({
    providers,
    fetchImpl
  });

  assert.deepEqual(calls, [
    "https://broken.example.com",
    "https://working.example.com"
  ]);
  assert.deepEqual(snapshot, [
    {
      name: "公网",
      family: "IPv4",
      address: "154.84.135.10",
      cidr: null,
      source: "working"
    }
  ]);
});

test("diffSnapshots reports removed and added addresses", () => {
  const diff = diffSnapshots(
    [
      {
        name: "en0",
        family: "IPv4",
        address: "192.168.0.20",
        cidr: "192.168.0.20/24"
      }
    ],
    [
      {
        name: "en0",
        family: "IPv4",
        address: "192.168.0.21",
        cidr: "192.168.0.21/24"
      }
    ]
  );

  assert.equal(diff.changed, true);
  assert.equal(diff.removed[0].address, "192.168.0.20");
  assert.equal(diff.added[0].address, "192.168.0.21");
  assert.match(formatChanges(diff), /移除/);
  assert.match(formatChanges(diff), /新增/);
});

test("formatSnapshot returns readable fallback when no address exists", () => {
  assert.equal(formatSnapshot([]), "未检测到可用的 IP。");
});

test("diffSnapshots ignores public IP provider changes when address is the same", () => {
  const diff = diffSnapshots(
    [normalizePublicIP("154.84.135.10", "ipify")],
    [normalizePublicIP("154.84.135.10", "ifconfig.me")]
  );

  assert.equal(diff.changed, false);
  assert.deepEqual(diff.added, []);
  assert.deepEqual(diff.removed, []);
});

test("CLI help shows published command name", () => {
  const result = spawnSync(process.execPath, [cliPath, "--help"], {
    encoding: "utf8"
  });

  assert.equal(result.status, 0);
  assert.match(result.stdout, /net-ip-watch \[--target public\|local]/);
  assert.match(result.stdout, /net-ip-watch --once/);
});

test("CLI rejects interface filters for public target", () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, "--target", "public", "--interface", "en0"],
    {
      encoding: "utf8"
    }
  );

  assert.equal(result.status, 1);
  assert.match(result.stderr, /--interface 仅适用于 --target local/);
  assert.match(result.stdout, /用法:/);
});

test("MCP server lists public and local IP tools over stdio", async () => {
  const client = new Client({
    name: "net-ip-watch-stdio-test-client",
    version: "1.0.0"
  });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [mcpServerPath],
    cwd: path.join(__dirname, ".."),
    stderr: "pipe"
  });

  try {
    await client.connect(transport);
    const result = await client.listTools();
    const toolNames = result.tools.map((tool) => tool.name).sort();

    assert.deepEqual(toolNames, [
      TOOL_NAMES.getLocalIps,
      TOOL_NAMES.getPublicIp
    ]);
  } finally {
    await client.close();
  }
});

test("MCP get_public_ip returns structured public IP data", async () => {
  const { client, server } = await connectInMemoryMcpClient({
    collectPublicIPsImpl: async ({ timeoutMs } = {}) => {
      assert.equal(timeoutMs, 1500);

      return [
        {
          name: "公网",
          family: "IPv4",
          address: "154.84.135.10",
          cidr: null,
          source: "ipify"
        }
      ];
    }
  });

  try {
    const result = await client.callTool({
      name: TOOL_NAMES.getPublicIp,
      arguments: {
        timeoutMs: 1500
      }
    });

    assert.notEqual(result.isError, true);
    assert.deepEqual(result.structuredContent, {
      ok: true,
      target: "public",
      entries: [
        {
          name: "public",
          family: "IPv4",
          address: "154.84.135.10",
          cidr: null,
          source: "ipify"
        }
      ],
      code: null,
      message: null
    });
  } finally {
    await closeMcpPair(client, server);
  }
});

test("MCP get_public_ip maps provider failures to a stable error code", async () => {
  const { client, server } = await connectInMemoryMcpClient({
    collectPublicIPsImpl: async () => {
      throw new Error("无法获取公网 IP，已尝试 3 个服务。ipify: HTTP 503");
    }
  });

  try {
    const result = await client.callTool({
      name: TOOL_NAMES.getPublicIp,
      arguments: {}
    });

    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, {
      ok: false,
      target: "public",
      entries: [],
      code: "PUBLIC_IP_LOOKUP_FAILED",
      message: "无法获取公网 IP，已尝试 3 个服务。ipify: HTTP 503"
    });
  } finally {
    await closeMcpPair(client, server);
  }
});

test("MCP get_public_ip validates timeoutMs", async () => {
  const { client, server } = await connectInMemoryMcpClient({
    collectPublicIPsImpl: async () => {
      throw new Error("collectPublicIPsImpl should not be called");
    }
  });

  try {
    const result = await client.callTool({
      name: TOOL_NAMES.getPublicIp,
      arguments: {
        timeoutMs: 0
      }
    });

    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, {
      ok: false,
      target: "public",
      entries: [],
      code: "INVALID_ARGUMENT",
      message: "timeoutMs must be a positive integer."
    });
  } finally {
    await closeMcpPair(client, server);
  }
});

test("MCP get_local_ips trims and deduplicates requested interfaces", async () => {
  const { client, server } = await connectInMemoryMcpClient({
    collectLocalIPsImpl: (_networkInterfaces, { interfaceNames }) => {
      assert.equal(_networkInterfaces, undefined);
      assert.deepEqual(interfaceNames, ["en0", "utun0"]);

      return [
        {
          name: "en0",
          family: "IPv4",
          address: "192.168.0.20",
          cidr: "192.168.0.20/24"
        }
      ];
    }
  });

  try {
    const result = await client.callTool({
      name: TOOL_NAMES.getLocalIps,
      arguments: {
        interfaces: [" en0 ", "utun0", "en0"]
      }
    });

    assert.notEqual(result.isError, true);
    assert.deepEqual(result.structuredContent, {
      ok: true,
      target: "local",
      entries: [
        {
          name: "en0",
          family: "IPv4",
          address: "192.168.0.20",
          cidr: "192.168.0.20/24",
          source: null
        }
      ],
      code: null,
      message: null
    });
  } finally {
    await closeMcpPair(client, server);
  }
});

test("MCP get_local_ips rejects blank interface names", async () => {
  const { client, server } = await connectInMemoryMcpClient();

  try {
    const result = await client.callTool({
      name: TOOL_NAMES.getLocalIps,
      arguments: {
        interfaces: ["en0", " "]
      }
    });

    assert.equal(result.isError, true);
    assert.deepEqual(result.structuredContent, {
      ok: false,
      target: "local",
      entries: [],
      code: "INVALID_ARGUMENT",
      message: "interfaces must contain non-empty interface names."
    });
  } finally {
    await closeMcpPair(client, server);
  }
});
