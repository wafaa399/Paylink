
const BillerInterface = require("../biller.interface");
const { toPiasters, fromPiasters } = require("../money");

class BillerError extends Error {
    constructor(message, code, retryable = false) {
        super(message);
        this.name = "BillerError";
        this.code = code;
        this.retryable = retryable;
    }
}

class ElectroCoAdapter extends BillerInterface {
    constructor({
        baseUrl = process.env.ELECTROCO_BASE_URL,
        fetchImpl = global.fetch,
        timeoutMs = 10000,
        inquiryPath = process.env.ELECTROCO_INQUIRY_PATH || "/api/bills/inquiry",
        paymentPath = process.env.ELECTROCO_PAYMENT_PATH || "/api/bills/payment",
        statusPath = process.env.ELECTROCO_STATUS_PATH || "/api/bills/payment"
    } = {}) {
        super();

        if (!baseUrl) {
            throw new Error("ELECTROCO_BASE_URL is required");
        }

        if (typeof fetchImpl !== "function") {
            throw new Error("Fetch API is not available");
        }

        this.baseUrl = baseUrl.replace(/\/+$/, "");
        this.fetch = fetchImpl;
        this.timeoutMs = timeoutMs;
        this.inquiryPath = inquiryPath;
        this.paymentPath = paymentPath;
        this.statusPath = statusPath;
    }

    async request(path, options = {}) {
        const controller = new AbortController();

        const timeout = setTimeout(() => {
            controller.abort();
        }, this.timeoutMs);

        try {
            const response = await this.fetch(
                `${this.baseUrl}${path}`,
                {
                    ...options,
                    headers: {
                        "Content-Type": "application/json",
                        Accept: "application/json",
                        ...options.headers
                    },
                    signal: controller.signal
                }
            );

            const responseText = await response.text();
            let data = {};

            if (responseText) {
                try {
                    data = JSON.parse(responseText);
                } catch {
                    throw new BillerError(
                        "Invalid JSON response from ElectroCo",
                        "BILLER_INVALID_RESPONSE"
                    );
                }
            }

            if (!response.ok) {
                throw new BillerError(
                    data.message || "ElectroCo request failed",
                    "BILLER_HTTP_ERROR",
                    response.status >= 500 || response.status === 408 || response.status === 429
                );
            }

            return data;
        } catch (error) {
            if (error instanceof BillerError) {
                throw error;
            }

            if (error.name === "AbortError") {
                throw new BillerError(
                    "ElectroCo request timed out",
                    "BILLER_TIMEOUT",
                    true
                );
            }

            throw new BillerError(
                "Unable to connect to ElectroCo",
                "BILLER_NETWORK_ERROR",
                true
            );
        } finally {
            clearTimeout(timeout);
        }
    }

    async inquire(accountReference) {
        if (!accountReference) {
            throw new Error("Account reference is required");
        }

        const data = await this.request(
            this.inquiryPath,
            {
                method: "POST",
                body: JSON.stringify(this.buildInquiryBody(accountReference))
            }
        );

        let amount = null;

        try {
            amount = this.parseAmount(data);
        } catch {
            // reported below
        }

        if (!amount || amount === "0.00") {
            throw new BillerError(
                "Invalid bill amount received",
                "BILLER_INVALID_RESPONSE"
            );
        }

        return {
            biller: "ELECTROCO",
            accountReference,
            amount,
            currency: data.currency || "EGP",
            billReference: data.billReference || null
        };
    }

    // These three methods are what differs between API versions.
    buildInquiryBody(accountReference) {
        return { meterNumber: accountReference };
    }

    buildPaymentBody(payment) {
        return {
            meterNumber: payment.accountReference,
            amount: Number(fromPiasters(toPiasters(payment.amount))),
            paymentReference: payment.paymentReference
        };
    }

    parseAmount(data) {
        return fromPiasters(toPiasters(data.amountDue));
    }

    async pay(payment) {
        if (
            !payment ||
            !payment.paymentReference ||
            !payment.accountReference
        ) {
            throw new Error("Invalid payment information");
        }

        const data = await this.request(
            this.paymentPath,
            {
                method: "POST",
                body: JSON.stringify(this.buildPaymentBody(payment))
            }
        );

        const status = String(data.status || "").toUpperCase();

        if (["PAID", "SUCCESS", "COMPLETED"].includes(status)) {
            return {
                status: "SUCCESS",
                billerReference: data.transactionId || null
            };
        }

        if (["FAILED", "REJECTED", "DECLINED"].includes(status)) {
            return {
                status: "FAILED",
                reason: data.message || "Payment rejected by ElectroCo"
            };
        }

        throw new BillerError(
            "Unknown payment response from ElectroCo",
            "BILLER_INVALID_RESPONSE"
        );
    }

    async checkStatus(paymentReference) {
        if (!paymentReference) {
            throw new Error("Payment reference is required");
        }

        const path = `${this.statusPath}/${encodeURIComponent(paymentReference)}`;
        const data = await this.request(path);

        const status = String(data.status || "").toUpperCase();

        if (["PAID", "SUCCESS", "COMPLETED"].includes(status)) {
            return { status: "SUCCESS" };
        }

        if (["FAILED", "REJECTED", "DECLINED"].includes(status)) {
            return { status: "FAILED" };
        }

        return { status: "PENDING" };
    }
}

module.exports = {
    ElectroCoAdapter,
    BillerError
};