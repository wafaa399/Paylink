const { ElectroCoAdapter } = require("./adapters/electroco.adapter");
const { ElectroCoV2Adapter } = require("./adapters/electroco-v2.adapter");
const { AquaCoAdapter } = require("./adapters/aquaco.adapter");
const { TopUpNetAdapter } = require("./adapters/topupnet.adapter");

// Factory: the only place that knows which class serves which biller.
class BillerFactory {
    constructor({
        adapters = {},
        electroCoOptions = {},
        aquaCoOptions = {},
        topUpNetOptions = {},
        electroCoVersion = process.env.ELECTROCO_API_VERSION || "v1"
    } = {}) {
        this.adapters = new Map(Object.entries(adapters));
        this.builders = {
            ELECTROCO: () => electroCoVersion === "v2"
                ? new ElectroCoV2Adapter(electroCoOptions)
                : new ElectroCoAdapter(electroCoOptions),
            AQUACO: () => new AquaCoAdapter(aquaCoOptions),
            TOPUPNET: () => new TopUpNetAdapter(topUpNetOptions)
        };
    }

    getAdapter(billerCode) {
        if (!billerCode || typeof billerCode !== "string") {
            throw new Error("Biller code is required");
        }

        const code = billerCode.toUpperCase();

        if (!this.adapters.has(code)) {
            if (!Object.hasOwn(this.builders, code)) {
                throw new Error(`Unsupported biller: ${code}`);
            }

            this.adapters.set(code, this.builders[code]());
        }

        return this.adapters.get(code);
    }
}

module.exports = BillerFactory;
