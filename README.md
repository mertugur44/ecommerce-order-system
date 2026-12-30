
# Uğur — E-Commerce Order System

Uğur is a full-stack e-commerce platform built with React, NestJS and an event-driven microservices architecture. It provides a Turkish storefront, customer accounts, product administration, inventory management and a simulated payment system.

The project focuses on distributed system reliability, transactional consistency, concurrent stock management and fault-tolerant order processing using Apache Kafka, PostgreSQL and MongoDB.

## Application Preview

### Storefront

![Uğur Homepage](docs/screenshots/homepage.png)

### Product Catalog & Shopping

| Product Catalog | Product Detail | Shopping Cart |
| :---: | :---: | :---: |
| [![Product Catalog](docs/screenshots/catalog.png)](docs/screenshots/catalog.png) | [![Product Detail](docs/screenshots/product-detail.png)](docs/screenshots/product-detail.png) | [![Shopping Cart](docs/screenshots/cart.png)](docs/screenshots/cart.png) |

### Customer Account & Order History

![Customer Order History](docs/screenshots/order-history.png)

### Administration Panel

| Product Management | Product Creation | Order Management |
| :---: | :---: | :---: |
| [![Product Management](docs/screenshots/admin-products.png)](docs/screenshots/admin-products.png) | [![Product Creation](docs/screenshots/admin-create-product.png)](docs/screenshots/admin-create-product.png) | [![Order Management](docs/screenshots/admin-orders.png)](docs/screenshots/admin-orders.png) |

## Key Features

| Feature | Description |
| --- | --- |
| Product Catalog | Category filters, product search, color and size variants, WebP images and stock availability |
| Shopping Cart | Variant-based purchasing, quantity validation and server-side price verification |
| Customer Accounts | Registration, authentication, profile management, password changes and personal order history |
| Order Management | Atomic stock reservations, price snapshots, guest order tracking and order lifecycle management |
| Payment Processing | Simulated payment approval, rejection, expiration and asynchronous refunds |
| Administration Panel | Product creation, image management, publication controls, inventory adjustments and refund requests |
| Event-Driven Processing | Kafka-based communication, Transactional Outbox, idempotent consumers and failure recovery |
| Security | Password hashing, session revocation, access control, rate limiting and CSRF protection |

## Technology Stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, TypeScript, Vite |
| Backend | Node.js, NestJS, REST API |
| Relational Database | PostgreSQL 18 |
| Document Database | MongoDB 8.0 |
| Message Broker | Apache Kafka 4.1.2 |
| Architecture | Microservices, Backend for Frontend (BFF), Event-Driven Architecture |
| Design Patterns | Transactional Outbox, Idempotent Consumer, Compensating Transactions |
| Security | scrypt, HttpOnly Cookies, Session-Based Authentication, CSRF Protection |
| Testing | Unit Testing, Integration Testing, Testcontainers, Playwright |
| Infrastructure & CI | Docker, Docker Compose, GitHub Actions |

## System Architecture

```mermaid
flowchart TD
    UI["React Storefront & Admin Panel"]
    BFF["NestJS Backend for Frontend"]

    UI -->|HTTP / REST API| BFF

    BFF --> Product["Product Service"]
    BFF --> Order["Order Service"]
    BFF --> Payment["Payment Service"]

    Product --> Mongo[("MongoDB")]
    Product --> Images[("WebP Image Storage")]

    Order --> OrderDB[("PostgreSQL - Orders, Inventory & Customers")]
    Payment --> PaymentDB[("PostgreSQL - Payments")]

    Order -->|Product & Price Validation| Product

    Order -->|order.events| Kafka["Apache Kafka"]
    Kafka -->|Order Events| Payment

    Payment -->|payment.events| Kafka
    Kafka -->|Payment Events| Order

    Kafka --> DLQ["Dead-Letter Topics"]
```

Each microservice owns its data and business logic. The BFF provides a single entry point for the storefront, aggregates service responses and controls access to customer and administrative operations.

The order and payment services maintain separate PostgreSQL databases, while the product service uses MongoDB for catalog data and product variants.

Docker Compose exposes only the BFF to the host machine. Internal services, databases and Kafka communicate through a private container network.

## Order & Payment Lifecycle

```mermaid
flowchart TD
    A["Customer Checkout"] --> B["Validate Product, Price & Stock"]
    B --> C{"Stock Available?"}

    C -->|No| D["Reject Order - HTTP 409"]
    C -->|Yes| E["Reserve Stock & Create Order"]

    E --> F["Awaiting Payment"]
    F --> G{"Payment Outcome"}

    G -->|Success| H["Confirmed"]
    G -->|Failure or Expiration| I["Cancelled"]
    I --> J["Restore Stock"]

    H -->|Refund Requested| K["Refund Processing"]
    K --> L["Refunded"]
    L --> M["Restore Stock"]
```

Orders reserve inventory before payment processing begins. Successful payments confirm the order, while rejected or expired payments trigger cancellation and stock restoration.

The payment deadline is 15 minutes. Late successful payments are compensated without confirming an expired order or releasing inventory twice.

## Inventory & Transaction Management

- Implemented atomic stock reservations using PostgreSQL transactions and conditional inventory updates to prevent overselling.
- Stored order records, price snapshots, idempotency keys and outbox events within a single database transaction.
- Enforced SKU uniqueness and server-side product validation to prevent invalid purchases and price manipulation.
- Implemented request idempotency to prevent duplicate orders during concurrent submissions and network retries.
- Disabled purchasing when inventory availability cannot be verified.

