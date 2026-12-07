import { expect, test } from "@playwright/test";

test.describe("QSR / Cafe / Resto / Food Court O2O Regression Flows", () => {
  test("1. Customer Mobile QSR Flow: browse, voucher HEMAT10, checkout & QRIS E-Receipt", async ({
    page,
  }) => {
    await page.goto("/o/kedai-nusantara?table_token=qr-kedai-m01");
    await expect(page.getByText("Kedai Mie Nusantara")).toBeVisible();

    // Add first available item
    const addButtons = page.getByRole("button", { name: /Tambah|Pilih/i });
    await addButtons.first().click();

    // If modifier sheet opened, confirm it
    const confirmMod = page.getByRole("button", { name: /Tambah.*Rp/i });
    if (await confirmMod.isVisible({ timeout: 1500 }).catch(() => false)) {
      await confirmMod.click();
    }

    // Open cart drawer
    await page.getByRole("button", { name: /Lihat Keranjang/i }).click();
    await expect(page.getByText("Keranjang Pesanan")).toBeVisible();

    // Apply demo voucher HEMAT10
    await page.getByPlaceholder(/Masukkan kode promo/i).fill("HEMAT10");
    await page.getByRole("button", { name: "Pakai" }).click();
    await expect(page.getByText(/HEMAT10/)).toBeVisible();

    // Submit order
    await page.getByRole("button", { name: /Lanjut Bayar QRIS/i }).click();
    await page.waitForURL(/\/o\/kedai-nusantara\/orders\//);

    // Simulate Dev Payment & check Queue Ticket + E-Receipt buttons
    await page
      .getByRole("button", { name: /Simulasikan Bayar QRIS Lunas/i })
      .click();
    await expect(page.getByText(/Nomor Antrean Anda/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /Cetak \/ PDF/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Bagikan WA/i })).toBeVisible();
  });

  test("2. Staff Login -> Back-Office Admin Multi-Outlet & COGS Profit KPIs", async ({
    page,
  }) => {
    await page.goto("/login?next=/admin");
    await page.getByLabel("Email Staf").fill("owner@kedainusantara.id");
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: /Masuk/i }).click();

    await page.waitForURL(/\/admin/);
    await expect(page.getByText(/Ringkasan Multi-Cabang Owner/i)).toBeVisible();
    await expect(page.getByText(/Estimasi Laba Kotor/i)).toBeVisible();
  });

  test("3. Food Court Vendor Booth Portal Isolated Login (/vendor)", async ({
    page,
  }) => {
    await page.goto("/login?next=/vendor");
    await page.getByLabel("Email Staf").fill("vendor-bakmi@kedainusantara.id");
    await page.getByLabel("Password").fill("password123");
    await page.getByRole("button", { name: /Masuk/i }).click();

    await page.waitForURL(/\/vendor/);
    await expect(page.getByText(/Bakmi Tiong Sim/i)).toBeVisible();
    await expect(page.getByText(/Kontrol Stok Menu Booth/i)).toBeVisible();
  });
});
