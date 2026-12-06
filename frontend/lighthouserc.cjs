/**
 * Lighthouse CI configuration — Core Web Vitals & Category Gates
 *
 * Enforces Google's "good" Core Web Vitals thresholds against the real production server:
 *   - Largest Contentful Paint (LCP) <= 2500 ms
 *   - Cumulative Layout Shift (CLS)  <= 0.1
 *   - Interaction to Next Paint (INP) <= 200 ms (gated via TBT lab proxy)
 */

const PORT = 8123;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const AUDIT_URLS = [`${BASE_URL}/`];

// Core Web Vitals budgets (Google "good" thresholds)
const LCP_BUDGET_MS = 2500; // ms - good LCP threshold
const INP_BUDGET_MS = 200; // ms - good INP threshold (via TBT lab proxy)
const CLS_BUDGET = 0.1; // unitless - good CLS threshold

module.exports = {
  ci: {
    collect: {
      startServerCommand: `python -m uvicorn backend.main:app --host 127.0.0.1 --port ${PORT}`,
      startServerReadyPattern: 'Application startup complete',
      startServerReadyTimeout: 60000,
      url: AUDIT_URLS,
      numberOfRuns: 3,
      settings: {
        preset: process.env.LHCI_FORM_FACTOR === 'desktop' ? 'desktop' : undefined,
        onlyCategories: ['performance', 'seo', 'accessibility', 'best-practices'],
        chromeFlags: '--no-sandbox --disable-gpu --headless=new',
      },
    },
    assert: {
      aggregationMethod: 'median-run',
      assertions: {
        // Core Web Vitals contract
        'largest-contentful-paint': ['error', { maxNumericValue: LCP_BUDGET_MS }],
        'cumulative-layout-shift': ['error', { maxNumericValue: CLS_BUDGET }],
        'total-blocking-time': ['error', { maxNumericValue: INP_BUDGET_MS }],
        'interaction-to-next-paint': ['warn', { maxNumericValue: INP_BUDGET_MS }],

        // Category score floors
        'categories:performance': ['error', { minScore: 0.9 }],
        'categories:seo': ['error', { minScore: 0.95 }],
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'categories:best-practices': ['error', { minScore: 0.9 }],
      },
    },
    upload: {
      target: 'filesystem',
      outputDir: './.lighthouseci',
    },
  },
};
