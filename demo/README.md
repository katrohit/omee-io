# Demo GIF

Source of [`docs/demo.gif`](../docs/demo.gif), built with [Remotion](https://remotion.dev).

```bash
npm install && npx playwright install chromium-headless-shell
npm run capture    # publishes a real 24-hour site on omee.io and screenshots it
npm run render     # writes ../docs/demo.gif
```

The Claude Code conversation is scripted; the publish output, page and guest list come from the capture.
