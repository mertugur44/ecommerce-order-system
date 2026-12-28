# E-commerce order system

Three NestJS services run locally. The product service owns descriptions, variants, prices and image references in MongoDB. It stores full-size WebP images and thumbnails in a local Docker volume.

The order service owns SKU inventory, reservations and orders in PostgreSQL. It reads published products over HTTP and saves the agreed prices with each order. The payment service has a separate PostgreSQL database and a deterministic fake provider. Orders and payments communicate through Kafka. The real payment gateway, BFF, storefront and cloud deployment are future work.

## Run locally

Start Docker Desktop with Linux containers or use Docker Engine with Compose. Run these commands from the repository root. Use Node.js 24.6+ or 26 to generate separate database passwords and an administrator token. The command preserves existing values and appends missing settings. Run it before startup, including when upgrading an earlier checkout.

```sh
node -e "const fs=require('node:fs'), file='.env';const env=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';for(const key of ['POSTGRES_PASSWORD','PAYMENT_DB_PASSWORD','ADMIN_TOKEN'])if(!env.split(/\r?\n/).some(line=>line.startsWith(key+'=')))fs.appendFileSync(file,'\n'+key+'='+require('node:crypto').randomBytes(32).toString('hex')+'\n',{mode:0o600})"
docker compose up -d --build --wait
docker compose exec -T product npm run seed
curl -fsS http://127.0.0.1:3000/products
curl -fsS "http://127.0.0.1:3000/products?category=footwear&q=Kanvas"
curl -fsS http://127.0.0.1:3000/products/000000000000000000000002
```

The seed command inserts three published products with seven variants and original, AI-generated, unbranded catalog images. Repeating it preserves existing sample records and edits. Open any returned `thumbnailUrl` or `url` relative to `http://127.0.0.1:3000`.

Compose publishes the product, order and payment APIs on loopback ports 3000, 3001 and 3002. MongoDB, both PostgreSQL instances and Kafka run on the private Compose network. The one-shot `topics` container creates the topics and exits successfully. The `catalog`, `images`, `orders`, `payments` and `kafka` volumes persist through `docker compose down` and subsequent startup. Keep the original passwords for existing PostgreSQL volumes.

## Local administration

Send `Authorization: Bearer <ADMIN_TOKEN>` on every admin request. Missing, incorrect or unconfigured credentials return HTTP 401. Keep the token local. The future BFF will handle administrator sign-in.

The following PowerShell example reads the generated token without printing it, creates a draft and publishes it. Use a fresh SKU for each new product.

```powershell
$token = (Get-Content .env | Where-Object { $_ -match '^ADMIN_TOKEN=' }) -replace '^ADMIN_TOKEN=', ''
$headers = @{ Authorization = "Bearer $token" }
$admin = 'http://127.0.0.1:3000/admin/products'
$body = @{
  name = 'Blue cotton shirt'
  category = 'clothing'
  description = 'Short-sleeve crew neck'
  material = 'Cotton'
  variants = @(@{ sku = 'TEE-BLU-M'; priceKurus = 49990; color = 'Blue'; size = 'M' })
} | ConvertTo-Json -Depth 4
$draft = Invoke-RestMethod $admin -Method Post -Headers $headers -ContentType application/json -Body $body
$url = "$admin/$($draft.id)"
$form = [System.Net.Http.MultipartFormDataContent]::new()
$image = [System.Net.Http.ByteArrayContent]::new([IO.File]::ReadAllBytes((Resolve-Path services/product/samples/shirt.webp)))
$image.Headers.ContentType = 'image/webp'
$form.Add($image, 'file', 'shirt.webp')
Invoke-RestMethod "$url/images" -Method Post -Headers $headers -Body $form
Invoke-RestMethod "$url/publish" -Method Post -Headers $headers
```

## Product API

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

The product seed leaves inventory initialization to the administrator. In PowerShell, run the adjustment once to add three units of the sample shirt. A repeat adds three more units. Negative deltas reduce available stock only.

```powershell
$token = (Get-Content .env | Where-Object { $_ -match '^ADMIN_TOKEN=' }) -replace '^ADMIN_TOKEN=', ''
$adminHeaders = @{ Authorization = "Bearer $token" }
$base = 'http://127.0.0.1:3001'
$stock = "$base/admin/stock/TEE-GRN-S"
Invoke-RestMethod $stock -Method Patch -Headers $adminHeaders -ContentType application/json -Body '{"delta":3}'
$key = [guid]::NewGuid().ToString()
$body = '{"email":"buyer@example.com","items":[{"productId":"000000000000000000000001","sku":"TEE-GRN-S","quantity":2}]}'
$first = Invoke-RestMethod "$base/orders" -Method Post -Headers @{ 'Idempotency-Key' = $key } -ContentType application/json -Body $body
$retry = Invoke-RestMethod "$base/orders" -Method Post -Headers @{ 'Idempotency-Key' = $key } -ContentType application/json -Body $body
$first
$first.id -eq $retry.id
Invoke-RestMethod $stock -Headers $adminHeaders
```

