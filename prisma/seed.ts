import "dotenv/config";
import bcrypt from "bcryptjs";
import { Role, UserStatus } from "../generated/prisma/enums.js";
import config from "../src/config/index.js";
import { connectDatabase, disconnectDatabase, prisma } from "../src/lib/prisma.js";

async function seed() {
  await connectDatabase();
  console.log("Connected to PostgreSQL. Running FieldTrack seed...");

  const saltRounds = config.bcryptSaltRounds;

  // 1. Seed singleton Settings document (5-minute GPS interval for Free-Tier DB efficiency)
  await prisma.settings.upsert({
    where: { id: "default" },
    update: {
      gpsIntervalSeconds: 300,
    },
    create: {
      id: "default",
      companyName: "FieldTrack",
      timezone: "Asia/Dhaka",
      workStartTime: "09:00",
      workEndTime: "18:00",
      gpsIntervalSeconds: 300,
      minAccuracyMeters: 50,
      geofenceRadiusMeters: 200,
      offlineQueueEnabled: true,
      requireGpsForCheckIn: true,
      notifyManagerOnLateCheckIn: true,
    },
  });

  // 2. Seed initial pre-registered accounts (Admin, Manager, Employee)
  // NOTE: Public /auth/register is strictly disabled by policy.
  const defaultPassword = process.env.SEED_DEFAULT_PASSWORD || "FieldTrack@123";
  const passwordHash = await bcrypt.hash(defaultPassword, saltRounds);

  const initialUsers = [
    {
      employeeId: "EMP-001",
      name: "System Admin",
      email: "admin@fieldtrack.io",
      passwordHash,
      role: Role.admin,
      designation: "Operations Administrator",
      department: "Administration",
      team: "HQ",
      phone: "+8801700000001",
      status: UserStatus.active,
      isActive: true,
    },
    {
      employeeId: "EMP-002",
      name: "Team Manager",
      email: "manager@fieldtrack.io",
      passwordHash,
      role: Role.manager,
      designation: "Field Operations Manager",
      department: "Field Operations",
      team: "Dhaka North",
      phone: "+8801700000002",
      status: UserStatus.active,
      isActive: true,
    },
    {
      employeeId: "EMP-003",
      name: "Rose Rahman",
      email: "rose@fieldtrack.io",
      passwordHash,
      role: Role.employee,
      designation: "Field Executive",
      department: "Field Operations",
      team: "Dhaka North",
      phone: "+8801700000003",
      status: UserStatus.active,
      isActive: true,
    },
  ];

  for (const user of initialUsers) {
    await prisma.user.upsert({
      where: { email: user.email },
      update: {},
      create: user,
    });
  }

  console.log("Seed completed successfully:");
  console.log("  - Settings: default");
  console.log("  - Admin:    admin@fieldtrack.io");
  console.log("  - Manager:  manager@fieldtrack.io (team: Dhaka North)");
  console.log("  - Employee: rose@fieldtrack.io (team: Dhaka North)");
  console.log(`  - Default Password: ${defaultPassword} (change immediately in production)`);
}

seed()
  .catch((error) => {
    console.error("Seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await disconnectDatabase();
  });
