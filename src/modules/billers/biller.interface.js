
class BillerInterface {
  async inquire(_accountReference) {
    throw new Error("inquire() must be implemented");
  }

  async pay(_payment) {
    throw new Error("pay() must be implemented");
  }

  async checkStatus(_paymentReference) {
    throw new Error("checkStatus() must be implemented");
  }
}

module.exports = BillerInterface;

