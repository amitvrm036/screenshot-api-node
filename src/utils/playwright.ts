import { firefox, Browser } from 'playwright';

let browserPromise: Promise<Browser> | null = null;

export async function getBrowser(): Promise<Browser> {
  if (!browserPromise) {
    browserPromise = firefox.launch({
      headless: true,
      args: [
        '--no-sandbox',
      ],
    });
  }
  return browserPromise;
}
