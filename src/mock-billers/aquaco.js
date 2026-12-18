// Mock AquaCo biller: SOAP-style XML over HTTP.
// It matches the contract expected by src/modules/billers/adapters/aquaco.adapter.js.
const express = require("express");
const { randomUUID } = require("node:crypto");
const { parseScenario, sleep } = require("./scenarios");
const { findAquaCoAccount } = require("./fixtures");
const { toPiasters } = require("./money");

function decodeXml(value) {
  return String(value)
    .replace(/&#(\d+);/g, (_match, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_match, code) => String.fromCharCode(parseInt(code, 16)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, "\"")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function readTag(xml, tag) {
  const match = new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</`).exec(xml);
  return match ? decodeXml(match[1].trim()) : null;
}

function envelope(inner) {
  return `<?xml version="1.0" encoding="UTF-8"?><Envelope><Body>${inner}</Body></Envelope>`;
}

function xmlError(code, message) {
  return envelope(`<Fault><ErrorCode>${code}</ErrorCode><Message>${message}</Message></Fault>`);
}

function createAquaCoMock(options = {}) {
  const {
    timeoutDelayMs = Number(process.env.MOCK_TIMEOUT_DELAY_MS) || 12000
  } = options;

  const state = {
    payments: new Map(),
    requests: []
  };

  const app = express();

  app.use(express.text({
    type: ["text/xml", "application/xml", "application/soap+xml"]
  }));

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "OK", service: "mock-aquaco" });
  });

  app.post("/soap", async (req, res) => {
    const xml = typeof req.body === "string" ? req.body : "";
    const operationMatch = /<(?:\w+:)?(GetBill|PayBill|GetPaymentStatus)>/.exec(xml);
    const operation = operationMatch ? operationMatch[1] : null;

    state.requests.push({
      operation,
      soapAction: req.get("SOAPAction"),
      body: xml
    });

    if (!operation) {
      res.status(400).type("text/xml").send(xmlError("INVALID_REQUEST", "Unknown SOAP operation"));
      return;
    }

    if (operation === "GetBill") {
      const rawReference = readTag(xml, "CustomerNo") || "";
      const { scenario, accountReference } = parseScenario(rawReference);

      if (scenario === "NORESP") {
        return;
      }

      if (scenario === "NOTFOUND") {
        res.status(500).type("text/xml").send(
          xmlError("ACCOUNT_NOT_FOUND", "The water account was not found")
        );
        return;
      }

      const account = findAquaCoAccount(accountReference);

      if (!account) {
        res.status(500).type("text/xml").send(
          xmlError("ACCOUNT_NOT_FOUND", "The water account was not found")
        );
        return;
      }

      if (scenario === "TIMEOUT") {
        await sleep(timeoutDelayMs);
      }

      if (res.writableEnded) {
        return;
      }

      res.status(200).type("text/xml").send(envelope(
        `<GetBillResult><DueAmount>${account.amountDue}</DueAmount>` +
        `<BillNo>${account.billReference}</BillNo></GetBillResult>`
      ));
      return;
    }

    if (operation === "PayBill") {
      const rawReference = readTag(xml, "CustomerNo") || "";
      const paidAmount = readTag(xml, "PaidAmount") || "";
      const requestId = readTag(xml, "RequestId") || "";
      const { scenario, accountReference } = parseScenario(rawReference);

      if (!requestId) {
        res.status(400).type("text/xml").send(xmlError("INVALID_REQUEST", "RequestId is required"));
        return;
      }

      const existing = state.payments.get(requestId);

      if (existing && existing.responseXml) {
        res.status(200).type("text/xml").send(existing.responseXml);
        return;
      }

      if (scenario === "NORESP") {
        return;
      }

      if (scenario === "NOTFOUND") {
        const responseXml = xmlError("ACCOUNT_NOT_FOUND", "The water account was not found");
        state.payments.set(requestId, { status: "REFUSED", responseXml });
        res.status(500).type("text/xml").send(responseXml);
        return;
      }

      const account = findAquaCoAccount(accountReference);

      if (!account) {
        const responseXml = xmlError("ACCOUNT_NOT_FOUND", "The water account was not found");
        state.payments.set(requestId, { status: "REFUSED", responseXml });
        res.status(500).type("text/xml").send(responseXml);
        return;
      }

      let exceedsBill = false;
      try {
        exceedsBill = toPiasters(paidAmount) > toPiasters(account.amountDue);
      } catch {
        res.status(400).type("text/xml").send(xmlError("INVALID_REQUEST", "Invalid PaidAmount"));
        return;
      }

      if (scenario === "FAIL" || exceedsBill) {
        const responseXml = xmlError("AMOUNT_EXCEEDS_BILL", "The amount is higher than the bill");
        state.payments.set(requestId, { status: "REFUSED", responseXml });
        res.status(500).type("text/xml").send(responseXml);
        return;
      }

      const receiptNo = `AQ-RCPT-${randomUUID().slice(0, 8).toUpperCase()}`;
      const responseXml = envelope(
        `<PayBillResult><Result>PAID</Result><ReceiptNo>${receiptNo}</ReceiptNo></PayBillResult>`
      );
      state.payments.set(requestId, { status: "PAID", receiptNo, responseXml });

      if (scenario === "TIMEOUT") {
        await sleep(timeoutDelayMs);
      }

      if (res.writableEnded) {
        return;
      }

      res.status(200).type("text/xml").send(responseXml);
      return;
    }

    // GetPaymentStatus
    const requestId = readTag(xml, "RequestId") || "";
    const record = state.payments.get(requestId);
    let result = "PENDING";

    if (record && record.status === "PAID") {
      result = "PAID";
    } else if (record && record.status === "REFUSED") {
      result = "REFUSED";
    }

    res.status(200).type("text/xml").send(
      envelope(`<GetPaymentStatusResult><Result>${result}</Result></GetPaymentStatusResult>`)
    );
  });

  return { app, state };
}

module.exports = {
  createAquaCoMock
};

if (require.main === module) {
  const port = Number(process.env.PORT) || 4002;
  const { app } = createAquaCoMock();

  app.listen(port, () => {
    console.log(`Mock AquaCo biller listening on port ${port}`);
  });
}
