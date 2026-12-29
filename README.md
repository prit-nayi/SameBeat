# Two of Us: listen together

## Run it on your laptop
1. Install Node.js 18 or newer (nodejs.org).
2. In this folder: `npm install`, then `npm start`.
3. Open http://localhost:3000

## Let your friend join from anywhere
Install cloudflared (Cloudflare's tunnel tool), keep the app running, and in a second terminal run:

    cloudflared tunnel --url http://localhost:3000

It prints a https://....trycloudflare.com address. Open that address yourself,
join a room, press "Copy invite link" and send it. Your laptop must stay on.

Or push the folder to GitHub and deploy it as a Node web service
(build: `npm install`, start: `npm start`) on a host such as Render.

## Good to know
- Spotify: each listener should be logged in to Spotify in that browser.
  Without that (and Premium) you may only get short previews.
- YouTube: some videos block embedding, and ads can put you briefly out of step.
- Uploads are limited to 100 MB, saved in `uploads/`. Delete them when you like.
- Rooms and queues reset when the server restarts.
- Anyone with your room link can join and control it, so share it privately.
