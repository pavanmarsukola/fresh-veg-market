# Fresh Veg Market — free deployment guide

This edition uses PostgreSQL so customer orders, stock and daily rates persist independently of the web server. The free Render web service may sleep when idle; first visit after idle can take a little longer. Free-plan limits and availability can change.

## 1. Create the database (Neon)
1. Sign up at https://neon.tech/ and create a free project.
2. In the Neon dashboard, open **Connect** and copy the PostgreSQL connection string.
3. Keep the connection string private. Do not put it in frontend files or publish it on GitHub.

## 2. Upload this project to GitHub
1. Sign up at https://github.com/.
2. Create a new private repository named `fresh-veg-market`.
3. Upload the contents of this ZIP (not the ZIP itself) to the repository. Include `server.js`, `package.json`, `render.yaml`, `DEPLOY_GUIDE.md`, and the `public` folder.
4. Do not upload a `.env` file or secrets.

## 3. Deploy on Render
1. Sign up at https://render.com/ and connect GitHub.
2. Choose **New → Blueprint** and select the `fresh-veg-market` repository. Alternatively create a **Web Service** with Build Command `npm install` and Start Command `npm start`.
3. Set these environment variables in Render:
   - `DATABASE_URL`: the Neon connection string
   - `SESSION_SECRET`: a long random secret (at least 32 characters)
   - `ADMIN_USERNAME`: choose an owner username
   - `ADMIN_PASSWORD`: create a unique password of at least 12 characters
   - `NODE_ENV`: `production`
4. Deploy. Wait for the build to finish. Render gives you a URL such as `https://fresh-veg-market.onrender.com`.
5. Open that URL on your phone and test customer ordering. Open **Owner login** to manage rates, stock and orders.

## Important security and operations
- Never share the Neon URL, Render environment variables, or admin password.
- Use a unique admin password. If you expose a secret, rotate it immediately.
- This app stores orders and inventory in Neon PostgreSQL and sessions in PostgreSQL. Render free services may sleep when idle, so loading can be delayed on the first visit.
- UPI selection currently records the chosen payment method; it does not process or verify payment. Configure your merchant UPI QR/payment flow before accepting UPI orders.
- WhatsApp number 7799749275 has not yet been connected to automatic order notifications. Add a WhatsApp Business API provider or use a customer-initiated WhatsApp link after deployment if you want notifications.
- The free Render service and Neon database are subject to their current free-tier limits and policies.
