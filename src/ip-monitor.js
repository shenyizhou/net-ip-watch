const os = require("node:os");
const net = require("node:net");
const { spawn } = require("node:child_process");

const DEFAULT_PUBLIC_IP_PROVIDERS = [
  {
    name: "ipify",
    url: "https://api64.ipify.org?format=json",
    parseResponse(body) {
      return JSON.parse(body).ip;
    }
  },
  {
    name: "ifconfig.me",
    url: "https://ifconfig.me/ip"
  },
  {
    name: "checkip.amazonaws.com",
    url: "https://checkip.amazonaws.com"
  }
];

function normalizeFamily(family) {
  if (family === 4 || family === "4" || family === "IPv4") {
    return "IPv4";
  }

  if (family === 6 || family === "6" || family === "IPv6") {
    return "IPv6";
  }

  return String(family ?? "");
}

function isIgnoredAddress(family, address) {
  if (!address) {
    return true;
  }

  if (family === "IPv6" && address.toLowerCase().startsWith("fe80:")) {
    return true;
  }

  return false;
}

function sortEntries(entries) {
  return [...entries].sort((left, right) => {
    return (
      left.name.localeCompare(right.name) ||
      left.family.localeCompare(right.family) ||
      left.address.localeCompare(right.address)
    );
  });
}

function formatEntry(entry) {
  const cidr = entry.cidr ? ` (${entry.cidr})` : "";
  const source = entry.source ? ` via ${entry.source}` : "";
  return `- ${entry.name} ${entry.family} ${entry.address}${cidr}${source}`;
}

function collectLocalIPs(
  networkInterfaces = os.networkInterfaces(),
  { interfaceNames } = {}
) {
  const entries = [];
  const interfaceFilter =
    interfaceNames && interfaceNames.length > 0
      ? new Set(interfaceNames)
      : null;

  for (const [name, addresses] of Object.entries(networkInterfaces ?? {})) {
    if (interfaceFilter && !interfaceFilter.has(name)) {
      continue;
    }

    if (!Array.isArray(addresses)) {
      continue;
    }

    for (const addressInfo of addresses) {
      if (!addressInfo || addressInfo.internal) {
        continue;
      }

      const family = normalizeFamily(addressInfo.family);

      if (family !== "IPv4" && family !== "IPv6") {
        continue;
      }

      if (isIgnoredAddress(family, addressInfo.address)) {
        continue;
      }

      entries.push({
        name,
        family,
        address: addressInfo.address,
        cidr: addressInfo.cidr ?? null
      });
    }
  }

  return sortEntries(entries);
}

function snapshotKey(entries) {
  return JSON.stringify(
    sortEntries(entries).map((entry) => ({
      name: entry.name,
      family: entry.family,
      address: entry.address,
      cidr: entry.cidr ?? null
    }))
  );
}

function normalizePublicIP(address, source) {
  const value = String(address ?? "").trim();
  const family = net.isIP(value);

  if (!family) {
    throw new Error(`返回了无效 IP: ${value || "<empty>"}`);
  }

  return {
    name: "公网",
    family: family === 6 ? "IPv6" : "IPv4",
    address: value,
    cidr: null,
    source
  };
}

async function collectPublicIPs({
  providers = DEFAULT_PUBLIC_IP_PROVIDERS,
  fetchImpl = globalThis.fetch,
  timeoutMs = 4000
} = {}) {
  if (typeof fetchImpl !== "function") {
    throw new Error("当前 Node.js 环境不支持 fetch，无法查询公网 IP");
  }

  const errors = [];

  for (const provider of providers) {
    try {
      const response = await fetchImpl(provider.url, {
        headers: {
          accept: "application/json, text/plain;q=0.9, */*;q=0.8",
          "user-agent": "net-ip-watch"
        },
        signal:
          typeof AbortSignal !== "undefined" &&
          typeof AbortSignal.timeout === "function"
            ? AbortSignal.timeout(timeoutMs)
            : undefined
      });

      if (
        response.ok === false ||
        (typeof response.status === "number" && response.status >= 400)
      ) {
        throw new Error(`HTTP ${response.status}`);
      }

      const body = await response.text();
      const parser =
        typeof provider.parseResponse === "function"
          ? provider.parseResponse
          : (value) => value.trim();

      return [normalizePublicIP(parser(body), provider.name)];
    } catch (error) {
      errors.push(`${provider.name}: ${error.message}`);
    }
  }

  throw new Error(
    `无法获取公网 IP，已尝试 ${providers.length} 个服务。${errors.join(" | ")}`
  );
}

