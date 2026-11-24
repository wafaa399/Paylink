<img width="1920" height="1080" alt="image" src="https://github.com/user-attachments/assets/6995848d-acc0-4d28-9898-90004be83460" /># PayLink - Requirements Document

## 1. Problem Summary
PayLink is a digital wallet and bill payment platform in Egypt. It allows customers to pay utility bills such as electricity, water, mobile, and internet using their wallet balance, either through a mobile app or at authorized agents' shops. This saves customers the time and effort of visiting billers' offices. PayLink earns revenue by charging a small service fee on each payment.

One of the main challenges is handling customers' money correctly. The system must prevent duplicate charges, incorrect balance updates, and situations where a customer is charged but the biller does not receive the payment. This can happen because different billers have different ways of processing payments, and some transactions may fail or time out.

We are developing the backend system for PayLink to manage wallets and payments safely, keep accurate balances, handle failed and uncertain transactions, and support many payments at the same time. It should also make it easy to add new billers without changing the existing system.

## 2. Project Scope

**In scope (Phase 1 and 2):**
- Accounts and wallet: registration, verification levels, ledger, holds, top-ups, refunds
- Biller catalog and bill inquiry
- Payment processing with the full life cycle and idempotency
- Biller integrations: ElectroCo (REST), AquaCo (XML), TopUpNet (async callback)
- Fees and agent commissions
- Notifications (SMS, email, push) with retry
- Fraud checks and reconciliation

**Out of scope:**
- A polished mobile app (a simple web page or command-line client is enough)
- Real card processing and real SMS providers (all simulated)
- NetCo batch integration (optional in the brief)

**Technology:** JavaScript · TypeScript · Node.js · NestJS · PostgreSQL · Docker · GitHub Actions.

## 3. Stakeholders

| Stakeholder | Interest |
|---|---|
| Customer | Pays bills quickly and safely, sees a correct balance |
| Agent | Takes cash top-ups, pays for customers, earns commission |
| Biller (ElectroCo, AquaCo, TopUpNet) | Receives correct payments quickly |
| Admin | Manages billers, fees and limits |
| Support employee | Investigates payments, blocks accounts, reviews reconciliation differences |
| PayLink management | Revenue from fees, low losses, customer trust |
| Regulators | Safe handling of customers' money and audit trails |
| Development team and TA | Builds and grades the system |

### US-1 (FR-1): Register a new customer
**Priority:** Must

As a new customer, I want to register an account, so that I can use PayLink.

**Acceptance criteria:**
- Given I am not registered, when I submit valid registration data, then an account is created with a basic verification level.
- Given an email or phone already in use, when I try to register, then registration is rejected with a clear message.
- Given I leave required registration fields empty, when I submit the registration form, then registration is rejected with a validation message.

### US-2 (FR-2): Upgrade to Verified
**Priority:** Should

As a customer, I want to upgrade my account to Verified, so that I can pay larger amounts per day.

**Acceptance criteria:**
- Given I am a Basic customer, when my verification is approved, then my level changes to Verified.
- Given I am Verified, when I pay, then my daily limit is 30,000 EGP instead of 5,000 EGP.
- Given my level changes, when the change is saved, then an audit log entry records who changed it, when, and why.

### US-3 (FR-3): View balance and transaction history
**Priority:** Must

As a customer, I want to see my available balance, held balance and transaction history, so that I know how much I can spend and where my money went.

**Acceptance criteria:**
- Given I am logged in, when I open my wallet, then I see the available balance and the held balance separately, in EGP with 2 decimals.
- Given I have made transactions, when I open the history, then I see them newest first with date, type, amount and status.
- Given another customer's wallet, when I try to view it, then access is denied.

### US-4 (FR-4): Top up the wallet
**Priority:** Must

As a customer, I want to top up my wallet by simulated card or at an agent with cash, so that I have money to pay bills.

**Acceptance criteria:**
- Given a valid simulated card payment of 200 EGP, when the top-up succeeds, then my available balance increases by exactly 200.00 EGP and a ledger entry is created.
- Given I pay cash to an agent, when the agent confirms the top-up, then my balance increases by the amount and the top-up is linked to that agent.
- Given the card is declined or the amount is zero or negative, when I try to top up, then my balance does not change and I see a clear reason.

### US-5 (FR-5): Ledger-based balances
**Priority:** Must

As the company, I want every balance change recorded as a ledger entry and balances computed from the ledger, so that money movements are traceable and balances can never be silently overwritten.

