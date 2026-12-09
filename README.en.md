# SLOTLY

[![Tests](https://github.com/agnetpi/slotly/actions/workflows/tests.yml/badge.svg)](https://github.com/agnetpi/slotly/actions/workflows/tests.yml)
[![Release](https://img.shields.io/github/v/release/agnetpi/slotly?label=APK)](https://github.com/agnetpi/slotly/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Fewer laps around the block — know where you'll park before you arrive.** · [Русская версия](README.md)

SLOTLY is a mobile app (Android + PWA) that predicts **how many free spaces a parking lot will have when you get there**,
not how many it has right now, and takes you there: a route with live traffic, booking and payment.
Drivers ask the in-app assistant Pin in plain language — "heading to Dostyk Plaza for 2 hours" — and get an answer with numbers.
All machine-learning models run on the phone, with no backend of our own. The app UI is in Russian; the demo city is Almaty, Kazakhstan.

**Try it:** [web app](https://agnetpi.github.io/slotly/) · [Android APK](https://github.com/agnetpi/slotly/releases/latest) — tap the yellow "Try in one tap" button on the home screen.

<p align="center"><img src="docs/media/demo.gif" width="300" alt="Pin picks a lot, then booking and a demo Kaspi payment end with a receipt"></p>

## AI in the app

| What | Model | Evaluated on data the model never saw |
|---|---|---|
| Free spaces in 5, 10 and 15 min | Decision tree (scikit-learn), 212k training examples | MAE 3.75 spaces vs 5.25 for "same as now" — 29% lower |
| Pin understands free text | Own multinomial logistic regression on hashed n-grams, 2,924 phrases (typos, slang, Kazakh words) | 90.3% accuracy on held-out phrases |
| Spreading the post-event crowd | Same forecast, minus spaces already claimed by other drivers | Drivers arriving at a full lot: 74% → 30%, better in 30 of 30 simulated flows |
| Camera counts cars | COCO-SSD (TensorFlow.js) + tiled detection and box merging | Runs on-device; the photo never leaves the phone |

Training reports and how to reproduce them: [ml/REPORT.md](ml/REPORT.md).

## Engineering highlights

- **Python model, no server.** The tree is trained in scikit-learn and re-implemented in TypeScript with float32 comparisons (like sklearn): 0 mismatches over 70,665 test predictions.
- **Explainable by construction.** "Why the AI decided this" walks the same tree that produced the forecast, so it shows the model's real conditions, not generated text.
- **A ~75 KB intent model.** Int8-quantized weights; training and evaluation run in TypeScript with the exact feature code used on the phone, and held-out phrases are excluded together with all their typo variants.
- **Debugging the Android build.** Capacitor served `index.html` for extension-less weight files, so the neural net "loaded" and then failed; spotted by the 1,083-byte response, fixed by renaming shards to `.bin`.
- **A payment race condition.** Pressing system Back during "Paying…" closed the dialog, yet a booking appeared 1.4 s later. Payment attempts are now cancellable objects; a test waits 2 s after cancel and asserts no booking.
- **Serverless updates.** Site and version manifest on GitHub Pages, APKs on GitHub Releases; the app checks via WorkManager and installs only on a SHA-256 match.

## Stack

React 19 · TypeScript · Vite · zustand · PWA (Workbox) · Capacitor 6 (Android) · Leaflet + MapLibre GL (OpenFreeMap, OpenStreetMap) ·
2GIS Routing API with OSRM fallback · scikit-learn · TensorFlow.js · Python (osmium, shapely) for the catalog of 11,486 parking lots in Kazakhstan · vitest.

## Run

```bash
npm install
npm run dev        # http://localhost:5180
npm test
npm run android    # debug APK via Capacitor (JDK 17, Android SDK 34)
```

## Limitations

- Occupancy data is simulated: there are no open parking sensors, so the model is trained on a synthetic history (rush hours, rain, cinema sessions, matches). Importing real measurements from CSV is already supported; the next step is a pilot with one mall.
- Kaspi payment is a demo: the full flow down to the receipt works, but no money moves.
- Live occupancy is demoed for Almaty only; the rest of Kazakhstan uses the OpenStreetMap catalog without occupancy.

Code under the [MIT license](LICENSE). Map data © OpenStreetMap contributors (ODbL); COCO-SSD — Apache 2.0; sample photo — CC0; fonts — SIL OFL.
