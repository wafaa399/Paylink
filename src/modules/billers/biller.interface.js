class BillerInterface {
  async inquire(accountReference) {
    throw new Error("inquire() must be implemented");
  }

  async pay(payment) {
    throw new Error("pay() must be implemented");
  }

  async checkStatus(paymentReference) {
    throw new Error("checkStatus() must be implemented");
  }
}

module.exports = BillerInterface;
