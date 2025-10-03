import { Router, Request, Response } from 'express';
import { getBrowser } from '../utils/playwright';
import { toWebp } from '../utils/image';
import { getCache } from '../utils/cache';
import { isTruthy } from '../utils/params';

const router = Router();

// Accepted query parameters:
// url: string (required)
// cache: boolean (default true)
// block_ads: boolean (default false)
// delay: number ms (default 3000, or 10000 if page has video/iframe)
// quality: number 0-100 (only for jpg/webp)
// full_page: boolean (default false)
// format: 'jpg' | 'png' | 'webp' (default 'png')
// device: 'desktop' | 'tablet' | 'mobile' (default 'desktop')
// height: number (if provided, used for viewport unless full_page)
// width: number (if provided, used for viewport unless full_page)

router.get('/', async (req: Request, res: Response) => {
  try {
    const url = String(req.query.url || '').trim();
    if (!url) {
      return res.status(400).json({ error: 'Missing required parameter: url' });
    }
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        return res.status(400).json({ error: 'url must use http or https scheme' });
      }
    } catch {
      return res.status(400).json({ error: 'Invalid URL' });
    }

    const cacheEnabled = req.query.cache === undefined ? true : isTruthy(req.query.cache);
  const blockAds = isTruthy(req.query.block_ads);
  const blockCookieBanner = isTruthy((req.query as any).block_cookie_banner);
  const blockBannerHeuristics = isTruthy((req.query as any).block_banner_heuristics);
  const blockSigninPopup = isTruthy((req.query as any).block_signin_popup);
    const delayParam = req.query.delay;
    const explicitDelay = delayParam !== undefined ? (Number(delayParam) || 0) : undefined;
    const qualityRaw = req.query.quality !== undefined ? Number(req.query.quality) : undefined;
    const fullPage = isTruthy(req.query.full_page);
    const formatRaw = String(req.query.format || 'png').toLowerCase();
    const device = String(req.query.device || 'desktop').toLowerCase() as 'desktop' | 'tablet' | 'mobile';
  console.log(`Screenshot request: ${parsedUrl.href} (cache=${cacheEnabled}, ads=${blockAds}, cookie_banner=${blockCookieBanner}, heuristics=${blockBannerHeuristics}, signin=${blockSigninPopup}, delay=${explicitDelay ?? 'auto'}, full_page=${fullPage}, format=${formatRaw}, device=${device})`);
    const width = req.query.width !== undefined ? Math.max(1, Number(req.query.width)) : undefined;
    const height = req.query.height !== undefined ? Math.max(1, Number(req.query.height)) : undefined;
    // Navigation tuning
    const waitUntilRaw = String((req.query as any).wait_until || 'domcontentloaded').toLowerCase();
    const waitUntil: 'load' | 'domcontentloaded' | 'networkidle' = (['load', 'domcontentloaded', 'networkidle'] as const).includes(waitUntilRaw as any)
      ? (waitUntilRaw as 'load' | 'domcontentloaded' | 'networkidle')
      : 'domcontentloaded';
    const navTimeout = Number((req.query as any).nav_timeout ?? 60000) || 60000;

    // Normalize format for Playwright
  const format: 'png' | 'jpeg' | 'webp' = (formatRaw === 'jpg' ? 'jpeg' : (['png', 'jpeg', 'webp'].includes(formatRaw) ? (formatRaw as 'png' | 'jpeg' | 'webp') : 'png'));

    const quality = qualityRaw !== undefined ? Math.min(100, Math.max(0, Math.floor(qualityRaw))) : undefined;
    if ((format === 'png') && quality !== undefined) {
      // PNG doesn't support quality in Playwright
      return res.status(400).json({ error: 'quality is only supported for jpg or webp formats' });
    }

  const cacheKey = JSON.stringify({ url, cache: cacheEnabled, blockAds, blockCookieBanner, blockBannerHeuristics, blockSigninPopup, delay: explicitDelay ?? 'auto', quality, fullPage, format, device, width, height });
    const cache = getCache();
    if (cacheEnabled) {
      const cached = cache.get(cacheKey);
      if (cached) {
        res.setHeader('Content-Type', cached.contentType);
        res.setHeader('X-Cache', 'HIT');
        return res.end(cached.buffer);
      }
    }

    const browser = await getBrowser();
    const context = await browser.newContext(await getDeviceContextOptions({ device, width, height }));
    const page = await context.newPage();

    if (blockAds) {
      await enableAdBlock(page);
      await enableAdWrapperHide(page);
    }

    if (blockCookieBanner) {
      await enableCookieBannerBlock(page);
    }
    if (blockBannerHeuristics) {
      await enableHeuristicBannerBlock(page);
    }
    if (blockSigninPopup) {
        console.log('Enabling sign-in popup blocker');
      await enableSigninPopupBlock(page);
    }

    page.on('console', (msg) => console.log('[page]', msg.type(), msg.text()));

  // Navigate (Firefox is stricter with networkidle; default to domcontentloaded)
  await page.goto(url, { waitUntil, timeout: navTimeout });
    // Determine effective delay: if not explicitly provided, default to 10s when media is present, else 3s
    let effectiveDelay = explicitDelay ?? 0;
    if (explicitDelay === undefined) {
      try {
        const hasMedia = await page.evaluate(() => !!document.querySelector('video, iframe'));
        effectiveDelay = hasMedia ? 10000 : 3000;
      } catch {
        effectiveDelay = 3000;
      }
    }
    if (effectiveDelay > 0) await page.waitForTimeout(effectiveDelay);

    // Fix sticky elements for full page screenshots
    if (fullPage) {
      await fixStickyElementsForFullPage(page);
    }

    // Playwright supports 'png' and 'jpeg' directly; capture in closest native type then convert if needed
    const captureType: 'png' | 'jpeg' = format === 'png' ? 'png' : 'jpeg';
    const screenshotBuffer = await page.screenshot({
      type: captureType,
      fullPage: !!fullPage,
      quality: captureType === 'png' ? undefined : quality,
      animations: 'disabled',
    });

    await context.close();

    let outputBuffer = screenshotBuffer;
    if (format === 'webp') {
      outputBuffer = await toWebp(screenshotBuffer, quality);
    }
    const contentType = format === 'jpeg' ? 'image/jpeg' : `image/${format}`;
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'no-store');
    if (cacheEnabled) {
      cache.set(cacheKey, { buffer: outputBuffer, contentType });
      res.setHeader('X-Cache', 'MISS');
    }
    return res.end(outputBuffer);
  } catch (err: any) {
    console.error('Screenshot error:', err);
    return res.status(500).json({ error: 'Failed to capture screenshot', details: err?.message });
  }
});