**Acceptance criteria:**
- Given any top-up, hold, charge, release, refund, fee or commission, when it happens, then exactly one ledger entry is created with amount, type, wallet, reference and timestamp.
- Given a wallet, when its balance is calculated, then it equals the sum of its ledger entries.
- Given a ledger entry exists, when anyone tries to edit or delete it, then the system refuses, and corrections are made by a new compensating entry.
- Given all operations, when a balance is stored or returned, then it uses exact decimal types and never floating point.

### US-6 (FR-6): Manage billers and services
**Priority:** Must

As an admin, I want to add, edit and disable billers and their services, so that I can control what customers can pay without redeploying.

**Acceptance criteria:**
- Given I am an admin, when I add a biller with a service, input fields and min and max amounts, then it appears in the catalog.
- Given a biller is disabled, when a customer tries to pay it, then the payment is rejected with the reason "biller unavailable".
- Given I am not an admin, when I call the admin endpoints, then access is denied.
- Given any admin change, when it is saved, then an audit log entry records who, when and what changed.

### US-7 (FR-7): See billers and required fields
**Priority:** Must

As a customer, I want to see the list of active billers and the input each one needs, so that I know what to enter before paying.

**Acceptance criteria:**
- Given active billers exist, when I open the catalog, then I see each biller and its services.
- Given I select the electricity service, when the form loads, then it asks for the meter number; for mobile top-up it asks for the phone number.
- Given a biller is disabled, when I open the catalog, then it is not shown.

### US-8 (FR-8): Bill inquiry with fee and total
**Priority:** Must

As a customer, I want to run a bill inquiry and see the amount, fee and total before paying, so that there are no surprises.

**Acceptance criteria:**
- Given a valid meter number, when I run an inquiry and the biller returns 350.00 EGP, then I see amount 350.00, fee 2.50 and total 352.50 EGP.
- Given an unknown meter number, when I run an inquiry, then I see a clear "bill not found" message and no payment is created.
- Given the biller is down or slower than 10 seconds, when I run an inquiry, then I see a "service temporarily unavailable" message and no money is touched.
- Given a promotion is active for that biller, when I run an inquiry, then the fee shown is 0.00 EGP.

### US-9 (FR-9): Pay a bill from the wallet
**Priority:** Must

As a customer, I want to pay a bill from my wallet, so that I don't have to queue at the biller's office.

**Acceptance criteria:**
- Given I have run an inquiry and my available balance covers the total, when I confirm, then the amount is held, the biller is called, and on confirmation the payment becomes Completed.
- Given my available balance is less than the total, when I confirm, then the payment is Rejected and no money is held.
- Given the amount is below 5 EGP or above 10,000 EGP, when I try to pay, then it is rejected with a clear reason.

### US-10 (FR-10): Prevent duplicate payment requests

**Priority:** Must

As a customer, I want repeated payment requests with the same idempotency key to return the original result, so that I am not charged twice if I retry a request.

**Acceptance criteria:**
- Given a payment request has already been processed with an idempotency key, when the same request is submitted again with that key, then the system returns the original payment result without creating another payment or charging the customer again.
- Given the same idempotency key is used with a different payment request, when the request is submitted, then the system rejects it with a clear conflict message.

### US-11 (FR-11): Enforce payment life cycle

**Priority:** Must

As the PayLink system, I want every payment to follow the defined life cycle, so that payments cannot move into invalid states.

**Acceptance criteria:**
- Given a payment is created, when its status changes, then the transition must follow the allowed transitions defined in section 2.5.
- Given a payment is in a specific state, when an invalid transition is requested, then the system rejects the transition and keeps the previous state.
- Given a payment reaches a final state, when another status update is attempted, then the system does not allow an invalid transition from that final state.

### US-12 (FR-12): Hold funds before biller processing

**Priority:** Must

As a customer, I want the payment amount to be held in my wallet before the biller is called, so that my money is handled safely during payment processing.

**Acceptance criteria:**
- Given I confirm a payment and have enough available balance, when payment processing starts, then the required amount is held before the biller is called.
- Given the biller confirms the payment, when the payment is completed, then the held amount is captured as a payment.
- Given the payment fails, when the failure is confirmed, then the held amount is released back to my available balance.

### US-13 (FR-13): Handle biller timeouts

**Priority:** Must

As a customer, I want a payment that times out to be marked as Unknown and checked again, so that I am not incorrectly charged or refunded while the biller result is uncertain.

