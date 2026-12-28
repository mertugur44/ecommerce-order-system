import { createApp } from './app.js';

const app = await createApp();
app.enableShutdownHooks();
try {
  await app.listen(Number(process.env.ORDER_PORT || 3001), process.env.HOST || '127.0.0.1');
} catch (error) {
  await app.close();
  throw error;
}
