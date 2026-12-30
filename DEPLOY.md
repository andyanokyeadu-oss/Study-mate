# Put Study Mate online for friends

Study Mate needs a host that runs Node.js 22.13 or newer and keeps a disk.
The disk holds all accounts, uploads, quizzes and the database (`data/` by default).
Without a disk, every account and upload is lost when the host restarts or redeploys.

The app is ready for two hosts: Railway and Render. Both need the code in a GitHub repository.

## 1. Put the code on GitHub

1. Make a new empty repository on GitHub (for example `study-mate`).
2. In this project folder, run:

   ```bash
   git add -A
   git commit -m "Study Mate"
   git branch -M main
   git remote add origin https://github.com/<your-name>/study-mate.git
   git push -u origin main
   ```

   `data/`, `node_modules/`, `server/public/` and `.env` are ignored by git. So your local database and AI keys are not uploaded.

## 2. Option A: Railway (has a trial credit, then paid)

1. Sign in at https://railway.com with GitHub.
2. Choose **New Project** -> **Deploy from GitHub repo** -> pick `study-mate`.
   Railway reads `railway.toml`, installs packages with `npm ci`, runs `npm run build`, then `npm start`.
3. Open the service -> **Settings** -> **Volumes** -> **Add Volume**.
   Set the mount path to `/data`.
4. Open **Variables** -> **New Variable**:
   - `DATA_DIR` = `/data`
   - Optional: `AI_API_KEY` = a server-wide OpenAI key (otherwise each student adds a key in Profile, or the app uses the free AI and the built-in engine).
5. Open **Settings** -> **Networking** -> **Generate Domain**.
   You get a public `https://...up.railway.app` link. Send it to your friends.

The volume keeps the database and uploads across redeploys. The first deploy makes a fresh, empty database.

## 3. Option B: Render (paid Starter plan is needed for a disk)

1. Sign in at https://render.com with GitHub.
2. Choose **New** -> **Blueprint** -> pick the `study-mate` repository.
   Render reads `render.yaml`. It creates the web service and a 1 GB disk at `/var/data`, with `DATA_DIR=/var/data`.
3. Choose the **Starter** plan (the Free plan cannot use a disk).
4. Click **Apply**. Wait for the build to finish.
5. Render gives you a public `https://study-mate.onrender.com` link (or similar). Send it to your friends.

## 4. Open it in your own browser

Open the public link from step 2 or 3 in Chrome, Edge or Safari on any phone or computer. It is not the private Freebuff preview link, so your friends can open it too.

Each person makes their own account in the app. Your existing local account (Andy) is not copied to the host, because `data/` stays local.

## Notes

- **AI keys:** students can save their own free API key in Profile -> Study engine (OpenRouter, Gemini or Groq). A key from the profile belongs to that student only.
- **Free AI limit:** the keyless free AI allows a small number of replies per day for the whole server, so a server key or student keys give better results.
- **Uploads:** the host disk must have free space. A 1 GB disk is enough for many PDFs.
- **Backups:** download `studymate.db` and the `uploads/` folder from the host disk from time to time.
- **Updates:** push to the `main` branch on GitHub. Railway and Render rebuild and restart the app automatically, and the disk data stays.
