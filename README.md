# Splitter

Split a recovery phrase, or any other secret, into parts. Any few of them together rebuild it, and fewer than that show nothing about it. Splitter is an app for [Solutions Hub](https://github.com/Project-Solutions-2026/Solutions-Hub).

![Splitter in Solutions Hub](screenshot.png)

A recovery phrase written on one piece of paper has two problems: anyone who finds it can take everything, and if it's lost or burnt, so is everything. Splitter fixes both. Split it into 5 parts so that any 3 rebuild it, and keep the parts in different places. Someone who finds one or two parts learns nothing, and you can lose up to two parts and still get it back.

## Videos

How to use it (1 min 5 s):

https://github.com/user-attachments/assets/f1a453ae-15bd-4061-912a-0567fc11273d

Promo (32 s):

https://github.com/user-attachments/assets/5290019c-b316-4de8-a6a4-a35947d3a962

## Install it

You need Solutions Hub 0.3 or newer. In the hub, go to Home, Community app, Add from GitHub, and paste:

```
https://github.com/Project-Solutions-2026/Splitter
```

## How to use it

**Split a secret.** Type or paste the secret, choose how many parts to make and how many are needed to rebuild it, and press Split. Splitter rebuilds the secret from every possible group of parts before it shows you anything, so you know they work. Then save each part as text or as a picture (a QR code with the part written underneath, ready to print), or copy it.

**Rebuild.** Add parts from the same split: type or paste them, choose a saved text file, or choose a picture of a part's QR code. As soon as you have enough, the secret appears, hidden until you press Show.

Before you rely on a split:

- Save or write down every part, then rebuild the secret from the minimum number of them in the Rebuild tab.
- Keep the parts in different places, and give them to people or places you trust. Never keep enough of them together to rebuild the secret.
- Splitter doesn't keep your secret or the parts. Once you close it, they're gone, so save them first.
- Each split is different. If you split the same secret again, the new parts won't work with the old ones.

## What it uses

- **Files:** only the ones you pick each time (parts to save or add).
- **Saved data:** only your choice of how many parts to make and need. Your secret and its parts are never saved.
- **Internet:** none. It never sends anything anywhere.

## How it works

- Splitter uses Shamir's secret sharing, published by Adi Shamir in 1979. Each byte of the secret becomes the starting value of a random curve, and each part holds a point on every curve. Enough points pin the curves down; fewer leave every possible secret equally likely. The maths is done in GF(256), the same small number system used by AES.
- The random curves come from your computer's secure random number generator, and are wiped from memory after use.
- The secret is padded before splitting, so parts don't give away its exact length.
- A short SHA-256 check is split along with the secret, so Splitter can tell you if a rebuild went wrong rather than giving you a wrong secret.
- Each part has its own check, so a part copied wrongly by even one character is caught when you add it. Parts are written in Crockford base32, which leaves out letters easily mistaken for numbers, and Splitter reads O as 0 and I or L as 1.
- Each part says which split it came from (its set code), its number, and how many parts are needed, so parts from different splits can't be mixed by mistake.
- A recovery phrase made only of lower-case words is tidied to single spaces before splitting. Any other secret is kept exactly as typed.
- Splitter's parts only work with Splitter. They aren't the same as SLIP-39 shares made by some hardware wallets.
- QR codes are made with [QR Code Generator](https://github.com/kazuhikoarase/qrcode-generator) by Kazuhiko Arase, under the MIT licence (its notice is at the top of `qrcode.js`), and read with [jsQR](https://github.com/cozmo/jsQR) by Cosmo Wolfe and Jefff Nelson, under the Apache 2.0 licence (see [jsQR-LICENSE.txt](jsQR-LICENSE.txt)). Every picture is read back before it's saved.

QR Code is a registered trademark of DENSO WAVE INCORPORATED.

## Licence

MIT. See [LICENSE](LICENSE). The two QR libraries keep their own licences, listed above.
