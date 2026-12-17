// Threadline Garments API — Cloudflare Pages Function bound to the D1 database "DB".
// Routes live under /api/*. Public: products list and enquiry submit.
// Staff/admin/super admin: session cookie login with email or username + password.

const ROLE_RANK = { staff: 1, admin: 2, super_admin: 3 };
const ROLES = Object.keys(ROLE_RANK);
const TYPES = ["Shirts", "Kurtas", "Trousers", "Dresses", "Outerwear", "Activewear"];
const STYLES = ["Casual", "Smart Casual", "Formal", "Ethnic", "Sport"];
const SIZES = ["XS", "S", "M", "L", "XL", "XXL", "28", "30", "32", "34", "36"];
const STATUSES = ["New", "Contacted", "Closed"];
const MAX_IMAGES = 3;
const MAX_IMAGE_CHARS = 120000;
const MAX_IMAGES_TOTAL = 240000;
const MAX_DESC = 600;
const SESSION_SECONDS = 12 * 3600;
const PBKDF2_ITERATIONS = 100000;
const MIN_PASSWORD = 10;

const SAMPLE = [
  { name: "Linen Button-Down Shirt", type: "Shirts", style: "Casual", sizes: ["S", "M", "L", "XL"], price: 1499, color: "#9fb8c9", description: "Breathable 100% linen with a relaxed fit and soft collar. Machine wash cold; line dry." },
  { name: "Cotton Kurta Set", type: "Kurtas", style: "Ethnic", sizes: ["S", "M", "L", "XL", "XXL"], price: 2299, color: "#d9a46c", description: "Hand-finished cotton kurta with matching pants. Suited to festivals and family functions." },
  { name: "Slim Chino Trousers", type: "Trousers", style: "Smart Casual", sizes: ["28", "30", "32", "34", "36"], price: 1799, color: "#b9a68a", description: "Stretch-cotton chinos with a tapered leg and a comfortable waistband." },
  { name: "Floral Summer Dress", type: "Dresses", style: "Casual", sizes: ["XS", "S", "M", "L"], price: 1899, color: "#e8a0b4", description: "Lightweight A-line dress with a breezy hem. Machine washable." },
  { name: "Tailored Wool Blazer", type: "Outerwear", style: "Formal", sizes: ["S", "M", "L", "XL"], price: 3999, color: "#4f5d75", description: "Structured single-breasted blazer in a wool blend. Lined and ready for the office." },
  { name: "Performance Training Tee", type: "Activewear", style: "Sport", sizes: ["S", "M", "L", "XL", "XXL"], price: 899, color: "#6fb3a6", description: "Quick-dry, moisture-wicking fabric with flatlock seams for gym and running." }
];

const SHAPES = {
  Shirts: "M120 70 L170 48 Q200 74 230 48 L280 70 L300 150 L268 140 L268 330 L132 330 L132 140 L100 150 Z",
  Kurtas: "M140 40 L260 40 L282 350 L118 350 Z",
  Trousers: "M118 40 L282 40 L292 350 L214 350 L200 160 L186 350 L108 350 Z",
  Dresses: "M160 40 L240 40 L252 120 L300 350 L100 350 L148 120 Z",
  Outerwear: "M118 60 L168 44 L200 92 L232 44 L282 60 L304 170 L276 164 L276 340 L124 340 L124 164 L96 170 Z",
  Activewear: "M122 66 L170 46 Q200 80 230 46 L278 66 L292 150 L266 144 L266 320 L134 320 L134 144 L108 150 Z"
};

/* ---------- entry point ---------- */

export async function onRequest(context) {
  try {
    return await route(context.request, context.env, context.params.path);
  } catch (err) {
    if (err instanceof Response) return err;
    console.error(err);
    return json({ error: "Server error. Please try again." }, 500);
  }
}

async function route(req, env, rawPath) {
  const segs = (Array.isArray(rawPath) ? rawPath : [rawPath || ""]).filter(Boolean);
  const m = req.method;
  if (!env.DB) return json({ error: "Database is not connected yet." }, 503);
  if (m !== "GET" && !(req.headers.get("content-type") || "").startsWith("application/json")) {
    return json({ error: "Unsupported request." }, 415);
  }
  const [a, b] = segs;
  if (a === "products" && !b && m === "GET") return listPublicProducts(env);
  if (a === "enquiries" && !b && m === "POST") return createEnquiry(req, env);
  if (a === "leads" && !b && m === "POST") return createLead(req, env);
  if (a === "auth") return authRoute(req, env, b, m);
  if (a === "admin") return adminRoute(req, env, segs.slice(1), m);
  return json({ error: "Not found." }, 404);
}

