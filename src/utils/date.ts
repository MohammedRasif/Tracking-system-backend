export function formatDateInTimezone(
  date: Date = new Date(),
  timezone: string = "Asia/Dhaka"
): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date); // YYYY-MM-DD
}

export function formatTime12h(
  date: Date,
  timezone: string = "Asia/Dhaka"
): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
  }).format(date);
}

export function formatDurationHours(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  return `${hours}h ${mins}m`;
}

export function isLateCheckIn(
  checkInAt: Date,
  workStartTime: string,
  timezone: string = "Asia/Dhaka"
): boolean {
  const parts = workStartTime.split(":").map(Number);
  const startHour = parts[0] ?? 9;
  const startMin = parts[1] ?? 0;

  const timeStr = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(checkInAt);

  const [curHour = 0, curMin = 0] = timeStr.split(":").map(Number);
  return curHour * 60 + curMin > startHour * 60 + startMin;
}
