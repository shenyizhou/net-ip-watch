const { McpServer } = require("@modelcontextprotocol/sdk/server/mcp.js");
const z = require("zod/v4");

const packageJson = require("../package.json");
const { collectLocalIPs, collectPublicIPs } = require("./ip-monitor");

const MCP_SERVER_NAME = "net-ip-watch-mcp";
const TOOL_NAMES = {
  getPublicIp: "get_public_ip",
  getLocalIps: "get_local_ips"
};

const entrySchema = z.object({
  name: z.string(),
  family: z.enum(["IPv4", "IPv6"]),
  address: z.string(),
  cidr: z.string().nullable(),
  source: z.string().nullable()
});

const resultSchemaBase = {
  ok: z.boolean(),
  entries: z.array(entrySchema),
  code: z.string().nullable(),
  message: z.string().nullable()
};

const publicIpResultSchema = {
  ...resultSchemaBase,
  target: z.literal("public")
};

const localIpResultSchema = {
  ...resultSchemaBase,
  target: z.literal("local")
};

function normalizePublicEntries(entries) {
  return entries.map((entry) => ({
    name: "public",
    family: entry.family,
    address: entry.address,
    cidr: entry.cidr ?? null,
    source: entry.source ?? null
  }));
}

function normalizeLocalEntries(entries) {
  return entries.map((entry) => ({
    name: entry.name,
    family: entry.family,
    address: entry.address,
    cidr: entry.cidr ?? null,
    source: null
  }));
}

function createStructuredResult(target, entries, code, message) {
  return {
    ok: code === null,
    target,
    entries,
    code,
    message
  };
}

function createSuccessResult(target, entries) {
  const structuredContent = createStructuredResult(target, entries, null, null);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(structuredContent, null, 2)
      }
    ],
    structuredContent
  };
}

function createErrorResult(target, code, message) {
  const structuredContent = createStructuredResult(target, [], code, message);

  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(structuredContent, null, 2)
      }
    ],
    structuredContent,
    isError: true
  };
}

function normalizeTimeoutMs(timeoutMs) {
  if (typeof timeoutMs === "undefined") {
    return {
      ok: true,
      value: undefined
    };
  }

  if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
    return {
      ok: false,
      message: "timeoutMs must be a positive integer."
    };
  }

  return {
    ok: true,
    value: timeoutMs
  };
}

function normalizeInterfaces(interfaces) {
  if (typeof interfaces === "undefined") {
    return {
      ok: true,
      value: []
    };
  }

  const normalized = [];
  const seen = new Set();

  for (const item of interfaces) {
    const value = item.trim();

    if (!value) {
      return {
        ok: false,
        message: "interfaces must contain non-empty interface names."
      };
    }

    if (!seen.has(value)) {
      seen.add(value);
      normalized.push(value);
    }
  }

  return {
    ok: true,
    value: normalized
  };
}

function mapPublicError(error) {
  const message =
    error instanceof Error ? error.message : "Unknown public IP lookup error.";

  if (message.includes("不支持 fetch")) {
    return createErrorResult("public", "FETCH_UNAVAILABLE", message);
  }

  if (message.includes("无法获取公网 IP")) {
    return createErrorResult("public", "PUBLIC_IP_LOOKUP_FAILED", message);
  }

  return createErrorResult("public", "INTERNAL_ERROR", message);
}

function mapLocalError(error) {
  const message =
    error instanceof Error ? error.message : "Unknown local IP lookup error.";

  return createErrorResult("local", "INTERNAL_ERROR", message);
}

function createNetIpWatchMcpServer({
  collectPublicIPsImpl = collectPublicIPs,
  collectLocalIPsImpl = collectLocalIPs
} = {}) {
  const server = new McpServer({
    name: MCP_SERVER_NAME,
    version: packageJson.version
  });

  server.registerTool(
    TOOL_NAMES.getPublicIp,
    {
      description: "Get the current public egress IP address.",
      inputSchema: {
        timeoutMs: z
          .number()
          .int()
          .optional()
          .describe("Optional request timeout in milliseconds.")
      },
      outputSchema: publicIpResultSchema
    },
    async ({ timeoutMs = undefined }) => {
      const normalizedTimeout = normalizeTimeoutMs(timeoutMs);

      if (!normalizedTimeout.ok) {
        return createErrorResult(
          "public",
          "INVALID_ARGUMENT",
          normalizedTimeout.message
        );
      }

      try {
        const entries = await collectPublicIPsImpl({
          timeoutMs: normalizedTimeout.value
        });

        return createSuccessResult("public", normalizePublicEntries(entries));
      } catch (error) {
        return mapPublicError(error);
      }
    }
  );

  server.registerTool(
    TOOL_NAMES.getLocalIps,
    {
      description: "Get the current non-internal local IP addresses.",
      inputSchema: {
        interfaces: z
          .array(z.string())
          .optional()
          .describe(
            "Optional list of interface names to include, such as en0 or utun0."
          )
      },
      outputSchema: localIpResultSchema
    },
    async ({ interfaces = undefined }) => {
      const normalizedInterfaces = normalizeInterfaces(interfaces);

      if (!normalizedInterfaces.ok) {
        return createErrorResult(
          "local",
          "INVALID_ARGUMENT",
          normalizedInterfaces.message
        );
      }

      try {
        const entries = collectLocalIPsImpl(undefined, {
          interfaceNames: normalizedInterfaces.value
        });

        return createSuccessResult("local", normalizeLocalEntries(entries));
      } catch (error) {
        return mapLocalError(error);
      }
    }
  );

  return server;
}

module.exports = {
  MCP_SERVER_NAME,
  TOOL_NAMES,
  createNetIpWatchMcpServer
};