/* ---------- auth ---------- */

async function authRoute(req, env, action, m) {
  if (action === "status" && m === "GET") {
    const user = await currentUser(req, env);
    const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first();
    return json({ setupRequired: row.n === 0, user: user ? publicUser(user) : null });
  }
  if (action === "setup" && m === "POST") return setup(req, env);
  if (action === "login" && m === "POST") return login(req, env);
  if (action === "logout" && m === "POST") return logout(req, env);
  return json({ error: "Not found." }, 404);
}

async function setup(req, env) {
  if (!env.SETUP_KEY) return json({ error: "Setup is off. Add the SETUP_KEY secret in Cloudflare Pages settings first." }, 403);
  const b = await readJson(req);
  if (!b) return json({ error: "Invalid request." }, 400);
  if ((await sha256b64(String(b.setupKey || ""))) !== (await sha256b64(env.SETUP_KEY))) {
    return json({ error: "The setup key is incorrect." }, 403);
  }
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM users").first();
  if (count.n > 0) return json({ error: "Setup is already complete. Please sign in." }, 409);
  const problem = validateUser(b, true);
  if (problem) return json({ error: problem }, 400);
  try {
    await insertUser(env, b, "super_admin");
  } catch (err) {
    return json({ error: duplicateMessage(err) }, 409);
  }
  return json({ ok: true }, 201);
}

async function login(req, env) {
  const b = await readJson(req);
  if (!b) return json({ error: "Invalid request." }, 400);
  const identifier = String(b.identifier || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!identifier || !password) return json({ error: "Enter your email or username and your password." }, 400);
  const u = await env.DB.prepare("SELECT * FROM users WHERE email = ? OR username = ?").bind(identifier, identifier).first();
  const ok = !!u && !!u.is_active && (await verifyPassword(password, u));
  if (!ok) return json({ error: "Those details don't match. Check them and try again." }, 401);

  const token = randomToken();
  const now = nowIso();
  await env.DB.prepare("INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)")
    .bind(await sha256b64(token), u.id, new Date(Date.now() + SESSION_SECONDS * 1000).toISOString(), now).run();
  await env.DB.prepare("UPDATE users SET last_login_at = ? WHERE id = ?").bind(now, u.id).run();
  return json({ ok: true, user: publicUser(u) }, 200, { "set-cookie": sessionCookie(token, SESSION_SECONDS) });
}

async function logout(req, env) {
  const token = readCookie(req, "gs_session");
  if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await sha256b64(token)).run();
  return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
}

async function currentUser(req, env) {
  const token = readCookie(req, "gs_session");
  if (!token) return null;
  const u = await env.DB.prepare(
    `SELECT u.id, u.email, u.username, u.name, u.role, u.is_active, s.expires_at
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`
  ).bind(await sha256b64(token)).first();
  if (!u || !u.is_active || u.expires_at < nowIso()) return null;
  return u;
}

async function need(req, env, min) {
  const u = await currentUser(req, env);
  if (!u) throw json({ error: "Please sign in." }, 401);
  if (ROLE_RANK[u.role] < ROLE_RANK[min]) throw json({ error: "Your account can't do that." }, 403);
  return u;
}

/* ---------- public ---------- */

async function listPublicProducts(env) {
  const r = await env.DB.prepare("SELECT * FROM products WHERE is_active = 1 ORDER BY created_at DESC").all();
  return json({ products: r.results.map(mapProduct) });
}

