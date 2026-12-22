import express from "express";
import http from "http";
import app from "./src/app.js";
import config from "./src/config/index.js";
import { connectDatabase, disconnectDatabase } from "./src/lib/prisma.js";
import { initSocketServer, registerSocketLocationHandler } from "./src/lib/socket.js";
import { locationService } from "./src/modules/location/location.service.js";

// Reference express directly in the root entrypoint for Vercel Express auto-detection
const rootApp = express();
rootApp.use(app);

const server = http.createServer(rootApp);

initSocketServer(server);
registerSocketLocationHandler(async (user, payload, ipSecurity) => {
  const result = await locationService.recordPing(user, payload, ipSecurity);
  return { trackingActive: result.trackingActive };
});

async function shutdown(signal: string) {
  console.log(`\nReceived ${signal}. Shutting down gracefully...`);
  server.close(async () => {
    await disconnectDatabase();
    console.log("Database disconnected. Bye!");
    process.exit(0);
  });
}

// On Vercel Functions (Fluid Compute), Vercel imports the exported http.Server directly.
if (!process.env.VERCEL) {
  const PORT = config.port;

  connectDatabase()
    .then(() => {
      console.log("PostgreSQL database connected successfully.");
      server.listen(PORT, "0.0.0.0", () => {
        console.log(`FieldTrack backend running on http://0.0.0.0:${PORT}`);
        console.log(`Health check: http://localhost:${PORT}/api/v1/health`);
        console.log("Socket.IO real-time GPS tracking server attached.");
      });
    })
    .catch(async (error) => {
      console.error("Failed to start server / connect database:", error);
      await disconnectDatabase();
      process.exit(1);
    });

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

export default server;