**Acceptance criteria:**
- Given a biller does not respond within the configured 10-second timeout, when the timeout occurs, then the payment status changes to Unknown and the held funds remain held.
- Given a payment is Unknown, when its scheduled retry time arrives, then the system queries the biller again according to the retry schedule of 1, 5 and 15 minutes.
- Given the biller confirms the payment during a retry, when the response is received, then the payment is updated according to the allowed life-cycle transitions.
- Given the biller confirms that the payment failed, when the response is received, then the payment is marked Failed and the held funds are released.

### US-14 (FR-14): Process asynchronous biller callbacks

**Priority:** Must

As the PayLink system, I want to receive asynchronous callbacks from TopUpNet and ignore duplicate callbacks, so that a payment is processed only once.

**Acceptance criteria:**
- Given TopUpNet sends a valid payment callback, when PayLink receives it, then the system validates the callback and updates the payment status according to its result.
- Given the same callback is received more than once, when a duplicate callback arrives, then the system ignores the duplicate and does not process the payment again.
- Given a callback refers to an unknown payment, when it is received, then the system rejects it or records it for investigation without changing another payment.

### US-15 (FR-15): Support multiple biller integrations

**Priority:** Must

As a PayLink customer, I want to pay bills through different billers, so that I can use electricity, water and mobile top-up services through one platform.

**Acceptance criteria:**
- Given ElectroCo, AquaCo and TopUpNet are configured, when a customer uses their services, then PayLink can process payments through all three billers.
- Given each biller uses a different communication format, when PayLink sends a payment request, then the correct integration handles the biller's required format.
- Given a new supported biller is configured, when the system processes a payment for it, then the existing biller integrations continue to work.

### US-16 (FR-16): Calculate payment fees

**Priority:** Must

As a customer, I want the correct service fee to be calculated before paying, so that I know the full amount that will be deducted from my wallet.

**Acceptance criteria:**
- Given an electricity or water bill, when the fee is calculated, then the service fee is 2.50 EGP.
- Given a mobile top-up, when the fee is calculated, then the fee is 1.5% of the amount with a minimum of 1 EGP.
- Given an internet bill, when the fee is calculated, then the fee is 2 EGP for amounts up to 200 EGP and 4 EGP for amounts above 200 EGP.
- Given an active promotion applies to a biller, when the fee is calculated during the promotion period, then the service fee is 0 EGP.
- Given any fee is calculated, when the total is displayed or charged, then exact decimal arithmetic is used.

### US-17 (FR-17): Pay on behalf of a customer

**Priority:** Should

As an agent, I want to pay a bill on behalf of a customer and earn a commission, so that I can provide payment services and receive commission for completed payments.

**Acceptance criteria:**
- Given an authorized agent has a customer and bill details, when the agent confirms the payment, then the system records the agent and customer against the payment.
- Given an agent's payment is completed, when the commission is calculated, then the agent receives 40% of the service fee.
- Given an agent's payment fails, when the payment is processed, then no commission is credited.

### US-18 (FR-18): Enforce payment limits

**Priority:** Must

As a customer, I want payments above my single-payment or daily limit to be rejected with a clear reason, so that I understand why I cannot complete the payment.

**Acceptance criteria:**
- Given a payment amount is above the single-payment limit of 10,000 EGP, when I submit it, then the system rejects it and explains that the single-payment limit was exceeded.
- Given my daily payments exceed my verification-level limit, when I submit another payment, then the system rejects it and explains that the daily limit was exceeded.
- Given I am a Basic customer, when my daily limit is checked, then the limit is 5,000 EGP.
- Given I am a Verified customer, when my daily limit is checked, then the limit is 30,000 EGP.

### US-19 (FR-19): Block accounts for excessive payment attempts

**Priority:** Should

As the PayLink system, I want to block an account that makes more than 5 payments within 60 seconds, so that suspicious payment activity can be restricted.

**Acceptance criteria:**
- Given an account makes 5 payments within 60 seconds, when the fifth payment is submitted, then the account is not blocked by this rule.
- Given an account makes more than 5 payments within 60 seconds, when the sixth payment is submitted, then the system blocks the account for 10 minutes.
- Given an account is blocked by this rule, when it attempts another payment during the 10-minute period, then the payment is rejected with a clear reason.
- Given the 10-minute blocking period has ended, when the customer attempts a payment, then the system allows the request if no other restriction applies.

### US-20 (FR-20): Search payment by reference**

**Priority:** Must

As a support employee, I want to search for a payment using its reference, so that I can view its full history.

**Acceptance criteria:***
- Given a valid payment reference, when I search for it, then the system displays the payment details and its full history.
- Given an invalid payment reference, when I search for it, then the system displays a clear "payment not found" message.

