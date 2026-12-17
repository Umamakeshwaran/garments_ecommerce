# Threadline Garments

Storefront and admin console for a garments business.

- **Shop** (`/`): filterable catalogue with an "I'm interested" enquiry form and privacy notice.
- **Contact** (`/contact`): a contact-us form and a franchise enquiry form. Both are saved to the `contact_leads` table and appear under the admin console's "Contact & franchise" tab. Update the phone, email and address on `public/contact.html` before going live.
- **Admin** (`/admin`): sign-in with email or username and password. Roles:
  - **Super admin**: everything, including managing users and resetting passwords.
  - **Admin**: add, edit and remove garments, and load or clear sample data.
  - **Staff**: view enquiries and update their status. Can view garments, but not change them.

Stack: a Cloudflare Worker with static assets (`public/`) and the API, plus a D1 database (`garments-db`) for products, enquiries, users and sessions.

## Files

| Path | Purpose |
| --- | --- |
| `public/index.html` | Storefront and admin UI |
| `src/index.js` | Worker entry: routes `/api/*` to the API, serves the rest from `public/` |
| `functions/api/[[path]].js` | API: products, enquiries, sign-in, users |
| `schema.sql` | D1 tables |
| `wrangler.toml` | Worker config: static assets and D1 binding |

## One-time setup (Cloudflare Workers with static assets)

1. **Create the Worker from Git.** Workers & Pages > Create application > From Git repository > select `garments_ecommerce`.
   - Build command: leave empty.
   - Deploy command: `npx wrangler deploy` (the default).
   - Worker name: `garments-ecommerce`.
2. **Bindings.** `wrangler.toml` already binds `garments-db` as `DB` and serves `public/` as static assets, so nothing needs adding by hand. If the dashboard shows the binding as missing after the first deploy, add a D1 binding with variable name `DB` and database `garments-db` under Settings > Bindings.
3. **Add the setup key.** Settings > Variables and Secrets > Add > name `SETUP_KEY`, type Secret, value: a long random string you keep safe. Redeploy afterwards.
4. **Deploy.** Each push to `main` redeploys automatically.
5. **Create the first super admin.** Open `/admin`. The "First-time setup" form appears because there are no users yet. Enter your name, email, optional username, a password of at least 10 characters, and the `SETUP_KEY`. This works only once. After that, sign in with email or username.
6. **Add admins and staff.** As super admin, open the Users tab and add each person with a temporary password. Share the password securely, and use Reset password in the Users tab if needed.

Until step 3 is set, the setup form refuses to create an account, so nobody can claim the super admin role by accident.

## Notes

- Enquiries are open to everyone. A phone number may send at most 5 enquiries per hour.
- Passwords are stored as PBKDF2-SHA256 hashes (100,000 iterations). Sessions last 12 hours and use an HttpOnly, Secure, SameSite=Strict cookie.
- Sample data (Admin > Load sample data) is for testing. Remove it with "Remove sample enquiries" before going live.
- Product photos are stored inside the database rows: up to three per garment, resized to about 600 px. Large libraries should move photos to R2 storage later.
- Not yet included: login rate limiting, password-change emails, and an audit log.
