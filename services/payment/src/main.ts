import { createApp } from './app.js';

const app = await createApp();
app.enableShutdownHooks();
try {
  await app.listen(Number(process.env.PAYMENT_PORT || 3002), process.env.HOST || '127.0.0.1');
} catch (error) {
  await app.close();
  throw error;
}
