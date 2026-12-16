// AquaCo: SOAP-style XML over HTTP.
// ASSUMPTION: element names and error codes must match the mock biller.
const BillerInterface = require("../biller.interface");
const { BillerError } = require("./electroco.adapter");
const { toPiasters, fromPiasters } = require("../money");

const ERROR_REASONS = {
    AMOUNT_EXCEEDS_BILL: "The amount is higher than the bill",
    ACCOUNT_NOT_FOUND: "The water account was not found"
};

const escapeXml = (value) =>
    String(value).replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`);

const readTag = (xml, tag) => {
    const match = new RegExp(`<(?:\\w+:)?${tag}>([^<]*)</`).exec(xml);
    return match ? match[1].trim() : null;
};

class AquaCoAdapter extends BillerInterface {
    constructor({
        baseUrl = process.env.AQUACO_BASE_URL,
        fetchImpl = global.fetch,
        timeoutMs = 10000
    } = {}) {
        super();

        if (!baseUrl) {
            throw new Error("AQUACO_BASE_URL is required");
        }

        this.url = `${baseUrl.replace(/\/+$/, "")}/soap`;
        this.fetch = fetchImpl;
        this.timeoutMs = timeoutMs;
    }

    async send(operation, fields) {
        const inner = Object.entries(fields)
            .map(([name, value]) => `<${name}>${escapeXml(value)}</${name}>`)
            .join("");
        const body = `<Envelope><Body><${operation}>${inner}</${operation}></Body></Envelope>`;

        let response;
        let xml;

        try {
            response = await this.fetch(this.url, {
                method: "POST",
                headers: { "Content-Type": "text/xml", SOAPAction: operation },
                body,
                signal: AbortSignal.timeout(this.timeoutMs)
            });
            xml = await response.text();
        } catch (error) {
            const timedOut = ["TimeoutError", "AbortError"].includes(error.name);
            throw new BillerError(
                timedOut ? "AquaCo request timed out" : "Unable to connect to AquaCo",
                timedOut ? "BILLER_TIMEOUT" : "BILLER_NETWORK_ERROR",
                true
            );
        }

        // A business refusal carries an ErrorCode, even with HTTP 500 (SOAP fault).
        const errorCode = readTag(xml, "ErrorCode");

        if (!response.ok && !errorCode) {
            throw new BillerError("AquaCo request failed", "BILLER_HTTP_ERROR", true);
        }

        return { xml, errorCode };
    }

    reason(errorCode) {
        return ERROR_REASONS[errorCode] || `AquaCo refused the payment (${errorCode})`;
    }

    async inquire(accountReference) {
        const { xml, errorCode } = await this.send("GetBill", { CustomerNo: accountReference });

        if (errorCode) {
            throw new BillerError(this.reason(errorCode), errorCode);
        }

        return {
            biller: "AQUACO",
            accountReference,
            amount: fromPiasters(toPiasters(readTag(xml, "DueAmount"))),
            currency: "EGP",
            billReference: readTag(xml, "BillNo")
        };
    }

    async pay(payment) {
        const { xml, errorCode } = await this.send("PayBill", {
            CustomerNo: payment.accountReference,
            PaidAmount: payment.amount,
            RequestId: payment.paymentReference
        });

        if (errorCode) {
            return { status: "FAILED", reason: this.reason(errorCode) };
        }

        if (readTag(xml, "Result") === "PAID") {
            return { status: "SUCCESS", billerReference: readTag(xml, "ReceiptNo") };
        }

        throw new BillerError("Unknown response from AquaCo", "BILLER_INVALID_RESPONSE", true);
    }

    async checkStatus(paymentReference) {
        const { xml } = await this.send("GetPaymentStatus", { RequestId: paymentReference });
        const result = readTag(xml, "Result");

        if (result === "PAID") {
            return { status: "SUCCESS" };
        }

        return { status: result === "REFUSED" ? "FAILED" : "PENDING" };
    }
}

module.exports = { AquaCoAdapter };