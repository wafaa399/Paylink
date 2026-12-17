const CAIRO_TIME_ZONE = "Africa/Cairo";

function cairoDateParts(date) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: CAIRO_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);

  return {
    year: Number(parts.find((part) => part.type === "year").value),
    month: Number(parts.find((part) => part.type === "month").value),
    day: Number(parts.find((part) => part.type === "day").value),
  };
}

function timeZoneOffsetMs(date, timeZone) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = formatter.formatToParts(date).reduce((accumulator, part) => {
    accumulator[part.type] = part.value;
    return accumulator;
  }, {});
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) === 24 ? 0 : Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );

  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

function cairoMidnightUtc(year, month, day) {
  const guess = Date.UTC(year, month - 1, day, 0, 0, 0);

  const candidate = new Date(guess - timeZoneOffsetMs(new Date(guess), CAIRO_TIME_ZONE));
  // When Cairo skips midnight, the first estimate falls in the previous day.
  return new Date(guess - timeZoneOffsetMs(candidate, CAIRO_TIME_ZONE));
}

function getCairoDayBounds(at = new Date()) {
  const date = at instanceof Date ? at : new Date(at);
  const { year, month, day } = cairoDateParts(date);
  const dayStart = cairoMidnightUtc(year, month, day);
  const nextDay = new Date(Date.UTC(year, month - 1, day + 1));
  const nextParts = cairoDateParts(nextDay);
  const dayEnd = cairoMidnightUtc(nextParts.year, nextParts.month, nextParts.day);

  return { dayStart, dayEnd };
}

module.exports = { CAIRO_TIME_ZONE, getCairoDayBounds };
