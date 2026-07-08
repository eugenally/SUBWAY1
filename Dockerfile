# 다음열차 프록시(+PWA) 컨테이너 이미지
# 빌드:  docker build -t next-train .
# 실행:  docker run -p 4000:4000 -e SUBWAY_API_KEY=발급키 -e SERVE_STATIC=1 next-train
FROM node:20-alpine
WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY . .

ENV PORT=4000
ENV SERVE_STATIC=1
EXPOSE 4000
CMD ["node", "subway-proxy-server.js"]
