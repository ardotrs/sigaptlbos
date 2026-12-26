import 'dotenv/config';
import { attachErrorHandler, createApiApp } from '../server/app.ts';
import { initDatabase } from '../server/db.ts';

initDatabase();

const app = createApiApp();
attachErrorHandler(app);

export default app;