export default router;

// Helpers specific to this route to keep utils small
import type { BrowserContextOptions, Page } from 'playwright';
import { devices as pwDevices } from 'playwright';

async function getDeviceContextOptions({ device, width, height }: { device: 'desktop' | 'tablet' | 'mobile'; width?: number; height?: number; }): Promise<BrowserContextOptions> {
  // Base presets
  const presets: Record<string, any> = {
    desktop: { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, isMobile: false, userAgent: undefined },
    tablet: pwDevices['iPad Pro 11'],
    mobile: pwDevices['iPhone 13'],
  };

  const chosen = presets[device] || presets.desktop;
  const baseViewport = { ...(chosen.viewport || {}) } as { width?: number; height?: number };
  if (width) baseViewport.width = width;
  if (height) baseViewport.height = height;
  const options: BrowserContextOptions = { ...chosen };
  if (baseViewport.width || baseViewport.height) {
    // Fallback defaults if one dimension missing
    options.viewport = {
      width: baseViewport.width ?? (chosen.viewport?.width ?? 1366),
      height: baseViewport.height ?? (chosen.viewport?.height ?? 768),
    };
  }
  return options;
}

async function enableAdBlock(page: Page) {
  const adHosts = [
    'doubleclick.net', 'googlesyndication.com', 'adservice.google.com', 'googleadservices.com', 'googletagservices.com',
    'googletagmanager.com', 'ads.pubmatic.com', 'adnxs.com', 'rubiconproject.com', 'taboola.com', 'outbrain.com',
    'facebook.net', 'connect.facebook.net', 'analytics.google.com', 'google-analytics.com', 'hotjar.com', 'segment.io'
  ];

  await page.route('**/*', (route) => {
    const url = route.request().url();
    try {
      const host = new URL(url).host;
      if (adHosts.some((h) => host.endsWith(h))) {
        return route.abort();
      }
    } catch {}
    return route.fallback();
  });
}

