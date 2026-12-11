#!/bin/bash
set -e

npm install --registry=https://registry.npmjs.org/
# Schema changes are deliberately manual: `db:push --force` can drop columns
# when DATABASE_URL points at production. Run `npm run db:migrate` (or the
# documented stamp/backfill flow) against a known database instead.
