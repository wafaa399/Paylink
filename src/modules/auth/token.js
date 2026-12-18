const { createHmac, timingSafeEqual } = require("node:crypto");

const DEFAULT_EXPIRY_SECONDS = 24 * 60 * 60;

function getAuthSecret() {
  return process.env.AUTH_SECRET || "paylink-development-secret";
}

function encode(value) {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

function signToken(
  payload,
  secret = getAuthSecret(),
  { expiresInSeconds = DEFAULT_EXPIRY_SECONDS } = {},
) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: "HS256", typ: "JWT" });
  const body = encode({
    ...payload,
    iat: now,
    exp: now + expiresInSeconds,
  });
  const signature = createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");

  return `${header}.${body}.${signature}`;
}

function verifyToken(token, secret = getAuthSecret()) {
  if (typeof token !== "string") {
    throw new Error("Invalid or expired token");
  }

  const parts = token.split(".");

  if (parts.length !== 3) {
    throw new Error("Invalid or expired token");
  }

  const [header, body, signature] = parts;
  const expected = createHmac("sha256", secret)
    .update(`${header}.${body}`)
    .digest("base64url");
  const signatureBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);

  if (
    signatureBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(signatureBuffer, expectedBuffer)
  ) {
    throw new Error("Invalid or expired token");
  }

  let decodedHeader;
  let payload;

  try {
    decodedHeader = JSON.parse(Buffer.from(header, "base64url").toString());
    payload = JSON.parse(Buffer.from(body, "base64url").toString());
  } catch {
    throw new Error("Invalid or expired token");
  }

  if (
    decodedHeader.alg !== "HS256" ||
    typeof payload.exp !== "number" ||
    payload.exp <= Math.floor(Date.now() / 1000)
  ) {
    throw new Error("Invalid or expired token");
  }

  return payload;
}

module.exports = { getAuthSecret, signToken, verifyToken };
