# Data privacy

This records how data is meant to be handled. It isn't legal advice. Applicable law depends on where the pilot business and its customers are, which isn't decided; a legal review is required before the pilot (M9).

## Data classes

| Class | Examples | Stored in | Handling |
| --- | --- | --- | --- |
| Customer personal data | Phone number, name | `Customer` | Never in logs |
| Customer content | Message bodies, tool inputs and outputs | `Message`, `AgentStep` | Never in logs; retention below |
| Payment references | Stripe session and event ids, amounts, payment status | `Payment`, `PaymentEvent` | Card data and Checkout customer details never reach us; webhook payloads are reduced to identifiers before storage |
| Business config | Services, prices, hours, FAQ | `Business`, `Service`, `OpeningHours` | Editable by the owner |
| Credentials | Provider tokens, database passwords | Secrets Manager (AWS target) | Never in the repository or logs |

## Who receives data

| Processor | Data | Purpose |
| --- | --- | --- |
| AWS (hosting, Bedrock) | All stored data; message text for inference, processed in the EU | Hosting and model calls |
| Meta (WhatsApp) | Phone numbers, messages | Delivery |
| Twilio (SMS, stretch) | Phone numbers, messages | Delivery |
| Stripe | Deposit details | Payment |

WhatsApp intake discards raw payloads, media metadata and profile names. Unsupported
messages store a fixed placeholder. `InboundWork` holds message references and
timestamps without duplicating message content, and is deleted with its message.

## Retention

- Message bodies are kept 90 days by default, and this is configurable (NFR-5).
- `AgentStep`, `ToolExecution` and `AgentRun.reply` content must follow the same limit, because they can contain message text.
- Booking and payment records may need longer retention for accounting; decide before the pilot.

The tenant-scoped retention adapter is implemented with bounded batches. It redacts
message bodies, run replies, step inputs/outputs and tool results/signatures, while
keeping IDs, timestamps, outcomes and usage. Message/provider IDs remain as
redacted deduplication tombstones. Booking/payment records and contact identity
are retained separately; retention never cancels or recreates a booking.

Active inbox/send leases and recent unfinished turns delay redaction. Expired
unfinished runs are closed and handed off without replaying tools. Pending work
is made terminal, and both claim and send paths independently reject expired or
redacted content even before cleanup runs. Abandoned sends remain uncertain and
can still reconcile provider statuses using retained metadata.

The executable worker runs bounded cleanup at startup and every 24 hours when
`CONTENT_RETENTION_ENABLED=true`. Inbound/outbound processing requires this flag.
`CONTENT_RETENTION_DAYS` sets the same limit for cleanup, claims and sends. Live
customer traffic remains deferred until provider access and acceptance are verified.

## Deletion

Deleting a business cascades to its services, customers, conversations and bookings in the schema. A deletion path for a single customer's data is required before the pilot.

## Test data

The repository is public, so fixtures are fictional, like Harbor Paws in `packages/core/src/fixtures/`. Never commit real customer or business data, and don't name real businesses or prospects in docs.