async function createEnquiry(req, env) {
  const b = await readJson(req);
  if (!b) return json({ error: "Invalid request." }, 400);
  const name = String(b.name || "").trim();
  if (name.length < 2 || name.length > 60 || !/^[\p{L}][\p{L}\s.'-]*$/u.test(name)) {
    return json({ error: "Please enter a valid name." }, 400);
  }
  const phone = normalizePhone(String(b.phone || ""));
  if (!phone) return json({ error: "Enter a valid 10-digit mobile number, optionally with +91." }, 400);
  if (b.consent !== true) return json({ error: "Please agree to the privacy notice." }, 400);

  const p = await env.DB.prepare("SELECT id, name, sizes FROM products WHERE id = ? AND is_active = 1")
    .bind(String(b.productId || "")).first();
  if (!p) return json({ error: "That garment is no longer available." }, 404);
  const size = String(b.size || "");
  if (size && !JSON.parse(p.sizes).includes(size)) return json({ error: "Choose a size from the list." }, 400);

  // Simple spam guard: at most 5 enquiries per phone number per hour.
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM enquiries WHERE phone = ? AND created_at > ?")
    .bind(phone, new Date(Date.now() - 3600e3).toISOString()).first();
  if (recent.n >= 5) return json({ error: "Too many enquiries from this number in the last hour. Please call the store." }, 429);

  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO enquiries (id, product_id, product_name, size, name, phone, status, consent_at, created_at, is_sample)
     VALUES (?, ?, ?, ?, ?, ?, 'New', ?, ?, 0)`
  ).bind("enq_" + newId(), p.id, p.name, size, name, phone, now, now).run();
  return json({ ok: true }, 201);
}

const LEAD_KINDS = ["contact", "franchise"];
const CONTACT_SUBJECTS = ["General", "Garment enquiry", "Sizing help", "Order or delivery", "Other"];
const FRANCHISE_BUDGETS = ["Under ₹10 lakh", "₹10–25 lakh", "₹25–50 lakh", "Above ₹50 lakh"];
const NAME_RE = /^[\p{L}][\p{L}\s.'-]*$/u;

// Contact-us and franchise enquiries share one table, told apart by `kind`.
async function createLead(req, env) {
  const b = await readJson(req);
  if (!b) return json({ error: "Invalid request." }, 400);
  if (!LEAD_KINDS.includes(b.kind)) return json({ error: "Choose a valid enquiry type." }, 400);
  const name = String(b.name || "").trim();
  if (name.length < 2 || name.length > 60 || !NAME_RE.test(name)) return json({ error: "Please enter a valid name." }, 400);
  const phone = normalizePhone(String(b.phone || ""));
  if (!phone) return json({ error: "Enter a valid 10-digit mobile number, optionally with +91." }, 400);
  const email = String(b.email || "").trim().slice(0, 120);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({ error: "Enter a valid email address or leave it blank." }, 400);
  if (b.consent !== true) return json({ error: "Please agree to the privacy notice." }, 400);
  const message = String(b.message || "").trim().slice(0, 1000);

  let subject = "", city = "", investment = "", experience = "";
  if (b.kind === "contact") {
    subject = String(b.subject || "");
    if (!CONTACT_SUBJECTS.includes(subject)) return json({ error: "Choose a topic from the list." }, 400);
    if (message.length < 5) return json({ error: "Please tell us how we can help (at least a few words)." }, 400);
  } else {
    city = String(b.city || "").trim();
    if (city.length < 2 || city.length > 80) return json({ error: "Enter the city or area you want to open in." }, 400);
    investment = String(b.investment || "");
    if (!FRANCHISE_BUDGETS.includes(investment)) return json({ error: "Choose an investment range from the list." }, 400);
    experience = String(b.experience || "").trim().slice(0, 600);
    if (experience.length < 10) return json({ error: "Tell us a little about your business background (at least a sentence)." }, 400);
  }

  // Same spam guard as garment enquiries: at most 5 per phone number per hour.
  const recent = await env.DB.prepare("SELECT COUNT(*) AS n FROM contact_leads WHERE phone = ? AND created_at > ?")
    .bind(phone, new Date(Date.now() - 3600e3).toISOString()).first();
  if (recent.n >= 5) return json({ error: "Too many messages from this number in the last hour. Please call the store." }, 429);

  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO contact_leads (id, kind, name, phone, email, subject, city, investment, experience, message, status, consent_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'New', ?, ?)`
  ).bind("lead_" + newId(), b.kind, name, phone, email, subject, city, investment, experience, message, now, now).run();
  return json({ ok: true }, 201);
}

function mapLead(r) {
  return {
    id: r.id, kind: r.kind, name: r.name, phone: r.phone, email: r.email, subject: r.subject, city: r.city,
    investment: r.investment, experience: r.experience, message: r.message, status: r.status, createdAt: r.created_at
  };
}

