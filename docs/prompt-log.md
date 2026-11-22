# Prompt Log

| Date | Author | Stage | Tool and model | Prompt | Summary of answer | Verdict |
|---|---|---|---|---|---|---|
| 2026-11-22 | wafaa  | Design | Claude | Asked for a PlantUML domain class diagram for PayLink with Wallet available/held balance, ledger, Hold, Payment state, BillerAdapter and FeeStrategy. | Generated an initial domain class diagram containing the main classes, enums and interfaces, but some required elements were missing. | Fixed: my first draft was missing Hold, Agent, Commission, FeeRule, AuditLog, Notification and SettlementFile and used String for states. I completed it, kept my own BillInquiry and TopUp classes, and changed Decimal to BigDecimal. |
| 2026-11-22 | wafaa | Design | Claude | Asked for a PlantUML state diagram using exactly the transitions in section 2.5. | State diagram with 9 transitions and 3 final states. | Accepted: checked against the brief's table; all transitions match. |
