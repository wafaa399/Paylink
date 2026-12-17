// ElectroCo API v2: new field names, amounts in piasters, signed requests.
// ASSUMPTION: field and header names must be checked against the real v2 contract.
const { createHmac } = require("node:crypto");
const { ElectroCoAdapter } = require("./electroco.adapter");
const { toPiasters, fromPiasters } = require("../money");

class ElectroCoV2Adapter extends ElectroCoAdapter {
    constructor({ secret = process.env.ELECTROCO_SECRET, ...options } = {}) {
        super(options);

        if (!secret) {
            throw new Error("ELECTROCO_SECRET is required for ElectroCo v2");
        }

        this.secret = secret;
    }

    sign(timestamp, path, body) {
        return createHmac("sha256", this.secret)
            .update(`${timestamp}.${path}.${body}`)
            .digest("hex");
    }

    async request(path, options = {}) {
        const timestamp = new Date().toISOString();

        return super.request(path, {
            ...options,
            headers: {
                ...options.headers,
                "X-Timestamp": timestamp,
                "X-Signature": this.sign(timestamp, path, options.body || "")
            }
        });
    }

    buildInquiryBody(accountReference) {
        return { meter_id: accountReference };
    }

    buildPaymentBody(payment) {
        return {
            meter_id: payment.accountReference,
            amount_piasters: toPiasters(payment.amount),
            client_reference: payment.paymentReference
        };
    }

    parseAmount(data) {
        return fromPiasters(data.amount_due_piasters);
    }
}

module.exports = { ElectroCoV2Adapter };