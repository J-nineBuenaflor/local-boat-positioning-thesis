FROM node:20-alpine

WORKDIR /app

# Install udevadm (eudev) so Node.js SerialPort.list() can auto-detect ESP32 / LilyGO T3-S3
RUN apk add --no-cache eudev socat

# Copy package files first so Docker caches npm install between code edits
COPY package*.json ./
RUN npm ci

# Copy the rest of your server code
COPY . .

EXPOSE 5000

CMD ["sh", "-c", "socat pty,link=/dev/ttyACM0,raw,echo=0 tcp:host.docker.internal:5555 & sleep 5 && node ./server/scripts/serial-bridge.js /dev/ttyACM0 & npm run server"]
