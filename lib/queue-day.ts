const SERVICE_TIME_ZONE = "America/El_Salvador";

function zonedParts(instant: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: SERVICE_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  return Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
}

function offsetAt(instant: Date) {
  const { year, month, day, hour, minute, second } = zonedParts(instant);
  const wholeSecond = Math.floor(instant.getTime() / 1000) * 1000;
  return Date.UTC(year, month - 1, day, hour, minute, second) - wholeSecond;
}

export function getElSalvadorDayWindow(now = new Date()) {
  const { year, month, day } = zonedParts(now);
  const dayKey = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  const localMidnight = Date.UTC(year, month - 1, day);
  const localNextMidnight = Date.UTC(year, month - 1, day + 1);
  const start = new Date(localMidnight - offsetAt(new Date(localMidnight)));
  const end = new Date(localNextMidnight - offsetAt(new Date(localNextMidnight)));
  return { dayKey, start: start.toISOString(), end: end.toISOString() };
}
