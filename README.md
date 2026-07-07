# MeetWave

MeetWave is a full-stack video conferencing app with:

- React frontend
- Node.js + mediasoup media server
- Spring Boot meeting API

## Architecture

```text
meetwave/
|-- frontend/        React app (port 3000)
|-- backend-node/    mediasoup SFU server (port 3001)
`-- backend-spring/  Spring Boot API (port 8080)
```

Core flow:

1. The host creates a meeting through Spring Boot.
2. Spring Boot returns a shareable meeting code such as `ABC-DEF-GHI`.
3. Participants join from the React UI with that code.
4. The frontend connects to the Node.js signaling/media server.
5. mediasoup routes the audio/video streams.

## Quick Start

### Prerequisites

- Node.js 18+
- Java 17+
- Python 3

`backend-spring/` now includes the Maven Wrapper, so you do not need a separate local Maven install.

### Run Everything From The Repo Root

```bash
npm install
npm run dev
```

That starts:

- Spring Boot API on `http://localhost:8080`
- mediasoup media server on `http://localhost:3001`
- React frontend on `http://localhost:3000`

## Running Services Individually

### Spring Boot API

```bash
cd backend-spring
./mvnw spring-boot:run
```

Windows PowerShell:

```powershell
cd backend-spring
.\mvnw.cmd spring-boot:run
```

### Node.js Media Server

```bash
cd backend-node
npm install
npm start
```

### React Frontend

```bash
cd frontend
npm install
npm start
```

## Docker

You can also run the whole stack with one image.

### Build The Image

```bash
docker build -t meetwave .
```

### Run On The Same Machine

```bash
docker run --rm -it ^
  -p 3000:3000 ^
  -p 3001:3001 ^
  -p 8080:8080 ^
  -p 40000-40100:40000-40100/tcp ^
  -p 40000-40100:40000-40100/udp ^
  -e ANNOUNCED_ADDRESS=localhost ^
  meetwave
```

Windows PowerShell single-line version:

```powershell
docker run --rm -it -p 3000:3000 -p 3001:3001 -p 8080:8080 -p 40000-40100:40000-40100/tcp -p 40000-40100:40000-40100/udp -e ANNOUNCED_ADDRESS=localhost meetwave
```

Then open:

- `http://localhost:3000`
- `http://localhost:8080/api/meetings/health`
- `http://localhost:3001/health`

### Run On Another Server Or LAN Machine

Set `ANNOUNCED_ADDRESS` to the real IP or domain that browsers can reach:

```bash
docker run --rm -it \
  -p 3000:3000 \
  -p 3001:3001 \
  -p 8080:8080 \
  -p 40000-40100:40000-40100/tcp \
  -p 40000-40100:40000-40100/udp \
  -e ANNOUNCED_ADDRESS=YOUR_PUBLIC_IP_OR_DOMAIN \
  meetwave
```

If users connect from other devices, do not leave `ANNOUNCED_ADDRESS=localhost`.

## Features

- Create meeting codes
- Join by code
- Real-time chat
- Raise hand
- Participant list
- Mute / unmute
- Camera on / off
- Screen sharing
- Host can end the meeting for everyone

## Configuration

### Frontend

```env
REACT_APP_SPRING_API=http://localhost:8080
REACT_APP_MEDIA_SERVER=http://localhost:3001
```

### Node.js Media Server

Supported environment variables:

- `PORT` default `3001`
- `LISTEN_IP` default `0.0.0.0`
- `ANNOUNCED_ADDRESS` default `127.0.0.1`
- `RTC_MIN_PORT` default `40000`
- `RTC_MAX_PORT` default `49999`

For local development on one machine, the default `ANNOUNCED_ADDRESS=127.0.0.1` is the safest choice.
If you want to connect from other devices, set `ANNOUNCED_ADDRESS` to the machine's reachable IP.

## API Reference

### Spring Boot

- `POST /api/meetings/create`
- `GET /api/meetings/join/{code}`
- `GET /api/meetings/validate/{code}`
- `POST /api/meetings/{code}/participant`
- `POST /api/meetings/{code}/end`
- `GET /api/meetings/health`

### Socket.IO

- `join-room`
- `create-transport`
- `connect-transport`
- `produce`
- `consume`
- `pause-producer`
- `resume-producer`
- `close-producer`
- `chat-message`
- `raise-hand`
- `end-meeting`
- `peer-joined`
- `peer-left`
- `new-producer`
- `meeting-ended`

## Notes

- Browsers require HTTPS for WebRTC in production.
- For production deployments, use a TURN server.
- Replace the in-memory H2 database with a persistent database if needed.
