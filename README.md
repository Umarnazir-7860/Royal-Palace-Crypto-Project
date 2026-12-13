# Royal Place MVP

Vercel-ready Next.js App Router scaffold for Supabase-backed USDT package deposits. The included deposit endpoint verifies confirmed USDT transfers on TRON (TRC-20) or BNB Smart Chain (BEP-20) before atomically activating a package and creating referral commissions.

## Local setup

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env.local` and fill in the Supabase project, service role key, official USDT contracts, deposit addresses, BscScan API key, and (optionally) TronGrid API key.
3. For a new database, run `db/schema.sql` in the Supabase SQL Editor. For an existing database, run these migrations in order: `20261018_referral_level_unlocks.sql`, `20261018_daily_bitcoin_mining.sql`, `20261018_admin_dashboard.sql`, `20261019_admin_referral_details.sql`, `20261019_daily_mining_balance_eligibility.sql`, `20261019_daily_mining_gradual_accrual.sql`, `20261023_restore_referral_signup.sql`, and `20261023_my_network.sql`. The referral signup migration reinstalls the Auth signup trigger and attaches existing accounts whose referral metadata is still available. The network migration enables users to see direct referrals with masked email addresses. Mining eligibility requires either $50 in confirmed deposits or at least $50 in available balance. Daily mining rewards accrue proportionally during a 24-hour session, with one user-initiated start per session. The admin referral details migration enables the dashboard's referral tree to load member emails, join dates, and confirmed deposits securely.
   For an existing database, first make sure `db/migrations/20261018_admin_dashboard.sql` has been run; it creates `is_current_user_admin()`, which the tier-mining migration uses. Then run `supabase/migrations/20261022_tier_mining_schema.sql` to create the `mining_sessions` table and `can_user_withdraw` function required by withdrawal eligibility, followed by `supabase/migrations/20261022_tier_starter_balance_threshold.sql` to set the $50 mining threshold. Run `supabase/migrations/20261115_withdrawal_eligibility_and_package_rewards.sql`, followed by `supabase/migrations/20261122_fixed_package_rewards.sql` to apply the current package bonuses and idempotent activation/referrer payouts. Then run `supabase/migrations/20261123_balance_package_purchase.sql` and `supabase/migrations/20261124_balance_package_rewards.sql` to enable balance purchases and apply package bonuses to them. Finally, run `supabase/migrations/20261213_package_mining_rewards.sql` to remove mining referral requirements and set the current daily rewards. If the tier-mining migration has not yet been run, run it before both package-reward migrations. A new database gets `is_current_user_admin()` from `db/schema.sql`.
   To add the $50 Starter package to an existing database, also run `supabase/migrations/20261023_starter_50_package.sql` in the Supabase SQL Editor.
4. Configure Supabase Auth email/password sign-in and email confirmation as desired. Set `NEXT_PUBLIC_SITE_URL` in Vercel to the deployed origin (for example, `https://royal-palace-iota.vercel.app`), set that origin as the Supabase Auth **Site URL**, and allow `https://royal-palace-iota.vercel.app/**` in Supabase Auth's **Redirect URLs**. Also allow your local `/auth/callback` URL for development. The `/login` and `/register` pages use the Supabase browser client; registration sends an optional `referral_code` in auth metadata so the profile trigger can attach the new user to a referrer. Successful sign-in and email confirmation remain on the `/login` auth flow instead of redirecting directly to the dashboard. `middleware.ts` requires a valid Supabase session for application routes other than `/login`, `/register`, and the email confirmation callback.
5. Run `npm run dev`.

### Admin dashboard

The `/admin` route is restricted to profiles whose `role` is `admin`. Admin reports use the authenticated user's session and the `is_current_user_admin()` row-level security policies installed by the admin migration; no service-role key is used for dashboard reads. Withdrawal approvals are separately checked by a database function.

After running the schema or all migrations, promote a trusted account manually in the Supabase SQL Editor using that account's Auth user UUID:

```sql
update public.profiles
set role = 'admin'
where id = '<trusted-auth-user-uuid>';
```

