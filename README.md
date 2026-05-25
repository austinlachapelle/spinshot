# SpinShot

SpinShot is a browser app for estimating pitch speed, spin rate, pitch type, and batter exit velocity from iPhone video.

## Run

```sh
python3 -m http.server 5174
```

Open `http://localhost:5174` on the machine running the server. Live camera access needs `localhost` or HTTPS; on iPhone, the Upload control can open the rear camera directly for recording a clip.

## Capture Notes

- Pitch mode expects the phone behind the catcher, aimed through the center of the zone.
- Default pitch distance is `60.5 ft`; adjust it if the clip only tracks part of the ball flight.
- Use iPhone slow-motion video when possible. Spin estimates need high frame rate footage.
- Spin is best with visible seams or a marked practice ball. Plain baseballs at 60 feet often produce low-confidence RPM.
- Exit mode uses the configured tracked distance from contact to the measured endpoint.

## How It Works

- Motion detection isolates small, bright moving objects frame by frame.
- The tracked time window and configured distance produce MPH.
- Seam or marker orientation changes estimate RPM when the crop has enough detail.
- MPH and RPM feed a rules-based pitch classifier.
- The browser speech API can read the final result aloud.
