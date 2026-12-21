# Doorway

A 1v1 shooter where your home is the map. Each phone looks for the other player through its camera, and real walls are real cover.

## Put it online

Drag the `dist` folder onto https://app.netlify.com/drop, or connect the repo to Netlify (`netlify.toml` is set up). Phones only allow the camera on an https address, so test from the online link, not from your laptop's IP.

## Play

1. Open the link on one phone and tap **Start a match**.
2. Scan the code with the other phone and tap **Join the match**.
3. Split up, start, and find cover. First to 5 wins.

**Practice alone** needs one phone. It draws a box around everyone it sees and shows how fast detection runs.

## Change it

    npm install
    npm run dev      # http://localhost:5173, uses the laptop camera
    npm run build    # refreshes dist

Laptop keys: Space fires, R reloads, Shift aims, D shows the detection boxes.

| File | What it does |
| --- | --- |
| `src/config.ts` | Damage, rounds, reload time, aim assist, detector strictness |
| `src/detector.ts`, `public/detector-worker.js` | Finding people and deciding hits |
| `src/match.ts` | Rules, health and score |
| `src/net.ts` | Connecting the two phones |
| `src/gun.ts`, `tools/make_arms.py` | The pistol and the arms |
| `src/main.ts`, `src/style.css` | Screens and controls |
| `how-to-play/index.html`, `src/page.css` | The How to play page |
| `public/robots.txt`, `sitemap.xml`, `llms.txt`, `og-image.png` | Search engine and AI crawler files, and the link preview image |

## Search

- The Google Search Console verification tag is in `index.html`. After deploying, add `https://ardoorway.netlify.app/sitemap.xml` under Sitemaps in Search Console.
- When you add a page, list it in `public/sitemap.xml` and `public/llms.txt`, and add it to `rollupOptions.input` in `vite.config.ts`.
- The 3D gun and the networking load when a player taps a button, which keeps the home page light. Keep heavy imports out of `main.ts`.

## Good to know

- The phones find each other through PeerJS's free public service, then talk directly. It has no uptime promise. To run your own, build with `VITE_PEER_HOST` set (see `src/net.ts`).
- Camera pictures stay on the phone. Only hits, health and score are sent.
- Any person under the crosshair counts as the other player.
- The detector is YOLOX-Nano (Apache 2.0) and the typeface is Archivo (SIL OFL). The gun, arms and sounds were made for this game.
