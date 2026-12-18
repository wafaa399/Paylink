// Exact money handling for mock billers: decimal strings and integer piasters.
function toPiasters(value) {
  const match = /^(\d{1,12})(?:\.(\d{1,2}))?$/.exec(String(value).trim());

  if (!match) {
    throw new Error(`Invalid money amount: ${value}`);
  }

  return Number(match[1]) * 100 + Number((match[2] || "").padEnd(2, "0"));
}

function fromPiasters(piasters) {
  if (!Number.isSafeInteger(piasters) || piasters < 0) {
    throw new Error(`Invalid piaster amount: ${piasters}`);
  }

  const pounds = Math.floor(piasters / 100);
  return `${pounds}.${String(piasters % 100).padStart(2, "0")}`;
}

module.exports = {
  toPiasters,
  fromPiasters
};
