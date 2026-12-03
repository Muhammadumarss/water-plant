# Frontend contract gaps

Audited against `water-plant-backend/services/api/application/api/urls.py` and the command/serializer code on 16 Nov 2026. "Exists" means the route is in the source. Nothing here was run against a live server.

| ID | Gap | Affected screen | Status / proposed owner |
|---|---|---|---|
| G-01 | OpenAPI export not produced. `manage.py spectacular` timed out in this session (uv was syncing). `packages/api-client/src/types.ts` holds interim hand-written DTOs. | All | Open. Run `pnpm gen:api` after exporting `openapi.json`, then delete `types.ts`. Backend/frontend. |
| G-02 | No authenticated operation-outcome lookup for online commands. Only `sync/operations/<id>` exists (offline queue). | Counter sale unknown outcome | Open. Workaround in use: replay the identical `operation_id` and payload. The backend returns the original result (HTTP 200) or `409 IDEMPOTENCY_CONFLICT`. Proposal: `GET /operations/<id>`. Backend. |
| G-03 | No read-only quote endpoint. Price changes surface only as `409 PRICE_CHANGED` on `sales/complete`. | Counter sale | Open. UI labels totals "Preview (not final)" and shows server totals after confirmation. Backend. |
| G-04 | Staff `GET /products` returns no price. Only `GET /public/products` carries `price` and `price_version`. | Counter sale | Open. The client uses `/public/products`, so non-public products cannot be sold at the counter. Backend. |
| G-11 | No way to tell a customer about one bill on demand. Only automatic event messages existed. | Bills | Closed 30 Nov 2026. `POST /invoices/{id}/notices` with `{operation_id, kind: "PAID"\|"UNPAID"}` queues one message on the customer's own channel. The server refuses a kind that does not match the bill, and re-checks at send time. `GET /invoices` gained `customer_name`, `outstanding`, `can_message`, `status` and `q` filters. |
| G-05 | No endpoint listed tills or the cashier's open shift. | Shift open | Closed 17 Nov 2026. `GET /cash-shifts/tills` (needs `shift.operate`) lists active tills and who has each open; the shift id is returned only to its own cashier. The UI shows till buttons and "Continue shift". |
| G-06 | `GET /customers/{id}/account-summary` is documented but unverified against role capabilities. The `/me` capability names (for example `sale.counter`) were read from the code, not a live response. | Navigation | Open. Verify against a seeded backend. |
| G-07 | Sale result has no receipt document or print payload. It returns only `receipt_reference`, invoice and payment numbers. | Receipt, reprint | Open. Reprint by reference needs a document endpoint. Backend. |
| G-08 | Bottle returns have no condition field (dirty, clean, full). `BottleReturnIn` takes only `quantity` and `damaged_quantity`. | Counter sale | Open. Confirm with the backend whether the condition workflow is implicit. |
| G-09 | CSRF: `POST /auth/web/login` enforces CSRF. The Vite proxy forwards cookies. | Sign-in | Unverified against a running API. |
| G-10 | Offline lease and enrollment endpoints exist (`sync/*`), but the cache schemas are undefined. | Desktop offline | Open, milestone 7. |
