# Customer-local wallet recovery hardening — 2026-12-26

## What changed

- Added a customer-only recovery phrase viewer to `/wallet` for an already-created wallet.
- Requires a fresh local vault password re-entry before revealing the 12 words.
- Decryption, BIP-39 validation and local public-address consistency checks occur in the browser.
- Explicit customer-only clipboard action; includes a warning that clipboard contents can be visible to other local apps.
- Hides the phrase when the customer closes/hides the tab or locks the wallet; clears in-memory mnemonic state on tab visibility loss and lock.
- Added a copyable customer instruction guide to the superadmin recovery-assistance screen. The text tells the customer how to reveal their own phrase; no secret is supplied to staff.
- Audits superadmin access to selected customer public wallet metadata in the hash-chained admin audit trail.
- No mnemonic, seed phrase or private-key database field, server endpoint, admin response or audit payload was added.

## Why there is no superadmin phrase endpoint

The 12 words are equivalent to full wallet control. A staff-readable endpoint would let any compromised/abusive superadmin take customer assets. The non-custodial wallet's phrase is generated and encrypted locally; the server stores public wallet addresses only. The customer can now retrieve their own local backup after re-authenticating on their own device. Support can guide the process but cannot access the phrase.

## Verification

Run `npm run validate:superadmin-customer-controls` and `npm run validate:all`. The checks assert the local vault password gate, browser clipboard path, no API disclosure from the phrase reveal controls, automatic hide/clear behavior and hash-chained audit of superadmin public-metadata access. Static syntax transpilation is not a substitute for a complete framework build or real browser/device testing.
