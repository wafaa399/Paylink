
const { ElectroCoAdapter } = require("./adapters/electroco.adapter");

class BillerFactory {
    constructor({ adapters = {}, electroCoOptions = {} } = {}) {
        this.adapters = new Map(Object.entries(adapters));
        this.electroCoOptions = electroCoOptions;
    }

    getAdapter(billerCode) {
        if (!billerCode || typeof billerCode !== "string") {
            throw new Error("Biller code is required");
        }

        const code = billerCode.toUpperCase();

        if (this.adapters.has(code)) {
            return this.adapters.get(code);
        }

        if (code === "ELECTROCO") {
            const adapter = new ElectroCoAdapter(this.electroCoOptions);

            this.adapters.set(code, adapter);

            return adapter;
        }

        throw new Error(`Unsupported biller: ${code}`);
    }
}

module.exports = BillerFactory;