With fresh stock, the response includes two units at 49,990 kuruş each, a total of 99,980 kuruş and status `ODEME_BEKLIYOR`. Both calls return the same ID and one unit remains available.

| Method and path | Behavior |
| --- | --- |
| `GET /health` | Check order service database connectivity |
| `GET /admin/stock/:sku` | Read available units, or 404 for an uninitialized SKU |
| `PATCH /admin/stock/:sku` | Apply a nonzero integer `delta` atomically. A positive adjustment can initialize stock. |
| `POST /orders` | Reserve stock, persist price snapshots and return the order with HTTP 201 |

Orders require an email and 1–50 distinct SKUs. Each line contains a 24-character hexadecimal product ID, SKU and integer quantity from 1 to 10,000. Client prices and extra fields return 400. The catalog must confirm the SKU belongs to the published product. Missing products or variants return 422. A catalog timeout or invalid response returns 503. The entire catalog lookup has a two-second deadline and forwards `X-Correlation-Id`.

Use a fresh `Idempotency-Key` for each purchase and reuse it for retries. Keys accept 1–128 ASCII letters, digits, dots, underscores, colons or hyphens. A completed retry returns the stored order even if the catalog is offline. Changing the email, product, SKU or quantity under the same key returns 409. Reordering lines and normalizing SKU case preserve the request identity.

The order, key, conditional stock decrements, item snapshots and `OrderCreated` outbox record commit together. Insufficient stock returns 409 and rolls back all lines. Failed attempts leave the key available. PostgreSQL guards item immutability and the valid transitions from `ODEME_BEKLIYOR` to `ONAYLANDI` or `IPTAL`, and from `ONAYLANDI` to `IADE_EDILDI`.

## Fake payment and refund

Continue the PowerShell example above. The payment record appears asynchronously. Wait for `PENDING` before settling and for `ONAYLANDI` before requesting a refund. The following helper polls for up to ten seconds.

```powershell
$payment = "http://127.0.0.1:3002/admin/payments/$($first.id)"
$order = "$base/admin/orders/$($first.id)"
function Wait-Status($url, $expected) {
  for ($i = 0; $i -lt 40; $i++) {
    $result = Invoke-RestMethod $url -Headers $adminHeaders -SkipHttpErrorCheck
    if ($result.status -eq $expected) { return $result }
    Start-Sleep -Milliseconds 250
  }
  throw "Timed out waiting for $expected"
}
Wait-Status $payment PENDING
Invoke-RestMethod "$payment/settle" -Method Post -Headers $adminHeaders -ContentType application/json -Body '{"outcome":"success"}'
Wait-Status $order ONAYLANDI
Invoke-RestMethod "$order/refund" -Method Post -Headers $adminHeaders
Wait-Status $order IADE_EDILDI
Invoke-RestMethod $stock -Headers $adminHeaders
```

Use PowerShell 7 for this example. For a fresh order, choose `failure` to test rejection or leave the payment pending to test expiry. The strict settlement body accepts only `outcome`. Card details are rejected. All administrative endpoints require the local Bearer token.

| Service | Endpoint | Behavior |
| --- | --- | --- |
| Order | `GET /admin/orders/:id` | Read current status and refund request flag |
| Order | `POST /admin/orders/:id/refund` | Request a refund for a confirmed order |
| Payment | `GET /admin/payments/:id` | Read payment by order ID, including cancellation marker |
| Payment | `POST /admin/payments/:id/settle` | Simulate a successful or failed payment |
| Payment | `GET /health` | Check payment database connectivity |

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

The local suite passed 29 unit tests and 27 integration tests. With one unit available, 50 concurrent orders produced one reservation, 49 conflicts and zero oversold units. All three orders created during payment downtime reached confirmation after restart and simulated settlement. Tests cover replay, expiry during a row lock wait, delayed success, refunds, dead letters and the original catalog behavior. Compose verification used the real product service and both databases. A pending outbox record survived a forced order-process stop while Kafka was offline and was published after restart.

For direct execution outside Docker, set `MONGODB_URI` to a reachable MongoDB instance and run `npm run build`, `npm run seed` and `npm start`. Defaults use `127.0.0.1:3000`, MongoDB on `127.0.0.1:27017` and the local `storage` directory. See `.env.example` for variable names.

For standalone execution, configure separate PostgreSQL connection settings (`PGHOST`, `PGPORT`, `PGUSER`, `PGDATABASE`) for each process and point `KAFKA_BROKERS` at a broker with the four topics above. Set `POSTGRES_PASSWORD` and `PRODUCT_URL` for the order service and `PAYMENT_DB_PASSWORD` for the payment service. Run `npm run build`, then `npm run start:order` and `npm run start:payment` in separate terminals.

MongoDB writes and local file operations are separate. A process interruption during a write or deletion can leave unreferenced files. Public image access always checks the current product record. See [architecture decisions](docs/kararlar.md) for the design rationale.