async function enableAdWrapperHide(page: Page) {
  // CSS approach: hide common ad container selectors
  const adCss = `
  /* Common ad container classes/ids */
  [class*="ad-" i], [class^="ad_" i], [class*="-ad" i], [class*="ads" i], [class*="advert" i],
  [id*="ad-" i], [id^="ad_" i], [id*="-ad" i], [id*="ads" i], [id*="advert" i],
  .ad, .ads, .advert, .advertisement, .ad-container, .ad-banner, .ad-slot, .adwrapper, .ad-wrapper,
  [data-ad], [data-adslot], [data-ad-unit], [data-testid*="ad" i],
  /* Google Publisher Tag containers */
  .gpt-ad, .gpt-slot, div[id^="google_ads_"], div[id^="aswift_"] {
    display: none !important;
    visibility: hidden !important;
    pointer-events: none !important;
    width: 0 !important;
    height: 0 !important;
    min-width: 0 !important;
    min-height: 0 !important;
    margin: 0 !important;
    padding: 0 !important;
    overflow: hidden !important;
  }
  `;

  await page.addInitScript((css: string) => {
    try {
      const style = document.createElement('style');
      style.setAttribute('data-copilot-ad-hide', '');
      style.textContent = css;
      document.documentElement.appendChild(style);
    } catch {}
  }, adCss);

  // JS heuristic: collapse leftover empty wrappers (no visible children/iframes/images)
  await page.addInitScript(() => {
    const isVisible = (el: Element) => {
      const cs = window.getComputedStyle(el as HTMLElement);
      if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
      const r = (el as HTMLElement).getBoundingClientRect();
      return r.width > 2 && r.height > 2;
    };

    const looksLikeAdWrapper = (el: Element) => {
      const id = (el as HTMLElement).id?.toLowerCase?.() || '';
      const cls = (el as HTMLElement).className?.toString().toLowerCase() || '';
      return /(ad|ads|advert|sponsor|gpt|adslot|ad-unit)/.test(id) || /(ad|ads|advert|sponsor|gpt|adslot|ad-unit)/.test(cls);
    };

    const collapse = (el: Element) => {
      const h = el as HTMLElement;
      h.style.setProperty('display', 'none', 'important');
      h.style.setProperty('visibility', 'hidden', 'important');
      h.style.setProperty('width', '0', 'important');
      h.style.setProperty('height', '0', 'important');
      h.style.setProperty('min-width', '0', 'important');
      h.style.setProperty('min-height', '0', 'important');
      h.style.setProperty('margin', '0', 'important');
      h.style.setProperty('padding', '0', 'important');
      h.style.setProperty('overflow', 'hidden', 'important');
    };

    const sweep = () => {
      try {
        const nodes = Array.from(document.querySelectorAll('*'));
        for (const el of nodes) {
          if (!looksLikeAdWrapper(el)) continue;
          if (!isVisible(el)) { collapse(el); continue; }
          // If element contains only iframes/images/scripts which are hidden/blocked or empty text
          const visibleChild = Array.from(el.children).some((c) => isVisible(c));
          if (!visibleChild) collapse(el);
        }
      } catch {}
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', sweep, { once: true });
    } else {
      sweep();
    }
    setTimeout(sweep, 800);
    setTimeout(sweep, 2000);
    setTimeout(sweep, 4000);
    const mo = new MutationObserver(() => sweep());
    mo.observe(document.documentElement, { childList: true, subtree: true });
  });
}

