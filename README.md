# Ranked Gym

A workout game where your camera is the judge. Do pushups, squats or curls, and it counts the clean ones out loud. Cut the depth or skip the lockout and you get a **NO REP**.

**[Play it](https://hamzaalshantout.github.io/ranked-gym/)** (you need a camera)

## How it works

1. [MediaPipe](https://ai.google.dev/edge/mediapipe/solutions/vision/pose_landmarker) finds 33 points on your body in every frame.
2. `getAngle` works out how bent your elbow or knee is from three of those points.
3. `Smoother` drops one-frame spikes and evens out the shaky numbers.
4. `Judge` follows each rep from the top, down, and back up. It remembers the lowest angle you reached, which is how it catches half reps.
5. Clean reps earn points. Going extra deep or getting 5 or more in a row earns bonus points, and points move you from Bronze to Diamond.

Pushup mode also checks that your body is flat, so you can't stand there and wave your arms.

| Exercise | Joint | Counts as straight | Has to reach |
| --- | --- | --- | --- |
| Pushups | Elbow | 150° | 95° |
| Squats | Knee | 160° | 100° |
| Curls | Elbow | 145° | 60° |

## Files

- `judge.js`: the rules, scoring and ranks
- `app.js`: camera, screens, sound and saved scores
- `index.html` and `style.css`: the page

## Good to know

- Video is processed on your device and is never uploaded.
- Scores are saved in your browser, so the leaderboard is per device for now.
- It works best in good light, side-on, with your whole body in the shot.

## Run it yourself

```
py -m http.server 8000
```

Then open `http://localhost:8000`.
