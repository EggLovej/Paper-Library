// Between ten at night and seven in the morning, Zurich time, the bot's
// messages arrive without a sound.
const QUIET_FROM_HOUR = 22;
const QUIET_UNTIL_HOUR = 7;

const zurichHour = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  hourCycle: "h23",
  timeZone: "Europe/Zurich",
});

export function isQuietHour(now: Date) {
  const hour = Number(zurichHour.format(now));

  return hour >= QUIET_FROM_HOUR || hour < QUIET_UNTIL_HOUR;
}