Do not promote accounts based on client input or registration metadata.

Never expose `SUPABASE_SERVICE_ROLE_KEY`, BscScan keys, or other server secrets with a `NEXT_PUBLIC_` prefix. The server endpoint authenticates the current Supabase session.

## Included app structure

```text
app/
  admin/page.tsx               Role-checked admin workspace
  admin/admin-dashboard.tsx    Overview, users/referrals, deposits, withdrawals, mining logs
  admin/actions.ts             Server-authorized withdrawal review action
  api/verify-deposit/route.ts  Authenticated chain verification and atomic activation
  mining/actions.ts            Authenticated server actions for mining status and claims
  mining/mining-panel.tsx      Deposit eligibility, daily claim, and cooldown UI
  login/page.tsx               Supabase email/password sign-in
  register/page.tsx            Supabase email/password sign-up with referral capture
  components/app-shell.tsx       Responsive sidebar and application shell
  components/btc-chart-card.tsx   CoinGecko BTC/USD price and 24-hour sparkline
  components/session-controls.tsx Signed-in account details and logout
  mining/page.tsx              Yield engine integration notice
  packages/page.tsx            Package catalog with available-balance purchase and mining estimates
  recharge/page.tsx            Network, wallet, package, and transaction-hash form
  records/page.tsx              Account ledger integration notice
  team/page.tsx                 Referral dashboard integration notice
  withdraw/page.tsx             Safe withdrawal integration notice
  layout.tsx
  page.tsx                     Crypto dashboard, quick actions, and mobile navigation
db/
  schema.sql                   Tables, RLS, referral signup trigger, deposit RPC, package seeds
  migrations/                  Existing-database referral, mining, and admin migrations
lib/
  supabase/client.ts           Browser client for email/password auth
  supabase/server.ts           Session and server-only admin clients
middleware.ts                  Session refresh and protected-route redirects
```

The Withdraw page loads account eligibility and submits withdrawal requests through database functions; it requires the withdrawal migration described above. The Mining page lets eligible users manually start one 24-hour session at a time; each session accrues up to the current daily reward, credited to `profiles.available_balance` as status is checked. Mining tiers use confirmed deposits or available balance plus the principal of active balance-funded packages, with no referral-count requirements: $50 earns $0.60/day, $100 earns $1/day, $200 earns $1.25/day, $300 earns $1.50/day, and $500 earns $2/day. All package cards remain available without referral unlocks. Package activation gives $5 for $100/$200/$300/$500 packages and nothing for $50; the direct referrer receives the listed package-specific bonus. Balance purchases also receive these package rewards. Package activation does not start mining. The Team page shows the authenticated user's referral link, team counts, commissions, and active-referral unlock progress. `yield_records` supports a separate daily-yield ledger; this scaffold does not accrue package yield. New accounts may include a `ref` query parameter on `/register`; email confirmation behavior follows the Supabase Auth project settings.

## Configuration and trust assumptions

- Replace the example environment values with verified, official token contract addresses and wallets. Never use a wallet address from the browser as the verification source of truth.
- BSC confirmation depth defaults to 12 blocks; tune `BSC_MIN_CONFIRMATIONS` for the deployment's risk tolerance.
- Each confirmed $100, $200, $300, or $500 package activation credits a $5 account bonus and pays the direct referrer $5, $15, $20, or $25 respectively. The $50 package has no activation or referrer bonus. Package rewards are credited atomically only for confirmed activations; level 2/3 package commissions are not paid. Mining rewards are $0.60/$1/$1.25/$1.50/$2 per day for $50/$100/$200/$300/$500 qualifying funds, respectively; tiers do not require referrals. Review legal, regulatory, accounting, and operational requirements before accepting funds.
- This scaffold does not accrue daily yield or process withdrawals. Those require auditable, idempotent scheduled/approval logic; do not credit yield from a client-side countdown.
- The included QR block is explicitly a visual placeholder, not a scannable payment QR.
- For production, independently audit provider API behavior, add rate limiting and monitoring, and consider direct node/RPC providers for stronger verification guarantees.
