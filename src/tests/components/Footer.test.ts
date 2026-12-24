import { describe, expect, it } from 'bun:test';
import { Footer } from '../../ui/components/Footer.ts';

describe('Footer component', () => {
  it('should generate Rubble-style footer HTML with brand, author, and local status pill', () => {
    const html = Footer.generateHtml();

    expect(html).toContain('<footer class="app-footer"');
    expect(html).toContain('MyWalletB3');
    expect(html).toContain('GRM Medeiros');
    expect(html).toContain('glaulher.developer@gmail.com');
    expect(html).toContain('footer-status-pill');
    expect(html).toContain('footer-status-dot');
    expect(html).toContain('app-logo-icon');
  });
});
