const { toCents, formatCents } = require("./amount");

class SettlementParseError extends Error {
  constructor(message) {
    super(message);
    this.name = "SettlementParseError";
  }
}

const FIELD_BY_NORMALIZED_KEY = Object.freeze({
  paymentreference: "paymentReference",
  billertxnref: "billerTxnRef",
  amount: "amount"
});

function normalizeKey(key) {
  return String(key || "")
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, "");
}

function normalizeAmount(value, context) {
  try {
    return formatCents(toCents(value));
  } catch {
    throw new SettlementParseError(`${context}: invalid amount "${value}"`);
  }
}

function normalizeRecord(raw, context) {
  const fields = {};

  for (const [key, value] of Object.entries(raw || {})) {
    const field = FIELD_BY_NORMALIZED_KEY[normalizeKey(key)];

    if (field) {
      fields[field] = value === null || value === undefined ? "" : String(value).trim();
    }
  }

  if (fields.amount === undefined) {
    throw new SettlementParseError(`${context}: missing amount`);
  }

  const paymentReference = fields.paymentReference || "";
  const billerTxnRef = fields.billerTxnRef || "";

  if (!paymentReference && !billerTxnRef) {
    throw new SettlementParseError(`${context}: payment_reference or biller_txn_ref is required`);
  }

  return {
    paymentReference,
    billerTxnRef,
    amount: normalizeAmount(fields.amount, context)
  };
}

function parseCsvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (inQuotes) {
      if (char === "\"") {
        if (text[index + 1] === "\"") {
          field += "\"";
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += char;
      }
      continue;
    }

    if (char === "\"") {
      inQuotes = true;
    } else if (char === ",") {
      row.push(field);
      field = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && text[index + 1] === "\n") {
        index += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += char;
    }
  }

  if (inQuotes) {
    throw new SettlementParseError("CSV file has an unterminated quoted field");
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows.filter((cells) => cells.some((cell) => String(cell).trim() !== ""));
}

function parseCsv(content) {
  const text = String(content || "").replace(/^\uFEFF/, "");

  if (!text.trim()) {
    throw new SettlementParseError("Settlement file is empty");
  }

  const rows = parseCsvRows(text);
  const header = rows[0].map((cell) => normalizeKey(cell));
  const columnIndexes = {};

  header.forEach((name, index) => {
    const field = FIELD_BY_NORMALIZED_KEY[name];

    if (field && !Object.hasOwn(columnIndexes, field)) {
      columnIndexes[field] = index;
    }
  });

  if (!Object.hasOwn(columnIndexes, "paymentReference")) {
    throw new SettlementParseError("Settlement file is missing the payment_reference column");
  }

  if (!Object.hasOwn(columnIndexes, "amount")) {
    throw new SettlementParseError("Settlement file is missing the amount column");
  }

  return rows.slice(1).map((cells, rowIndex) => {
    if (cells.length > rows[0].length && cells.slice(rows[0].length).some((cell) => String(cell).trim() !== "")) {
      throw new SettlementParseError(`Row ${rowIndex + 2}: too many columns`);
    }

    const record = {};

    for (const [field, index] of Object.entries(columnIndexes)) {
      record[field] = cells[index] === undefined ? "" : cells[index];
    }

    return normalizeRecord(record, `Row ${rowIndex + 2}`);
  });
}

function parseJson(content) {
  let payload = content;

  if (typeof content === "string") {
    try {
      payload = JSON.parse(content);
    } catch {
      throw new SettlementParseError("Settlement file is not valid JSON");
    }
  }

  const records = Array.isArray(payload) ? payload : payload && payload.records;

  if (!Array.isArray(records)) {
    throw new SettlementParseError("Settlement JSON must be an array or an object with a records array");
  }

  return records.map((entry, index) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
      throw new SettlementParseError(`Record ${index + 1}: invalid record`);
    }

    return normalizeRecord(entry, `Record ${index + 1}`);
  });
}

function parseSettlementFile(content, format) {
  if (format === "csv") {
    return parseCsv(content);
  }

  if (format === "json") {
    return parseJson(content);
  }

  throw new SettlementParseError(`Unsupported settlement file format: ${format}`);
}

function detectFormat(fileName, explicitFormat) {
  if (explicitFormat) {
    return String(explicitFormat).trim().toLowerCase();
  }

  const match = /\.([^.]+)$/.exec(String(fileName || "").trim());

  return match ? match[1].toLowerCase() : null;
}

module.exports = {
  parseSettlementFile,
  detectFormat,
  SettlementParseError
};
