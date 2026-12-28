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

Set these in the Vercel project's Environment Variables (never in client-side code) — **these nine are required**, plus two optional ones:

| Variable | Purpose |
| --- | --- |
| `OPENAI_API_KEY` | OpenAI API key — powers every dashboard AI tool (`/api/ai-chat`) and the auto-post worker (`/api/auto-post`) |
| `SANITY_API_TOKEN` | Sanity token with **write** access, used by `/api/settings` (POST), `/api/auto-post` and `/api/stripe-webhook` (its send-once markers) |
| `STRIPE_SECRET_KEY` | Stripe secret key (`sk_live_...`, or `sk_test_...` on preview deployments), used by `/api/create-checkout-session` to create Stripe Checkout sessions and by `/api/stripe-webhook` to read a completed session. Never put it in any client-side file |
| `STRIPE_WEBHOOK_SECRET` | Signing secret (`whsec_...`) of the Stripe webhook endpoint `https://www.shelovediamonds.co.uk/api/stripe-webhook`, listening for `checkout.session.completed`. `/api/stripe-webhook` rejects any request whose signature does not match. Live and test mode endpoints have different secrets |
| `ZOHO_SMTP_USER` | Zoho Mail address the order emails are sent from: `info@shelovediamonds.co.uk` (sent through `smtp.zoho.com`, port 465, SSL) |
| `ZOHO_SMTP_PASS` | A Zoho **app password** for `ZOHO_SMTP_USER` (Zoho Mail → Security → App Passwords), not the account's login password |
| `ORDER_NOTIFY_EMAIL` | Where new order emails go. Can be the same address as `ZOHO_SMTP_USER` |
| `DASHBOARD_PASSWORD` | The `/dashboard` login password. `/api/dashboard-login` compares the submitted password with it on the server (constant-time) and never sends it to the browser |
| `DASHBOARD_SECRET` | Signs dashboard session tokens (HMAC-SHA256). Must be a random value of **at least 32 characters**, different from the password, e.g. the output of `openssl rand -hex 32`; with anything shorter, login and the protected APIs refuse every request. After login the dashboard sends the token as `x-dashboard-key` to `/api/settings` (POST) and `/api/ai-chat`; tokens expire after 12 hours. Changing this value signs everyone out |
| `CRON_SECRET` | Optional. If set, Vercel Cron's `Authorization: Bearer $CRON_SECRET` header is required to trigger `/api/auto-post` |
| `SANITY_PROJECT_ID`, `SANITY_DATASET` | Optional — default to the values already hardcoded in `js/sanity-config.js` |

The cron schedule in `vercel.json` runs twice daily (`0 9 * * *` and `0 21 * * *` — 9am and 9pm UTC) as two separate daily jobs, since Vercel's Hobby plan only allows each individual cron job to run once per day. The worker only generates a draft when the selected weekday matches and the configured Europe/London time has already passed.

## Card checkout (Stripe)

The bag's **Checkout** button posts the bag (product id, quantity, gold tone/size/engraving label) to `/api/create-checkout-session`, which:

- looks up each product's price in Sanity on the server. Prices sent by the browser are never used;
- refuses any piece with no price or with In Stock off (the storefront's sold out rule);
- creates a Stripe Checkout session in GBP for the country picked in the bag: UK (one free "Free UK Standard Delivery" option) or Nigeria (no delivery charge in Stripe; the shopper is told the rider's fee is confirmed and paid separately, and the order email says it is not paid yet), phone number collection and promotion codes (create coupons such as `SHERRY10` as promotion codes in the Stripe Dashboard);
- returns the Stripe URL. After payment Stripe sends the shopper to `/success`; cancelling returns them to `/cart`.

**Order via WhatsApp** stays in the bag as a smaller secondary button. Needs `STRIPE_SECRET_KEY` (see the environment variables table above).

### Order emails

After each paid Checkout, Stripe calls `/api/stripe-webhook`, which emails the order to `ORDER_NOTIFY_EMAIL`: date, Stripe payment (with a link to it in the Stripe Dashboard), every piece with gold tone, size, engraving, quantity and price, subtotal, promotion code and discount, total, and the customer's name, email, phone and delivery address. Replying to the email replies to the customer.

- Each order is emailed once, even when Stripe retries: a private Sanity document `orderNotification.<checkout session id>` records it (no customer data is stored in it).
- If the email cannot be sent, the endpoint answers 500 and Stripe retries later.
- Setup: in the Stripe Dashboard (Developers → Webhooks) add the endpoint above for `checkout.session.completed`, copy its signing secret into `STRIPE_WEBHOOK_SECRET`, and set the Zoho variables. Then use **Send test webhook**, or `stripe trigger checkout.session.completed` with the Stripe CLI, and check the email arrives.

## Business dashboard (/admin)

- Sign in with `DASHBOARD_PASSWORD` (same as `/dashboard`). A session lasts 12 hours. To change the password, change the variable in Vercel and redeploy. To sign everyone out, change `DASHBOARD_SECRET`.
- `api/admin.js` refuses every action without a valid session. Orders and customers are read live from Stripe; nothing is copied.
- Order statuses, tracking, notes and website enquiries are private Sanity records (`admin.*` ids, `api/_lib/admin-store.js`). The dot in the id keeps them out of the public API.
- `SANITY_API_TOKEN` must have **Editor** access. With a read-only token, orders still show but nothing can be saved.
- Look: `css/tokens.css` holds the colours and fonts shared by `/admin` and `/dashboard`; `css/admin.css` and `css/marketing.css` use them. Fonts are in `fonts/` (Figtree and Playfair Display, SIL Open Font Licence). Icons are Lucide (ISC), inlined in `admin.html`.
- The name in the greeting and the menu width are remembered on the device only.
- Customers are emailed about a status only when "Email the customer" is ticked.
- Not built yet: product editing (use Sanity Studio), marketing emails, staff logins, low stock alerts.
- Vercel Hobby allows 12 functions in `api/`; there are 11.

## Bulk orders

`/bulk-orders` lets a customer list pieces and quantities and ask for a quote. `/api/bulk-enquiry` emails it to `ORDER_NOTIFY_EMAIL` with the same Zoho variables as the order emails; replying goes to the customer. No bulk prices are shown, because each order is quoted by hand. **Send on WhatsApp** sends the same request as a message instead.

The Contact page form emails the same address through `/api/contact`.

## Customer reviews

- Customers send a review from the product page. `api/reviews.js` checks it and saves it to Sanity as a **draft**, which the public website cannot read.
- A review appears on the site only after the owner opens it in Sanity Studio (Customer Review) and clicks **Publish**.
- Publish every genuine review, good or bad. Leave a review unpublished only if it is spam, abusive, off topic, or shows personal details. Never delete a review because it is negative.
- Turn on **Verified purchase** only after checking the person bought the piece. Orders go through WhatsApp, so this is a manual check.
- Star ratings are added to a product's structured data only when published reviews exist. The homepage reviews section stays hidden until 3 or more are published.
- The promise shown to customers lives in `SLD_REVIEW_POLICY` in `js/reviews.js`. Keep it true: no paid or rewarded reviews.
- Needs `SANITY_API_TOKEN` (Editor) in Vercel, and the Studio redeployed (`npm run deploy` in `sanity-studio/`) so the Customer Review type exists.