/* ---------- admin ---------- */

async function adminRoute(req, env, segs, m) {
  const [res, id, action] = segs;

  if (res === "products") {
    if (!id && m === "GET") {
      await need(req, env, "staff");
      const r = await env.DB.prepare("SELECT * FROM products ORDER BY created_at DESC").all();
      return json({ products: r.results.map(mapProduct) });
    }
    if (!id && m === "POST") { await need(req, env, "admin"); return saveProduct(req, env, null); }
    if (id && m === "PUT") { await need(req, env, "admin"); return saveProduct(req, env, id); }
    if (id && m === "DELETE") {
      await need(req, env, "admin");
      await env.DB.prepare("DELETE FROM products WHERE id = ?").bind(id).run();
      return json({ ok: true });
    }
  }

  if (res === "enquiries") {
    if (!id && m === "GET") {
      await need(req, env, "staff");
      const r = await env.DB.prepare("SELECT * FROM enquiries ORDER BY created_at DESC LIMIT 1000").all();
      return json({ enquiries: r.results.map(mapEnquiry) });
    }
    if (id && m === "PATCH") {
      await need(req, env, "staff");
      const b = await readJson(req);
      if (!b || !STATUSES.includes(b.status)) return json({ error: "Choose a valid status." }, 400);
      const r = await env.DB.prepare("UPDATE enquiries SET status = ? WHERE id = ?").bind(b.status, id).run();
      if (!r.meta || r.meta.changes === 0) return json({ error: "That enquiry no longer exists." }, 404);
      return json({ ok: true });
    }
  }

  if (res === "leads") {
    if (!id && m === "GET") {
      await need(req, env, "staff");
      const r = await env.DB.prepare("SELECT * FROM contact_leads ORDER BY created_at DESC LIMIT 1000").all();
      return json({ leads: r.results.map(mapLead) });
    }
    if (id && m === "PATCH") {
      await need(req, env, "staff");
      const b = await readJson(req);
      if (!b || !STATUSES.includes(b.status)) return json({ error: "Choose a valid status." }, 400);
      const r = await env.DB.prepare("UPDATE contact_leads SET status = ? WHERE id = ?").bind(b.status, id).run();
      if (!r.meta || r.meta.changes === 0) return json({ error: "That enquiry no longer exists." }, 404);
      return json({ ok: true });
    }
  }

  if (res === "samples") {
    if (id === "load" && m === "POST") { await need(req, env, "admin"); return loadSamples(env); }
    if (id === "clear" && m === "POST") {
      await need(req, env, "admin");
      await env.DB.prepare("DELETE FROM enquiries WHERE is_sample = 1").run();
      return json({ ok: true });
    }
  }

  if (res === "users") {
    if (!id && m === "GET") {
      await need(req, env, "super_admin");
      const r = await env.DB.prepare("SELECT id, email, username, name, role, is_active, last_login_at, created_at FROM users ORDER BY created_at").all();
      return json({ users: r.results.map(u => ({ ...publicUser(u), isActive: !!u.is_active, lastLoginAt: u.last_login_at, createdAt: u.created_at })) });
    }
    if (!id && m === "POST") {
      const me = await need(req, env, "super_admin");
      const b = await readJson(req);
      if (!b) return json({ error: "Invalid request." }, 400);
      const problem = validateUser(b, true) || (ROLES.includes(b.role) ? "" : "Choose a valid role.");
      if (problem) return json({ error: problem }, 400);
      try { await insertUser(env, b, b.role); }
      catch (err) { return json({ error: duplicateMessage(err) }, 409); }
      return json({ ok: true, by: me.email }, 201);
    }
    if (id && m === "PATCH") {
      const me = await need(req, env, "super_admin");
      const b = await readJson(req);
      if (!b) return json({ error: "Invalid request." }, 400);
      if (id === me.id && ((b.role && b.role !== me.role) || b.isActive === false)) {
        return json({ error: "You can't change your own role or disable your own account." }, 400);
      }
      const target = await env.DB.prepare("SELECT id FROM users WHERE id = ?").bind(id).first();
      if (!target) return json({ error: "That user no longer exists." }, 404);
      if (b.role !== undefined) {
        if (!ROLES.includes(b.role)) return json({ error: "Choose a valid role." }, 400);
        await env.DB.prepare("UPDATE users SET role = ? WHERE id = ?").bind(b.role, id).run();
      }
      if (b.isActive !== undefined) {
        await env.DB.prepare("UPDATE users SET is_active = ? WHERE id = ?").bind(b.isActive ? 1 : 0, id).run();
        if (!b.isActive) await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
      }
      if (b.password !== undefined) {
        if (String(b.password).length < MIN_PASSWORD) return json({ error: `Password must be at least ${MIN_PASSWORD} characters.` }, 400);
        const { salt, hash } = await hashPassword(String(b.password));
        await env.DB.prepare("UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?").bind(hash, salt, id).run();
        await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(id).run();
      }
      return json({ ok: true });
    }
  }

  return json({ error: "Not found." }, 404);
}

