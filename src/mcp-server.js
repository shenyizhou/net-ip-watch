#!/usr/bin/env node

const { StdioServerTransport } = require("@modelcontextprotocol/sdk/server/stdio.js");

const { createNetIpWatchMcpServer } = require("./mcp");

async function startServer() {
  const server = createNetIpWatchMcpServer();
  const transport = new StdioServerTransport();

  await server.connect(transport);

  return server;
}

if (require.main === module) {
  let activeServer;

  startServer()
    .then((server) => {
      activeServer = server;
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });

  const shutdown = async () => {
    try {
      if (activeServer) {
        await activeServer.close();
      }
    } finally {
      process.exit(0);
    }
  };

  process.on("SIGINT", () => {
    void shutdown();
  });

  process.on("SIGTERM", () => {
    void shutdown();
  });
}

module.exports = {
  startServer
};
