import { test, expect } from '@playwright/test';

for (const width of [1440, 768, 375]) {
  test(`Responsive layout at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('http://localhost:5173');

    await expect(page.getByRole('heading', {
      name: 'Candidate Application'
    })).toBeVisible();

    await expect(page.getByRole('button', {
      name: /Submit Application/
    })).toBeVisible();

    const pageWidth = await page.evaluate(() =>
      document.documentElement.scrollWidth
    );

    expect(pageWidth).toBeLessThanOrEqual(width);
  });
}
