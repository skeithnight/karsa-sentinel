import { tsString } from "../emitter/index.js";

export interface BasePageGeneratorOptions {
  errorSelector?: string;
  titleSelector?: string;
}

/**
 * Generates an app-agnostic, ARIA-first BasePage with zero SauceDemo hardcoding.
 */
export function generateBasePageContent(options: BasePageGeneratorOptions = {}): string {
  const errorSelector = options.errorSelector || '[role="alert"], [data-test="error"], .error-message';
  const titleSelector = options.titleSelector || 'h1, [data-test="title"], [role="heading"]';

  return `import { type Page, type Locator } from '@playwright/test';

export abstract class BasePage {
  readonly page: Page;
  protected readonly fields: Record<string, Locator> = {};

  constructor(page: Page) {
    this.page = page;
  }

  async navigate(url: string): Promise<void> {
    await this.page.goto(url, { waitUntil: 'domcontentloaded' });
  }

  async waitForReady(): Promise<void> {
    await this.page.waitForLoadState('domcontentloaded');
  }

  getErrorMessage(): Locator {
    return this.page.locator(${tsString(errorSelector)}).first();
  }

  getTitleText(): Locator {
    return this.page.locator(${tsString(titleSelector)}).first();
  }

  async fillField(key: string, value: string): Promise<void> {
    const field = this.fields[key];
    if (!field) {
      throw new Error(\`Unknown page field: "\${key}". Available: \${Object.keys(this.fields).join(', ')}\`);
    }
    await field.fill(value);
  }
}
`;
}