## Event-Driven Architecture & Fault Tolerance

The order and payment services exchange asynchronous events through Apache Kafka.

| Kafka Topic | Events |
| --- | --- |
| `order.events` | OrderCreated, OrderCancelled, RefundRequested |
| `payment.events` | PaymentSucceeded, PaymentFailed, PaymentRefunded |
| `order.events.dlq` | Invalid or permanently rejected order events |
| `payment.events.dlq` | Invalid or permanently rejected payment events |

### Transactional Outbox

Business changes and outgoing events are committed within the same database transaction. Pending events are published to Kafka and marked as published only after broker acknowledgment.

Unpublished events remain available for recovery after service interruptions.

### Idempotent Consumers

Consumers record processed event IDs in the same transaction as business updates and commit Kafka offsets only after successful processing.

This prevents duplicate event deliveries from creating duplicate payments or repeated inventory adjustments.

### Failure Recovery

- Resumes pending outbox events after service restarts.
- Retries transient processing failures.
- Routes invalid events to dead-letter topics.
- Preserves uncommitted offsets when dead-letter publishing fails.
- Compensates late payments and restores stock through controlled state transitions.
- Supports request tracing through correlation IDs.

## Security & Access Control

| Security Mechanism | Implementation |
| --- | --- |
| Password Security | scrypt password hashing and password complexity validation |
| Customer Authentication | Persistent sessions with hashed tokens and server-side revocation |
| Administrator Authentication | Separate administrator sessions and server-side service credentials |
| Authorization | Customer-specific order access and protected administrative operations |
| Session Security | HttpOnly and SameSite=Strict cookies |
| CSRF Protection | Custom request header validation and cross-site write rejection |
| Rate Limiting | Authentication attempt limits |
| Input Validation | Server-side validation of products, prices, quantities, images and event payloads |

Customer sessions are revoked on logout, and password changes invalidate other active sessions. Administrative credentials and internal service tokens remain server-side.

## Testing & Performance

The project uses automated unit, integration and end-to-end tests to validate business rules, distributed communication, security and failure recovery.

| Verification | Result |
| --- | --- |
| Automated Test Suite | **77/77 tests passed** — 31 unit, 37 integration and 9 Playwright tests |
| Concurrent Stock Reservation | **50 concurrent requests** for one available unit: 1 successful reservation, 49 HTTP 409 responses, zero overselling |
| Order Idempotency | Repeated purchase requests produce a single order |
| Payment Outage Recovery | **3/3 orders recovered** after payment service restart |
| Code Quality | Type checking, linting and production build passed |

Integration tests use isolated MongoDB, PostgreSQL and Kafka containers through Testcontainers. Playwright validates storefront functionality, checkout, customer isolation, payment outcomes, refunds and administrative operations.

GitHub Actions automates verification on pull requests and pushes to the main branch.

[View CI Results](https://github.com/mertugur44/ecommerce-order-system/actions/runs/52423913363)

## Getting Started

### Prerequisites

- Docker Desktop with Linux containers or Docker Engine
- Docker Compose 2.24.4+
- Node.js 24.6+ or 26
- npm
- Available local port 4173

### 1. Clone the Repository

```bash
git clone https://github.com/mertugur44/ecommerce-order-system.git
cd ecommerce-order-system
```

### 2. Configure Local Credentials

Generate missing environment credentials while preserving existing values:

```bash
node -e "const fs=require('node:fs'), file='.env';const env=fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';for(const key of ['POSTGRES_PASSWORD','PAYMENT_DB_PASSWORD','ADMIN_TOKEN','ADMIN_PASSWORD'])if(!env.split(/\r?\n/).some(line=>line.startsWith(key+'=')))fs.appendFileSync(file,'\n'+key+'='+require('node:crypto').randomBytes(32).toString('hex')+'\n',{mode:0o600})"
```

See [`.env.example`](.env.example) for environment configuration.

### 3. Start the Application

```bash
docker compose up -d --build --wait
```

### 4. Initialize Demo Data

```bash
docker compose exec -T product npm run seed
docker compose exec -T order npm run seed:stock
```

The seed commands initialize seven products with 44 unique SKUs and demo inventory. Repeating these commands preserves existing catalog edits, customer accounts, orders and inventory changes.

### 5. Open the Application

| Interface | URL |
| --- | --- |
| Storefront | [http://127.0.0.1:4173](http://127.0.0.1:4173) |
| Customer Account | [http://127.0.0.1:4173/#hesap](http://127.0.0.1:4173/#hesap) |
| Administration Panel | [http://127.0.0.1:4173/#yonetim](http://127.0.0.1:4173/#yonetim) |

Use the `ADMIN_PASSWORD` value from the local `.env` file to access the administration panel.

### Run Automated Tests

```bash
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm run build
npm run test:unit
npm run test:integration
npm run test:browser
```

Integration tests require a running Docker engine. The local browser test suite requires Google Chrome.

### Stop the Application

```bash
docker compose down
```

Database records, product images and Kafka data persist in Docker volumes. Preserve existing database credentials when restarting the application.

## Project Scope

Uğur is a local demonstration of distributed e-commerce architecture and reliable order processing. Payments are simulated without collecting card details or processing real money.

The project uses a single Kafka broker and does not include production deployment, real payment gateway integration, email verification or password recovery.

## Author

**Mert Uğur** — Software Engineering

[GitHub Profile](https://github.com/mertugur44)
