# Picnic Quiz

A live multiplayer quiz with a Quiz Master dashboard and phone-friendly player consoles. Express serves the React build and Socket.IO on one port.

## Run locally

Use Node.js 22 or later. From the repository root, run

```sh
npm install
npm run build
npm start
```

Open http://localhost:8080. Sign in as host with the local default passcode `1555`, create a room, load the sample quiz, and save the questions. Open a second browser tab or a phone on the same network to join with the room PIN. Use your computer's LAN address on phones.

After building, run `npm test` to check the HTTP routes, multiplayer scoring, both transports, and restart recovery using a temporary snapshot.

## Azure App Service

1. Create a Linux Web App using the built-in Node.js 22 stack. Deploy the repository root with build automation enabled (`SCM_DO_BUILD_DURING_DEPLOYMENT=true`) so Azure installs the dependencies and runs `npm run build`. Set the startup command to `npm start`. [Microsoft Node.js configuration](https://learn.microsoft.com/en-us/azure/app-service/configure-language-nodejs)
2. In the portal, open **Settings → Configuration → General settings** and turn on **Web sockets** where shown. Enable **Always On** if the plan supports it. Set **HTTPS Only** and configure **Health check** with `/healthz`. App Service provides `PORT`. [Microsoft App Service configuration](https://learn.microsoft.com/en-us/azure/app-service/configure-common)
3. Under **Environment variables**, set `ADMIN_PASSCODE` to a strong secret and `DATA_DIR` to `/home/picnic-quiz-data` for persistent snapshots. Leave `CORS_ORIGINS` unset for same-origin hosting. It accepts a comma-separated allowlist if you serve clients from another origin. [Microsoft app settings reference](https://learn.microsoft.com/en-us/azure/app-service/reference-app-settings?tabs=kudu%2Cnode)
4. Run one App Service instance and one Node process. Rooms live in process memory and share one snapshot file. Scale up vertically if needed, and keep the snapshot directory outside the deployed application files.

## Vercel frontend with an Azure backend

Deploy this repo to Azure App Service first and check that `/healthz` responds. Set `CORS_ORIGINS` in Azure to your Vercel site's HTTPS origin, without a trailing slash. In Vercel, set `VITE_SOCKET_URL` to the Azure app's HTTPS origin, then redeploy because Vite embeds the value at build time. Leave `VITE_SOCKET_URL` unset when Azure serves both the frontend and Socket.IO.

## Game and storage behavior

- The host saves 5–10 questions before starting. The server reveals each answer automatically when the timer expires.
- A player can lock once per question. Only a correct answer earns base points plus up to 50% in speed bonus. The server scores using its own receipt time. Automatic locks have a 350 ms transit window after the displayed deadline and gain zero speed bonus during that window.
- Player identity stays in the current tab's session storage. Reconnects restore scores and confirmed answers. Hosts can resume a room from the originating tab.
- The server writes `data/backup.json` using an atomic file replacement after each accepted change. Restarted servers recover active rooms and finish expired questions. Backups include answer keys and session credentials, so keep the directory private. Rooms are retained in the snapshot for result recovery.