async function enableSigninPopupBlock(page: Page) {
  // CSS to hide common Google Sign-In (GSI / One Tap) and related containers/iframes
  const signinCss = `
  /* Google One Tap / GSI markers and containers */
  #credential_picker_iframe, #credential_picker_container,
  [id*="credential_picker" i], [class*="credential_picker" i],
  #g_id_onload, .g_id_signin,
  [class*="gsi" i], [id*="gsi" i],
  /* GSI iframes */
  iframe[src*="accounts.google.com/gsi/"] ,
  iframe[src*="accounts.google.com/InteractiveLogin"],
  iframe[src*="accounts.google.com/ServiceLogin"],
  iframe[src*="accounts.google.com/signin"] {
    display: none !important;
    visibility: hidden !important;
    pointer-events: none !important;
  }
  `;

  await page.addInitScript((css: string) => {
    try {
      const style = document.createElement('style');
      style.setAttribute('data-copilot-signin-hide', '');
      style.textContent = css;
      document.documentElement.appendChild(style);
    } catch {}
  }, signinCss);

  // Abort network for Google Sign-In iframes specifically (avoid affecting main page)
  await page.route('**/*', (route) => {
    const u = route.request().url();
    try {
      const isGSI = /^(https?:)\/\/accounts\.google\.com\//.test(u) && (/(?:\/gsi\/|InteractiveLogin|ServiceLogin|signin)/.test(u));
      if (isGSI) return route.abort();
    } catch {}
    return route.fallback();
  });

  await page.addInitScript(() => {
    const signinKeywords = [
      'signin','sign-in','sign_in','log-in','login','log_in','auth','authenticate','account','continue with', 'google sign in','apple sign in','microsoft sign in', 'sso'
    ];

    const likelySigninContainer = (el: Element): boolean => {
      try {
        const txt = (el.textContent || '').toLowerCase();
        if (signinKeywords.some((k) => txt.includes(k))) return true;
        const id = (el as HTMLElement).id?.toLowerCase?.() || '';
        const cls = (el as HTMLElement).className?.toString().toLowerCase() || '';
        if (signinKeywords.some((k) => id.includes(k) || cls.includes(k))) return true;
        // Form with password/email inputs is a strong indicator
        if (el.querySelector('input[type="password"], input[type="email"], input[name*="password" i]')) return true;
        return false;
      } catch { return false; }
    };

    const isModalish = (el: Element) => {
      try {
        const style = window.getComputedStyle(el as HTMLElement);
        const pos = style.position;
        const z = parseInt(style.zIndex || '0', 10) || 0;
        const fixedish = pos === 'fixed' || pos === 'sticky';
        return fixedish || z >= 1000 || (el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true');
      } catch { return false; }
    };

    const hide = (el: Element) => {
      try {
        (el as HTMLElement).style.setProperty('display', 'none', 'important');
        (el as HTMLElement).style.setProperty('visibility', 'hidden', 'important');
        (el as HTMLElement).style.setProperty('pointer-events', 'none', 'important');
      } catch {}
    };

    const sweep = () => {
        console.log('[signin] sweep RUN', Date.now());
      try {
        const candidates = Array.from(document.querySelectorAll('*'));
        for (const n of candidates) {
          if (likelySigninContainer(n) && isModalish(n)) hide(n);
        }
        // Restore scroll if disabled
        const body = document.body;
        if (body) {
          const cs = window.getComputedStyle(body);
          if (cs.overflow === 'hidden' || cs.overflowY === 'hidden') {
            body.style.setProperty('overflow', 'auto', 'important');
            body.style.setProperty('overflow-y', 'auto', 'important');
          }
        }
      } catch {}
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', sweep, { once: true });
    } else {
      sweep();
    }
  setTimeout(sweep, 800);
    setTimeout(sweep, 800);
    setTimeout(sweep, 2000);
    setTimeout(sweep, 4000);
    const mo = new MutationObserver(() => sweep());
    mo.observe(document.documentElement, { childList: true, subtree: true });
  });
}

async function enableCookieBannerBlock(page: Page) {
  const cookieCss = `
  /* Common cookie/consent frameworks */
  #onetrust-banner-sdk, .onetrust-pc-dark-banner, .onetrust-consent-sdk,
  .cc-window, .cc-banner, .cc-revoke,
  .cky-consent-container, .cky-consent,
  .osano-cm-dialog, .osano-cm-window, .osano-cm-widget,
  #CybotCookiebotDialog, [id^="CybotCookiebotDialog"],
  #cookie-law-info-bar, .cli-bar-container, .cli-modal, .cli-wrapper,
  .eu-cookie-compliance, #cookieconsent, .cookie-consent, .cookie-consent-banner,
  #truste-consent-track, .truste_box_overlay,
  [id^="sp_message_container"], [id^="sp-cc"],
  /* Heuristic cookie/gdpr classes */
  [class*="cookie" i], [id*="cookie" i], [class*="consent" i], [id*="consent" i],
  [class*="gdpr" i], [id*="gdpr" i] {
    display: none !important;
    visibility: hidden !important;
    pointer-events: none !important;
  }
  /* Re-enable scrolling if blocked */
  html, body { overscroll-behavior: auto !important; }
  `;
  await page.addInitScript((css: string) => {
    try {
      const style = document.createElement('style');
      style.setAttribute('data-copilot-cookie-hide', '');
      style.textContent = css;
      document.documentElement.appendChild(style);
    } catch {}
  }, cookieCss);
}

async function enableHeuristicBannerBlock(page: Page) {
  await page.addInitScript(() => {
    const isBigOverlay = (el: Element): boolean => {
      try {
        const rect = (el as HTMLElement).getBoundingClientRect();
        const vw = window.innerWidth || document.documentElement.clientWidth;
        const vh = window.innerHeight || document.documentElement.clientHeight;
        const area = Math.max(0, rect.width) * Math.max(0, rect.height);
        const screen = vw * vh;
        const style = window.getComputedStyle(el as HTMLElement);
        const pos = style.position;
        const z = parseInt(style.zIndex || '0', 10) || 0;
        const covers = rect.width >= vw * 0.6 || rect.height >= vh * 0.2 || area >= screen * 0.25;
        const fixedish = pos === 'fixed' || pos === 'sticky';
        return (fixedish && covers) || (z >= 1000 && covers);
      } catch { return false; }
    };

    const shouldHide = (el: Element): boolean => {
      const attr = (s: string) => (el.getAttribute(s) || '').toLowerCase();
      const id = (el as HTMLElement).id?.toLowerCase?.() || '';
      const cls = (el as HTMLElement).className?.toString().toLowerCase() || '';
      const role = attr('role');
      const ariaModal = attr('aria-modal');
      const hits = [
        'modal','dialog','popup','popover','banner','newsletter','subscribe','signup','overlay','backdrop','interstitial','paywall','consent'
      ];
      const hit = hits.some(h => id.includes(h) || cls.includes(h));
      if (role === 'dialog' || ariaModal === 'true') return true;
      return hit || isBigOverlay(el);
    };

    const hideElement = (el: Element) => {
      try {
        (el as HTMLElement).style.setProperty('display', 'none', 'important');
        (el as HTMLElement).style.setProperty('visibility', 'hidden', 'important');
        (el as HTMLElement).style.setProperty('pointer-events', 'none', 'important');
      } catch {}
    };

    const sweep = () => {
      try {
        const nodes = Array.from(document.querySelectorAll('*'));
        for (const n of nodes) {
          if (shouldHide(n)) hideElement(n);
        }
        // Restore scrolling if blocked
        const body = document.body;
        const cs = body ? window.getComputedStyle(body) : null;
        if (cs && (cs.overflow === 'hidden' || cs.overflowY === 'hidden')) {
          body.style.setProperty('overflow', 'auto', 'important');
          body.style.setProperty('overflow-y', 'auto', 'important');
        }
      } catch {}
    };

    // Initial and delayed sweeps
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', sweep, { once: true });
    } else {
      sweep();
    }
  setTimeout(sweep, 800);
  setTimeout(sweep, 2000);
  setTimeout(sweep, 4000);

    // Observe DOM changes
    const mo = new MutationObserver(() => sweep());
    mo.observe(document.documentElement, { childList: true, subtree: true });
  });
}

