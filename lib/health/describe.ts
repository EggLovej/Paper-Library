// Words for the health panel. Nothing in here touches the database.

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

function count(value: number, one: string, many: string) {
  return `${value} ${value === 1 ? one : many}`;
}

// "5 minutes ago", "3 hours ago", "12 days ago".
export function formatAgo(moment: string, now: Date) {
  const elapsed = now.getTime() - new Date(moment).getTime();

  if (!Number.isFinite(elapsed) || elapsed < MINUTE_MS) {
    return "just now";
  }

  if (elapsed < HOUR_MS) {
    return `${count(Math.floor(elapsed / MINUTE_MS), "minute", "minutes")} ago`;
  }

  if (elapsed < DAY_MS) {
    return `${count(Math.floor(elapsed / HOUR_MS), "hour", "hours")} ago`;
  }

  return `${count(Math.floor(elapsed / DAY_MS), "day", "days")} ago`;
}

// The queue holds papers to be read and papers to be judged again.
export function describeQueue(queued: number, running: number) {
  if (queued === 0 && running === 0) {
    return "Nothing is waiting in the queue.";
  }

  const parts = [
    queued > 0 ? `${count(queued, "paper is", "papers are")} waiting in the queue` : null,
    running > 0 ? `${count(running, "is", "are")} being worked on right now` : null,
  ].filter(Boolean);

  return `${parts.join(", and ")}.`;
}
