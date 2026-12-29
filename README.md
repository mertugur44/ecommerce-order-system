# E-commerce order system

[![CI](https://github.com/mertugur44/ecommerce-order-system/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mertugur44/ecommerce-order-system/actions/workflows/ci.yml?query=branch%3Amain)

Uğur is a Turkish storefront built with React, TypeScript and Vite. A NestJS backend for frontend (BFF) serves the built site and its same-origin API. The browser uses only the BFF. The product service owns descriptions, variants, prices and image references in MongoDB. It stores full-size WebP images and thumbnails in a local Docker volume.

The order service owns SKU inventory, reservations and orders in PostgreSQL. It reads published products over HTTP and saves the agreed prices with each order. The payment service has a separate PostgreSQL database and a deterministic fake provider. Orders and payments communicate through Kafka. The project runs locally. Real payment gateways, cloud services and live deployment are out of scope.

## Storefront

| Homepage | Catalog | Product detail |
| --- | --- | --- |
| [![Uğur storefront homepage](docs/screenshots/storefront.jpg)](docs/screenshots/storefront.jpg) | [![Catalog with category filters and search](docs/screenshots/catalog.jpg)](docs/screenshots/catalog.jpg) | [![Product size options and stock availability](docs/screenshots/product.jpg)](docs/screenshots/product.jpg) |

## Architecture

```text
Browser (React) ── HTTP ── NestJS BFF
                            ├── Product ── MongoDB + local images
                            ├── Order   ── PostgreSQL (orders, inventory, customers)
                            └── Payment ── PostgreSQL (payments)

Order ── HTTP price lookup ── Product
Order ── order.events ──► Kafka ──► Payment
Payment ── payment.events ──► Kafka ──► Order
```

Each service owns its data. The BFF aggregates reads and controls access. The order service reserves stock, captures the catalog price in integer kuruş and writes an outbox event in one transaction. The payment service simulates settlement. Both services use Kafka for state changes.

## Run locally

Use Docker Desktop with Linux containers or Docker Engine with Compose 2.24.4 or newer, Node.js 24.6+ or 26, and npm. Run the commands from the repository root with port 4173 free. The first command generates missing local credentials and preserves existing values. Keep the original database passwords when reusing volumes.

```sh
node -e "const fs=require('node:fs'), file='.env';const env=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';for(const key of ['POSTGRES_PASSWORD','PAYMENT_DB_PASSWORD','ADMIN_TOKEN','ADMIN_PASSWORD'])if(!env.split(/\r?\n/).some(line=>line.startsWith(key+'=')))fs.appendFileSync(file,'\n'+key+'='+require('node:crypto').randomBytes(32).toString('hex')+'\n',{mode:0o600})"
docker compose up -d --build --wait
docker compose exec -T product npm run seed
docker compose exec -T order npm run seed:stock
curl -fsS http://127.0.0.1:4173/api/products
curl -fsS "http://127.0.0.1:4173/api/products?category=footwear&q=Kanvas"
curl -fsS http://127.0.0.1:4173/api/products/000000000000000000000002
```

The catalog seed command inserts seven published products with 44 unique SKUs (including multi-color clothing variants with color-mapped studio WebP photography). The inventory seed (`npm run seed:stock`) initializes demo stock in PostgreSQL using `ON CONFLICT DO NOTHING`, so repeating either command preserves existing catalog edits, customer accounts, orders, and legitimate inventory changes. Open any returned `thumbnailUrl` or `url` relative to `http://127.0.0.1:4173/api`.

Compose exposes only the BFF on loopback port 4173. The three service APIs are internal. MongoDB, both PostgreSQL instances and Kafka run on the private Compose network. The one-shot `topics` container creates the topics and exits successfully. The `catalog`, `images`, `orders`, `payments` and `kafka` volumes persist through `docker compose down` and subsequent startup. Keep the original passwords for existing PostgreSQL volumes.

## Shop and administration

Open [Uğur](http://127.0.0.1:4173). The interface is in Turkish. For a quick demo, choose the green shirt in size M (one unit on a fresh install). Size L starts sold out. Save the order number for guest tracking.

- **Catalog and cart** support search, category filters, color-specific images and stock limits. Enter an email and submit the order. The order service checks stock and price again at checkout.
- **Test payment** offers success or rejection once the payment record is ready. No card details or real money are involved. The receipt refreshes while payment or a refund is being processed.
- **Guest tracking** requires the order number and the exact checkout email. A mismatch returns 404.
- **Customer accounts** at [Account](http://127.0.0.1:4173/#hesap) support registration, login, profile editing, password changes and order history. New passwords require 12–128 characters with uppercase, lowercase, a digit and a special character. Passwords use scrypt. The order service stores only hashes of seven-day session tokens. Logout revokes the session and a password change revokes other sessions. A shared email never grants ownership of past guest orders.
- **Administration** at [Admin](http://127.0.0.1:4173/#yonetim) uses the local `ADMIN_PASSWORD`. Manage products, images, publication and inventory, or open a confirmed order and request a refund. The eight-hour admin session ends on logout or BFF restart. The service token stays server-side.

The BFF uses separate HttpOnly, SameSite=Strict cookies for customers and administrators. It rate-limits authentication attempts and requires `X-Storefront: 1` on writes. Cross-site writes are rejected.

## Product API

The following service paths are internal. The BFF exposes product routes under `/api` and resolves image links under the same prefix. Use the BFF session for administrative routes. Browser writes require `X-Storefront: 1`.



| Method and path | Behavior |
| --- | --- |
| `GET /products` | Published products with the lowest variant price and first thumbnail |
| `GET /products/:id` | Published details, variants and ordered image links |
| `GET /products/:id/images/:imageId` | Full-size WebP |
| `GET /products/:id/images/:imageId/thumbnail` | WebP up to 320 × 320 pixels |
| `GET /admin/products`, `GET /admin/products/:id` | List and inspect products in either state |
| `POST /admin/products` | Create a draft |
| `PUT /admin/products/:id` | Replace editable fields while preserving status and images |
| `POST /admin/products/:id/publish` | Publish a product |
| `POST /admin/products/:id/unpublish` | Return a product to draft |
| `POST /admin/products/:id/images` | Append one multipart `file` |
| `GET /admin/products/:id/images/:imageId` | Preview a full-size image, including drafts |
| `PUT /admin/products/:id/images/order` | Supply `{"imageIds":["…","…"]}` with every current ID exactly once |
| `DELETE /admin/products/:id/images/:imageId` | Remove the image and thumbnail |

Both lists accept `category`, `q`, `page` and `limit`. Search matches literal substrings in names, descriptions and SKUs case-insensitively. Pages start at 1 with 20 items by default and a maximum of 100. A product without images has a null thumbnail.

Every product requires `name`, `description`, `material`, `category` and 1–100 variants. Each variant requires `color`, a unique `sku` and a positive integer `priceKurus` in Turkish kuruş. SKUs are trimmed and uppercased. Valid codes contain up to 64 ASCII letters, digits, underscores or hyphens and start with a letter or digit.

| Category | Additional variant fields |
| --- | --- |
| `clothing` | `size` as text |
| `footwear` | `shoeSize` from 15 to 55 in half-size increments |
| `home` | `dimensionsCm` with positive numeric `width`, `height` and `depth` |

The service checks image content and MIME type, accepts static JPEG, PNG and WebP up to 5 MiB and 16 megapixels, and strips metadata during conversion. A product can have up to ten images. Draft products and their public image URLs return 404. Every response carries an `X-Correlation-Id` for matching request logs.

Invalid input returns 400, missing resources return 404, SKU conflicts and stale image orders return 409, oversized uploads return 413 and unsupported formats return 415.

## Inventory and orders

The BFF combines a product and a single batch stock lookup in one response. Each variant has `available` with zero for uninitialized stock and null when the stock service is unavailable. The product stays visible and the interface disables purchase when stock is unknown.

| Method and path | Behavior |
| --- | --- |
| `GET /health` | Check order service database connectivity |
| `GET /admin/stock/:sku` | Read available units, or 404 for an uninitialized SKU |
| `PATCH /admin/stock/:sku` | Apply a nonzero integer `delta` atomically. A positive adjustment can initialize stock. |
| `POST /orders` | Reserve stock, persist price snapshots and return the order with HTTP 201 |

Orders require an email and 1–50 distinct SKUs. Each line contains a 24-character hexadecimal product ID, SKU and integer quantity from 1 to 10,000. Client prices and extra fields return 400. The catalog must confirm the SKU belongs to the published product. Missing products or variants return 422. A catalog timeout or invalid response returns 503. The entire catalog lookup has a two-second deadline and forwards `X-Correlation-Id`.

Use a fresh `Idempotency-Key` for each purchase and reuse it for retries. Keys accept 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. A completed retry returns the stored order even if the catalog is offline. Changing the email, product, SKU or quantity under the same key returns 409. Reordering lines and normalizing SKU case preserve the request identity.

The order, key, conditional stock decrements, item snapshots and `OrderCreated` outbox record commit together. Insufficient stock returns 409 and rolls back all lines. Failed attempts leave the key available. PostgreSQL guards item immutability and the valid transitions from `ODEME_BEKLIYOR` to `ONAYLANDI` or `IPTAL`, and from `ONAYLANDI` to `IADE_EDILDI`.

## BFF order, account and payment routes

| Method and path | Behavior |
| --- | --- |
| `POST /api/orders` | Forward the order body and Idempotency-Key (binds `customer_id` when a customer session is active) |
| `POST /api/orders/track` | Verify `orderId` and `email`, then combine order and payment data |
| `POST /api/orders/:id/settle` | Verify email before simulating `success` or `failure` |
| `GET /api/auth/session` | Return the signed-in customer profile or `null` |
| `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/logout` | Register, sign in (rate-limited), or revoke the persistent `doku_customer` session |
| `GET /api/account/me`, `PATCH /api/account/me`, `POST /api/account/password` | Read or update customer profile and rotate password (revoking other sessions) |
| `GET /api/account/orders`, `GET /api/account/orders/:id` | List or view details and payment state strictly for the authenticated customer's own orders (`404` otherwise) |
| `POST /api/admin/login`, `POST /api/admin/logout` | Start or revoke an administrator session (`doku_admin`) |
| `GET /api/admin/orders`, `GET /api/admin/orders/:id` | List orders or view details and payment state |
| `POST /api/admin/orders/:id/refund` | Request a refund for a confirmed order |

Customer logout returns 204 after the order service confirms revocation. If the service is unavailable, the BFF returns 503 and keeps the cookie so the customer can retry. The storefront clears the checkout lookup on logout or a change of identity.

Order details combine the stored order and payment status. A null payment means the record is still being created. When the payment service is unavailable, the BFF omits the payment field and the receipt keeps the order visible. A refund request is asynchronous. For cancelled orders with a missing, pending or successful payment, tracking and both detail views retry up to five times with increasing delays. A failed or refunded payment stops polling. Use **Durumu yenile** to restart the checks.

| Customer outcome | Stored order state | Inventory effect |
| --- | --- | --- |
| Awaiting payment | `ODEME_BEKLIYOR` | Reserved until settlement or cancellation |
| Successful payment | `ONAYLANDI` | Reservation remains consumed |
| Rejection | `IPTAL`, `PAYMENT_FAILED` | Released once |
| Expiration | `IPTAL`, `PAYMENT_EXPIRED` | Released once |
| Late success after cancellation | `IPTAL`, original reason retained | Payment compensated without a second release |
| Refund in progress | `ONAYLANDI`, `refundRequested: true` | Held until confirmation |
| Refund completed | `IADE_EDILDI` | Released once |

The order service stores `cancellationReason` with the state change. Older cancellations without a recorded reason display a generic cancellation message.

## Events and recovery

Each message uses `orderId` as its Kafka key and includes `eventId`, `type`, `version`, `occurredAt`, `correlationId`, `orderId` and `data.amountKurus`. The service validates the envelope, key and amount before applying changes.

- `order.events` carries `OrderCreated`, `OrderCancelled` and `RefundRequested`. The payment service creates one record per order and retains a cancellation marker even if cancellation arrives first.
- `payment.events` carries `PaymentSucceeded`, `PaymentFailed` and `PaymentRefunded`. A timely success confirms the order. Failure or expiry cancels it and restores stock once.
- The payment deadline is 15 minutes after order creation. The order service checks it under a row lock when processing payment events. The expiry worker scans up to 50 overdue orders per pass and normally waits one second between passes. Stock becomes available when cancellation commits. An outage, lock wait or worker backlog can delay that release beyond the deadline. A late success triggers compensation and the order remains `IPTAL`. A normal refund restores stock when `PaymentRefunded` arrives and changes the status to `IADE_EDILDI`.

Each service publishes its oldest pending outbox row and marks it published only after Kafka acknowledges the write. Restarting the service resumes pending rows. Delivery can repeat after a crash. Consumers record the event ID in `processed_events` in the same transaction as business changes, then commit the Kafka offset.

Invalid payloads, mismatched keys and permanent domain rejections go to `order.events.dlq` or `payment.events.dlq` with the original value, reason and source position. A failed dead-letter write leaves the offset uncommitted. Inspect dead letters before manually replaying corrected events. For database and other unexpected processing failures, the consumer retries up to three attempts, then reconnects from the committed offset after a delay. A persistent failure can delay later events until recovery, subject to Kafka retention.

To exercise a payment outage, run `docker compose stop payment`, place orders and run `docker compose start payment`. Check each payment record before simulating settlement. Use `docker compose logs order payment` to follow correlation IDs. Health endpoints check database connectivity. The local Kafka deployment uses one broker with replication factor one. Existing Phase 2 orders have no historical creation events. Pending ones expire based on their original creation time.

## Development and verification

The [main branch CI run](https://github.com/mertugur44/ecommerce-order-system/actions/runs/52423913363) passed all **77 tests** (31 unit, 37 integration and 9 Playwright). Type checking, lint and build also passed.

Use Node.js 24.6+ or 26, npm and a running Docker engine. Integration tests start isolated MongoDB 8.0, PostgreSQL 18 and Apache Kafka 4.1.2 containers, a temporary image directory and an HTTP catalog fixture. They do not require the Compose stack.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm run build
npm run test:unit
npm run test:integration
npm run test:browser
```

The browser suite needs Google Chrome locally. It creates a new Compose project with a random loopback port, temporary credentials and memory-backed storage. It seeds the seven-product catalog and demo stock, runs one Playwright worker and stops the test stack in a finally block. Existing demo databases and the local environment file are independent of this run.

The nine Playwright tests cover checkout, tracking, rejection, expiry, refunds, mobile stock limits, product administration, account isolation and color-specific inventory. Two tests check recovery from missing payment data, bounded retries and manual refresh after cancellation. The expiry scenario ages a single test order in the temporary database and lets the real worker cancel it.

The service suites check authorization, CSRF, idempotency, rejection, expiration under lock contention, duplicate events, dead letters, outbox recovery and stock restoration. The concurrency test submits 50 purchases for one unit and expects one reservation and 49 conflicts. The outage test expects all three orders to complete after the payment service restarts.

[GitHub Actions](.github/workflows/ci.yml) runs the same checks on pull requests and pushes to `main`. The Linux runner installs Playwright Chromium and its system dependencies. Use `npm test` for a combined local build and service test run.

Run `npm run dev:web` for Vite development with the local BFF running. The development proxy forwards `/api` to port 4173. For standalone BFF execution, build first, configure `PRODUCT_URL`, `ORDER_URL`, `PAYMENT_URL`, `ADMIN_TOKEN` and `ADMIN_PASSWORD`, then run `npm run start:bff`.

For direct execution outside Docker, set `MONGODB_URI` to a reachable MongoDB instance and run `npm run build`, `npm run seed` and `npm start`. Defaults use `127.0.0.1:3000`, MongoDB on `127.0.0.1:27017` and the local `storage` directory. See `.env.example` for variable names.

For standalone execution, configure separate PostgreSQL connection settings (`PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`) for each process and point `KAFKA_BROKERS` at a broker with the four topics above. Set `POSTGRES_PASSWORD` and `PRODUCT_URL` for the order service and `PAYMENT_DB_PASSWORD` for the payment service. Run `npm run build`, then `npm run start:order` and `npm run start:payment` in separate terminals.

## Limitations

This is a local demonstration with a single Kafka broker, a fake payment provider and process-local administrator sessions and rate limits. Email verification and password recovery are outside the scope. Use fictional customer data. MongoDB and the image directory are separate resources, so interrupted writes or deletions can leave unreferenced files. Public image access always checks the current product record.

See [architecture decisions](docs/kararlar.md) for the design rationale.
