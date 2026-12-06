---
name: Premium payment options
description: Regional payment methods and Premium price/term chosen for Text-to-BPMN.
---

Premium checkout currently offers only Lemon Squeezy in USD. Keep the 1plat SBP checkout commented out, but retain its signed webhook so previously created invoices can still settle. Lemon Squeezy is a recurring subscription: access follows its paid billing period, not a fixed 30-day extension.

**Why:** The user temporarily removed the currency selector and requested USD-only checkout while preserving the SBP code for a later return.

**How to apply:** New checkouts must use Lemon Squeezy. Cancellation must preserve access until the paid period ends; only expiration removes access. Do not remove the commented 1plat code or its verified webhook; restore SBP checkout only when the user asks to add it again.
