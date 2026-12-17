# Threadline Garments

Storefront and admin console for a garments business.

- **Shop** (`/`): filterable catalogue with an "I'm interested" enquiry form and privacy notice.
- **Admin** (`/#admin`): sign-in with email or username and password. Roles:
  - **Super admin**: everything, including managing users and resetting passwords.
  - **Admin**: add, edit and remove garments, and load or clear sample data.
  - **Staff**: view enquiries and update their status. Can view garments, but not change them.

Stack: Cloudflare Pages (static `public/` plus Pages Functions in `functions/api/`), and a D1 database (`garments-db`) for products, enquiries, users and sessions.

## Files

| Path | Purpose |
| --- | --- |
| `public/index.html` | Storefront and admin UI |
| `functions/api/[[path]].js` | API: products, enquiries, sign-in, users |
| `schema.sql` | D1 tables |
| `wrangler.toml` | Pages config and D1 binding |

## One-time setup

1. **Connect the repo to Cloudflare Pages.** Workers & Pages > Create > Pages > Connect to Git > select `garments_ecommerce`.
   - Framework preset: None.
   - Build command: leave empty.
   - Build output directory: `public`.
2. **Bind the database.** In the Pages project: Settings > Bindings (or Functions) > Add > D1 database. Variable name: `DB`. Database: `garments-db`. Save.
3. **Add the setup key.** Settings > Variables and Secrets > Add > name `SETUP_KEY`, type Secret, value: a long random string you keep safe. Redeploy afterwards.
4. **Deploy.** Pages builds automatically on each push to `main`.
5. **Create the first super admin.** Open the site, go to Admin. The "First-time setup" form appears because there are no users yet. Enter your name, email, optional username, a password of at least 10 characters, and the `SETUP_KEY`. This works only once. After that, sign in with email or username.
6. **Add admins and staff.** As super admin, open the Users tab and add each person with a temporary password. Share the password securely, and ask them to change it through you (the Users tab has Reset password).

Until step 3 is set, the setup form refuses to create an account, so nobody can claim the super admin role by accident.

## Notes

- Enquiries are open to everyone. A phone number may send at most 5 enquiries per hour.
- Passwords are stored as PBKDF2-SHA256 hashes (100,000 iterations). Sessions last 12 hours and use an HttpOnly, Secure, SameSite=Strict cookie.
- Sample data (Admin > Load sample data) is for testing. Remove it with "Remove sample enquiries" before going live.
- Product photos are stored inside the database rows: up to three per garment, resized to about 600 px. Large libraries should move photos to R2 storage later.
- Not yet included: login rate limiting, password-change emails, and an audit log.
