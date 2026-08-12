# Container image for the gateway — deploys to Render, Railway, Fly, a VPS, etc.
FROM node:22-slim
WORKDIR /app

# Install deps first for better layer caching.
COPY package*.json ./
RUN npm install --omit=dev

COPY . .

ENV PORT=3000
EXPOSE 3000
CMD ["npm", "start"]
