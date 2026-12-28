# E-commerce order system

Phase 1 delivers a local product catalog. The NestJS service owns product descriptions, variants, prices and image references. MongoDB stores one document per product. The service stores full-size WebP images and thumbnails in a local Docker volume.

Inventory belongs to the future order service. Ordering, payments, Kafka, the BFF, the storefront and cloud deployment are outside this release.

## Run locally

Start Docker Desktop with Linux containers or use Docker Engine with Compose. Run these commands from the repository root.

```sh
docker compose up -d --build --wait
docker compose exec -T product npm run seed
curl -fsS http://127.0.0.1:3000/products
curl -fsS "http://127.0.0.1:3000/products?category=footwear&q=Kanvas"
curl -fsS http://127.0.0.1:3000/products/000000000000000000000002
```

The seed command inserts three published products with seven variants and original, AI-generated, unbranded catalog images. Repeating it preserves existing sample records and edits. Open any returned `thumbnailUrl` or `url` relative to `http://127.0.0.1:3000`.

Compose publishes the API on loopback only. MongoDB runs on the private Compose network. The `catalog` and `images` volumes persist through `docker compose down` and subsequent startup.

## Local administration

For a fresh checkout, generate a random token before startup. This command requires Node.js and refuses to overwrite an existing `.env`.

```sh
node -e "require('node:fs').writeFileSync('.env','ADMIN_TOKEN='+require('node:crypto').randomBytes(32).toString('hex')+'\n',{flag:'wx',mode:0o600})"
docker compose up -d --wait
```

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

## API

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

## Development and verification

Use Node.js 24 or 26, npm and a running Docker engine. Integration tests start an isolated MongoDB 8.0 container and a temporary image directory. They do not require the Compose stack.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm run build
npm test
```

The verified local suite passed 4 unit tests and 7 HTTP integration tests. It covers category validation, prices, authorization, persistence, search, publication, image handling and concurrent SKU and upload conflicts. Compose was also checked after restarting both containers.

For direct execution outside Docker, set `MONGODB_URI` to a reachable MongoDB instance and run `npm run build`, `npm run seed` and `npm start`. Defaults use `127.0.0.1:3000`, MongoDB on `127.0.0.1:27017` and the local `storage` directory. See `.env.example` for variable names.

MongoDB writes and local file operations are separate. A process interruption during a write or deletion can leave unreferenced files. Public image access always checks the current product record. See [architecture decisions](docs/kararlar.md) for the design rationale.
