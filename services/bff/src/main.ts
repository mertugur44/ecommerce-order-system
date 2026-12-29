import { createApp } from './app.js';

const app = await createApp();
app.enableShutdownHooks();
await app.listen(Number(process.env.BFF_PORT || 4173), process.env.HOST || '127.0.0.1');
