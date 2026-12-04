# shelovediamonds-web

## Sanity CMS Setup

### 1) Start the Sanity Studio

```bash
cd sanity-studio
npm install
cp .env.example .env
# set SANITY_STUDIO_PROJECT_ID in .env
npm run dev
```

### 2) Seed the 5 existing products

Create a Sanity token with write access, then run:

```bash
cd ..
SANITY_PROJECT_ID=your_project_id SANITY_DATASET=production SANITY_API_TOKEN=your_token node scripts/seed-sanity-products.mjs
```

### 3) Connect storefront pages

Set public Sanity config in [js/sanity-config.js](js/sanity-config.js):

- `projectId`
- `dataset`
- `apiVersion`
- `useCdn`

When configured, product pages will pull from Sanity first, with local fallback data from [js/products.js](js/products.js).

## Marketing Dashboard (AI tools)

Every AI tool in `/dashboard` (AI Assistant, Social Posts, Email Replies, Find Clients, Content Calendar) runs on **OpenAI** (`gpt-4o-mini`, or `gpt-4o` for the longer Content Calendar output) via a single server-side proxy, `/api/ai-chat`. The browser never holds an API key — `dashboard.html` sends the brand-voice system prompt and the user's message to `/api/ai-chat`, which calls OpenAI with `OPENAI_API_KEY` from Vercel's environment and returns just the generated text. Only one AI provider is required across the whole project — there is no Anthropic key anywhere.

## Instagram Auto-Post (foundation)

Morayo can set a posting schedule from the **Auto-Post** tab in `/dashboard`. On the schedule, a Vercel Cron job hits `/api/auto-post`, which picks a product, drafts an Instagram caption with OpenAI in the brand voice, and saves it as a `scheduledPost` draft in Sanity for review — it does not post to Instagram yet. `/api/auto-post` and `/api/ai-chat` share the same OpenAI request/response handling via `api/_lib/openai.js`.

Set these in the Vercel project's Environment Variables (never in client-side code) — **these five are required**, plus two optional ones:

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | OpenAI API key — powers every dashboard AI tool (`/api/ai-chat`) and the auto-post worker (`/api/auto-post`) |
| `SANITY_API_TOKEN` | Sanity token with **write** access, used by `/api/settings` (POST) and `/api/auto-post` |
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_live_...`, or `sk_test_...` on preview deployments), used only by `/api/create-checkout-session` to create Stripe Checkout sessions. Never put it in any client-side file |
| `DASHBOARD_PASSWORD` | The `/dashboard` login password. `/api/dashboard-login` compares the submitted password with it on the server (constant-time) and never sends it to the browser |
| `DASHBOARD_SECRET` | Signs dashboard session tokens (HMAC-SHA256). Must be a random value of **at least 32 characters**, different from the password, e.g. the output of `openssl rand -hex 32`; with anything shorter, login and the protected APIs refuse every request. After login the dashboard sends the token as `x-dashboard-key` to `/api/settings` (POST) and `/api/ai-chat`; tokens expire after 12 hours. Changing this value signs everyone out |
| `CRON_SECRET` | Optional. If set, Vercel Cron's `Authorization: Bearer $CRON_SECRET` header is required to trigger `/api/auto-post` |
| `SANITY_PROJECT_ID`, `SANITY_DATASET` | Optional — default to the values already hardcoded in `js/sanity-config.js` |

The cron schedule in `vercel.json` runs twice daily (`0 9 * * *` and `0 21 * * *` — 9am and 9pm UTC) as two separate daily jobs, since Vercel's Hobby plan only allows each individual cron job to run once per day. The worker only generates a draft when the selected weekday matches and the configured Europe/London time has already passed.

## Card checkout (Stripe)

The bag's **Checkout** button posts the bag (product id, quantity, gold tone/size/engraving label) to `/api/create-checkout-session`, which:

- looks up each product's price in Sanity on the server. Prices sent by the browser are never used;
- refuses any piece with no price or with In Stock off (the storefront's sold out rule);
- creates a Stripe Checkout session in GBP with UK-only shipping addresses, one free "Free UK Standard Delivery" option, phone number collection and promotion codes (create coupons such as `SHERRY10` as promotion codes in the Stripe Dashboard);
- returns the Stripe URL. After payment Stripe sends the shopper to `/success`; cancelling returns them to `/cart`.

**Order via WhatsApp** stays in the bag as a smaller secondary button. Needs `STRIPE_SECRET_KEY` (see the environment variables table above).

## Customer reviews

- Customers send a review from the product page. `api/reviews.js` checks it and saves it to Sanity as a **draft**, which the public website cannot read.
- A review appears on the site only after the owner opens it in Sanity Studio (Customer Review) and clicks **Publish**.
- Publish every genuine review, good or bad. Leave a review unpublished only if it is spam, abusive, off topic, or shows personal details. Never delete a review because it is negative.
- Turn on **Verified purchase** only after checking the person bought the piece. Orders go through WhatsApp, so this is a manual check.
- Star ratings are added to a product's structured data only when published reviews exist. The homepage reviews section stays hidden until 3 or more are published.
- The promise shown to customers lives in `SLD_REVIEW_POLICY` in `js/reviews.js`. Keep it true: no paid or rewarded reviews.
- Needs `SANITY_API_TOKEN` (Editor) in Vercel, and the Studio redeployed (`npm run deploy` in `sanity-studio/`) so the Customer Review type exists.
