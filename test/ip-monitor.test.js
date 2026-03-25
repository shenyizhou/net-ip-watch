const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const {
  collectLocalIPs,
  collectPublicIPs,
  diffSnapshots,
  formatChanges,
  formatSnapshot,
  normalizePublicIP
} = require("../src/ip-monitor");

const cliPath = path.join(__dirname, "../src/index.js");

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