async function saveProduct(req, env, id) {
  const b = await readJson(req);
  if (!b) return json({ error: "Invalid request." }, 400);
  const name = String(b.name || "").trim();
  const description = String(b.description || "").trim();
  const price = Number(b.price);
  const sizes = Array.isArray(b.sizes) ? b.sizes.filter(s => SIZES.includes(s)) : [];
  const images = Array.isArray(b.images) ? b.images : [];

  if (name.length < 2 || name.length > 80) return json({ error: "Name must be 2 to 80 characters." }, 400);
  if (!TYPES.includes(b.type)) return json({ error: "Choose a garment type." }, 400);
  if (!STYLES.includes(b.style)) return json({ error: "Choose a style." }, 400);
  if (!Number.isInteger(price) || price < 1 || price > 1000000) return json({ error: "Enter a whole-rupee price up to ₹10,00,000." }, 400);
  if (description.length > MAX_DESC) return json({ error: `Keep the description under ${MAX_DESC} characters.` }, 400);
  if (!sizes.length) return json({ error: "Select at least one size." }, 400);
  if (!images.length || images.length > MAX_IMAGES || images.some(i => typeof i !== "string" || !i.startsWith("data:image/") || i.length > MAX_IMAGE_CHARS)) {
    return json({ error: `Add 1 to ${MAX_IMAGES} photos (JPG or PNG).` }, 400);
  }
  const imagesJson = JSON.stringify(images);
  if (imagesJson.length > MAX_IMAGES_TOTAL) return json({ error: "These photos are too large together. Remove one or use smaller images." }, 400);

  const now = nowIso();
  if (id) {
    const r = await env.DB.prepare(
      `UPDATE products SET name=?, type=?, style=?, price_inr=?, description=?, sizes=?, images=?, is_active=?, is_featured=?, updated_at=? WHERE id=?`
    ).bind(name, b.type, b.style, price, description, JSON.stringify(sizes), imagesJson, b.active === false ? 0 : 1, b.featured ? 1 : 0, now, id).run();
    if (!r.meta || r.meta.changes === 0) return json({ error: "That garment no longer exists." }, 404);
    return json({ ok: true, id });
  }
  const newProductId = "p_" + newId();
  await env.DB.prepare(
    `INSERT INTO products (id, name, type, style, price_inr, description, sizes, images, is_active, is_featured, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(newProductId, name, b.type, b.style, price, description, JSON.stringify(sizes), imagesJson, b.active === false ? 0 : 1, b.featured ? 1 : 0, now, now).run();
  return json({ ok: true, id: newProductId }, 201);
}

async function loadSamples(env) {
  const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM products").first();
  if (count.n > 0) return json({ error: "The catalogue already has garments." }, 409);
  const now = nowIso();
  const ids = [];
  for (const p of SAMPLE) {
    const id = "p_" + newId();
    ids.push(id);
    await env.DB.prepare(
      `INSERT INTO products (id, name, type, style, price_inr, description, sizes, images, is_active, is_featured, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`
    ).bind(id, p.name, p.type, p.style, p.price, p.description, JSON.stringify(p.sizes), JSON.stringify([artSvg(p.type, p.color, p.name)]), now, now).run();
  }
  const samples = [["Sample: Asha Menon", "+919800000001", 0, "M"], ["Sample: Rahul Verma", "+919800000002", 2, "32"], ["Sample: Divya Iyer", "+919800000003", 3, "S"]];
  for (let i = 0; i < samples.length; i++) {
    const [name, phone, idx, size] = samples[i];
    await env.DB.prepare(
      `INSERT INTO enquiries (id, product_id, product_name, size, name, phone, status, consent_at, created_at, is_sample)
       VALUES (?, ?, ?, ?, ?, ?, 'New', ?, ?, 1)`
    ).bind("smp_" + newId(), ids[idx], SAMPLE[idx].name, size, name, phone, now, new Date(Date.now() - i * 864e5).toISOString()).run();
  }
  return json({ ok: true }, 201);
}

/* ---------- users & passwords ---------- */

function validateUser(b, needPassword) {
  const email = String(b.email || "").trim().toLowerCase();
  const name = String(b.name || "").trim();
  const username = String(b.username || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) return "Enter a valid email address.";
  if (name.length < 2 || name.length > 60) return "Enter the person's name (2 to 60 characters).";
  if (username && !/^[a-zA-Z0-9_.-]{3,30}$/.test(username)) return "Username: 3 to 30 letters, numbers, dots, dashes or underscores.";
  if (needPassword && String(b.password || "").length < MIN_PASSWORD) return `Password must be at least ${MIN_PASSWORD} characters.`;
  return "";
}

async function insertUser(env, b, role) {
  const { salt, hash } = await hashPassword(String(b.password));
  const username = String(b.username || "").trim().toLowerCase() || null;
  await env.DB.prepare(
    `INSERT INTO users (id, email, username, name, role, password_hash, password_salt, is_active, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`
  ).bind(newId(), String(b.email).trim().toLowerCase(), username, String(b.name).trim(), role, hash, salt, nowIso()).run();
}

function duplicateMessage(err) {
  return /UNIQUE/i.test(String(err && err.message)) ? "That email or username is already in use." : "Couldn't save the user. Please try again.";
}

async function hashPassword(password, saltB64) {
  const salt = saltB64 ? fromB64(saltB64) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PBKDF2_ITERATIONS, hash: "SHA-256" }, key, 256);
  return { salt: toB64(salt), hash: toB64(new Uint8Array(bits)) };
}

async function verifyPassword(password, user) {
  const { hash } = await hashPassword(password, user.password_salt);
  return hash === user.password_hash;
}

/* ---------- helpers ---------- */

function json(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extraHeaders }
  });
}

async function readJson(req) {
  try {
    const text = await req.text();
    if (text.length > 300000) return null;
    return JSON.parse(text);
  } catch (e) { return null; }
}

function publicUser(u) {
  return { id: u.id, email: u.email, username: u.username || null, name: u.name, role: u.role };
}

function mapProduct(r) {
  return {
    id: r.id, name: r.name, type: r.type, style: r.style, price: r.price_inr, description: r.description,
    sizes: JSON.parse(r.sizes), images: JSON.parse(r.images), active: !!r.is_active, featured: !!r.is_featured,
    createdAt: r.created_at, updatedAt: r.updated_at
  };
}

function mapEnquiry(r) {
  return {
    id: r.id, productId: r.product_id, productName: r.product_name, size: r.size, name: r.name, phone: r.phone,
    status: r.status, createdAt: r.created_at, sample: !!r.is_sample
  };
}

function normalizePhone(v) {
  const d = v.replace(/[\s()-]/g, "");
  return /^(\+91)?[6-9]\d{9}$/.test(d) ? "+91" + d.slice(-10) : null;
}

function readCookie(req, name) {
  for (const part of (req.headers.get("cookie") || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

function sessionCookie(value, maxAge) {
  return `gs_session=${value}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${maxAge}`;
}

function randomToken() {
  return toB64(crypto.getRandomValues(new Uint8Array(32))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function newId() {
  return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
}

function nowIso() {
  return new Date().toISOString();
}

async function sha256b64(text) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return toB64(new Uint8Array(d));
}

function toB64(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function artSvg(type, color, label) {
  const d = SHAPES[type] || SHAPES.Shirts;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 500"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fffaf3"/><stop offset="1" stop-color="${color}" stop-opacity=".4"/></linearGradient></defs><rect width="400" height="500" fill="url(#g)"/><path d="${d}" fill="${color}" stroke="rgba(0,0,0,.18)" stroke-width="3" stroke-linejoin="round"/><text x="200" y="468" text-anchor="middle" font-family="Arial" font-size="20" fill="#5b5247">${esc(label)}</text></svg>`;
  return "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
}
