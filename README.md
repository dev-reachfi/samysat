# Road to 770

SAT Reading and Writing practice app for Samy: 252 hard questions, one at a time, with a projected score, a daily plan to the December 5 test, and an admin dashboard. Progress and login history are saved in a PostgreSQL database, so they follow Samy to any device and the admin sees them live.

## Deploy on Render (about 15 minutes)

### 1. Put the code on GitHub
1. Sign in to github.com and click **New repository**. Name it `road-to-770`, set it to **Private**, and click **Create repository**.
2. On the next page, click **uploading an existing file**.
3. Unzip `road-to-770.zip` on your computer. Drag everything inside the unzipped folder (`server.js`, `package.json`, `render.yaml`, `README.md`, `.gitignore` and the `public` folder) into the upload box.
4. Click **Commit changes**.

### 2. Create the app on Render
1. Sign in to dashboard.render.com (you can sign in with GitHub).
2. Click **New** → **Blueprint**.
3. Connect your GitHub account if asked, then pick the `road-to-770` repository.
4. Render reads `render.yaml` and shows two things it will create: the database `road770-db` and the web service `road-to-770`.
5. It asks for two values. Type the passwords:
   - `STUDENT_PASSWORD`: Samy's password
   - `ADMIN_PASSWORD`: your password
6. Click **Apply** (or **Deploy Blueprint**). The first build takes a few minutes.
7. When the web service shows **Live**, open its address at the top of its page, for example `https://road-to-770.onrender.com`.

### 3. Sign in
- Samy: username `samy` and the password you set.
- You: username `subha` and the password you set.
- Usernames and passwords are not case-sensitive.

## Good to know
- **First visit can be slow.** On the free plan the app goes to sleep after 15 minutes without visitors and takes about a minute to wake up. The sign-in button says so while it waits.
- **The free database expires after 30 days.** Render then gives a 14-day grace period before deleting it. The SAT is well inside that window. To keep the data longer, upgrade the database to a paid plan in Render before then.
- **Change a password:** in Render, open the web service → **Environment**, edit `STUDENT_PASSWORD` or `ADMIN_PASSWORD`, and save. The service restarts with the new password.
- **Sign-in protection:** after 10 wrong passwords from the same address, sign-in pauses for 15 minutes.

## What is stored
- `app_state`: one row per user with sessions, answers, the list of questions done, and the projected-score history.
- `visits`: one row per visit with who, device, start and end time, active time and questions answered.
