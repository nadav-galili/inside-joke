import { describe, expect, it } from 'vitest';
import { legalRoutes } from './legal.ts';

const seller = {
  name: 'Test Seller',
  id: '000000000',
  address: '1 Test St, Testville',
  phone: '00-0000000',
  email: 'help@shop.test',
};
const read = async (app: ReturnType<typeof legalRoutes>, path: string) => {
  const res = await app.request(path);
  expect(res.status, path).toBe(200);
  return res.text();
};

describe('legal pages', () => {
  const app = legalRoutes('help@shop.test', 'Test Owner', seller);

  it('exist in both languages, with a contact and a link across', async () => {
    for (const path of ['/privacy', '/terms', '/support', '/cancel']) {
      const en = await read(app, path);
      const he = await read(app, `/he${path}`);
      expect(en).toContain('lang="en"');
      expect(he).toContain('dir="rtl"');
      for (const page of [en, he]) expect(page).toContain('mailto:help@shop.test');
      expect(en).toContain(`href="/he${path}"`);
      expect(he).toContain(`href="${path}"`);
    }
  });

  it('say who sells, or nothing when that is not known', async () => {
    const anonymous = legalRoutes('help@shop.test', undefined);
    for (const path of ['/terms', '/he/terms', '/cancel', '/he/cancel']) {
      expect(await read(app, path)).toContain(seller.address);
      const page = await read(anonymous, path);
      expect(page).not.toContain('<dl');
      expect(page).not.toContain('undefined');
    }
  });

  it('name everyone who gets personal data', async () => {
    for (const path of ['/privacy', '/he/privacy']) {
      const page = await read(app, path);
      for (const name of ['Anthropic', 'fal', 'PayPal', 'Resend', 'Cloudflare', 'Railway']) {
        expect(page, name).toContain(name);
      }
    }
  });
});
