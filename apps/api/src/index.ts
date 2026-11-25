import { createApp } from "./app";

const port = Number(process.env.PORT ?? 4100);
createApp({ corsOrigin: process.env.CORS_ORIGIN }).listen(port);
console.log(`BSS API listening on http://localhost:${port}/api/v1`);
