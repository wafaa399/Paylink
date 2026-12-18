// DEVELOPMENT ONLY. Stands in for the Fees, Fraud, Wallet and Notification modules.
// No money moves. Replace each stub with the real module before the final tag.
module.exports = {
  fees: { calculate: async () => ({ fee: "2.50", commission: "0.00" }) },
  fraud: { check: async () => ({ allowed: true }) },
  wallet: {
    hold: async () => true,
    capture: async () => {},
    release: async () => {},
  },
  notifier: {
    notify: async (event, payment) => {
      console.log(`[stub notification] ${event} ${payment.payment_reference}`);
    },
  },
};