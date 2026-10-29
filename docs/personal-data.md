# Personal data in FIKA

SRS 8.3: "Passenger phone numbers and customer payment information are masked on public-facing
interfaces and accessible only to authorized roles." This page records where personal data is kept,
who can see it, and how it is protected. It was reviewed in phase 7 (October 2026); update it when a
feature adds or shows personal data.

A masked phone number looks like `+250 788 ••• 456` (`maskPhone` in `shared/money.ts`).

## The rule

A passenger's full phone number is shown only to:

- the passenger: their profile (`GET /me`), and the SMS and USSD screens on their own phone;
- the master admin, in the refunds of the clearinghouse (`/admin/finance/reconciliation`), because
  a refund is sent back to that number.

Everyone else sees it masked, or not at all. Payment details (the payer's number, the provider's
transaction reference) never reach passengers, agents, cashiers or bus companies: their screens show
only the payment method and status.

## Where passengers' data appears

| Where | Who | What they see |
| --- | --- | --- |
| Ticket, on screen (`/tickets/:id`) | Passenger; shown to conductors and desk staff | Name, masked number |
| Printed ticket and ticket SMS (SRS 4.4, 7.2) | Passenger | Name; no phone number |
| QR code | Anyone who scans it | A signed booking ID only; checked by the API |
| Collect and boarding checks (`/tickets/check`, `/tickets/board`) | Cashier, operator | Name, masked number |
| Bookings (`POST /bookings`, `GET /bookings/:id`) | Passenger, the agent who booked, the bus company's staff, master admin | Name, masked number |
| Desk sales and offline-sale conflicts | Cashier, operator | Name, masked number |
| Desk cash ledger | Cashier | Name only; the exports and reports for operators and the master admin have no passenger data |
| Agent's passengers (`/agent/passengers`) | The agent who registered them | Name, masked number |
| USSD and SMS telemetry | Master admin | Masked number; SMS texts are never shown |
| Refunds | Master admin | Full number (to pay back) |
| Parcel receipt, printed or on the desk's screen right after intake or a reissue (SRS 6.2.1, 6.2.2 A) | The sender, through the desk agent | Sender's and receiver's names and full numbers, the pickup code; the WhatsApp buttons open a chat with those numbers |
| Parcel lists, search results, dashboards (desk, agency owner, FIKA) | Company staff; FIKA for all | Names, masked numbers |
| Parcel tracking by ID (`/track`) | Anyone with the parcel ID | Status, route and company only |
| Digital parcel receipt (`/p/…`) | Whoever has the signed link the desk shared | Names, receiver's masked number, the pickup code until handover |
| Offline parcel manifest (IndexedDB on the desk) | The destination desk | Receivers' names and full numbers (to check them offline), pickup code hashes only; not used after an hour |

Staff, field agents and drivers are employees: their work phone and email are shown to the admins
who manage them (operator admin, master admin).

## Where it is stored

| Table | Personal data | Notes |
| --- | --- | --- |
| `users` | Name, phone, email, password hash | Passwords hashed (scrypt) |
| `bookings` | Passenger name and phone | As given at booking |
| `payments` | Payer phone, provider reference | |
| `sms_messages` | Recipient phone, text | Text encrypted with AES-256-GCM (SRS 8.2) |
| `ussd_sessions` | Caller's phone | Kept with the logs (5 years, SRS 8.2) |
| `desk_sale_conflicts` | Passenger name and phone | Offline sales that found the bus full |
| `parcels` | Sender's and receiver's names and phones; pickup code | The code encrypted with AES-256-GCM and as a salted SHA-256 hash, never in clear |
| `verification_codes` | Phone | Codes stored as hashes |
| `rate_limits` | Phone or IP in the counter key | Deleted after 10 minutes |
| `api_request_logs` | IP address, account ID | Route patterns only, never IDs, phones or query strings |
| `audit_logs` | Account ID, IP | Entries hold IDs, amounts and references, not passengers' numbers |

## In logs and browsers

- **Server logs** never hold a full number or a query string: SMS and email delivery failures log
  masked recipients, and request lines are logged without their query string.
- **SMS and email texts** (verification codes, tickets) are printed in the API's output only in
  development. In production, without an SMS gateway, the API logs a masked number and that the
  text was not sent.
- **No caching**: every API answer has `Cache-Control: no-store`, except public data (locations,
  company logos), so no browser or proxy keeps personal data.
- **Station desk computers** keep offline cash sales, with the passenger's number, in the browser's
  storage until they are sent (SRS 3.5); they are removed once synced. The number being confirmed by SMS code is kept
  for the browser tab only.
- **Signing out** clears all data the app had loaded.

## Not covered by the code

- Rwanda's personal data protection law (Law No. 058/2021) requires FIKA to register with the
  National Cyber Security Authority as a data controller, and to tell passengers how their data is
  used (the terms page). This is for the agency.
- Disk encryption of the database (SRS 8.2) is the database host's; to confirm with Aiven.