function diffSnapshots(previousEntries, currentEntries) {
  const previousMap = new Map(
    previousEntries.map((entry) => [snapshotKey([entry]), entry])
  );
  const currentMap = new Map(
    currentEntries.map((entry) => [snapshotKey([entry]), entry])
  );

  const removed = previousEntries.filter(
    (entry) => !currentMap.has(snapshotKey([entry]))
  );
  const added = currentEntries.filter(
    (entry) => !previousMap.has(snapshotKey([entry]))
  );

  return {
    changed: added.length > 0 || removed.length > 0,
    added: sortEntries(added),
    removed: sortEntries(removed)
  };
}

function formatSnapshot(entries, { emptyText = "未检测到可用的 IP。" } = {}) {
  if (!entries.length) {
    return emptyText;
  }

  return entries.map(formatEntry).join("\n");
}

function formatChanges(diff) {
  if (!diff.changed) {
    return "IP 未发生变化。";
  }

  const sections = [];

  if (diff.removed.length > 0) {
    sections.push(`移除:\n${diff.removed.map(formatEntry).join("\n")}`);
  }

  if (diff.added.length > 0) {
    sections.push(`新增:\n${diff.added.map(formatEntry).join("\n")}`);
  }

  return sections.join("\n");
}

function toAppleScriptString(value) {
  return `"${String(value)
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\n/g, "\\n")}"`;
}

function notifyMacOS(title, message) {
  return new Promise((resolve) => {
    if (process.platform !== "darwin") {
      resolve(false);
      return;
    }

    const script = `display notification ${toAppleScriptString(
      message
    )} with title ${toAppleScriptString(title)}`;
    const child = spawn("osascript", ["-e", script], {
      stdio: "ignore"
    });

    child.once("error", () => resolve(false));
    child.once("exit", (code) => resolve(code === 0));
  });
}

function formatNotificationSummary(diff, scopeLabel = "IP") {
  const parts = [];

  if (diff.removed.length > 0) {
    parts.push(`移除 ${diff.removed.map((entry) => entry.address).join(", ")}`);
  }

  if (diff.added.length > 0) {
    parts.push(`新增 ${diff.added.map((entry) => entry.address).join(", ")}`);
  }

  return parts.join("；").slice(0, 200) || `${scopeLabel} 发生变化`;
}

async function alertIpChange(
  diff,
  currentEntries,
  {
    emptyText = "未检测到可用的 IP。",
    scopeLabel = "IP"
  } = {}
) {
  const timestamp = new Date().toLocaleString("zh-CN", {
    hour12: false
  });

  console.log(`\n[${timestamp}] 检测到${scopeLabel}变化`);
  console.log(formatChanges(diff));
  console.log("当前地址:");
  console.log(formatSnapshot(currentEntries, { emptyText }));
  process.stdout.write("\x07");

  await notifyMacOS(`${scopeLabel}已变化`, formatNotificationSummary(diff, scopeLabel));
}

async function startMonitoring({
  intervalMs = 5000,
  getEntries = collectLocalIPs,
  initialEntries,
  onChange = alertIpChange,
  onError = (error) => {
    console.error("监测过程中发生错误:", error);
  }
} = {}) {
  let previousEntries =
    initialEntries ?? (await Promise.resolve().then(() => getEntries()));
  let isTicking = false;

  const tick = async () => {
    if (isTicking) {
      return;
    }

    isTicking = true;

    try {
      const currentEntries = await Promise.resolve().then(() => getEntries());
      const diff = diffSnapshots(previousEntries, currentEntries);

      if (diff.changed) {
        await onChange(diff, currentEntries, previousEntries);
        previousEntries = currentEntries;
      }
    } catch (error) {
      onError(error);
    } finally {
      isTicking = false;
    }
  };

  const timer = setInterval(() => {
    void tick();
  }, intervalMs);

  return {
    initialEntries: previousEntries,
    async tick() {
      await tick();
    },
    stop() {
      clearInterval(timer);
    }
  };
}

module.exports = {
  DEFAULT_PUBLIC_IP_PROVIDERS,
  alertIpChange,
  collectLocalIPs,
  collectPublicIPs,
  diffSnapshots,
  formatChanges,
  formatNotificationSummary,
  formatSnapshot,
  normalizeFamily,
  normalizePublicIP,
  startMonitoring
};