### US-21 (FR-21): Block and unblock customer accounts**

**Priority:** Should

As a support employee, I want to block and unblock customer accounts, so that I can prevent or restore account access when necessary.

**Acceptance criteria:**
- Given an active customer account, when I block it, then the account status changes to blocked.
- Given a blocked customer account, when I unblock it, then the account status changes to active.
- Given I am not authorized to manage accounts, when I try to block or unblock an account, then access is denied.

### US-22 (FR-22): Receive payment notifications**

**Priority:** Must

As a customer, I want to receive SMS and push notifications when a payment succeeds or fails, so that I know the result of my payment.

**Acceptance criteria:**
- Given a payment is completed, when its status changes to Completed, then the system sends an SMS and a push notification to the customer.
- Given a payment fails, when its status changes to Failed, then the system sends an SMS and a push notification to the customer.

### US-23 (FR-23): Retry failed notifications**

**Priority:** Should

As a system administrator, I want failed notifications to be retried up to 3 times, so that temporary delivery failures do not cause notifications to be lost immediately.

**Acceptance criteria:**
- Given an SMS or email notification fails, when the delivery attempt fails, then the system retries sending it up to 3 times.
- Given all 3 retry attempts fail, when the final attempt is unsuccessful, then the notification is marked as undelivered.

### US-24 (FR-24): Edit fees and limits**

**Priority:** Should

As an admin, I want to edit fee and limit values without redeploying the application, so that I can update business rules easily.

**Acceptance criteria:**
- Given I am an admin, when I update a fee or limit value, then the system saves the new value.
- Given a fee or limit has been updated, when a new payment is processed, then the system uses the updated configuration.
- Given I am not an admin, when I try to edit fees or limits, then access is denied.

### US-25 (FR-25): Record audit logs**

**Priority:** Must

As a company administrator, I want every money movement and administrative action to be recorded in an audit log, so that all important system activities can be traced and reviewed.

**Acceptance criteria:**
- Given a money movement occurs, when the operation is recorded, then the system creates an audit log entry containing who performed it, when it happened, and why.
- Given an administrative action is performed, when the action is saved, then the system creates an audit log entry containing the action details.
- Given an audit log entry exists, when someone tries to modify or delete it, then the system prevents the modification or deletion.

### US-26 (FR-26): Generate daily reconciliation reports**

**Priority:** Should

As a support employee, I want the system to generate a daily reconciliation report from a settlement file, so that I can identify differences between PayLink records and biller records.

**Acceptance criteria:**
- Given a valid settlement file is available, when the daily reconciliation process runs, then the system compares the settlement records with PayLink payment records.
- Given a payment mismatch is found, when reconciliation is completed, then the system flags the difference in the daily reconciliation report.

### US-27 (FR-27): Request a refund**

**Priority:** Could

As a customer, I want to request a refund for a completed payment, so that support can review and approve my refund request.

**Acceptance criteria:**
- Given I have a completed payment, when I submit a refund request, then the system records the request for support review.
- Given a refund request is pending, when support approves it, then the system processes the refund and records the operation.
- Given a refund request is rejected by support, when the decision is saved, then the request status changes to rejected.

### US-28 (FR-28): View daily payment statistics**

**Priority:** Could

As an admin, I want to view daily totals of payments, fees earned, commissions paid and failures per biller, so that I can monitor the system's daily performance.

**Acceptance criteria:**
- Given payment records exist for a specific day, when I view the daily statistics, then the system displays the total number of payments.
- Given fee and commission records exist, when I view the daily statistics, then the system displays the total fees earned and commissions paid.
- Given payments exist for multiple billers, when I view the daily statistics, then the system displays the number of failed payments for each biller.

---

## 5. Non-Functional Requirements

### NFR-1: Correctness
**Priority:** Must

**Requirement:** The system must prevent duplicate charges and negative wallet balances.

**Acceptance criteria:**
- Given the same payment request is submitted multiple times, when the system processes it, then the customer is charged only once.
- Given two payments are submitted simultaneously from the same wallet, when the available balance covers only one payment, then only one payment succeeds and the wallet balance never becomes negative.

**Measurement:** Zero duplicate charges and zero negative balances in the duplicate-request and concurrency tests.

### NFR-2: Performance
**Priority:** Must

**Requirement:** The system must sustain a throughput of 100 payments per second for one minute against the mock billers.

**Acceptance criteria:**
- Given the system is running against mock billers, when 100 payment requests are processed per second for one continuous minute, then the system sustains this throughput.

