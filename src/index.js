#!/usr/bin/env node

const {
  alertIpChange,
  collectLocalIPs,
  collectPublicIPs,
  formatSnapshot,
  startMonitoring
} = require("./ip-monitor");

const CLI_NAME = "net-ip-watch";

function createUsageError(message) {
  const error = new Error(message);
  error.name = "UsageError";
  return error;
}

function getScopeLabel(target) {
  return target === "local" ? "本地 IP" : "公网 IP";
}

function getEmptyText(target) {
  return target === "local"
    ? "未检测到可用的本地 IP。"
    : "未检测到可用的公网 IP。";
}

function printHelp() {
  console.log(`用法:
  ${CLI_NAME} [--target public|local] [--interval 秒数] [--interface 网卡名] [--once]

参数:
  --target    监测目标，默认 public
  --interval  轮询间隔，单位秒，默认 5
  --interface 只在 local 模式下生效，可重复传入，也可用逗号分隔
  --once      只打印当前目标 IP，不持续监测
  --help      显示帮助

示例:
  ${CLI_NAME} --once
  ${CLI_NAME} --target local --interface en0
`);
}

function parseArgs(argv) {
  const options = {
    target: "public",
    intervalSeconds: 5,
    interfaces: [],
    once: false
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--once") {
      options.once = true;
      continue;
    }

    if (arg === "--help" || arg === "-h") {
      options.help = true;
      continue;
    }

    if (arg === "--interval") {
      const value = Number(argv[index + 1]);

      if (!Number.isFinite(value) || value <= 0) {
        throw createUsageError("--interval 需要传入大于 0 的秒数");
      }

      options.intervalSeconds = value;
      index += 1;
      continue;
    }

    if (arg === "--target") {
      const value = argv[index + 1];

      if (value !== "public" && value !== "local") {
        throw createUsageError("--target 只能是 public 或 local");
      }

      options.target = value;
      index += 1;
      continue;
    }

    if (arg === "--interface") {
      const value = argv[index + 1];

      if (!value) {
        throw createUsageError("--interface 需要传入网卡名");
      }

      options.interfaces.push(
        ...value
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean)
      );
      index += 1;
      continue;
    }

    throw createUsageError(`不支持的参数: ${arg}`);
  }

  if (options.target !== "local" && options.interfaces.length > 0) {
    throw createUsageError("--interface 仅适用于 --target local");
  }

  return options;
}

function logCurrentIPs(entries, { scopeLabel, emptyText }) {
  console.log(`当前${scopeLabel}:`);
  console.log(formatSnapshot(entries, { emptyText }));
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    printHelp();
    return;
  }

  const scopeLabel = getScopeLabel(options.target);
  const emptyText = getEmptyText(options.target);
  const getEntries =
    options.target === "local"
      ? () =>
          collectLocalIPs(undefined, {
            interfaceNames: options.interfaces
          })
      : () => collectPublicIPs();
  const currentEntries = await getEntries();

  if (options.once) {
    logCurrentIPs(currentEntries, { scopeLabel, emptyText });
    return;
  }

  console.log(
    `开始监测${scopeLabel}，轮询间隔 ${options.intervalSeconds} 秒。按 Ctrl+C 结束。`
  );
  logCurrentIPs(currentEntries, { scopeLabel, emptyText });

  const monitor = await startMonitoring({
    intervalMs: options.intervalSeconds * 1000,
    initialEntries: currentEntries,
    getEntries,
    onChange: (diff, nextEntries) =>
      alertIpChange(diff, nextEntries, {
        emptyText,
        scopeLabel
      })
  });

  const shutdown = () => {
    monitor.stop();
    console.log("\n已停止监测。");
    process.exit(0);
  };

  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((error) => {
  console.error(error.message);

  if (error.name === "UsageError") {
    printHelp();
  }

  process.exit(1);
});
