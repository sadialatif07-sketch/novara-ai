NOVARA AI online preview - setup from an Android phone (use Chrome)

1. platform.claude.com: create an API key, add a little credit, set a monthly spend limit.
2. In your phone's Files app, extract this zip.
3. github.com: create a PRIVATE repository, then "Add file" > "Upload files".
   Upload server.mjs, mod.mjs, index.html and package.json (top level, no folder). Commit.
4. render.com: sign up with GitHub > New > Web Service > choose the repository.
     Language: Node
     Build Command: npm install
     Start Command: npm start
     Instance Type: Free
5. Add Environment Variables:
     ANTHROPIC_API_KEY  = your key
     APP_PASSWORD       = a long password you invent (12+ characters)
     AI_MODEL           = claude-sonnet-5-6
     MODERATION_MODEL   = claude-haiku-5-5
     DAILY_LIMIT        = 100
6. Deploy. Open the https://....onrender.com link. Username: anything. Password: APP_PASSWORD.

Never put the API key in GitHub or in chat. Free instances sleep when idle, so the first open is slow.
Limits (8/minute, DAILY_LIMIT/day) reset if the server restarts; the Anthropic spend limit is your real cap.