**Measurement:** At least 100 payment requests per second for 60 seconds in a performance test.


### NFR-3: Auditability**

**Priority:** Must

**Requirement:** The system must ensure that 100% of money movements have an audit record containing who performed the action, when it happened, and why.

**Acceptance criteria:**
- Given a money movement occurs, when the operation is completed, then an audit record is created with the responsible user, timestamp and reason.
- Given multiple money movements occur, when the audit records are checked, then every money movement has a corresponding audit record.

**Measurement:** 100% of money movements must have an audit record, verified through automated tests.

### NFR-4: Testability**

**Priority:** Must

**Requirement:** The system must achieve at least 70% line coverage on domain logic.

**Acceptance criteria:**
- Given the domain logic has automated tests, when the test suite runs, then the system generates a line coverage report.
- Given the coverage report is generated, when the domain logic coverage is measured, then it must be at least 70%.

**Measurement:** At least 70% line coverage on domain logic, measured and reported through the CI pipeline.

### NFR-5: Resilience

**Priority:** Must

**Requirement:** The system must continue processing payments through available billers when another biller is unavailable.

**Acceptance criteria:**
- Given ElectroCo is unavailable, when a customer submits a payment through AquaCo, then the AquaCo payment is processed normally.
- Given one biller experiences a timeout or failure, when payments are submitted to other available billers, then those payments are not affected by the unavailable biller.

**Measurement:** With one mock biller unavailable, successful payments through the other available mock billers must continue without being blocked by the unavailable integration.

### NFR-6: Modifiability

**Priority:** Must

**Requirement:** Adding a new biller must require changes only to the Biller Integration module and its configuration.

**Acceptance criteria:**
- Given a new biller needs to be added, when its integration and configuration are implemented, then the existing payment processing, wallet and fee modules do not need to be modified.
- Given the new biller is integrated, when its payment flow is tested, then the existing billers continue to work without changes.

**Measurement:** A new biller can be added by changing only the Biller Integration module and configuration, without modifying existing modules.


## 6. Business Rules
| Rule | Value |
|---|---|
| Daily payment limit | 5,000 EGP basic, 30,000 EGP verified |
| Single payment | Min 5 EGP, max 10,000 EGP |
| Fee: electricity and water | Fixed 2.50 EGP |
| Fee: mobile top-up | 1.5% of amount, minimum 1 EGP |
| Fee: internet | 2 EGP up to 200 EGP, 4 EGP above |
| Promotion | Fee is 0 for one chosen biller between configurable dates |
| Agent commission | 40% of the service fee, credited when the payment completes |
| Velocity rule | More than 5 payments in 60 seconds blocks the account for 10 minutes |
| Biller timeout | 10 seconds for live billers, then the payment becomes Unknown |
| Retries | Unknown payments are re-queried after 1, 5 and 15 minutes |
| Notification retry | Failed SMS or email retried 3 times, then marked undelivered |
| Rounding | Exact decimals (BigDecimal), never floating point |


## 7. AI-Assisted Decisions

| # | Question / ambiguity | Decision | Reason |
|---|---|---|---|
| 1 | Who approves the upgrade to Verified? | Support or admin approves manually | The brief does not define verification |
| 2 | Does the daily limit count held payments or only Completed? | Completed and held payments | Prevents exceeding the limit while payments are in flight |
| 3 | When does the daily limit reset? | Midnight, Africa/Cairo time | PayLink operates in Egypt |
| 4 | Is the fee charged on a Rejected or Failed payment? | No, the whole held amount is released | A customer should not pay for a failed payment |
| 5 | Does a top-up by an agent have a fee? | No | The brief defines fees for bill payments only |
| 6 | Is the phone number or email the unique login? | Phone number | Mobile-first context in Egypt |
| 7 | Does an approved refund of a Completed payment change its status to Refunded? | No. The payment stays Completed; the refund is tracked by the refund request (Approved) and a REFUND ledger entry. | Section 2.5 makes Completed final, and FR-11 allows no other transitions. |
| 8 | How domain concepts like `Hold` and `TopUp` appear in the ERD | Represented through `LEDGER_ENTRY` records and signed balance deltas rather than separate balance-duplicating tables | Keeps the ledger as the single source of truth for wallet balances[cite: 1, 2, 8]. |
| 9 | How Support and Admin roles map across the diagrams and ERD | Both map to `ADMIN_USER` distinguished by `role` (`ADMIN` or `SUPPORT`) | Aligns database design with use cases, sequences, and audit logging[cite: 1, 2, 6, 7]. |

