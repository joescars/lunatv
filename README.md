# LunaTV

A self-hosted web and Roku client for watching live TV from an [HDHomeRun](https://www.silicondust.com/). It includes a responsive guide, live playback, optional RECORD DVR support, and an admin panel for device management.

## Features

- **Guide** (`/` or `/guide`) with search, favorites, hidden-channel filters, program details, artwork, and a desktop grid (`/guide/grid`). Stale guides refresh when a background tab resumes without losing filters, focus, or scroll position.
- **Live playback** in an overlay. The server converts HDHomeRun MPEG-2/AC-3 to H.264/AAC HLS for browsers, using Intel QSV (default) or NVIDIA NVENC hardware encoding. Browser playback includes captions, hls.js recovery, native-HLS error handling, and bfcache recovery.
- **DVR recordings** (`/recordings`) through an optional [HDHomeRun RECORD](https://info.hdhomerun.com/info/dvr) engine. Recordings are seekable HLS streams and clean up automatically after playback.
- **Admin tools** for device information, channel lineup/favorites/hidden channels, channel scans, and tuner status.
- **Authentication** with built-in session login, optional trusted-proxy auth, and scoped Roku/API bearer tokens protecting admin, DVR, and mutation routes (see [`docs/authentication.md`](docs/authentication.md)).
- **Roku client** in [`roku/`](roku/) with live TV, guide previews, H.264/HEVC/Direct modes, captions, diagnostics, recordings, and optional DVR scheduling.
- Responsive Material 3 UI with light/dark themes. Browser dependencies are vendored locally for offline operation.

See [`roku/README.md`](roku/README.md) for Roku setup and sideloading.

## Docker Compose

The default Compose file pulls the published image. Create `.env` beside it:

```dotenv
HDHOMERUN_HOST=192.168.1.100
HDHOMERUN_PORT=80
HW_ACCEL=qsv
STREAM_DECODE_MODE=sw
WEBVTT_SIDECAR_MODE=off
SOURCE_CAPTION_PROBE=off
RECORD_ENGINE_HOST=
RECORD_ENGINE_PORT=37899
```

Use LAN IP addresses for `HDHOMERUN_HOST` and `RECORD_ENGINE_HOST`; do not use `.local` names or `localhost` from inside the container.

```bash
docker compose up -d
```

Open `http://localhost:8080` on the Docker host. The container maps `/dev/dri` for Intel QSV and drops the application process to a non-root user while retaining the GPU device groups. The image is amd64-only because of the Jellyfin ffmpeg dependency; use local Node development on ARM.

To run the local checkout instead of the published image:

```bash
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build
```

The override builds `lunatv:dev`; plain `docker compose up -d` runs the pinned published image described below.

### Network exposure

Compose publishes port 8080 on **loopback only** (`127.0.0.1`) by default, so only the Docker host can reach LunaTV. Guide and live playback are public by default (`AUTH_PUBLIC_LIVE=1`), and anyone who can reach them can start a tuner and a transcode. To use LunaTV from phones, other computers, or a Roku, publish it on a trusted interface by setting the host's LAN IP in `.env`:

```dotenv
LUNATV_BIND_ADDRESS=192.168.1.100
```

Use a DHCP-reserved or static IP: if the address disappears, Docker cannot publish the port and the container fails to start. `LUNATV_BIND_ADDRESS=0.0.0.0` publishes on every host interface. Docker-published ports bypass host firewalls such as ufw and firewalld, so only use `0.0.0.0` behind a network firewall or `DOCKER-USER` iptables rules that restrict the port to your LAN. Do not forward the port to the internet. For remote access, use a VPN or an authenticated reverse proxy and keep the app port bound to loopback. See [Authentication](docs/authentication.md) for the exposure model.

### Published image updates

`docker-compose.yml` pins the image to an immutable digest: `ghcr.io/joescars/lunatv:sha-<commit>@sha256:<digest>`. Compose pulls it only if it is missing and never follows the mutable `latest` tag, so a replaced tag cannot change what you run. To move to a newer build, review the commit, then pin the image the publish workflow built from it (requires `docker buildx` and access to the registry):

```bash
scripts/pin-image.sh <40-character-commit-sha>
docker compose up -d
```

### NVIDIA GPUs

Install the NVIDIA driver and [nvidia-container-toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) on the host, set `HW_ACCEL=nvidia` in `.env`, and add the NVIDIA override (requires Docker Compose v2.24+):

```bash
docker compose -f docker-compose.yml -f docker-compose.nvidia.yml up -d
```

The override removes the `/dev/dri` mapping and reserves the GPU. The image is the same; Jellyfin ffmpeg includes NVENC. **Admin → Status** and the startup log show which accelerator is active. To run the local checkout on NVIDIA, add `-f docker-compose.dev.yml` before the NVIDIA file and pass `--build`.

To skip the `-f` flags, add this to `.env`; plain `docker compose up -d` then includes the override:

```dotenv
COMPOSE_FILE=docker-compose.yml:docker-compose.nvidia.yml
```

## Configuration

For built-in login, Roku/API tokens, role permissions, and safe network exposure,
see [Authentication](docs/authentication.md).

`HDHOMERUN_HOST` is required. Other settings:

| Variable | Default | Purpose |
|---|---:|---|
| `HDHOMERUN_PORT` | `80` | HDHomeRun HTTP port. |
| `PORT` | `8080` | Web server port inside the container. |
| `LUNATV_BIND_ADDRESS` | `127.0.0.1` | Compose only: host interface that publishes port 8080. Set the host's LAN IP for LAN/Roku access (see [Network exposure](#network-exposure)). |
| `HW_ACCEL` | `qsv` | Hardware accelerator: `qsv` (Intel Quick Sync) or `nvidia` (NVENC/CUDA). Any other value stops the server at startup. |
| `STREAM_DECODE_MODE` | `sw` | `sw` decodes on the CPU and preserves browser CEA-608 captions while the GPU still encodes. `hw` (legacy `qsv`) decodes on the GPU to reduce CPU use; both QSV and NVIDIA drop embedded captions in this mode. The source decoder is selected automatically. |
| `WEBVTT_SIDECAR_MODE` | `off` | Experimental WebVTT caption extraction. |
| `SOURCE_CAPTION_PROBE` | `off` | Raw-input caption diagnostics. |
| `RECORD_ENGINE_HOST` | — | Optional RECORD engine address; enables DVR controls. |
| `RECORD_ENGINE_PORT` | `37899` | RECORD engine HTTP port. |
| `STREAM_MAX_SESSIONS` | `4` | Fallback concurrent live-session limit when the device does not report its tuner count. Excess starts return 503. |

The default Compose configuration is software decode plus QSV encode. Playback requires an Intel GPU with `/dev/dri`, or an NVIDIA GPU with the NVIDIA override; the guide, lineup, scan, and status pages work without it.

## Local development

```bash
npm ci
HDHOMERUN_HOST=<device-ip> npm start
```

Live playback also requires an ffmpeg build with QSV or NVENC support, matching `HW_ACCEL`. The Docker image supplies Jellyfin ffmpeg (both) and the Intel media driver.

## API handshake

The browser and Roku clients share these stream endpoints:

1. `POST /stream/<channel>/<codec>[/<profile>]/start`
2. Poll `GET .../ready` until `ready: true` or stop on `failed: true`.
3. Fetch `GET .../stream.m3u8` and its segments.

Codecs are `h264`, `hevc`, or `direct`; profiles are `low`, `medium` (default), or `high`. Browsers should use H.264. A start can return 404 for an unavailable lineup channel or 503 when tuners/session capacity are exhausted. Playlist and segment GETs never create a session and return 404 without a prior start. Identified viewers use `?viewer=<id>` so one viewer stopping cannot terminate a shared session.

DVR playback uses the same handshake:

- `POST /recordings/<id>/<profile>/start`
- `GET /recordings/<id>/<profile>/ready`
- `GET /recordings/<id>/<profile>/stream.m3u8`
- `POST /recordings/<id>/<profile>/stop`

Recording playlists retain segments for seeking. Temporary files are removed on stop, after 60 seconds of inactivity for an active transcode, or after 10 minutes for a finished one. A two-hour medium-quality recording can use roughly 3 GB temporarily.

State-changing requests from another site receive 403. Reverse proxies must preserve the original `Host` or set `X-Forwarded-Host`.

## Tests and UI checks

Run all non-browser regression suites (`test:server`, `test:auth`, `test:roku`, `test:deploy`, and `test:streams`):

```bash
npm test
```

The browser/accessibility suite uses synthetic device data and never tunes a real device:

```bash
npx playwright install chromium
CHROME_PATH=/usr/bin/google-chrome npm run test:ui
```

After changing frontend dependencies or `frontend/material.js`, rebuild checked-in assets:

```bash
npm run build:ui
```

## Project layout

```text
server.js              Express entrypoint
src/                   HDHomeRun, guide, stream, recording, auth, and route code
views/                 Server-rendered EJS templates
public/                CSS, JavaScript, and vendored browser assets
roku/                  BrightScript/SceneGraph client
scripts/               Auth setup, image digest pinning, and UI asset build scripts
Dockerfile             Published amd64 image
```

## Screenshots

The current browser design is documented in [`DESIGN.md`](DESIGN.md). UI tests produce synthetic screenshots under `.impeccable/review/`.
