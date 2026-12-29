# E-commerce order system

Uğur is a Turkish storefront built with React, TypeScript and Vite. A NestJS backend for frontend (BFF) serves the built site and its same-origin API. The browser uses only the BFF. The product service owns descriptions, variants, prices and image references in MongoDB. It stores full-size WebP images and thumbnails in a local Docker volume.

The order service owns SKU inventory, reservations and orders in PostgreSQL. It reads published products over HTTP and saves the agreed prices with each order. The payment service has a separate PostgreSQL database and a deterministic fake provider. Orders and payments communicate through Kafka. The project runs locally. Real payment gateways, cloud services and live deployment are out of scope.

## Run locally

Start Docker Desktop with Linux containers or use Docker Engine with Compose. Run these commands from the repository root. Use Node.js 24.6+ or 26 to generate separate database passwords, an administrator password and a service token. The command preserves existing values and appends missing settings. Run it before startup, including when upgrading an earlier checkout.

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

Open [Uğur](http://127.0.0.1:4173). Run `npm run seed` and `npm run seed:stock` so catalog items and demo inventory are initialized without overwriting existing rows. On the first seeded shirt (`TEE-GRN-M` = 1, `TEE-GRN-L` = 0), Playwright verifies single-unit and sold-out boundary rules; all other seeded variants receive generous demo stock. Use a separate test database for automated scenarios.

- **Katalog** supports search, category filters, color-aware product galleries and product pages. Select an available color, variant and quantity. The cart checks availability again before checkout. The order service owns the final price and reservation.
- **Sepet** collects an email (pre-filled for signed-in customers) and submits an order with an idempotency key. The test payment screen polls until the payment record exists. Choose success or failure. No card data is accepted.
- **Sipariş takibi** requires the order number and exact email. A mismatch returns 404. Guest checkout and guest tracking continue to work without an account.
- **Hesabım** (`#hesap`) provides optional customer registration, login, logout, profile updates, password changes, and authenticated order history and details. New passwords and password changes enforce at least 12 characters with uppercase, lowercase, a digit, and a special character (with live feedback, confirmation, and show/hide controls on the client and strict validation on BFF and Order services); existing customer logins remain compatible. Customer passwords use `scrypt` hashing and persistent, revocable sessions stored in PostgreSQL (`doku_customer` HttpOnly, SameSite=Strict cookie, isolated from `doku_admin`). Historical guest orders are never automatically linked by email.
- **Yönetim** supports editing, image upload, ordering and deletion, publication, stock adjustments, order details and refund requests. The BFF issues an eight-hour HttpOnly, SameSite=Strict session cookie (`doku_admin`). Logout or a BFF restart invalidates the session. The service Bearer token stays server-side.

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

The payment result comes from the service and the order status follows the Kafka workflow. A missing payment record is represented by null while creation is pending. An admin refund is asynchronous.

## Events and recovery

Each message uses `orderId` as its Kafka key and includes `eventId`, `type`, `version`, `occurredAt`, `correlationId`, `orderId` and `data.amountKurus`. The service validates the envelope, key and amount before applying changes.

- `order.events` carries `OrderCreated`, `OrderCancelled` and `RefundRequested`. The payment service creates one record per order and retains a cancellation marker even if cancellation arrives first.
- `payment.events` carries `PaymentSucceeded`, `PaymentFailed` and `PaymentRefunded`. A timely success confirms the order. Failure or expiry cancels it and restores stock once.
- The order service checks the 15-minute deadline against the stored creation time every second and when processing a payment event. A late success triggers compensation. The order remains `IPTAL` and stock stays released. A normal refund restores stock when `PaymentRefunded` arrives and changes the status to `IADE_EDILDI`.

Each service publishes its oldest pending outbox row and marks it published only after Kafka acknowledges the write. Restarting the service resumes pending rows. Delivery can repeat after a crash. Consumers record the event ID in `processed_events` in the same transaction as business changes, then commit the Kafka offset. After three failed attempts, the consumer writes the original value, reason and source position to `order.events.dlq` or `payment.events.dlq`. A failed dead-letter write leaves the offset uncommitted. Inspect dead letters before manually replaying corrected events.

To exercise a payment outage, run `docker compose stop payment`, place orders and run `docker compose start payment`. Check each payment record before simulating settlement. Use `docker compose logs order payment` to follow correlation IDs. Health endpoints check database connectivity. The local Kafka deployment uses one broker with replication factor one. Existing Phase 2 orders have no historical creation events. Pending ones expire based on their original creation time.

## Development and verification

Use Node.js 24.6+ or 26, npm and a running Docker engine. Integration tests start isolated MongoDB 8.0, PostgreSQL 18 and Apache Kafka 4.1.2 containers, a temporary image directory and an HTTP catalog fixture. They do not require the Compose stack.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm run build
npm test
```

The local suite passed 31 unit tests and 34 integration tests (65 total). With the seeded Compose stack (`npm run seed` and `npm run seed:stock`) and Chrome installed, run `npm run test:browser`. Six Playwright scenarios passed covering guest checkout, tracking and refund, payment rejection, mobile stock limits, administrative product management, customer account registration with strong password validation, persistent sessions, cross-customer isolation, and multi-color variant image switching with independent stock reservation and refund restoration. The tests create orders and draft products in the selected stack. With one unit available, 50 concurrent orders produced one reservation, 49 conflicts and zero oversold units. All three orders created during payment downtime reached confirmation after restart and simulated settlement. Tests cover replay, expiry during a row lock wait, delayed success, refunds, dead letters and the original catalog behavior. Compose verification used the real product service and both databases. A pending outbox record survived a forced order-process stop while Kafka was offline and was published after restart.

Run `npm run dev:web` for Vite development with the local BFF running. The development proxy forwards `/api` to port 4173. For standalone BFF execution, build first, configure `PRODUCT_URL`, `ORDER_URL`, `PAYMENT_URL`, `ADMIN_TOKEN` and `ADMIN_PASSWORD`, then run `npm run start:bff`.

For direct execution outside Docker, set `MONGODB_URI` to a reachable MongoDB instance and run `npm run build`, `npm run seed` and `npm start`. Defaults use `127.0.0.1:3000`, MongoDB on `127.0.0.1:27017` and the local `storage` directory. See `.env.example` for variable names.

For standalone execution, configure separate PostgreSQL connection settings (`PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`) for each process and point `KAFKA_BROKERS` at a broker with the four topics above. Set `POSTGRES_PASSWORD` and `PRODUCT_URL` for the order service and `PAYMENT_DB_PASSWORD` for the payment service. Run `npm run build`, then `npm run start:order` and `npm run start:payment` in separate terminals.

MongoDB writes and local file operations are separate. A process interruption during a write or deletion can leave unreferenced files. Public image access always checks the current product record. See [architecture decisions](docs/kararlar.md) for the design rationale.
