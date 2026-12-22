import http from "http";
import app from "./app.js";
import config from "./config/index.js";
import { connectDatabase, disconnectDatabase } from "./lib/prisma.js";
import { initSocketServer, registerSocketLocationHandler } from "./lib/socket.js";
import { locationService } from "./modules/location/location.service.js";

const PORT = config.port;
let server: http.Server | undefined;

async function shutdown(signal: string) {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  if (server) {
    server.close(async () => {
      await disconnectDatabase();
      console.log("Database disconnected. Bye!");
      process.exit(0);
    });
  } else {
    await disconnectDatabase();
    process.exit(0);
  }
}

async function main() {
  try {
    await connectDatabase();
    console.log("PostgreSQL database connected successfully.");

    server = http.createServer(app);
    initSocketServer(server);

    registerSocketLocationHandler(async (user, payload, ipSecurity) => {
      const result = await locationService.recordPing(user, payload, ipSecurity);
      return { trackingActive: result.trackingActive };
    });

    server.listen(PORT, "0.0.0.0", () => {
      console.log(`FieldTrack backend running on http://0.0.0.0:${PORT}`);
      console.log(`Health check: http://localhost:${PORT}/api/v1/health`);
      console.log("Socket.IO real-time GPS tracking server attached.");
    });
  } catch (error) {
    console.error("Failed to start server / connect database:", error);
    await disconnectDatabase();
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

main();
