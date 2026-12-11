export function isWithinQueueHours(opensAt: string, closesAt: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "America/El_Salvador", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const current = Number(parts.find((part) => part.type === "hour")?.value ?? 0) * 60 + Number(parts.find((part) => part.type === "minute")?.value ?? 0);
  const toMinutes = (value: string) => { const [hour, minute] = value.split(":").map(Number); return hour * 60 + minute; };
  const open = toMinutes(opensAt); const close = toMinutes(closesAt);
  return open <= close ? current >= open && current <= close : current >= open || current <= close;
}