async function fixStickyElementsForFullPage(page: Page) {
  await page.evaluate(() => {
    // Find all elements with position fixed or sticky
    const stickyElements = Array.from(document.querySelectorAll('*')).filter(el => {
      try {
        const style = window.getComputedStyle(el as HTMLElement);
        const position = style.position;
        return position === 'fixed' || position === 'sticky';
      } catch {
        return false;
      }
    });

    stickyElements.forEach(el => {
      try {
        const htmlEl = el as HTMLElement;
        const style = window.getComputedStyle(htmlEl);
        const rect = htmlEl.getBoundingClientRect();
        
        // Skip if element is hidden/invisible
        if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
          return;
        }
        
        // Check if it's a sidebar (typically positioned on left/right edges)
        const isSidebar = (rect.left <= 10 || rect.right >= window.innerWidth - 10) && rect.height > window.innerHeight * 0.3;
        
        // Only fix footer elements (bottom of viewport) that are NOT sidebars
        const isFooter = rect.bottom >= window.innerHeight - 100 && !isSidebar;
        
        // Additional check: ensure it spans most of the width (typical footer behavior)
        const spansWidth = rect.width >= window.innerWidth * 0.5;
        
        if (isFooter && spansWidth) {
          console.debug(`[sticky-fix] Fixing footer element:`, el);
          
          // Change position to static to remove from flow
          htmlEl.style.setProperty('position', 'static', 'important');
          htmlEl.style.setProperty('top', 'auto', 'important');
          htmlEl.style.setProperty('bottom', 'auto', 'important');
          htmlEl.style.setProperty('left', 'auto', 'important');
          htmlEl.style.setProperty('right', 'auto', 'important');
          htmlEl.style.setProperty('z-index', 'auto', 'important');
          
          // Ensure footer appears at the actual bottom of content
          htmlEl.style.setProperty('margin-top', 'auto', 'important');
        }
      } catch (e) {
        console.debug('[sticky-fix] Error processing element:', e);
      }
    });
    
    // Also fix footer elements that might be using transform to stick to bottom
    const transformElements = Array.from(document.querySelectorAll('*')).filter(el => {
      try {
        const style = window.getComputedStyle(el as HTMLElement);
        return style.transform && style.transform !== 'none';
      } catch {
        return false;
      }
    });
    
    transformElements.forEach(el => {
      try {
        const htmlEl = el as HTMLElement;
        const style = window.getComputedStyle(htmlEl);
        const rect = htmlEl.getBoundingClientRect();
        
        // Skip if element is hidden/invisible
        if (style.display === 'none' || style.visibility === 'hidden' || rect.width === 0 || rect.height === 0) {
          return;
        }
        
        // Check if it's a sidebar
        const isSidebar = (rect.left <= 10 || rect.right >= window.innerWidth - 10) && rect.height > window.innerHeight * 0.3;
        
        // Only fix elements at the bottom that are NOT sidebars and span width
        const isBottomSticky = rect.bottom >= window.innerHeight - 10 && !isSidebar && rect.width >= window.innerWidth * 0.5;
        
        if (isBottomSticky) {
          console.debug('[sticky-fix] Removing transform from sticky footer element:', el);
          htmlEl.style.setProperty('transform', 'none', 'important');
        }
      } catch {}
    });
  });
}
