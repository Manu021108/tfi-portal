# Deploy TFI Portal to Render and MongoDB Atlas

The repository includes a [Render Blueprint](render.yaml) that builds the React frontend and serves it with the Express API from one HTTPS URL. It uses the Render Free plan. The split Render and Vercel setup is available below for existing deployments.

## 1. MongoDB Atlas Free cluster

1. Create a project in [MongoDB Atlas](https://cloud.mongodb.com/). Create a database deployment and choose **Free** (M0), then select an available region close to your API region.
2. Under **Database Access**, create an application database user with `readWrite` on the production database, for example `tfi_production`. Use separate database credentials for local development.
3. Under **Network Access**, add your current public IP for setup. For Render, open the web service’s **Connect → Outbound** tab and add the listed CIDRs to the Atlas IP access list. Remove temporary entries when finished.
4. Open **Connect → Drivers** and select Node.js. Copy the `mongodb+srv://` URI. Substitute the Atlas database user's credentials and percent-encode URI-reserved characters in the password. Set the URI as `MONGODB_URI` in the API environment and set `DB_NAME` explicitly. The backend creates collections and indexes on startup.

See [Atlas Free limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/), [Atlas connection setup](https://www.mongodb.com/docs/atlas/connect-to-database-deployment/) and [Render outbound IP ranges](https://render.com/docs/outbound-ip-addresses).

## 2. Initialize the production administrator

1. In a private local `backend/.env`, set the production Atlas URI, `DB_NAME=tfi_production`, `ADMIN_NAME`, `ADMIN_EMAIL` and a unique `ADMIN_PASSWORD` of at least 8 characters. Use an IP on the Atlas access list.
2. Run `npm ci` and `npm run seed` in `backend/` once. Use a strong generated password and share it through your organization's approved credential channel. Use **Change password** after sign-in if the initial password was shared.
3. Remove the bootstrap account values from the local environment file. The running Render service needs only the API environment below.

## 3. Deploy the full portal with the Blueprint

1. In the Render dashboard, choose **New → Blueprint** and connect the GitHub repository and branch containing `render.yaml`. Select the workspace where the portal should run. [Render Blueprint setup](https://render.com/docs/infrastructure-as-code)
2. Enter `MONGODB_URI` as a secret and set `DB_NAME` to the same production database used for administrator setup. Render generates `JWT_SECRET` for the service. Keep the database URI and administrator password in private settings. [Render Blueprint environment variables](https://render.com/docs/blueprint-spec#setting-environment-variables)
3. Allow the service's outbound addresses in Atlas. The service builds both packages from their lockfiles, serves the compiled frontend, and checks readiness at `/api/health`. [Render outbound IP ranges](https://render.com/docs/outbound-ip-addresses)
4. After deployment, open the Render HTTPS URL. Check that `/api/health` returns `{"ok":true}`, then sign in using the account created under **Initialize the production administrator**.

For a local production build, run `npm run install:deployment` from a fresh checkout, then run `npm run build`. Set `FRONTEND_DIR=../frontend/dist` and the workspace database settings in `backend/.env`, then run `npm start` from the root. Visit `http://localhost:4000`.

## Alternative setup with separate frontend and API services

### Deploy only the Express API to Render

1. Push the source to your Git repository. Keep `.env` files and dependency directories out of Git.
2. In Render, create a **Web Service**, connect the repository and choose **Node**. Set the root directory to `backend`, build command to `npm ci` and start command to `npm start`.
3. Configure `/api/health` as the health check path. The server binds to `0.0.0.0` and uses Render's `PORT`.
4. Under **Environment**, set `NODE_ENV=production`, `MONGODB_URI`, `DB_NAME`, and a randomly generated `JWT_SECRET`. Set `CLIENT_ORIGINS` to the exact HTTPS Vercel origin once available, without a trailing slash. Set `TRUST_PROXY=1` for a single trusted proxy hop and confirm the value against the deployed proxy chain. Render uses the Node 22 range from `package.json`.
5. Deploy and open `https://<service>.onrender.com/api/health`. Expect `{"ok":true}`.

See [Deploy a Node Express App on Render](https://render.com/docs/deploy-node-express-app) and [Render environment variables](https://render.com/docs/configure-environment-variables).

### Deploy the React frontend to Vercel

1. Import the same repository into Vercel. Choose **Vite**, root directory `frontend`, install command `npm ci`, build command `npm run build`, and output directory `dist`.
2. Add `VITE_API_URL=https://<service>.onrender.com` to the Production environment before building. This public value is embedded in the Vite bundle. Keep secrets in Render.
3. Deploy. Copy the assigned Vercel HTTPS origin to Render's `CLIENT_ORIGINS` and redeploy the API. For a custom domain, update the same setting. An authorized preview deployment can be added by exact URL.
4. Open the Vercel URL, sign in with the administrator account and verify that you can create a test catalogue record, assign a trainer and confirm a complete attendance cycle.

See [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite).

## Production operations

Use HTTPS for browser and API traffic. Restrict database access to the relevant users and network ranges. Preserve periodic backups using the backup options available for your Atlas tier. Rotating the JWT secret ends existing sessions. Keep development and production credentials and databases separate.
