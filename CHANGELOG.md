# Changelog

## 1.3.5 — 2026-12-20

- Match the light-mode background opacity and blur of the PR and Changes card to the title and action capsules.

## 1.3.4 — 2026-12-18

- Make the capsules visibly glass: lighter background and a softer blur in both themes.
- Hide the white scroll fade under the title bar while the floating capsules are shown.

## 1.3.3 — 2026-12-18

- Give light-mode capsules a neutral background, stronger blur and darker text. Match the title transition to the capsule opacity.

## 1.3.2 — 2026-12-17

- Give the floating capsules and Changes card a blue tint in dark mode. Increase text and status contrast and keep the tint steady when switching threads.

## 1.3.1 — 2026-12-17

- Fade the title and resize its capsule when changing threads. Keep action buttons visible and the top edge of the timeline shaded throughout the switch.
- Follow the context card as the pane changes width and respect reduced motion.

## 1.2.5 — 2026-12-02

- Keep quick actions immediately left of BB’s visible context card, with a 12px gap. Reclaim the space when the card is hidden or the pane narrows.
- Match the Changes card to the floating capsules: rounded corners, translucent background, shadow and top alignment.
- Hide empty context cards and release their space until Changes or related-thread content is available.
- Add a screenshot and listing metadata for BB Community.

## 1.2.4 — 2026-11-30

- The title capsule hugs its text like Telegram's chat header; the buttons sit at the right edge, and the gap between lets clicks through. On a phone the title capsule still takes the width.

## 1.2.3 — 2026-11-28

- Declare Zod as a runtime dependency so Git and Community installs can build with development dependencies omitted.
- Synchronize the lockfile version with the package version.
