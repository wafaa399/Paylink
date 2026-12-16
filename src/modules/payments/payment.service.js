const { randomUUID } = require("node:crypto");
const { checkIdempotency } = require("./idempotency");
const { canTransition, getState } = require("./paymentStateMachine");
const { toPiasters, fromPiasters } = require("../billers/money");

// Minutes to wait before re-query 1, 2 and 3.
const RETRY_DELAYS_MINUTES = [1, 5, 15];
// How long an accepted asynchronous payment may wait for its callback.
const CALLBACK_WAIT_MINUTES = 10;

const minutesFrom = (date, minutes) => new Date(date.getTime() + minutes * 60000);
const isId = (value) => Number.isInteger(Number(value)) && Number(value) > 0;

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

/*
 * Ports implemented by other modules (they receive the open transaction client):
 *   fees.calculate(client, {billerId, billAmount, agentId})
 *        -> {fee, feeConfigId, commission, commissionRateId}
 *   fraud.check(client, {customerId, walletId, totalAmount}) -> {allowed, reason}
 *   wallet.hold(client, {walletId, amount, reference}) -> false if funds are short
 *   wallet.capture(client, payment), wallet.release(client, payment)
 *   notifier.notify(event, payment)   (runs after commit, may fail safely)
 */
function createPaymentService({
  repository, billerFactory, fees, fraud, wallet, notifier,
  logger = console, clock = () => new Date(),
}) {
  async function activeBiller(billerId, client) {
    const biller = await repository.findBiller(billerId, client);
    if (!biller || biller.status !== "ACTIVE") {
      throw httpError(404, "Biller not found or inactive");
    }
    return biller;
  }

  async function notify(event, payment) {
    try {
      await notifier.notify(event, payment);
    } catch (error) {
      logger.warn(`Notification failed for ${payment.payment_reference}: ${error.message}`);
    }
  }

  async function inquire({ billerId, accountRef }) {
    if (!isId(billerId) || !accountRef) {
      throw httpError(400, "billerId and accountRef are required");
    }
    const biller = await activeBiller(billerId);
    const bill = await billerFactory.getAdapter(biller.name).inquire(accountRef);
    if (bill.amount === null) {
      return bill;
    }
    const quote = await repository.transaction((client) =>
      fees.calculate(client, { billerId, billAmount: bill.amount }));
    return {
      ...bill,
      fee: quote.fee,
      total: fromPiasters(toPiasters(bill.amount) + toPiasters(quote.fee)),
    };
  }

  function validate({ customerId, walletId, billerId, accountRef, amount, agentId }) {
    if (![customerId, walletId, billerId].every(isId) || (agentId && !isId(agentId))) {
      throw httpError(400, "customerId, walletId and billerId must be positive integers");
    }
    if (typeof accountRef !== "string" || !accountRef || accountRef.length > 100) {
      throw httpError(400, "accountRef is required");
    }
    let piasters = 0;
    try {
      piasters = toPiasters(amount);
    } catch {
      // reported below
    }
    if (piasters <= 0) {
      throw httpError(400, "amount must be a positive number with at most 2 decimals");
    }
  }

  // Steps 1 to 5 in one transaction: create, check, hold, mark as sent.
  async function initiate(idempotencyKey, input) {
    const data = {
      customer_id: input.customerId,
      wallet_id: input.walletId,
      biller_id: input.billerId,
      biller_account_ref: input.accountRef,
      bill_amount: input.amount,
      agent_id: input.agentId,
    };

    const attempt = () => repository.transaction(async (client) => {
      const check = await checkIdempotency(client, idempotencyKey, data);
      if (check.isDuplicate) {
        return { duplicate: true, reference: check.payment.payment_reference };
      }

      const biller = await activeBiller(input.billerId, client);
      const owned = await repository.findWallet(input.walletId, client);
      if (!owned || String(owned.customer_id) !== String(input.customerId)) {
        throw httpError(404, "Wallet not found for this customer");
      }

      const billAmount = fromPiasters(toPiasters(input.amount));
      const quote = await fees.calculate(client, {
        billerId: input.billerId, billAmount, agentId: input.agentId,
      });
      const totalAmount = fromPiasters(toPiasters(billAmount) + toPiasters(quote.fee));

      let payment = await repository.insert(client, {
        reference: `PL-${randomUUID().replaceAll("-", "")}`,
        idempotencyKey,
        requestHash: check.requestHash,
        customerId: input.customerId,
        walletId: input.walletId,
        agentId: input.agentId || null,
        billerId: input.billerId,
        feeConfigId: quote.feeConfigId || null,
        commissionRateId: quote.commissionRateId || null,
        accountRef: input.accountRef,
        billAmount,
        feeAmount: quote.fee,
        totalAmount,
        commissionAmount: quote.commission || "0.00",
      });

      const move = async (status, reason, failureReason) => {
        getState(payment.status).transitionTo(status);
        payment = await repository.updateStatus(client, payment, status, { reason, failureReason });
      };

      const verdict = await fraud.check(client, {
        customerId: input.customerId, walletId: input.walletId, totalAmount,
      });
      const held = verdict.allowed && await wallet.hold(client, {
        walletId: input.walletId, amount: totalAmount, reference: payment.payment_reference,
      });

      if (!held) {
        const reason = verdict.allowed ? "Insufficient funds" : verdict.reason;
        await move("REJECTED", reason, reason);
        return { reference: payment.payment_reference };
      }

      await move("FUNDS_HELD", "Funds held");
      await move("SENT_TO_BILLER", "Sending to biller");
      return { reference: payment.payment_reference, send: { payment, biller } };
    });

    try {
      return await attempt();
    } catch (error) {
      // Hard case 1: a simultaneous twin inserted first. Read its result.
      if (error.code === "23505" && String(error.constraint).includes("idempotency")) {
        return attempt();
      }
      throw error;
    }
  }

  // The only place where a biller result changes a payment.
  // The row lock plus the state check make repeated results harmless.
  async function applyResult(reference, result, source) {
    const outcome = await repository.transaction(async (client) => {
      let payment = await repository.lockByReference(client, reference);
      if (!payment) {
        throw httpError(404, "Payment not found");
      }

      const target = { SUCCESS: "COMPLETED", FAILED: "FAILED", UNKNOWN: "UNKNOWN" }[result.status];

      if (!target || !canTransition(payment.status, target)) {
        const reason = `Ignored ${result.status} result from ${source}`;
        await repository.addEvent(client, payment.payment_id, payment.status, payment.status, reason);
        logger.info(`${reference}: ${reason}`);
        return { payment };
      }

      const unknown = target === "UNKNOWN";
      const failureReason = target === "FAILED" ? result.reason || "Refused by biller" : null;
      payment = await repository.updateStatus(client, payment, target, {
        reason: failureReason || `${target} reported by ${source}`,
        failureReason,
        retryCount: unknown ? 0 : undefined,
        nextRetryAt: unknown ? minutesFrom(clock(), RETRY_DELAYS_MINUTES[0]) : null,
      });

      if (target === "COMPLETED") {
        await wallet.capture(client, payment);
      }
      if (target === "FAILED") {
        await wallet.release(client, payment);
        getState(payment.status).transitionTo("REFUNDED");
        payment = await repository.updateStatus(client, payment, "REFUNDED", {
          reason: "Hold released to wallet",
        });
      }
      return { payment, event: target };
    });

    if (outcome.event) {
      await notify(outcome.event, outcome.payment);
    }
    return outcome.payment;
  }

  // Step 6: call the biller outside any database transaction.
  async function send({ payment, biller }) {
    const reference = payment.payment_reference;
    let result;
    try {
      result = await billerFactory.getAdapter(biller.name).pay({
        paymentReference: reference,
        accountReference: payment.biller_account_ref,
        amount: payment.bill_amount,
      });
    } catch (error) {
      // Only a definite refusal is a failure. Anything doubtful keeps the money held.
      const refused = error.code === "BILLER_HTTP_ERROR" && !error.retryable;
      logger.warn(`${reference}: ${error.message}`);
      result = refused ? { status: "FAILED", reason: error.message } : { status: "UNKNOWN" };
    }

    if (result.status === "ACCEPTED") {
      await repository.transaction(async (client) => {
        const current = await repository.lockByReference(client, reference);
        if (current.status === "SENT_TO_BILLER") {
          await repository.scheduleRetry(
            client, current.payment_id, 0, minutesFrom(clock(), CALLBACK_WAIT_MINUTES));
        }
      });
      return;
    }
    await applyResult(reference, result, biller.name);
  }

  async function pay(idempotencyKey, input) {
    validate(input);
    const started = await initiate(idempotencyKey, input);
    if (started.send) {
      await send(started.send);
    }
    const payment = await repository.findByReference(started.reference);
    return { payment, duplicate: Boolean(started.duplicate) };
  }

  async function getByReference(reference) {
    const payment = await repository.findByReference(reference);
    if (!payment) {
      throw httpError(404, "Payment not found");
    }
    return payment;
  }

  // Called by the retry job: re-query after 1, 5 and 15 minutes.
  async function processDue() {
    const due = await repository.findDue(clock());

    for (const row of due) {
      try {
        if (row.status === "SENT_TO_BILLER") {
          await applyResult(row.payment_reference, { status: "UNKNOWN" }, "timeout check");
          continue;
        }

        let result = { status: "PENDING" };
        try {
          result = await billerFactory.getAdapter(row.biller_name)
            .checkStatus(row.payment_reference);
        } catch (error) {
          logger.warn(`${row.payment_reference}: re-query failed: ${error.message}`);
        }

        if (result.status === "SUCCESS" || result.status === "FAILED") {
          await applyResult(row.payment_reference, result, "re-query");
          continue;
        }

        await repository.transaction(async (client) => {
          const payment = await repository.lockByReference(client, row.payment_reference);
          if (payment.status !== "UNKNOWN") {
            return;
          }
          const count = Math.min(payment.retry_count + 1, RETRY_DELAYS_MINUTES.length);
          const delay = RETRY_DELAYS_MINUTES[count];
          // After the third try it waits for reconciliation.
          await repository.scheduleRetry(
            client, payment.payment_id, count, delay ? minutesFrom(clock(), delay) : null);
        });
      } catch (error) {
        logger.error(`${row.payment_reference}: ${error.message}`);
      }
    }
    return due.length;
  }

  return { inquire, pay, applyResult, getByReference, processDue };
}

module.exports = createPaymentService;