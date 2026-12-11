import { test, expect } from '@playwright/test';

const eventId = '20000000-0000-4000-8000-000000000001';
const eventPath = '/event/example-forum';

for (const [viewport, logoHeight] of [[{ width: 1280, height: 800 }, '56px'], [{ width: 390, height: 844 }, '40px']]) {
  test(`forum navigation follows event settings at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const event = {
      id: eventId, name: 'Example Forum', seo_slug: 'example-forum',
      branding_settings: {
        navigation: { showInvestors: false, largeLogo: true },
        design_studio: {
          logoUrl: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==',
          activeBlocks: [{ id: 'hero', type: 'hero', position: 0, isVisible: true }]
        }
      }
    };
    await page.route('**/rest/v1/**', route => {
      const resource = new URL(route.request().url()).pathname.split('/').pop();
      if (resource === 'events') return route.fulfill({ json: event });
      if (resource === 'event_url_aliases') return route.fulfill({ json: { event_id: eventId } });
      return route.fulfill({ json: [] });
    });
    await page.goto(eventPath + '/investors');
    await expect(page).toHaveURL(new RegExp(eventPath + '$'));
    await expect(page.getByRole('heading', { name: event.name, exact: true })).toBeVisible();
    await expect(page.locator('.logo-container img')).toHaveCSS('height', logoHeight);
    await expect(page.locator('.nav-item--investors, .investor-discovery')).toHaveCount(0);

    await page.goto(eventPath + '/attendees');
    await expect(page.locator('.logo-container img')).toHaveCSS('height', logoHeight);
    await expect(page.locator('.nav-item--investors, .investor-discovery')).toHaveCount(0);
  });
}
