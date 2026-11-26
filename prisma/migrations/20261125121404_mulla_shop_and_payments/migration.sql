-- CreateTable
CREATE TABLE "Shop" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "domain" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'test',
    "testKeyEnc" TEXT,
    "liveKeyEnc" TEXT,
    "testWebhookSecret" TEXT,
    "liveWebhookSecret" TEXT,
    "gatewayName" TEXT NOT NULL DEFAULT 'Mobile Money (MTN / Airtel)',
    "installedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "uninstalledAt" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "MullaPayment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "shopId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "orderName" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "attempt" INTEGER NOT NULL,
    "sessionId" TEXT NOT NULL,
    "chargeId" TEXT NOT NULL,
    "checkoutUrl" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'RWF',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reference" TEXT,
    "provider" TEXT,
    "payer" TEXT,
    "failure" TEXT,
    "orderSynced" BOOLEAN NOT NULL DEFAULT false,
    "syncError" TEXT,
    "pollCount" INTEGER NOT NULL DEFAULT 0,
    "nextPollAt" DATETIME,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "settledAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MullaPayment_shopId_fkey" FOREIGN KEY ("shopId") REFERENCES "Shop" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Shop_domain_key" ON "Shop"("domain");

-- CreateIndex
CREATE INDEX "MullaPayment_shopId_orderId_idx" ON "MullaPayment"("shopId", "orderId");

-- CreateIndex
CREATE INDEX "MullaPayment_status_nextPollAt_idx" ON "MullaPayment"("status", "nextPollAt");

-- CreateIndex
CREATE INDEX "MullaPayment_orderSynced_status_idx" ON "MullaPayment"("orderSynced", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MullaPayment_shopId_chargeId_key" ON "MullaPayment"("shopId", "chargeId");

-- CreateIndex
CREATE UNIQUE INDEX "MullaPayment_shopId_orderId_attempt_key" ON "MullaPayment"("shopId", "orderId", "attempt");
