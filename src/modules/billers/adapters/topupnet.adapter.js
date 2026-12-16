// TopUpNet: REST, asynchronous. "accepted" first, the final result comes by callback.
// ASSUMPTION: paths and field names must match the mock biller.
const BillerInterface = require("../biller.interface");
const { BillerError } = require("./electroco.adapter");

class TopUpNetAdapter extends BillerInterface {
    constructor({
        baseUrl = process.env.TOPUPNET_BASE_URL,
        callbackUrl = process.env.TOPUPNET_CALLBACK_URL,
        fetchImpl = global.fetch,
        timeoutMs = 10000
    } = {}) {
        super();

        if (!baseUrl || !callbackUrl) {
            throw new Error("TOPUPNET_BASE_URL and TOPUPNET_CALLBACK_URL are required");
        }

        this.baseUrl = baseUrl.replace(/\/+$/, "");
        this.callbackUrl = callbackUrl;
        this.fetch = fetchImpl;
        this.timeoutMs = timeoutMs;
    }

    async request(path, options = {}) {
        try {
            const response = await this.fetch(`${this.baseUrl}${path}`, {
                ...options,
                headers: { "Content-Type": "application/json" },
                signal: AbortSignal.timeout(this.timeoutMs)
            });
            const data = await response.json();

            if (!response.ok) {
                throw new BillerError(
                    data.message || "TopUpNet request failed",
                    "BILLER_HTTP_ERROR",
                    response.status >= 500 || response.status === 408 || response.status === 429
                );
            }

            return data;
        } catch (error) {
            if (error instanceof BillerError) {
                throw error;
            }

            throw new BillerError("TopUpNet did not answer", "BILLER_NETWORK_ERROR", true);
        }
    }

    // A top-up has no bill: the customer chooses the amount.
    async inquire(accountReference) {
        return { biller: "TOPUPNET", accountReference, amount: null, currency: "EGP" };
    }

    async pay(payment) {
        const data = await this.request("/api/topups", {
            method: "POST",
            body: JSON.stringify({
                phoneNumber: payment.accountReference,
                amount: payment.amount,
                paymentReference: payment.paymentReference,
                callbackUrl: this.callbackUrl
            })
        });
        const status = String(data.status || "").toUpperCase();

        if (status === "ACCEPTED") {
            return { status: "ACCEPTED" };
        }

        if (status === "FAILED") {
            return { status: "FAILED", reason: data.message || "Top-up refused" };
        }

        throw new BillerError("Unknown response from TopUpNet", "BILLER_INVALID_RESPONSE", true);
    }

    async checkStatus(paymentReference) {
        const data = await this.request(`/api/topups/${encodeURIComponent(paymentReference)}`);
        const status = String(data.status || "").toUpperCase();

        return { status: ["SUCCESS", "FAILED"].includes(status) ? status : "PENDING" };
    }
}

module.exports = { TopUpNetAdapter };