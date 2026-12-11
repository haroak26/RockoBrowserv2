---
name: converting-units
description: "Converts units by dimensional analysis: track factors as fractions, cancel explicitly, and verify with a known anchor. Use for currency, lengths, weights, temperatures, data sizes, time zones, and any measurement stated in one system and needed in another."
metadata:
  author: rocko
  version: "1.0"
---

# Converting units

## When to use
- A quantity must move between unit systems or scales.

## Method
1. Write the quantity with its unit, then multiply by conversion factors written as fractions so unwanted units cancel visibly.
2. Use exact factors where they exist (1 inch is 2.54 cm by definition); use current rates for currency and note the date.
3. Watch the non-linear trap: temperature conversions cross scales, zero points differ, they are not simple ratios.
4. Verify against an anchor you know (a mile is about 1.6 km, a gallon is about 3.8 liters) before delivering.
5. Report sensible precision: 3 significant figures for a converted recipe, not 9.

## Quality bar
- The final answer carries its unit.
- Binary vs decimal prefixes distinguished where it matters (GB vs GiB).
- Currency conversions labeled with rate and date.

## Pitfalls
- Forgetting squared and cubic conversions scale by the factor's power (square meters to square feet is not 3.28, it is 3.28 squared).
- Mixing metric and imperial within one computation.
- Reporting yesterday's exchange rate as if it were a law of nature.
