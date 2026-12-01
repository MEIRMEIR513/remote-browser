# Remote Browser V3

V3 is an isolated branch of Remote Browser with a separate server port, Chrome debugging port, and Chrome profile.

## Architecture

- **WebRTC media (primary):** browser receives video and audio as separate RTP tracks over UDP. The server uses `@roamhq/wrtc`; the browser negotiates SDP over a dedicated `/rtc` WebSocket.
- **Video encoding:** CDP JPEG screencast frames are decoded by FFmpeg to I420 and supplied to WebRTC. The negotiated WebRTC codec (normally VP8, subject to browser/server capabilities) encodes the outgoing video stream.
- **Audio:** PulseAudio loopback is captured by FFmpeg and supplied to the WebRTC audio source as 48 kHz stereo PCM. The browser's WebRTC jitter buffer handles network timing.
- **Fallback:** separate control/video/audio WebSockets remain available if WebRTC negotiation or UDP connectivity fails. Audio fallback uses AudioWorklet.
- **Adaptive quality:** browser WebRTC packet-loss/jitter and decode timing feed quality adjustments back to the CDP JPEG screencast.
- **Input:** pointer capture, wheel normalization, keyboard events, clipboard copy/paste and multi-tab control are retained from V2.
- **Fixed viewport:** 1280x800. No automatic screen-size adaptation is enabled.

## Ports and isolation

- HTTP / Dev Tunnel: **8079**
- Chrome DevTools Protocol: **9224**
- Chrome profile: `~/rb-profile-v3`

## Install and run in Azure Cloud Shell

```bash
git fetch origin
git checkout remote-browser-v3-webrtc
git pull --ff-only origin remote-browser-v3-webrtc
./start.sh
```

In a second terminal:

```bash
./tunnel.sh
```

`start.sh` installs the pinned `@roamhq/wrtc` dependency. FFmpeg and PulseAudio are installed by `setup-libs.sh`.

## NAT traversal

The default ICE configuration uses Google's public STUN server. If the Cloud Shell network blocks direct UDP or symmetric NAT prevents a peer connection, V3 automatically falls back to the split WebSocket media transport. A TURN server can be configured with `RTC_ICE_SERVERS` as a JSON array of standard WebRTC ICE server objects, for example:

```bash
export RTC_ICE_SERVERS='[{"urls":"turn:turn.example.com:3478","username":"USER","credential":"PASSWORD"},{"urls":"stun:stun.l.google.com:19302"}]'
```

Do not commit TURN credentials to GitHub.

## Validation status

The branch contains the WebRTC media path and fallback implementation. It still needs a live Cloud Shell run to verify native module installation, UDP/ICE connectivity, actual codec negotiation, audio continuity, and end-to-end input/scroll behavior. The WebSocket fallback remains available for environments where WebRTC cannot establish a peer connection.
