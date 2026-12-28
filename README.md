# Kos

Kos is a free calorie deficit tracker with workouts, recipes and a little character that levels up as you build good habits. It is made for South African kitchens: pap, boerewors, amasi and kilojoules included.

It is an installable web app. It opens full screen from a home screen icon, works offline, and saves everything on the phone. With the free Supabase setup below, people can also sign in to back up their diary, use it on more than one phone, share a live family board and use the AI helpers.

## What's in here

| File | What it does |
| --- | --- |
| `index.html` | The whole app: diary, Move, Recipes, Level, Stats and Plan |
| `kos-platform.js` | Storage, sign-in, sync, families and AI. Works on the phone alone until Supabase is set up |
| `config.js` | Your Supabase project address and public key |
| `sw.js` | Offline support |
| `manifest.webmanifest`, `icons/` | Home screen icon and app name |
| `lib/` | The Supabase browser library (MIT licence, version 2.120.0), bundled so Kos works offline |
| `supabase/schema.sql` | Database tables and security rules |
| `supabase/functions/kos-ai/` | Server function that calls the AI with your key |

## Set it up

### 1. Put it online with GitHub Pages

1. In this repo, open **Settings**, then **Pages**.
2. Under **Build and deployment**, choose **Deploy from a branch**, pick **main** and **/ (root)**, and save.
3. After a minute or two Kos is live at `https://sapphorion.github.io/kos_app/`.

At this point Kos already works, saving on each phone. Steps 2 to 4 add accounts, sync, the family board and AI.

### 2. Create the free Supabase project

1. Sign up at [supabase.com](https://supabase.com) and create a new project. Pick a region close to South Africa, and keep the database password somewhere safe.
2. Open **SQL Editor**, click **New query**, paste everything from `supabase/schema.sql`, and click **Run**.
3. Open **Authentication**, then **URL Configuration**. Set **Site URL** to `https://sapphorion.github.io/kos_app/` and add the same address under **Redirect URLs**.
4. Open **Project Settings**, then **API**. Copy the **Project URL** and the **anon public** key into `config.js`, then commit. Both are safe to publish, because the security rules decide who can see what. Never put the `service_role` key or your AI key in `config.js`.

### 3. Add the AI helpers

These power **Describe** (estimate a meal from words or a photo) and **Use what I have** (a recipe from what's in your kitchen). They only appear for signed-in people.

1. Get an API key at [console.anthropic.com](https://console.anthropic.com), add a little credit, and set a monthly spend limit there so costs can't run away.
2. In Supabase, open **Edge Functions**, choose **Deploy a new function** and then **Via Editor**. Name it `kos-ai`, paste in `supabase/functions/kos-ai/index.ts`, and deploy.
3. Under **Edge Functions**, open **Secrets** and add `ANTHROPIC_API_KEY` with your key.
4. Optional secrets: `KOS_AI_DAILY_LIMIT` (requests per person per day, default 30) and `KOS_AI_MODEL` (default `claude-haiku-5-5`).

The key stays on the server. The app never sees it, and only signed-in people can use the function, within the daily limit.

### 4. Install it on a phone

Open `https://sapphorion.github.io/kos_app/` in Chrome, tap **⋮**, and choose **Install app** or **Add to Home screen**. On an iPhone, use Safari's **Share** button and **Add to Home Screen**.

To sync, go to **Plan**, enter an email under **Back up and sync**, and open the link Kos emails you on the same phone. Anything logged before signing in moves into the account the first time you sign in on that phone. Each person needs their own account.

## Family board

Signed in, go to **Level**, tap **Make a family board**, and send the code to your family. When they join with it, scores update by themselves. Only people with the code can join, and only members can see the board. Without accounts, the board still works by swapping scorecards over WhatsApp.

## Good to know

- **Email limits.** Supabase's built-in email only sends a few sign-in emails an hour. That's plenty for a family. For more, add your own email service under **Authentication**, then **SMTP Settings**.
- **Free projects pause** after about a week with no use. Opening Kos wakes them, or you can resume the project in the dashboard.
- **Updating the app.** When you change any file, also change `VERSION` in `sw.js` so phones fetch the new version. Phones pick up a new version the next time Kos opens online.
- **Privacy.** Each person's diary is visible only to them. Family members only see each other's name, character, level, streak and weekly points, never food, weight or workouts.
- **Estimates.** Calorie targets and food values are estimates. Kos isn't medical advice, and it's for adults only.
