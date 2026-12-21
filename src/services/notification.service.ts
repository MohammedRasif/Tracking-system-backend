import { Role } from "../../generated/prisma/enums.js";
import { prisma } from "../lib/prisma.js";
import { broadcastNotification } from "../lib/socket.js";

export async function createNotification(input: {
  title: string;
  message: string;
  type?: string;
  roleScope: Role[];
  team?: string | null;
  userId?: string | null;
}) {
  const notification = await prisma.notification.create({
    data: {
      title: input.title,
      message: input.message,
      type: input.type || "info",
      roleScope: input.roleScope,
      team: input.team ?? null,
      userId: input.userId ?? null,
      readBy: [],
    },
  });

  broadcastNotification(
    input.roleScope,
    input.team ?? null,
    input.userId ?? null,
    {
      id: notification.id,
      title: notification.title,
      message: notification.message,
      type: notification.type,
      time: notification.createdAt.toISOString(),
      read: false,
    }
  );

  return notification;
}
