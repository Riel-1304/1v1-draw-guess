# Draw Duel 1v1

A simple, mobile-friendly 1v1 drawing and guessing game designed to be deployed on **GitHub + Vercel** with **zero backend servers or API keys**.

## Modes
- **Online 1v1 Duel (PeerJS WebRTC):** Both players get a secret word, draw live at the same time on touch/mouse canvases, and race to guess the other player's drawing before the 60-second timer runs out. Share a 4-letter room code or `?room=CODE` link.
- **Local Pass & Play:** Play on one phone, tablet, or laptop. Take turns drawing a secret word and handing the device over to guess.

## Project Structure
- `index.html` – App layout and UI screens
- `styles.css` – Responsive dark-theme styling
- `words.js` – Secret word bank (edit to add your own words!)
- `app.js` – Canvas drawing, timers, scoring, PeerJS multiplayer, and pass-and-play logic
- `vercel.json` – Static deployment config for Vercel

## Deploy with GitHub + Vercel
1. Unzip this folder and create a new repository on GitHub.
2. Push these files to the root of your GitHub repository:
   ```bash
   git init
   git add .
   git commit -m "Initial Draw Duel 1v1 game"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
3. Go to [vercel.com](https://vercel.com), click **Add New → Project**, and import your GitHub repo.
4. Keep the default settings (no build command needed — it's a static site) and click **Deploy**.
5. Share your live Vercel URL with a friend and start a 1v1 duel!

> **Note:** Online mode uses the free public PeerJS signaling server (`unpkg.com/peerjs@1.5.4`) to establish a direct peer-to-peer connection. Some strict corporate/school firewalls may block WebRTC; if that happens, Local Pass & Play still works offline.
